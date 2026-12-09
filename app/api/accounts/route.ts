import { getAuthenticatedUser, getToken } from '../../../lib/residentAuth';
import { ROLE_CHECK_ERROR, isSystemAdministrator } from '../../../lib/catalogAdmin';
import { ACCOUNTS_ADMIN_ONLY_ERROR, ACCOUNTS_LOAD_ERROR, listAccounts } from '../../../lib/accounts';

// SRS-106.1: a system administrator sees every user and organization account with its status.
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const isAdmin = await isSystemAdministrator(supabase!, user.id);
  if (isAdmin === null) return Response.json({ error: ROLE_CHECK_ERROR }, { status: 500 });
  if (!isAdmin) return Response.json({ error: ACCOUNTS_ADMIN_ONLY_ERROR }, { status: 403 });

  const accounts = await listAccounts(supabase!);
  if (!accounts) return Response.json({ error: ACCOUNTS_LOAD_ERROR }, { status: 500 });

  return Response.json({ my_user_id: user.id, ...accounts }, { status: 200 });
}
