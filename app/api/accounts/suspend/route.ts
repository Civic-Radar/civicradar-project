import { getAuthenticatedUser, getToken } from '../../../../lib/residentAuth';
import { ROLE_CHECK_ERROR, isSystemAdministrator } from '../../../../lib/catalogAdmin';
import {
  ACCOUNTS_ADMIN_ONLY_ERROR,
  ACCOUNT_SAVE_ERROR,
  changeAccountStatus,
  isAccountKind,
  parseAccountId,
} from '../../../../lib/accounts';

// SRS-106.1: a system administrator suspends an active user or organization account.
// Only account_status changes; the account's other data is kept (SRS-106.4).
export async function POST(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const isAdmin = await isSystemAdministrator(supabase!, user.id);
  if (isAdmin === null) return Response.json({ error: ROLE_CHECK_ERROR }, { status: 500 });
  if (!isAdmin) return Response.json({ error: ACCOUNTS_ADMIN_ONLY_ERROR }, { status: 403 });

  const body = await request.json().catch(() => null);
  if (!isAccountKind(body?.kind)) {
    return Response.json({ error: 'Account kind must be user or organization.' }, { status: 400 });
  }
  const id = parseAccountId(body.kind, body?.id);
  if (id === null) return Response.json({ error: 'Account id is required.' }, { status: 400 });

  // An administrator who suspended their own account could not restore it.
  if (body.kind === 'user' && id === user.id) {
    return Response.json({ error: 'You cannot suspend your own account.' }, { status: 400 });
  }

  const account = await changeAccountStatus(supabase!, body.kind, id, 'Active', 'Suspended');
  if (account === undefined) return Response.json({ error: ACCOUNT_SAVE_ERROR }, { status: 500 });
  if (account === null) return Response.json({ error: 'No active account has that id.' }, { status: 404 });

  return Response.json({ account }, { status: 200 });
}
