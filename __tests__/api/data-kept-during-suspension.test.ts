// SRS-106.4, KJ, Data kept during suspension
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

type Row = Record<string, unknown>;

// A small in-memory database shared by every route, so suspending, restoring and
// reading back really round-trip.
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]> }));

vi.mock('../../lib/supabase', () => {
  function query(table: string) {
    let operation: 'select' | 'update' = 'select';
    let changes: Row = {};
    const filters: ((row: Row) => boolean)[] = [];
    let sortColumn: string | null = null;

    function run() {
      const rows = (db.tables[table] ??= []);
      const hit = rows.filter((row) => filters.every((match) => match(row)));
      if (operation === 'update') {
        hit.forEach((row) => Object.assign(row, changes));
        return { data: hit.map((row) => ({ ...row })), error: null };
      }
      const found = hit.map((row) => ({ ...row }));
      if (sortColumn) {
        const column = sortColumn;
        found.sort((a, b) => String(a[column]).localeCompare(String(b[column]), undefined, { numeric: true }));
      }
      return { data: found, error: null };
    }

    const builder: Record<string, unknown> = {
      select: () => builder,
      order: (column: string) => { sortColumn = column; return builder; },
      eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return builder; },
      is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return builder; },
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

import { middleware } from '../../middleware';
import { statusChange } from '../../lib/accounts';
import { POST as suspend } from '../../app/api/accounts/suspend/route';
import { POST as restore } from '../../app/api/accounts/restore/route';
import { GET as followedTowns } from '../../app/api/followed-towns/route';
import { GET as followedTopics } from '../../app/api/followed-topics/route';

const SALEM_NEWS = 1;

function adminRequest(body: unknown) {
  return new Request('http://localhost/api/accounts', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer admin-token' },
    body: JSON.stringify(body),
  });
}

function reporterRequest(path: string) {
  return new Request(`http://localhost${path}`, { headers: { authorization: 'Bearer reporter-token' } });
}

// reporter@example.com follows two towns and three topics and is a member of Salem News.
function seed() {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.tables = {
    user_accounts: [
      { user_id: 'admin-1', email: 'admin@example.com', account_role: 'System administrator', account_status: 'Active' },
      { user_id: 'reporter-1', email: 'reporter@example.com', account_role: 'User', account_status: 'Active', username: 'reporter', biography: 'Covers Salem.' },
    ],
    organizations: [{ organization_id: SALEM_NEWS, name: 'Salem News', account_status: 'Active' }],
    organization_members: [{ organization_id: SALEM_NEWS, user_id: 'reporter-1', permission_level: 'Member' }],
    towns: [
      { town_id: 1, name: 'Beverly', removed_at: null },
      { town_id: 2, name: 'Peabody', removed_at: null },
      { town_id: 3, name: 'Salem', removed_at: null },
    ],
    topics: [
      { topic_id: 1, name: 'Budget', removed_at: null },
      { topic_id: 2, name: 'Housing', removed_at: null },
      { topic_id: 3, name: 'Schools', removed_at: null },
      { topic_id: 4, name: 'Transportation', removed_at: null },
    ],
    user_followed_towns: [
      { user_id: 'reporter-1', town_id: 2 },
      { user_id: 'reporter-1', town_id: 3 },
    ],
    user_followed_topics: [
      { user_id: 'reporter-1', topic_id: 1 },
      { user_id: 'reporter-1', topic_id: 2 },
      { user_id: 'reporter-1', topic_id: 3 },
    ],
  };
}

// Every table as it is now, with account_status left out, so two snapshots are equal
// exactly when nothing but a status changed.
function everythingButStatus() {
  return Object.fromEntries(
    Object.entries(db.tables).map(([table, rows]) => [
      table,
      rows.map(({ account_status: _status, ...rest }) => rest),
    ]),
  );
}

async function followedTownNames() {
  const data = await (await followedTowns(reporterRequest('/api/followed-towns'))).json();
  return data.towns.filter((town: { followed: boolean }) => town.followed).map((town: { name: string }) => town.name);
}

async function followedTopicNames() {
  const data = await (await followedTopics(reporterRequest('/api/followed-topics'))).json();
  return data.topics.filter((topic: { followed: boolean }) => topic.followed).map((topic: { name: string }) => topic.name);
}

describe('Data kept during suspension (SRS-106.4)', () => {
  beforeEach(seed);

  it('suspending and restoring write only the account status', () => {
    expect(statusChange('Suspended')).toEqual({ account_status: 'Suspended' });
    expect(statusChange('Active')).toEqual({ account_status: 'Active' });
  });

  // Acceptance criterion: an account that follows two towns and three topics is suspended
  // and then restored; it still follows the same two towns and three topics.
  it('an account keeps its two towns and three topics after suspension and restore', async () => {
    expect(await followedTownNames()).toEqual(['Peabody', 'Salem']);
    expect(await followedTopicNames()).toEqual(['Budget', 'Housing', 'Schools']);
    const before = everythingButStatus();

    expect((await suspend(adminRequest({ kind: 'user', id: 'reporter-1' }))).status).toBe(200);

    // While suspended the account cannot read its data, but none of it is gone.
    const blocked = await middleware(new NextRequest('http://localhost/api/followed-towns', { headers: { authorization: 'Bearer reporter-token' } }));
    expect(blocked.status).toBe(403);
    expect(everythingButStatus()).toEqual(before);

    expect((await restore(adminRequest({ kind: 'user', id: 'reporter-1' }))).status).toBe(200);

    const allowed = await middleware(new NextRequest('http://localhost/api/followed-towns', { headers: { authorization: 'Bearer reporter-token' } }));
    expect(allowed.headers.get('x-middleware-next')).toBe('1');
    expect(everythingButStatus()).toEqual(before);
    expect(await followedTownNames()).toEqual(['Peabody', 'Salem']);
    expect(await followedTopicNames()).toEqual(['Budget', 'Housing', 'Schools']);
  });

  it('keeps the profile, role and organization membership of a suspended user', async () => {
    await suspend(adminRequest({ kind: 'user', id: 'reporter-1' }));

    expect(db.tables.user_accounts.find((row) => row.user_id === 'reporter-1')).toEqual({
      user_id: 'reporter-1',
      email: 'reporter@example.com',
      account_role: 'User',
      account_status: 'Suspended',
      username: 'reporter',
      biography: 'Covers Salem.',
    });
    expect(db.tables.organization_members).toEqual([{ organization_id: SALEM_NEWS, user_id: 'reporter-1', permission_level: 'Member' }]);
  });

  it('keeps an organization and its members through suspension and restore', async () => {
    const before = everythingButStatus();

    await suspend(adminRequest({ kind: 'organization', id: SALEM_NEWS }));
    expect(everythingButStatus()).toEqual(before);
    await restore(adminRequest({ kind: 'organization', id: SALEM_NEWS }));

    expect(everythingButStatus()).toEqual(before);
    expect(db.tables.organizations).toEqual([{ organization_id: SALEM_NEWS, name: 'Salem News', account_status: 'Active' }]);
  });
});
