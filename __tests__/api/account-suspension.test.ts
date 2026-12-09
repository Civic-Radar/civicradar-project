// SRS-106.1, KJ, Account suspension
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

// A small in-memory database shared by the routes, so a change and the next read
// really round-trip. failOn makes every query on that table fail.
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, failOn: null as string | null }));

vi.mock('../../lib/supabase', () => {
  function query(table: string) {
    let operation: 'select' | 'update' = 'select';
    let changes: Row = {};
    const filters: ((row: Row) => boolean)[] = [];
    let sortColumn: string | null = null;

    function run(): { data: Row[] | null; error: { message: string } | null } {
      if (db.failOn === table) return { data: null, error: { message: 'database down' } };
      const rows = (db.tables[table] ??= []);
      const hit = rows.filter((row) => filters.every((match) => match(row)));
      if (operation === 'update') {
        hit.forEach((row) => Object.assign(row, changes));
        return { data: hit.map((row) => ({ ...row })), error: null };
      }
      const found = hit.map((row) => ({ ...row }));
      if (sortColumn) {
        const column = sortColumn;
        found.sort((a, b) => String(a[column]).localeCompare(String(b[column])));
      }
      return { data: found, error: null };
    }

    const builder: Record<string, unknown> = {
      select: () => builder,
      order: (column: string) => { sortColumn = column; return builder; },
      eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return builder; },
      update: (values: Row) => { operation = 'update'; changes = values; return builder; },
      maybeSingle: async () => {
        const result = run();
        return { data: result.data?.[0] ?? null, error: result.error };
      },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  }

  const users: Record<string, Row> = {
    'admin-token': { id: 'admin-1', email: 'admin@example.com' },
    'reporter-token': { id: 'reporter-1', email: 'reporter@example.com' },
  };

  return {
    getSupabaseClient: vi.fn(() => ({
      auth: {
        getUser: vi.fn(async (token: string) =>
          users[token]
            ? { data: { user: users[token] }, error: null }
            : { data: { user: null }, error: { message: 'Invalid token' } },
        ),
      },
      from: vi.fn((table: string) => query(table)),
    })),
  };
});

import { GET } from '../../app/api/accounts/route';
import { POST as suspend } from '../../app/api/accounts/suspend/route';

const SALEM_NEWS = 1;

function req(method: string, token: string | null, body?: unknown) {
  return new Request('http://localhost/api/accounts', {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// One system administrator, two residents and one organization, all Active.
function seed() {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.failOn = null;
  db.tables = {
    user_accounts: [
      { user_id: 'admin-1', email: 'admin@example.com', account_role: 'System administrator', account_status: 'Active' },
      { user_id: 'reporter-1', email: 'reporter@example.com', account_role: 'User', account_status: 'Active' },
      { user_id: 'editor-1', email: 'editor@example.com', account_role: 'User', account_status: 'Active' },
    ],
    organizations: [{ organization_id: SALEM_NEWS, name: 'Salem News', account_status: 'Active' }],
  };
}

function statusOf(table: 'user_accounts' | 'organizations', id: string | number) {
  const column = table === 'user_accounts' ? 'user_id' : 'organization_id';
  return db.tables[table].find((row) => row[column] === id)?.account_status;
}

describe('Account suspension (SRS-106.1)', () => {
  beforeEach(seed);

  // Acceptance criterion: an active user account exists; a system administrator suspends
  // it; the account's status is then Suspended.
  it('sets an active user account to Suspended', async () => {
    const response = await suspend(req('POST', 'admin-token', { kind: 'user', id: 'reporter-1' }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      account: { user_id: 'reporter-1', email: 'reporter@example.com', account_role: 'User', account_status: 'Suspended' },
    });
    expect(statusOf('user_accounts', 'reporter-1')).toBe('Suspended');
  });

  it('suspends only that account', async () => {
    await suspend(req('POST', 'admin-token', { kind: 'user', id: 'reporter-1' }));

    expect(statusOf('user_accounts', 'editor-1')).toBe('Active');
    expect(statusOf('organizations', SALEM_NEWS)).toBe('Active');
  });

  it('sets an active organization account to Suspended', async () => {
    const response = await suspend(req('POST', 'admin-token', { kind: 'organization', id: SALEM_NEWS }));

    expect(response.status).toBe(200);
    expect(statusOf('organizations', SALEM_NEWS)).toBe('Suspended');
  });

  it('lists every account with its status, and the list shows the suspension', async () => {
    await suspend(req('POST', 'admin-token', { kind: 'user', id: 'reporter-1' }));

    const response = await GET(req('GET', 'admin-token'));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.my_user_id).toBe('admin-1');
    expect(data.users.map((account: { email: string; account_status: string }) => [account.email, account.account_status])).toEqual([
      ['admin@example.com', 'Active'],
      ['editor@example.com', 'Active'],
      ['reporter@example.com', 'Suspended'],
    ]);
    expect(data.organizations).toEqual([{ organization_id: SALEM_NEWS, name: 'Salem News', account_status: 'Active' }]);
  });

  it('denies a user who is not a system administrator, and nothing changes', async () => {
    const response = await suspend(req('POST', 'reporter-token', { kind: 'user', id: 'editor-1' }));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Only a system administrator can manage accounts.' });
    expect(statusOf('user_accounts', 'editor-1')).toBe('Active');
    expect((await GET(req('GET', 'reporter-token'))).status).toBe(403);
  });

  it('does not let an administrator suspend their own account', async () => {
    const response = await suspend(req('POST', 'admin-token', { kind: 'user', id: 'admin-1' }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'You cannot suspend your own account.' });
    expect(statusOf('user_accounts', 'admin-1')).toBe('Active');
  });

  it('returns 404 for an account that is already suspended or does not exist', async () => {
    await suspend(req('POST', 'admin-token', { kind: 'user', id: 'reporter-1' }));

    expect((await suspend(req('POST', 'admin-token', { kind: 'user', id: 'reporter-1' }))).status).toBe(404);
    expect((await suspend(req('POST', 'admin-token', { kind: 'user', id: 'nobody' }))).status).toBe(404);
  });

  it('rejects an unknown account kind or a missing id', async () => {
    expect((await suspend(req('POST', 'admin-token', { kind: 'town', id: 1 }))).status).toBe(400);
    expect((await suspend(req('POST', 'admin-token', { kind: 'user' }))).status).toBe(400);
    expect((await suspend(req('POST', 'admin-token', { kind: 'organization', id: 'abc' }))).status).toBe(400);
  });

  it('returns 500 when the change cannot be saved', async () => {
    db.failOn = 'organizations';

    expect((await suspend(req('POST', 'admin-token', { kind: 'organization', id: SALEM_NEWS }))).status).toBe(500);
  });

  it('returns 401 without a token', async () => {
    expect((await suspend(req('POST', null, { kind: 'user', id: 'reporter-1' }))).status).toBe(401);
    expect((await GET(req('GET', null))).status).toBe(401);
  });
});
