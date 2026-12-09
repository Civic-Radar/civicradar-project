// SRS-108.4, KJ, Shared follows on removal
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

// A small in-memory database shared by every route, so a sign-in or a saved change and a
// fresh load of the activity history really round-trip. failOn makes every query on that
// table fail.
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, failOn: null as string | null, nextId: 1 }));

vi.mock('../../lib/supabase', () => {
  function query(table: string) {
    let operation: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
    let payload: Row[] = [];
    let changes: Row = {};
    const filters: ((row: Row) => boolean)[] = [];
    const sorts: { column: string; ascending: boolean }[] = [];
    let max: number | null = null;
    const same = (a: Row, b: Row) => Object.keys(b).every((column) => a[column] === b[column]);

    function run() {
      if (db.failOn === table) return { data: null, error: { message: 'database down' } };
      const rows = (db.tables[table] ??= []);
      if (operation === 'insert') {
        for (const row of payload) {
          rows.push({
            ...(table === 'account_activity' ? { activity_id: db.nextId++, occurred_at: new Date().toISOString() } : {}),
            ...row,
          });
        }
        return { data: null, error: null };
      }
      if (operation === 'upsert') {
        for (const row of payload) if (!rows.some((existing) => same(existing, row))) rows.push({ ...row });
        return { data: null, error: null };
      }
      const hit = rows.filter((row) => filters.every((match) => match(row)));
      if (operation === 'update') {
        hit.forEach((row) => Object.assign(row, changes));
        return { data: hit.map((row) => ({ ...row })), error: null };
      }
      if (operation === 'delete') {
        db.tables[table] = rows.filter((row) => !hit.includes(row));
        return { data: null, error: null };
      }
      let found = hit.map((row) => ({ ...row }));
      for (const { column, ascending } of [...sorts].reverse()) {
        found.sort((a, b) => {
          const order = String(a[column]).localeCompare(String(b[column]), undefined, { numeric: true });
          return ascending ? order : -order;
        });
      }
      if (max !== null) found = found.slice(0, max);
      return { data: found, error: null };
    }

    const builder: Record<string, unknown> = {
      select: () => builder,
      insert: (rows: Row | Row[]) => { operation = 'insert'; payload = Array.isArray(rows) ? rows : [rows]; return builder; },
      upsert: (rows: Row | Row[]) => { operation = 'upsert'; payload = Array.isArray(rows) ? rows : [rows]; return builder; },
      update: (values: Row) => { operation = 'update'; changes = values; return builder; },
      delete: () => { operation = 'delete'; return builder; },
      eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return builder; },
      is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return builder; },
      not: (column: string, _operator: string, list: string) => {
        const ids = list.slice(1, -1).split(',').map(Number);
        filters.push((row) => !ids.includes(row[column] as number));
        return builder;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        sorts.push({ column, ascending: options?.ascending ?? true });
        return builder;
      },
      limit: (count: number) => { max = count; return builder; },
      maybeSingle: async () => {
        const result = run();
        return { data: Array.isArray(result.data) ? result.data[0] ?? null : result.data, error: result.error };
      },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  }

  const users: Record<string, Row> = {
    'admin-token': { id: 'admin-1', email: 'kailunju@outlook.com' },
    'reporter-token': { id: 'reporter-1', email: 'reporter@example.com' },
    'editor-token': { id: 'editor-1', email: 'editor@example.com' },
  };
  const passwords: Record<string, string> = {
    'kailunju@outlook.com': 'admin-token',
    'reporter@example.com': 'reporter-token',
    'editor@example.com': 'editor-token',
  };

  return {
    getSupabaseClient: vi.fn(() => ({
      auth: {
        getUser: vi.fn(async (token: string) =>
          users[token]
            ? { data: { user: users[token] }, error: null }
            : { data: { user: null }, error: { message: 'Invalid token' } },
        ),
        signInWithPassword: vi.fn(async ({ email }: { email: string }) => {
          const token = passwords[email];
          if (!token) return { data: null, error: { message: 'Invalid login credentials', code: 'invalid_credentials' } };
          return { data: { user: users[token], session: { access_token: token } }, error: null };
        }),
      },
      from: vi.fn((table: string) => query(table)),
      // Same outcome as public.replace_followed_towns: the user's own follows become exactly the list.
      rpc: vi.fn(async (name: string, args: { p_user_id: string; p_town_ids: number[] }) => {
        if (name !== 'replace_followed_towns') return { data: null, error: { message: `no rpc ${name}` } };
        db.tables.user_followed_towns = [
          ...(db.tables.user_followed_towns ?? []).filter((row) => row.user_id !== args.p_user_id),
          ...args.p_town_ids.map((town_id) => ({ user_id: args.p_user_id, town_id })),
        ];
        return { data: null, error: null };
      }),
    })),
  };
});

import { GET as getTopics } from '../../app/api/followed-topics/route';
import { GET as getTowns } from '../../app/api/followed-towns/route';
import { DELETE as removeMember } from '../../app/api/organization/members/[userId]/route';
import { GET as getSharedSettings } from '../../app/api/organization/shared-follows/route';

const SALEM_NEWS = 1;
const [SALEM, PEABODY] = [1, 2];
const [HOUSING, PARKING] = [1, 2];

type Choice = { name: string; followed: boolean; shared: boolean };

function req(path: string, method: string, token: string) {
  return new Request(`http://localhost${path}`, { method, headers: { authorization: `Bearer ${token}` } });
}

async function followed(token: string) {
  const towns: Choice[] = (await (await getTowns(req('/api/followed-towns', 'GET', token))).json()).towns;
  const topics: Choice[] = (await (await getTopics(req('/api/followed-topics', 'GET', token))).json()).topics;
  const names = (choices: Choice[]) => choices.filter((choice) => choice.followed).map((choice) => choice.name);
  const shared = (choices: Choice[]) => choices.filter((choice) => choice.shared).map((choice) => choice.name);
  return { towns: names(towns), topics: names(topics), shared: [...shared(towns), ...shared(topics)] };
}

function remove(userId: string) {
  return removeMember(req(`/api/organization/members/${userId}`, 'DELETE', 'admin-token'), { params: { userId } });
}

// Salem News shares Salem and Housing with its members. reporter@example.com also
// follows Parking personally; editor@example.com follows nothing personally.
function seed() {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.tables = {
    user_accounts: [
      { user_id: 'admin-1', email: 'kailunju@outlook.com' },
      { user_id: 'reporter-1', email: 'reporter@example.com' },
      { user_id: 'editor-1', email: 'editor@example.com' },
    ],
    organization_members: [
      { organization_id: SALEM_NEWS, user_id: 'admin-1', permission_level: 'Administrator', user_accounts: { email: 'kailunju@outlook.com' } },
      { organization_id: SALEM_NEWS, user_id: 'reporter-1', permission_level: 'Member', user_accounts: { email: 'reporter@example.com' } },
      { organization_id: SALEM_NEWS, user_id: 'editor-1', permission_level: 'Member', user_accounts: { email: 'editor@example.com' } },
    ],
    organization_followed_towns: [{ organization_id: SALEM_NEWS, town_id: SALEM }],
    organization_followed_topics: [{ organization_id: SALEM_NEWS, topic_id: HOUSING }],
    towns: [
      { town_id: SALEM, name: 'Salem', removed_at: null },
      { town_id: PEABODY, name: 'Peabody', removed_at: null },
    ],
    topics: [
      { topic_id: HOUSING, name: 'Housing', description: null, removed_at: null },
      { topic_id: PARKING, name: 'Parking', description: null, removed_at: null },
    ],
    user_followed_towns: [],
    user_followed_topics: [{ user_id: 'reporter-1', topic_id: PARKING }],
    account_activity: [],
  };
}

describe('Shared follows on removal (SRS-108.4)', () => {
  beforeEach(seed);

  // Acceptance criterion: given the organization shares Salem and the member personally
  // follows Parking, when the member is removed from the organization, then the member no
  // longer follows Salem through the organization and still follows Parking.
  it('stops following Salem through the organization and still follows Parking', async () => {
    expect(await followed('reporter-token')).toEqual({ towns: ['Salem'], topics: ['Housing', 'Parking'], shared: ['Salem', 'Housing'] });

    expect((await remove('reporter-1')).status).toBe(200);

    expect(await followed('reporter-token')).toEqual({ towns: [], topics: ['Parking'], shared: [] });
  });

  it("keeps the member's own follows exactly as they were", async () => {
    db.tables.user_followed_towns.push({ user_id: 'reporter-1', town_id: PEABODY });

    await remove('reporter-1');

    expect(db.tables.user_followed_topics).toEqual([{ user_id: 'reporter-1', topic_id: PARKING }]);
    expect(db.tables.user_followed_towns).toEqual([{ user_id: 'reporter-1', town_id: PEABODY }]);
    expect((await followed('reporter-token')).towns).toEqual(['Peabody']);
  });

  it('keeps a shared town the member also followed personally', async () => {
    db.tables.user_followed_towns.push({ user_id: 'reporter-1', town_id: SALEM });

    await remove('reporter-1');

    expect(await followed('reporter-token')).toEqual({ towns: ['Salem'], topics: ['Parking'], shared: [] });
  });

  it('still applies the shared follows to the members who stay', async () => {
    await remove('reporter-1');

    expect(await followed('editor-token')).toEqual({ towns: ['Salem'], topics: ['Housing'], shared: ['Salem', 'Housing'] });
  });

  it("leaves the organization's shared settings unchanged", async () => {
    await remove('reporter-1');

    const settings = await (await getSharedSettings(req('/api/organization/shared-follows', 'GET', 'admin-token'))).json();
    expect(settings.towns.filter((town: Choice) => town.shared).map((town: Choice) => town.name)).toEqual(['Salem']);
    expect(settings.topics.filter((topic: Choice) => topic.shared).map((topic: Choice) => topic.name)).toEqual(['Housing']);
  });
});
