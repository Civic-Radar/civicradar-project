// SRS-105.3, KJ, Activity timestamp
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
import ActivityList from '../../app/(app)/activity/ActivityList';
import { formatActivityTime } from '../../lib/activity';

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

// Salem, Massachusetts: the times in the acceptance criterion are Eastern time.
const EASTERN = 'America/New_York';

// The dates and times shown on the activity history page, top to bottom.
function displayedTimes(activities: unknown[]) {
  const html = renderToStaticMarkup(createElement(ActivityList, { activities: activities as never, timeZone: EASTERN }));
  return [...html.matchAll(/<time[^>]*>([^<]*)<\/time>/g)].map((match) => match[1]);
}

describe('Activity timestamp (SRS-105.3)', () => {
  beforeEach(seed);

  // Acceptance criterion: given a sign-in occurred on 09/20/2026 at 8:15 AM, when the
  // activity history is displayed, then that record shows 09/20/2026 8:15 AM.
  it('shows 09/20/2026 8:15 AM for a sign-in at that time', async () => {
    // activityAt counts minutes from 09/20/2026 8:00 AM Eastern (12:00 UTC).
    db.tables.account_activity.push(activityAt('reporter-1', 'Sign-in', 15));

    const { body } = await historyOf('reporter-token');

    expect(displayedTimes(body.activities)).toEqual(['09/20/2026 8:15 AM']);
  });

  it('shows the date and time of every record', async () => {
    db.tables.account_activity.push(
      activityAt('reporter-1', 'Sign-in', 15),
      activityAt('reporter-1', 'Settings change', 4 * 60 + 30),
      activityAt('reporter-1', 'Permission change', 13 * 60 + 5),
    );

    const { body } = await historyOf('reporter-token');

    // Newest first: 9:05 PM, 12:30 PM, then 8:15 AM.
    expect(displayedTimes(body.activities)).toEqual(['09/20/2026 9:05 PM', '09/20/2026 12:30 PM', '09/20/2026 8:15 AM']);
  });

  it('keeps the exact time in the page for screen readers and copying', async () => {
    db.tables.account_activity.push(activityAt('reporter-1', 'Sign-in', 15));

    const { body } = await historyOf('reporter-token');
    const html = renderToStaticMarkup(createElement(ActivityList, { activities: body.activities, timeZone: EASTERN }));

    expect(html).toContain('<time dateTime="2026-09-20T12:15:00.000Z"');
  });

  it('formats dates with two-digit months and days and a 12-hour clock', () => {
    expect(formatActivityTime('2026-01-05T14:07:00Z', EASTERN)).toBe('01/05/2026 9:07 AM');
    expect(formatActivityTime('2026-12-08T17:00:00Z', EASTERN)).toBe('12/08/2026 12:00 PM');
    expect(formatActivityTime('2026-12-09T04:59:00Z', EASTERN)).toBe('12/08/2026 11:59 PM');
    expect(formatActivityTime('2026-12-09T05:00:00Z', EASTERN)).toBe('12/09/2026 12:00 AM');
  });

  it('shows the time in the viewer\'s own time zone', () => {
    expect(formatActivityTime('2026-09-20T12:15:00Z', 'America/Los_Angeles')).toBe('09/20/2026 5:15 AM');
    expect(formatActivityTime('2026-09-20T12:15:00Z', 'UTC')).toBe('09/20/2026 12:15 PM');
  });

  it('shows nothing for a time that cannot be read', () => {
    expect(formatActivityTime('not a time', EASTERN)).toBe('');
  });
});
