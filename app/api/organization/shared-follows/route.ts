import { getAuthenticatedUser, getToken } from '../../../../lib/residentAuth';
import {
  LOAD_ERROR,
  SETTINGS_PERMISSION_ERROR,
  getMembership,
  hasSettingsPermission,
} from '../../../../lib/organizations';
import {
  SHARED_LOAD_ERROR,
  SHARED_SAVE_ERROR,
  SHARED_UNAVAILABLE_ERROR,
  getSharedFollows,
  parseIds,
  saveSharedFollows,
} from '../../../../lib/sharedFollows';
import { recordActivity } from '../../../../lib/activity';

// SRS-103.4: the organization's shared settings, its shared towns and topics.
// SRS-108.1: a member with the settings permission saves them as the organization's shared follows.
// Every member can see them; changing them needs the settings permission.
export const dynamic = 'force-dynamic';

const NO_ORGANIZATION_ERROR = 'You are not a member of an organization.';

export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const membership = await getMembership(supabase!, user.id);
  if (membership === undefined) return Response.json({ error: LOAD_ERROR }, { status: 500 });
  if (membership === null) return Response.json({ error: NO_ORGANIZATION_ERROR }, { status: 404 });

  const shared = await getSharedFollows(supabase!, membership.organization_id);
  if (!shared) return Response.json({ error: SHARED_LOAD_ERROR }, { status: 500 });

  return Response.json({ my_permission_level: membership.permission_level, ...shared }, { status: 200 });
}

// Replaces the shared towns and topics. A member without the settings permission is
// denied before anything is read or written, so the settings stay unchanged.
export async function PUT(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const membership = await getMembership(supabase!, user.id);
  if (membership === undefined) return Response.json({ error: LOAD_ERROR }, { status: 500 });
  if (membership === null) return Response.json({ error: NO_ORGANIZATION_ERROR }, { status: 403 });
  if (!hasSettingsPermission(membership)) {
    return Response.json({ error: SETTINGS_PERMISSION_ERROR }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const townIds = parseIds(body?.town_ids);
  const topicIds = parseIds(body?.topic_ids);
  if (!townIds || !topicIds) {
    return Response.json({ error: 'town_ids and topic_ids must be lists of ids.' }, { status: 400 });
  }

  const result = await saveSharedFollows(supabase!, membership.organization_id, townIds, topicIds);
  if (result === 'unavailable') return Response.json({ error: SHARED_UNAVAILABLE_ERROR }, { status: 400 });
  if (result === 'error') return Response.json({ error: SHARED_SAVE_ERROR }, { status: 500 });

  // SRS-105.1: saving the shared settings is a settings change in the administrator's activity history.
  await recordActivity(supabase!, user.id, 'Settings change');

  const shared = await getSharedFollows(supabase!, membership.organization_id);
  if (!shared) return Response.json({ error: SHARED_SAVE_ERROR }, { status: 500 });

  return Response.json({ my_permission_level: membership.permission_level, ...shared }, { status: 200 });
}
