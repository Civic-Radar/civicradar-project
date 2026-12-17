// SRS-105.2, KJ, Activity type label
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
import { PATCH as assignPermission } from '../../app/api/organization/members/[userId]/route';
import ActivityList from '../../app/(app)/activity/ActivityList';
import ActivityLabel from '../../app/(app)/activity/ActivityLabel';
import { badgeClasses } from '../../app/components/ui/Badge';
import type { ActivityRecord, ActivityType } from '../../lib/activity';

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

// Each kind of activity is shown as a label in its own color.
const LABEL_CLASSES: Record<ActivityType, string> = {
  'Sign-in': badgeClasses('info'),
  'Settings change': badgeClasses('success'),
  'Permission change': badgeClasses('warning'),
};

// The labels shown on the activity history page, top to bottom.
function displayedLabels(activities: ActivityRecord[]) {
  const html = renderToStaticMarkup(createElement(ActivityList, { activities }));
  return [...html.matchAll(/<span class="([^"]*)">(Sign-in|Settings change|Permission change)<\/span>/g)]
    .filter((match) => match[1] === LABEL_CLASSES[match[2] as ActivityType])
    .map((match) => match[2]);
}

describe('Activity type label (SRS-105.2)', () => {
  beforeEach(seed);

  // Acceptance criterion: given the history contains a sign-in, a settings change, and a
  // permission change, when the activity history is displayed, then the records are
  // labeled Sign-in, Settings change, and Permission change.
  it('labels a sign-in, a settings change, and a permission change', async () => {
    db.tables.account_activity.push(
      activityAt('reporter-1', 'Sign-in', 0),
      activityAt('reporter-1', 'Settings change', 5),
      activityAt('reporter-1', 'Permission change', 10),
    );

    const { body } = await historyOf('reporter-token');

    // Newest first.
    expect(displayedLabels(body.activities)).toEqual(['Permission change', 'Settings change', 'Sign-in']);
  });

  it('labels the records the app adds when the account signs in, saves its topics, and has its permission changed', async () => {
    await login(req('/api/auth/login', 'POST', null, { email: 'reporter@example.com', password: 'secret' }));
    await saveTopics(req('/api/followed-topics', 'PUT', 'reporter-token', { topic_ids: [1] }));
    await assignPermission(
      req('/api/organization/members/reporter-1', 'PATCH', 'admin-token', { permission_level: 'Administrator' }),
      { params: { userId: 'reporter-1' } },
    );

    const { body } = await historyOf('reporter-token');

    expect([...displayedLabels(body.activities)].sort()).toEqual(['Permission change', 'Settings change', 'Sign-in']);
  });

  it('gives each kind of activity its own label color', () => {
    const tones = (['Sign-in', 'Settings change', 'Permission change'] as ActivityType[]).map((type) =>
      renderToStaticMarkup(createElement(ActivityLabel, { type })).match(/class="([^"]*)"/)?.[1],
    );

    expect(new Set(tones).size).toBe(3);
  });
});
