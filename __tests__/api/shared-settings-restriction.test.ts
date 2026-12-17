// SRS-103.4, KJ, Shared settings restriction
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
const [BEVERLY, PEABODY, SALEM, OLD_TOWN] = [1, 2, 3, 4];
const [HOUSING, PARKING, SCHOOL_BUDGET] = [1, 2, 3];

function req(method: string, token: string | null, body?: unknown) {
  return new Request('http://localhost/api/organization/shared-follows', {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function sharedRows(organizationId: number) {
  return {
    towns: db.tables.organization_followed_towns
      .filter((row) => row.organization_id === organizationId)
      .map((row) => row.town_id)
      .sort(),
    topics: db.tables.organization_followed_topics
      .filter((row) => row.organization_id === organizationId)
      .map((row) => row.topic_id)
      .sort(),
  };
}

function sharedNames(data: { towns: { name: string; shared: boolean }[]; topics: { name: string; shared: boolean }[] }) {
  return {
    towns: data.towns.filter((town) => town.shared).map((town) => town.name),
    topics: data.topics.filter((topic) => topic.shared).map((topic) => topic.name),
  };
}

// Salem News shares Salem and Housing. Its Administrator holds the settings permission;
// reporter@example.com is a Member and does not.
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
      { town_id: OLD_TOWN, name: 'Old Town', removed_at: '2026-11-01T00:00:00Z' },
    ],
    topics: [
      { topic_id: HOUSING, name: 'Housing', removed_at: null },
      { topic_id: PARKING, name: 'Transportation & Parking', removed_at: null },
      { topic_id: SCHOOL_BUDGET, name: 'School Budget', removed_at: null },
    ],
    organization_followed_towns: [
      { organization_id: SALEM_NEWS, town_id: SALEM },
      { organization_id: OTHER_ORGANIZATION, town_id: BEVERLY },
    ],
    organization_followed_topics: [{ organization_id: SALEM_NEWS, topic_id: HOUSING }],
  };
}

describe('Shared settings restriction (SRS-103.4)', () => {
  beforeEach(seed);

  // Acceptance criterion: a member does not have the settings permission; when that member
  // attempts to change a shared organization setting, the system denies the action and
  // the setting is unchanged.
  it('denies a member without the settings permission, and the shared settings are unchanged', async () => {
    const response = await PUT(req('PUT', 'member-token', { town_ids: [PEABODY], topic_ids: [PARKING, SCHOOL_BUDGET] }));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Only an organization administrator can change shared settings.' });
    expect(sharedRows(SALEM_NEWS)).toEqual({ towns: [SALEM], topics: [HOUSING] });
  });

  it('denies a member who tries to clear the shared settings', async () => {
    const response = await PUT(req('PUT', 'member-token', { town_ids: [], topic_ids: [] }));

    expect(response.status).toBe(403);
    expect(sharedRows(SALEM_NEWS)).toEqual({ towns: [SALEM], topics: [HOUSING] });
  });

  it('shows the member the shared settings as they still are after the denied request', async () => {
    await PUT(req('PUT', 'member-token', { town_ids: [PEABODY], topic_ids: [PARKING] }));

    const response = await GET(req('GET', 'member-token'));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.my_permission_level).toBe('Member');
    expect(sharedNames(data)).toEqual({ towns: ['Salem'], topics: ['Housing'] });
  });

  it('lets a member with the settings permission change the shared settings', async () => {
    const response = await PUT(req('PUT', 'admin-token', { town_ids: [PEABODY, SALEM], topic_ids: [PARKING] }));

    expect(response.status).toBe(200);
    expect(sharedNames(await response.json())).toEqual({ towns: ['Peabody', 'Salem'], topics: ['Transportation & Parking'] });
    expect(sharedRows(SALEM_NEWS)).toEqual({ towns: [PEABODY, SALEM], topics: [PARKING] });
  });

  it("changes only the administrator's own organization", async () => {
    await PUT(req('PUT', 'admin-token', { town_ids: [], topic_ids: [] }));

    expect(sharedRows(SALEM_NEWS)).toEqual({ towns: [], topics: [] });
    expect(sharedRows(OTHER_ORGANIZATION)).toEqual({ towns: [BEVERLY], topics: [] });
  });

  it('lists only towns and topics still in the catalog', async () => {
    const data = await (await GET(req('GET', 'admin-token'))).json();

    expect(data.towns.map((town: { name: string }) => town.name)).toEqual(['Beverly', 'Peabody', 'Salem']);
    expect(data.topics.map((topic: { name: string }) => topic.name)).toEqual(['Housing', 'Transportation & Parking', 'School Budget']);
  });

  it('rejects a removed or unknown town or topic, and nothing changes', async () => {
    const removed = await PUT(req('PUT', 'admin-token', { town_ids: [OLD_TOWN], topic_ids: [] }));
    const unknown = await PUT(req('PUT', 'admin-token', { town_ids: [SALEM], topic_ids: [99] }));

    expect(removed.status).toBe(400);
    expect(await removed.json()).toEqual({ error: 'One or more selected towns or topics are not available.' });
    expect(unknown.status).toBe(400);
    expect(sharedRows(SALEM_NEWS)).toEqual({ towns: [SALEM], topics: [HOUSING] });
  });

  it('rejects a request without both lists', async () => {
    expect((await PUT(req('PUT', 'admin-token', { town_ids: [SALEM] }))).status).toBe(400);
    expect((await PUT(req('PUT', 'admin-token', { town_ids: 'Salem', topic_ids: [] }))).status).toBe(400);
    expect(sharedRows(SALEM_NEWS)).toEqual({ towns: [SALEM], topics: [HOUSING] });
  });

  it('denies a user who belongs to no organization', async () => {
    const response = await PUT(req('PUT', 'outsider-token', { town_ids: [SALEM], topic_ids: [] }));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'You are not a member of an organization.' });
    expect((await GET(req('GET', 'outsider-token'))).status).toBe(404);
  });

  it('returns 500 when the permission or the settings cannot be read, and 401 without a token', async () => {
    db.failOn = 'organization_members';
    expect((await PUT(req('PUT', 'admin-token', { town_ids: [], topic_ids: [] }))).status).toBe(500);

    db.failOn = 'organization_followed_topics';
    expect((await GET(req('GET', 'admin-token'))).status).toBe(500);

    db.failOn = null;
    expect((await PUT(req('PUT', null, { town_ids: [], topic_ids: [] }))).status).toBe(401);
    expect(sharedRows(SALEM_NEWS)).toEqual({ towns: [SALEM], topics: [HOUSING] });
  });
});
