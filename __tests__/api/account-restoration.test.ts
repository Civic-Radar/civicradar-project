// SRS-106.3, KJ, Account restoration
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
import { POST as restore } from '../../app/api/accounts/restore/route';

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

// Suspends reporter@example.com and Salem News, the way SRS-106.1 does.
async function suspendBoth() {
  await suspend(req('POST', 'admin-token', { kind: 'user', id: 'reporter-1' }));
  await suspend(req('POST', 'admin-token', { kind: 'organization', id: SALEM_NEWS }));
}

describe('Account restoration (SRS-106.3)', () => {
  beforeEach(async () => {
    seed();
    await suspendBoth();
  });

  // Acceptance criterion: a suspended account exists; a system administrator restores it;
  // the account's status is then Active.
  it('sets a suspended user account back to Active', async () => {
    const response = await restore(req('POST', 'admin-token', { kind: 'user', id: 'reporter-1' }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      account: { user_id: 'reporter-1', email: 'reporter@example.com', account_role: 'User', account_status: 'Active' },
    });
    expect(statusOf('user_accounts', 'reporter-1')).toBe('Active');
  });

  it('sets a suspended organization account back to Active', async () => {
    const response = await restore(req('POST', 'admin-token', { kind: 'organization', id: SALEM_NEWS }));

    expect(response.status).toBe(200);
    expect(statusOf('organizations', SALEM_NEWS)).toBe('Active');
  });

  it('restores only that account', async () => {
    await restore(req('POST', 'admin-token', { kind: 'user', id: 'reporter-1' }));

    expect(statusOf('organizations', SALEM_NEWS)).toBe('Suspended');
    expect(statusOf('user_accounts', 'editor-1')).toBe('Active');
  });

  it('the account list shows the restored status', async () => {
    await restore(req('POST', 'admin-token', { kind: 'user', id: 'reporter-1' }));

    const data = await (await GET(req('GET', 'admin-token'))).json();

    expect(data.users.find((account: { email: string }) => account.email === 'reporter@example.com').account_status).toBe('Active');
    expect(data.organizations[0].account_status).toBe('Suspended');
  });

  it('a restored account can be suspended again', async () => {
    await restore(req('POST', 'admin-token', { kind: 'user', id: 'reporter-1' }));

    expect((await suspend(req('POST', 'admin-token', { kind: 'user', id: 'reporter-1' }))).status).toBe(200);
    expect(statusOf('user_accounts', 'reporter-1')).toBe('Suspended');
  });

  it('denies a user who is not a system administrator, and nothing changes', async () => {
    const response = await restore(req('POST', 'reporter-token', { kind: 'user', id: 'reporter-1' }));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Only a system administrator can manage accounts.' });
    expect(statusOf('user_accounts', 'reporter-1')).toBe('Suspended');
  });

  it('returns 404 for an account that is already active or does not exist', async () => {
    const active = await restore(req('POST', 'admin-token', { kind: 'user', id: 'editor-1' }));

    expect(active.status).toBe(404);
    expect(await active.json()).toEqual({ error: 'No suspended account has that id.' });
    expect((await restore(req('POST', 'admin-token', { kind: 'user', id: 'nobody' }))).status).toBe(404);
  });

  it('rejects an unknown account kind or a missing id', async () => {
    expect((await restore(req('POST', 'admin-token', { kind: 'town', id: 1 }))).status).toBe(400);
    expect((await restore(req('POST', 'admin-token', { kind: 'organization' }))).status).toBe(400);
  });

  it('returns 500 when the change cannot be saved, and 401 without a token', async () => {
    db.failOn = 'organizations';
    const failed = await restore(req('POST', 'admin-token', { kind: 'organization', id: SALEM_NEWS }));
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: 'The account could not be changed. Please try again.' });

    db.failOn = null;
    expect((await restore(req('POST', null, { kind: 'user', id: 'reporter-1' }))).status).toBe(401);
  });
});
