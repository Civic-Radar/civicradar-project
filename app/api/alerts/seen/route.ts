import { parseSeenAlertIds } from '../../../../lib/alerts';
import { getAuthenticatedUser, getToken } from '../../../../lib/residentAuth';

const SAVE_ERROR = 'Your alerts could not be marked as seen. Please try again.';

// SRS-405.6: marks some of the signed-in resident's alerts as seen. The body is
// { alertIds: [1, 2] }. The resident comes from the verified token only, and
// mark_alerts_seen only touches that resident's alerts, so an id that belongs
// to someone else is skipped. Marking an alert that is already seen changes
// nothing, so the request is safe to repeat.
export async function POST(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const alertIds = parseSeenAlertIds(body);
  if (!alertIds) {
    return Response.json({ error: 'Send alertIds as a list of 1 to 100 alert ids.' }, { status: 400 });
  }

  const { data, error } = await supabase!.rpc('mark_alerts_seen', { p_user_id: user.id, p_alert_ids: alertIds });
  if (error) return Response.json({ error: SAVE_ERROR }, { status: 500 });

  return Response.json({ marked: typeof data === 'number' ? data : 0 }, { status: 200 });
}

// The page needs the exact rows changed for Undo. The bell still uses POST.
// Compare the saved timestamp so an old Undo cannot clear a newer read.
export async function PATCH(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: SAVE_ERROR }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const ids = parseSeenAlertIds(body);
  const undo = body?.undo;
  if (
    !ids ||
    (undo !== undefined &&
      (typeof undo !== 'string' || !Number.isFinite(Date.parse(undo)) || new Date(undo).toISOString() !== undo))
  ) {
    return Response.json({ error: 'Invalid alert selection or save time.' }, { status: 400 });
  }

  const readAt = undo ? null : new Date().toISOString();
  const query = supabase!.from('user_alerts').update({ read_at: readAt }).eq('user_id', user.id).in('alert_id', ids);
  const { data, error } = await (undo ? query.eq('read_at', undo) : query.is('read_at', null)).select('alert_id');
  if (error) return Response.json({ error: SAVE_ERROR }, { status: 500 });
  return Response.json({ alertIds: data.map((row) => row.alert_id), readAt });
}
