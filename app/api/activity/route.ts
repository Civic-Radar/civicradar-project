import { getAuthenticatedUser, getToken } from '../../../lib/residentAuth';
import { HISTORY_LOAD_ERROR, getActivityHistory } from '../../../lib/activity';

// SRS-105.1: the signed-in account's 50 most recent activity records, newest first.
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const activities = await getActivityHistory(supabase!, user.id);
  if (!activities) return Response.json({ error: HISTORY_LOAD_ERROR }, { status: 500 });

  return Response.json({ activities }, { status: 200 });
}
