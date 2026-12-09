// SRS-108.1, KJ, Shared follows setup
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

// A small in-memory database, so a save followed by a fresh load really round-trips.
// failOn makes every query on that table fail.
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, failOn: null as string | null }));

vi.mock('../../lib/supabase', () => {
  function query(table: string) {
    let operation: 'select' | 'upsert' | 'delete' = 'select';
    let payload: Row[] = [];
    const filters: ((row: Row) => boolean)[] = [];
    let sortColumn: string | null = null;
    const same = (a: Row, b: Row) => Object.keys(b).every((column) => a[column] === b[column]);

    function run() {
      if (db.failOn === table) return { data: null, error: { message: 'database down' } };
      const rows = (db.tables[table] ??= []);
      if (operation === 'upsert') {
        for (const row of payload) if (!rows.some((existing) => same(existing, row))) rows.push({ ...row });
        return { data: null, error: null };
      }
      if (operation === 'delete') {
        db.tables[table] = rows.filter((row) => !filters.every((match) => match(row)));
        return { data: null, error: null };
      }
      const found = rows.filter((row) => filters.every((match) => match(row))).map((row) => ({ ...row }));
      if (sortColumn) {
        const column = sortColumn;
        found.sort((a, b) => String(a[column]).localeCompare(String(b[column]), undefined, { numeric: true }));
      }
      return { data: found, error: null };
    }

    const builder: Record<string, unknown> = {
      select: () => builder,
      order: (column: string) => { sortColumn = column; return builder; },
      is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return builder; },
      eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return builder; },
      not: (column: string, _operator: string, list: string) => {
        const ids = list.slice(1, -1).split(',').map(Number);
        filters.push((row) => !ids.includes(row[column] as number));
        return builder;
      },
      upsert: (rows: Row | Row[]) => { operation = 'upsert'; payload = Array.isArray(rows) ? rows : [rows]; return builder; },
      delete: () => { operation = 'delete'; return builder; },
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
    'admin-token': { id: 'admin-1', email: 'kailunju@outlook.com' },
    'member-token': { id: 'reporter-1', email: 'reporter@example.com' },
    'other-admin-token': { id: 'other-admin-1', email: 'other@example.com' },
    'outsider-token': { id: 'outsider-1', email: 'outsider@example.com' },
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

import { GET, PUT } from '../../app/api/organization/shared-follows/route';

const SALEM_NEWS = 1;
const OTHER_ORGANIZATION = 2;
const [BEVERLY, PEABODY, SALEM] = [1, 2, 3];
const [HOUSING, PARKING] = [1, 2];

function req(method: string, token: string, body?: unknown) {
  return new Request('http://localhost/api/organization/shared-follows', {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// What is stored as an organization's shared follows.
function storedFollows(organizationId: number) {
  return {
    towns: db.tables.organization_followed_towns.filter((row) => row.organization_id === organizationId).map((row) => row.town_id),
    topics: db.tables.organization_followed_topics.filter((row) => row.organization_id === organizationId).map((row) => row.topic_id),
  };
}

// Salem News has no shared follows yet. Its Administrator holds the settings permission.
function seed() {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.failOn = null;
  db.tables = {
    organization_members: [
      { organization_id: SALEM_NEWS, user_id: 'admin-1', permission_level: 'Administrator' },
      { organization_id: SALEM_NEWS, user_id: 'reporter-1', permission_level: 'Member' },
      { organization_id: OTHER_ORGANIZATION, user_id: 'other-admin-1', permission_level: 'Administrator' },
    ],
    towns: [
      { town_id: BEVERLY, name: 'Beverly', removed_at: null },
      { town_id: PEABODY, name: 'Peabody', removed_at: null },
      { town_id: SALEM, name: 'Salem', removed_at: null },
    ],
    topics: [
      { topic_id: HOUSING, name: 'Housing', removed_at: null },
      { topic_id: PARKING, name: 'Transportation & Parking', removed_at: null },
    ],
    organization_followed_towns: [],
    organization_followed_topics: [],
  };
}

describe('Shared follows setup (SRS-108.1)', () => {
  beforeEach(seed);

  // Acceptance criterion: given a member has the settings permission, when that member
  // selects Salem and Housing as shared follows and saves, then Salem and Housing are
  // stored as the organization's shared follows.
  it('stores Salem and Housing as the organization\'s shared follows', async () => {
    const response = await PUT(req('PUT', 'admin-token', { town_ids: [SALEM], topic_ids: [HOUSING] }));

    expect(response.status).toBe(200);
    expect(storedFollows(SALEM_NEWS)).toEqual({ towns: [SALEM], topics: [HOUSING] });
    expect(db.tables.organization_followed_towns).toEqual([{ organization_id: SALEM_NEWS, town_id: SALEM }]);
    expect(db.tables.organization_followed_topics).toEqual([{ organization_id: SALEM_NEWS, topic_id: HOUSING }]);
  });

  it('shows Salem and Housing as shared when the organization page loads them again', async () => {
    await PUT(req('PUT', 'admin-token', { town_ids: [SALEM], topic_ids: [HOUSING] }));

    const data = await (await GET(req('GET', 'member-token'))).json();

    expect(data.towns.filter((town: { shared: boolean }) => town.shared).map((town: { name: string }) => town.name)).toEqual(['Salem']);
    expect(data.topics.filter((topic: { shared: boolean }) => topic.shared).map((topic: { name: string }) => topic.name)).toEqual(['Housing']);
  });

  it('replaces the earlier shared follows with the ones saved now', async () => {
    await PUT(req('PUT', 'admin-token', { town_ids: [BEVERLY, PEABODY], topic_ids: [PARKING] }));
    await PUT(req('PUT', 'admin-token', { town_ids: [SALEM], topic_ids: [HOUSING] }));

    expect(storedFollows(SALEM_NEWS)).toEqual({ towns: [SALEM], topics: [HOUSING] });
  });

  it('saving the same shared follows again stores each one once', async () => {
    await PUT(req('PUT', 'admin-token', { town_ids: [SALEM], topic_ids: [HOUSING] }));
    await PUT(req('PUT', 'admin-token', { town_ids: [SALEM, SALEM], topic_ids: [HOUSING] }));

    expect(storedFollows(SALEM_NEWS)).toEqual({ towns: [SALEM], topics: [HOUSING] });
  });

  it("stores them only for the administrator's own organization", async () => {
    await PUT(req('PUT', 'admin-token', { town_ids: [SALEM], topic_ids: [HOUSING] }));

    expect(storedFollows(OTHER_ORGANIZATION)).toEqual({ towns: [], topics: [] });
  });
});
