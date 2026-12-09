// SRS-108.3, KJ, Shared follows display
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

import { GET as getTopics, PUT as saveTopics } from '../../app/api/followed-topics/route';
import { GET as getTowns, PUT as saveTowns } from '../../app/api/followed-towns/route';
import TopicOption from '../../app/(app)/preferences/TopicOption';
import TownOption from '../../app/(app)/preferences/TownOption';
import { getMissingSelection } from '../../lib/setupMessage';

// react-dom ships no type declarations in this project, so its renderer is typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: ReactElement) => string;
};

const SALEM_NEWS = 1;
const [SALEM, PEABODY] = [1, 2];
const [HOUSING, PARKING, BUDGET] = [1, 2, 3];

type Choice = { name: string; followed: boolean; shared: boolean };

function req(path: string, method: string, token: string, body?: unknown) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function topicsFor(token: string): Promise<Choice[]> {
  return (await (await getTopics(req('/api/followed-topics', 'GET', token))).json()).topics;
}

async function townsFor(token: string): Promise<Choice[]> {
  return (await (await getTowns(req('/api/followed-towns', 'GET', token))).json()).towns;
}

// The checkbox of a rendered option.
const checkbox = (html: string) => html.match(/<input type="checkbox"[^>]*>/)![0];

const byName = (choices: Choice[], name: string) => choices.find((choice) => choice.name === name)!;
const personalTopics = (userId: string) =>
  db.tables.user_followed_topics.filter((row) => row.user_id === userId).map((row) => row.topic_id).sort();
const personalTowns = (userId: string) =>
  db.tables.user_followed_towns.filter((row) => row.user_id === userId).map((row) => row.town_id).sort();

// Salem News shares Salem and Housing. reporter@example.com is a Member who follows
// nothing personally; editor@example.com is in no organization.
function seed() {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.tables = {
    user_accounts: [
      { user_id: 'reporter-1', email: 'reporter@example.com' },
      { user_id: 'editor-1', email: 'editor@example.com' },
    ],
    organization_members: [{ organization_id: SALEM_NEWS, user_id: 'reporter-1', permission_level: 'Member' }],
    organization_followed_towns: [{ organization_id: SALEM_NEWS, town_id: SALEM }],
    organization_followed_topics: [{ organization_id: SALEM_NEWS, topic_id: HOUSING }],
    towns: [
      { town_id: SALEM, name: 'Salem', removed_at: null },
      { town_id: PEABODY, name: 'Peabody', removed_at: null },
    ],
    topics: [
      { topic_id: HOUSING, name: 'Housing', description: null, removed_at: null },
      { topic_id: PARKING, name: 'Parking', description: null, removed_at: null },
      { topic_id: BUDGET, name: 'Budget', description: null, removed_at: null },
    ],
    user_followed_topics: [],
    user_followed_towns: [],
    account_activity: [],
  };
}

describe('Shared follows display (SRS-108.3)', () => {
  beforeEach(seed);

  // Acceptance criterion: given the organization shares Housing, when a member opens the
  // topic selection section, then Housing is marked "Shared by your organization" and
  // cannot be deselected.
  it('marks Housing "Shared by your organization" and it cannot be deselected', async () => {
    const housing = byName(await topicsFor('reporter-token'), 'Housing');
    expect(housing).toMatchObject({ followed: true, shared: true });

    const html = renderToStaticMarkup(createElement(TopicOption, { topic: { topic_id: HOUSING, ...housing }, onToggle: () => {} }));
    expect(html).toContain('Shared by your organization');
    expect(checkbox(html)).toContain('checked=""');
    expect(checkbox(html)).toContain('disabled=""');
  });

  it('leaves the topics that are not shared as the member chose them', async () => {
    const topics = await topicsFor('reporter-token');

    expect(byName(topics, 'Parking')).toMatchObject({ followed: false, shared: false });
    const html = renderToStaticMarkup(createElement(TopicOption, { topic: { topic_id: PARKING, ...byName(topics, 'Parking') }, onToggle: () => {} }));
    expect(html).not.toContain('Shared by your organization');
    expect(html).not.toContain('disabled');
  });

  it('marks the shared town on the town selection section the same way', async () => {
    const towns = await townsFor('reporter-token');

    expect(byName(towns, 'Salem')).toMatchObject({ followed: true, shared: true });
    expect(byName(towns, 'Peabody')).toMatchObject({ followed: false, shared: false });
    const html = renderToStaticMarkup(createElement(TownOption, { town: { town_id: SALEM, ...byName(towns, 'Salem') }, onToggle: () => {} }));
    expect(html).toContain('Shared by your organization');
    expect(checkbox(html)).toContain('checked=""');
    expect(checkbox(html)).toContain('disabled=""');
  });

  it('keeps Housing followed when a save leaves it out, and never stores it as a personal follow', async () => {
    const response = await saveTopics(req('/api/followed-topics', 'PUT', 'reporter-token', { topic_ids: [PARKING] }));

    expect(response.status).toBe(200);
    const topics = (await response.json()).topics as Choice[];
    expect(byName(topics, 'Housing')).toMatchObject({ followed: true, shared: true });
    expect(byName(topics, 'Parking')).toMatchObject({ followed: true, shared: false });
    expect(personalTopics('reporter-1')).toEqual([PARKING]);
  });

  it('does not turn a shared topic or town into a personal follow when a save includes it', async () => {
    await saveTopics(req('/api/followed-topics', 'PUT', 'reporter-token', { topic_ids: [HOUSING, BUDGET] }));
    await saveTowns(req('/api/followed-towns', 'PUT', 'reporter-token', { town_ids: [SALEM, PEABODY] }));

    expect(personalTopics('reporter-1')).toEqual([BUDGET]);
    expect(personalTowns('reporter-1')).toEqual([PEABODY]);
  });

  it("keeps a member's own follow of a shared topic when they save", async () => {
    db.tables.user_followed_topics.push({ user_id: 'reporter-1', topic_id: HOUSING });

    await saveTopics(req('/api/followed-topics', 'PUT', 'reporter-token', { topic_ids: [PARKING] }));

    expect(personalTopics('reporter-1')).toEqual([HOUSING, PARKING]);
  });

  it('marks nothing as shared for someone in no organization', async () => {
    const topics = await topicsFor('editor-token');
    const towns = await townsFor('editor-token');

    expect([...topics, ...towns].every((choice) => !choice.shared && !choice.followed)).toBe(true);
  });

  it('does not tell a member with shared follows that they follow nothing', async () => {
    const missing = getMissingSelection(await townsFor('reporter-token'), await topicsFor('reporter-token'));

    expect(missing).toBeNull();
  });
});
