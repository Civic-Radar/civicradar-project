// SRS-101.1, KJ, Topic list display
import { createRequire } from 'node:module';
import { createElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

// A tiny in-memory database, so a save followed by a fresh load really round-trips.
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]> }));

vi.mock('../../lib/supabase', () => {
  function query(table: string) {
    let operation: 'select' | 'upsert' | 'delete' = 'select';
    let payload: Row[] = [];
    const filters: ((row: Row) => boolean)[] = [];
    const key = (row: Row) => `${row.user_id}|${row.topic_id ?? ''}`;

    function run() {
      const rows = (db.tables[table] ??= []);
      if (operation === 'upsert') {
        for (const row of payload) if (!rows.some((existing) => key(existing) === key(row))) rows.push({ ...row });
        return { data: null, error: null };
      }
      if (operation === 'delete') {
        db.tables[table] = rows.filter((row) => !filters.every((match) => match(row)));
        return { data: null, error: null };
      }
      return { data: rows.filter((row) => filters.every((match) => match(row))), error: null };
    }

    const builder: Record<string, unknown> = {
      select: () => builder,
      order: () => builder,
      is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return builder; },
      eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return builder; },
      not: (column: string, _operator: string, list: string) => {
        const ids = list.slice(1, -1).split(',').map(Number);
        filters.push((row) => !ids.includes(row[column] as number));
        return builder;
      },
      upsert: (rows: Row | Row[]) => { operation = 'upsert'; payload = Array.isArray(rows) ? rows : [rows]; return builder; },
      delete: () => { operation = 'delete'; return builder; },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  }

  return {
    getSupabaseClient: vi.fn(() => ({
      auth: {
        getUser: vi.fn(async (token: string) =>
          token === 'valid-token'
            ? { data: { user: { id: 'resident-1', email: 'resident@example.com' } }, error: null }
            : { data: { user: null }, error: { message: 'Invalid token' } },
        ),
      },
      from: vi.fn((table: string) => query(table)),
    })),
  };
});

import { GET } from '../../app/api/followed-topics/route';
import TopicOption from '../../app/(app)/preferences/TopicOption';

// react-dom ships no type declarations in this project, so its renderer is typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: ReactElement) => string;
};

function req() {
  return new Request('http://localhost/api/followed-topics', { headers: { authorization: 'Bearer valid-token' } });
}

// The topic selection section renders one TopicOption for each topic the route returns.
async function topicSelectionSection() {
  const response = await GET(req());
  const { topics } = await response.json();
  const html = topics
    .map((topic: { topic_id: number; name: string; description: string | null; followed: boolean }) =>
      renderToStaticMarkup(createElement(TopicOption, { topic, onToggle: () => {} })))
    .join('');
  return { status: response.status, topics, html };
}

describe('Topic list display (SRS-101.1)', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    db.tables = {
      topics: [
        { topic_id: 1, name: 'Housing', description: null, removed_at: null },
        { topic_id: 2, name: 'Parking', description: null, removed_at: null },
        { topic_id: 3, name: 'Budget', description: null, removed_at: null },
      ],
      user_followed_topics: [],
    };
  });

  // Acceptance criterion: given the catalog contains the topics Housing, Parking, and Budget,
  // when the resident opens the topic selection section, then all three topics are displayed.
  it('displays all three topics in the catalog', async () => {
    const { status, topics, html } = await topicSelectionSection();

    expect(status).toBe(200);
    expect(topics.map((topic: { name: string }) => topic.name)).toEqual(['Housing', 'Parking', 'Budget']);
    for (const name of ['Housing', 'Parking', 'Budget']) expect(html).toContain(`>${name}<`);
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
  });

  it('displays every topic, followed or not', async () => {
    db.tables.user_followed_topics = [{ user_id: 'resident-1', topic_id: 2 }];

    const { topics } = await topicSelectionSection();

    expect(topics.map((topic: { name: string; followed: boolean }) => [topic.name, topic.followed])).toEqual([
      ['Housing', false],
      ['Parking', true],
      ['Budget', false],
    ]);
  });

  it('displays a topic added to the catalog, and not one removed from it', async () => {
    db.tables.topics.push(
      { topic_id: 4, name: 'Zoning', description: null, removed_at: null },
      { topic_id: 5, name: 'Old Topic', description: null, removed_at: '2026-11-01T00:00:00Z' },
    );

    const { topics, html } = await topicSelectionSection();

    expect(topics.map((topic: { name: string }) => topic.name)).toEqual(['Housing', 'Parking', 'Budget', 'Zoning']);
    expect(html).not.toContain('Old Topic');
  });
});
