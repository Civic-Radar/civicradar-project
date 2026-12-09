import type { SupabaseClient } from './residentAuth';

// SRS-106.2, KJ: is a request coming from a suspended account?
// A suspended user account may use no authenticated function at all. A member of a
// suspended organization account may not use the organization's functions
// (/api/organization/...), but keeps their own user account.

export const SUSPENDED_ERROR = 'This account is suspended. Contact a system administrator.';
export const STATUS_CHECK_ERROR = 'Your account status could not be checked. Please try again.';
export const ORGANIZATION_PATH = '/api/organization';

type Status = 'Active' | 'Suspended';

// The user account's status; null when the user has no account row yet (they
// count as Active), or undefined when it could not be read.
export async function getUserAccountStatus(supabase: SupabaseClient, userId: string): Promise<Status | null | undefined> {
  const { data, error } = await supabase.from('user_accounts').select('account_status').eq('user_id', userId).maybeSingle();
  if (error) return undefined;
  return ((data as { account_status?: Status } | null)?.account_status ?? null);
}

// The status of the organization the user belongs to; null when they belong to
// none, or undefined when it could not be read.
export async function getOrganizationStatus(supabase: SupabaseClient, userId: string): Promise<Status | null | undefined> {
  const { data: membership, error } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) return undefined;
  if (!membership) return null;

  const { data: organization, error: organizationError } = await supabase
    .from('organizations')
    .select('account_status')
    .eq('organization_id', (membership as { organization_id: number }).organization_id)
    .maybeSingle();
  if (organizationError) return undefined;
  return ((organization as { account_status?: Status } | null)?.account_status ?? null);
}

// true when this request must be denied because its account is suspended, false
// when it may go on, or undefined when the status could not be read.
export async function isSuspendedRequest(
  supabase: SupabaseClient,
  userId: string,
  pathname: string,
): Promise<boolean | undefined> {
  const userStatus = await getUserAccountStatus(supabase, userId);
  if (userStatus === undefined) return undefined;
  if (userStatus === 'Suspended') return true;

  if (pathname === ORGANIZATION_PATH || pathname.startsWith(`${ORGANIZATION_PATH}/`)) {
    const organizationStatus = await getOrganizationStatus(supabase, userId);
    if (organizationStatus === undefined) return undefined;
    return organizationStatus === 'Suspended';
  }
  return false;
}
