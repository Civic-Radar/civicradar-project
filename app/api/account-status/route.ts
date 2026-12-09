import { getAuthenticatedUser, getToken } from '../../../lib/residentAuth';
import { STATUS_CHECK_ERROR, getOrganizationStatus, getUserAccountStatus } from '../../../lib/accountStatus';

// SRS-106.2: tells the signed-in pages whether this account is suspended, so they can
// show the suspended notice instead of the dashboard. This route is the one request a
// suspended account may still make (see middleware.ts).
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const [accountStatus, organizationStatus] = await Promise.all([
    getUserAccountStatus(supabase!, user.id),
    getOrganizationStatus(supabase!, user.id),
  ]);
  if (accountStatus === undefined || organizationStatus === undefined) {
    return Response.json({ error: STATUS_CHECK_ERROR }, { status: 500 });
  }

  return Response.json(
    { account_status: accountStatus ?? 'Active', organization_status: organizationStatus },
    { status: 200 },
  );
}
