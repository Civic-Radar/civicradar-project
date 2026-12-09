import { getAuthenticatedUser, getToken } from '../../../lib/residentAuth';
import { HISTORY_LOAD_ERROR, HISTORY_PRIVACY_ERROR, getActivityHistory } from '../../../lib/activity';

// SRS-105.1: the signed-in account's 50 most recent activity records, newest first.
// SRS-105.4: a request for another account's history (?user_id= or ?email= naming someone
// else) is denied before anything is read, so none of that account's records are returned.
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const asked = new URL(request.url).searchParams;
  const askedUserId = asked.get('user_id');
  const askedEmail = asked.get('email');
  const isSomeoneElse =
    (askedUserId !== null && askedUserId !== user.id) ||
    (askedEmail !== null && askedEmail.trim().toLowerCase() !== (user.email ?? '').toLowerCase());
  if (isSomeoneElse) return Response.json({ error: HISTORY_PRIVACY_ERROR }, { status: 403 });

  const activities = await getActivityHistory(supabase!, user.id);
  if (!activities) return Response.json({ error: HISTORY_LOAD_ERROR }, { status: 500 });

  return Response.json({ activities }, { status: 200 });
}
