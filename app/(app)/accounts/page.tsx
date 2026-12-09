'use client';

// SRS-106.1, KJ, Account suspension
// SRS-106.3, KJ, Account restoration

import { useCallback, useEffect, useState } from 'react';
import { alertClasses } from '../../components/ui/Alert';
import Badge from '../../components/ui/Badge';
import { buttonClasses } from '../../components/ui/Button';
import { cardClasses } from '../../components/ui/Card';
import PageShell from '../../components/ui/PageShell';
import SignedOutNotice from '../../components/ui/SignedOutNotice';

type AccountStatus = 'Active' | 'Suspended';
type UserAccount = { user_id: string; email: string; account_role: string; account_status: AccountStatus };
type OrganizationAccount = { organization_id: number; name: string; account_status: AccountStatus };
type Target = { kind: 'user' | 'organization'; id: string | number; label: string; status: AccountStatus };

const LOAD_ERROR = 'The accounts could not be loaded. Please try again.';
const SAVE_ERROR = 'The account could not be changed. Please try again.';

function StatusBadge({ status }: { status: AccountStatus }) {
  return <Badge tone={status === 'Active' ? 'success' : 'danger'}>{status}</Badge>;
}

export default function AccountsPage() {
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);
  const [denied, setDenied] = useState('');
  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [organizations, setOrganizations] = useState<OrganizationAccount[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const load = useCallback(async (accessToken: string) => {
    try {
      const res = await fetch('/api/accounts', { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' });
      const data = await res.json();
      if (res.status === 401) { setSignedOut(true); return; }
      if (res.status === 403) { setDenied(data.error || 'Only a system administrator can manage accounts.'); return; }
      if (!res.ok) { setError(data.error || LOAD_ERROR); return; }
      setMyUserId(data.my_user_id ?? null);
      setUsers(data.users ?? []);
      setOrganizations(data.organizations ?? []);
    } catch {
      setError(LOAD_ERROR);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem('access_token');
    setToken(stored);
    if (!stored) { setSignedOut(true); setLoading(false); return; }
    load(stored);
  }, [load]);

  // Suspends an active account (SRS-106.1) or restores a suspended one (SRS-106.3),
  // then reloads the list so it shows the status that is really saved.
  async function changeStatus(target: Target) {
    if (!token) return;
    const action = target.status === 'Active' ? 'suspend' : 'restore';
    if (action === 'suspend' && !window.confirm(`Suspend ${target.label}? The account will not be able to use Civic Radar until it is restored.`)) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const res = await fetch(`/api/accounts/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: target.kind, id: target.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setSuccess(`${target.label} is now ${action === 'suspend' ? 'Suspended' : 'Active'}.`);
      else setError(data.error || SAVE_ERROR);
    } catch {
      setError(SAVE_ERROR);
    } finally {
      await load(token);
      setBusy(false);
    }
  }

  function actionButton(target: Target) {
    return (
      <button type="button" disabled={busy} onClick={() => changeStatus(target)} className={buttonClasses({ variant: 'secondary' })}>
        {target.status === 'Active' ? 'Suspend' : 'Restore'}
      </button>
    );
  }

  if (loading) {
    return (
      <PageShell eyebrow="Civic Radar" title="Accounts">
        <p className="mt-6 text-fg-subtle">Loading…</p>
      </PageShell>
    );
  }

  if (signedOut) {
    return (
      <PageShell eyebrow="Civic Radar" title="Accounts">
        <SignedOutNotice className="mt-6" message="You must be logged in to manage accounts." />
      </PageShell>
    );
  }

  if (denied) {
    return (
      <PageShell eyebrow="Civic Radar" title="Accounts">
        <p role="alert" className={alertClasses('error', 'mt-6')}>{denied}</p>
      </PageShell>
    );
  }

  return (
    <PageShell eyebrow="Civic Radar" title="Accounts">
      <p className="mt-2 text-sm text-fg-muted">
        Suspend an account to stop it from using Civic Radar. Its towns, topics and other data are kept.
      </p>

      {error ? <p role="alert" className={alertClasses('error', 'mt-6')}>{error}</p> : null}
      {success ? <p role="status" className={alertClasses('success', 'mt-6')}>{success}</p> : null}

      <section className={cardClasses('mt-6 min-w-0')} aria-labelledby="user-accounts-heading">
        <h2 id="user-accounts-heading" className="mb-4 text-lg font-semibold tracking-tight text-fg">
          User accounts ({users.length})
        </h2>
        <ul className="flex flex-col gap-2">
          {users.map((account) => (
            <li key={account.user_id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line p-3 text-sm">
              <span className="min-w-0 break-words">
                <span className="font-medium text-fg">{account.email}</span>
                {account.user_id === myUserId ? <span className="ml-2 text-fg-muted">(you)</span> : null}
                <span className="ml-2 text-fg-muted">{account.account_role}</span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <StatusBadge status={account.account_status} />
                {account.user_id === myUserId
                  ? null
                  : actionButton({ kind: 'user', id: account.user_id, label: account.email, status: account.account_status })}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className={cardClasses('mt-4 min-w-0')} aria-labelledby="organization-accounts-heading">
        <h2 id="organization-accounts-heading" className="mb-4 text-lg font-semibold tracking-tight text-fg">
          Organization accounts ({organizations.length})
        </h2>
        {organizations.length === 0 ? (
          <p className="text-sm text-fg-muted">No organization accounts yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {organizations.map((account) => (
              <li key={account.organization_id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line p-3 text-sm">
                <span className="font-medium text-fg">{account.name}</span>
                <span className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={account.account_status} />
                  {actionButton({ kind: 'organization', id: account.organization_id, label: account.name, status: account.account_status })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </PageShell>
  );
}
