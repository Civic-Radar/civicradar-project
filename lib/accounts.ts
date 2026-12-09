import type { SupabaseClient } from './residentAuth';

// SRS-106.x, KJ: user and organization accounts and their status (Active or Suspended).
// Suspending or restoring changes only account_status, so every other row the
// account owns (follows, memberships, activity) stays as it was (SRS-106.4).

export const ACCOUNT_KINDS = ['user', 'organization'] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];
export type AccountStatus = 'Active' | 'Suspended';

export type UserAccount = { user_id: string; email: string; account_role: string; account_status: AccountStatus };
export type OrganizationAccount = { organization_id: number; name: string; account_status: AccountStatus };

export const ACCOUNTS_ADMIN_ONLY_ERROR = 'Only a system administrator can manage accounts.';
export const ACCOUNTS_LOAD_ERROR = 'The accounts could not be loaded. Please try again.';
export const ACCOUNT_SAVE_ERROR = 'The account could not be changed. Please try again.';

const TABLES = {
  user: { table: 'user_accounts', idColumn: 'user_id', columns: 'user_id, email, account_role, account_status' },
  organization: { table: 'organizations', idColumn: 'organization_id', columns: 'organization_id, name, account_status' },
} as const;

export function isAccountKind(value: unknown): value is AccountKind {
  return typeof value === 'string' && (ACCOUNT_KINDS as readonly string[]).includes(value);
}

// The account id from a request body: a user id (UUID text) or an organization id (a whole number).
export function parseAccountId(kind: AccountKind, value: unknown): string | number | null {
  if (kind === 'organization') {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
  }
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

// Every user account and organization account with its status, for the Accounts page.
export async function listAccounts(
  supabase: SupabaseClient,
): Promise<{ users: UserAccount[]; organizations: OrganizationAccount[] } | null> {
  const [users, organizations] = await Promise.all([
    supabase.from('user_accounts').select(TABLES.user.columns).order('email'),
    supabase.from('organizations').select(TABLES.organization.columns).order('name'),
  ]);
  if (users.error || organizations.error) return null;
  return {
    users: (users.data ?? []) as UserAccount[],
    organizations: (organizations.data ?? []) as OrganizationAccount[],
  };
}

// SRS-106.4: the only change suspending or restoring writes. The account's row stays and
// nothing else is updated or deleted, so its towns, topics, organization membership and other
// data are kept while it is suspended and are all there again once it is restored.
export function statusChange(to: AccountStatus): { account_status: AccountStatus } {
  return { account_status: to };
}

// Moves one account from one status to the other and returns the changed row,
// null when no account with that id has the `from` status, or undefined on an error.
export async function changeAccountStatus(
  supabase: SupabaseClient,
  kind: AccountKind,
  id: string | number,
  from: AccountStatus,
  to: AccountStatus,
): Promise<UserAccount | OrganizationAccount | null | undefined> {
  const { table, idColumn, columns } = TABLES[kind];
  const { data, error } = await supabase
    .from(table)
    .update(statusChange(to))
    .eq(idColumn, id)
    .eq('account_status', from)
    .select(columns)
    .maybeSingle();
  if (error) return undefined;
  return (data as unknown as UserAccount | OrganizationAccount | null) ?? null;
}
