// SRS-105.1, KJ, Activity history display
import { createRequire } from 'node:module';
import { createElement, type ReactElement } from 'react';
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
    })),
  };
});

import { GET } from '../../app/api/activity/route';
import { POST as login } from '../../app/api/auth/login/route';
import { PUT as saveTopics } from '../../app/api/followed-topics/route';
import { PUT as saveSharedSettings } from '../../app/api/organization/shared-follows/route';
import { PATCH as assignPermission } from '../../app/api/organization/members/[userId]/route';
import ActivityList from '../../app/(app)/activity/ActivityList';

// react-dom ships no type declarations in this project, so its renderer is typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: ReactElement) => string;
};

const SALEM_NEWS = 1;

function req(path: string, method: string, token: string | null, body?: unknown) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// One activity record for the account, the given number of minutes after 09/20/2026 8:00 AM Eastern.
function activityAt(userId: string, activityType: string, minutes: number) {
  return {
    activity_id: db.nextId++,
    user_id: userId,
    activity_type: activityType,
    occurred_at: new Date(Date.UTC(2026, 8, 20, 12, minutes)).toISOString(),
  };
}

// The demo organization Salem News: an Administrator and two Members, all active.
function seed() {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.failOn = null;
  db.nextId = 1;
  db.tables = {
    user_accounts: [
      { user_id: 'admin-1', email: 'kailunju@outlook.com', account_status: 'Active' },
      { user_id: 'reporter-1', email: 'reporter@example.com', account_status: 'Active' },
      { user_id: 'editor-1', email: 'editor@example.com', account_status: 'Active' },
    ],
    organizations: [{ organization_id: SALEM_NEWS, name: 'Salem News', account_status: 'Active' }],
    organization_members: [
      { organization_id: SALEM_NEWS, user_id: 'admin-1', permission_level: 'Administrator', user_accounts: { email: 'kailunju@outlook.com' } },
      { organization_id: SALEM_NEWS, user_id: 'reporter-1', permission_level: 'Member', user_accounts: { email: 'reporter@example.com' } },
      { organization_id: SALEM_NEWS, user_id: 'editor-1', permission_level: 'Member', user_accounts: { email: 'editor@example.com' } },
    ],
    towns: [{ town_id: 1, name: 'Salem', removed_at: null }],
    topics: [{ topic_id: 1, name: 'Housing', description: null, removed_at: null }],
    user_followed_topics: [],
    organization_followed_towns: [],
    organization_followed_topics: [],
    account_activity: [],
  };
}

async function historyOf(token: string) {
  const response = await GET(req('/api/activity', 'GET', token));
  return { status: response.status, body: await response.json() };
}

describe('Activity history display (SRS-105.1)', () => {
  beforeEach(seed);

  // Acceptance criterion: given the account has 60 activity records, when the account owner
  // opens the activity history page, then the 50 most recent records are displayed.
  it('displays the 50 most recent of 60 activity records', async () => {
    for (let minute = 0; minute < 60; minute++) {
      db.tables.account_activity.push(activityAt('reporter-1', 'Sign-in', minute));
    }

    const { status, body } = await historyOf('reporter-token');

    expect(status).toBe(200);
    expect(body.activities).toHaveLength(50);
    // Newest first: minutes 59 down to 10; the 10 oldest are not shown.
    expect(body.activities[0].occurred_at).toBe(new Date(Date.UTC(2026, 8, 20, 12, 59)).toISOString());
    expect(body.activities[49].occurred_at).toBe(new Date(Date.UTC(2026, 8, 20, 12, 10)).toISOString());

    const html = renderToStaticMarkup(createElement(ActivityList, { activities: body.activities }));
    expect(html.match(/<li/g)).toHaveLength(50);
  });

  it('displays every record when the account has fewer than 50', async () => {
    db.tables.account_activity.push(activityAt('reporter-1', 'Sign-in', 0), activityAt('reporter-1', 'Settings change', 5));

    const { body } = await historyOf('reporter-token');

    expect(body.activities.map((activity: { activity_type: string }) => activity.activity_type)).toEqual(['Settings change', 'Sign-in']);
  });

  it("shows only the account owner's own records", async () => {
    db.tables.account_activity.push(activityAt('reporter-1', 'Sign-in', 0), activityAt('editor-1', 'Sign-in', 1));

    const { body } = await historyOf('reporter-token');

    expect(body.activities).toHaveLength(1);
    expect(body.activities[0].occurred_at).toBe(new Date(Date.UTC(2026, 8, 20, 12, 0)).toISOString());
  });

  it('adds a sign-in to the history when the account signs in', async () => {
    const response = await login(req('/api/auth/login', 'POST', null, { email: 'reporter@example.com', password: 'secret' }));

    expect(response.status).toBe(200);
    const { body } = await historyOf('reporter-token');
    expect(body.activities.map((activity: { activity_type: string }) => activity.activity_type)).toEqual(['Sign-in']);
  });

  it('adds a settings change when the account saves its followed topics', async () => {
    expect((await saveTopics(req('/api/followed-topics', 'PUT', 'reporter-token', { topic_ids: [1] }))).status).toBe(200);

    const { body } = await historyOf('reporter-token');
    expect(body.activities.map((activity: { activity_type: string }) => activity.activity_type)).toEqual(['Settings change']);
  });

  it("adds a settings change when an administrator saves the organization's shared settings, and none when denied", async () => {
    await saveSharedSettings(req('/api/organization/shared-follows', 'PUT', 'admin-token', { town_ids: [1], topic_ids: [1] }));
    await saveSharedSettings(req('/api/organization/shared-follows', 'PUT', 'reporter-token', { town_ids: [], topic_ids: [] }));

    expect((await historyOf('admin-token')).body.activities.map((activity: { activity_type: string }) => activity.activity_type)).toEqual(['Settings change']);
    expect((await historyOf('reporter-token')).body.activities).toEqual([]);
  });

  it('adds a permission change to the history of the member whose permission level changed', async () => {
    const response = await assignPermission(
      req('/api/organization/members/reporter-1', 'PATCH', 'admin-token', { permission_level: 'Administrator' }),
      { params: { userId: 'reporter-1' } },
    );

    expect(response.status).toBe(200);
    expect((await historyOf('reporter-token')).body.activities.map((activity: { activity_type: string }) => activity.activity_type)).toEqual(['Permission change']);
    expect((await historyOf('editor-token')).body.activities).toEqual([]);
  });

  it('adds no permission change when the level stays the same', async () => {
    await assignPermission(
      req('/api/organization/members/reporter-1', 'PATCH', 'admin-token', { permission_level: 'Member' }),
      { params: { userId: 'reporter-1' } },
    );

    expect((await historyOf('reporter-token')).body.activities).toEqual([]);
  });

  it('still signs the account in when the sign-in cannot be recorded', async () => {
    db.failOn = 'account_activity';

    const response = await login(req('/api/auth/login', 'POST', null, { email: 'reporter@example.com', password: 'secret' }));

    expect(response.status).toBe(200);
  });

  it('returns 500 when the history cannot be read, and 401 without a token', async () => {
    db.failOn = 'account_activity';
    expect((await historyOf('reporter-token')).status).toBe(500);

    db.failOn = null;
    expect((await GET(req('/api/activity', 'GET', null))).status).toBe(401);
  });
});
