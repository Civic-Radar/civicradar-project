// SRS-101.6, KJ, Topic description display
import { readFileSync } from 'node:fs';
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

import { GET, PUT } from '../../app/api/followed-topics/route';
import TopicOption from '../../app/(app)/preferences/TopicOption';

// react-dom ships no type declarations in this project, so its renderer is typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: ReactElement) => string;
};

const HOUSING_DESCRIPTION = 'Affordable housing, rentals, and new residential development';

function req(method: string, body?: unknown) {
  return new Request('http://localhost/api/followed-topics', {
    method,
    headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function renderTopic(topic: { topic_id: number; name: string; description?: string | null; followed: boolean }) {
  return renderToStaticMarkup(createElement(TopicOption, { topic, onToggle: () => {} }));
}

describe('Topic description display (SRS-101.6)', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    db.tables = {
      topics: [
        { topic_id: 1, name: 'Housing', description: HOUSING_DESCRIPTION, removed_at: null },
        { topic_id: 2, name: 'Transportation & Parking', description: 'Roads, traffic, public transit, bike lanes, and parking rules', removed_at: null },
        { topic_id: 3, name: 'Playground Demo', description: null, removed_at: null },
        { topic_id: 4, name: 'Blank Description', description: '   ', removed_at: null },
      ],
      user_followed_topics: [],
    };
  });

  // Acceptance criterion: given Housing has the description "Affordable housing, rentals,
  // and new residential development", when the resident opens the topic selection section,
  // then that description is displayed with Housing.
  it('loads each topic with its description', async () => {
    const response = await GET(req('GET'));
    const { topics } = await response.json();

    expect(response.status).toBe(200);
    expect(topics[0]).toMatchObject({ topic_id: 1, name: 'Housing', description: HOUSING_DESCRIPTION, followed: false });
    expect(topics[1].description).toBe('Roads, traffic, public transit, bike lanes, and parking rules');
  });

  it('displays the description with Housing in the topic selection section', () => {
    const html = renderTopic({ topic_id: 1, name: 'Housing', description: HOUSING_DESCRIPTION, followed: false });

    expect(html).toContain('>Housing<');
    expect(html).toContain(`<span id="topic-description-1" class="mt-0.5 block text-xs text-fg-muted">${HOUSING_DESCRIPTION}</span>`);
    expect(html).toContain('aria-describedby="topic-description-1"');
  });

  it('shows only the name for a topic without a description', async () => {
    const { topics } = await (await GET(req('GET'))).json();

    expect(topics[2].description).toBeNull();
    expect(topics[3].description).toBeNull();

    const html = renderTopic({ topic_id: 3, name: 'Playground Demo', description: null, followed: false });
    expect(html).toContain('>Playground Demo<');
    expect(html).not.toContain('topic-description');
  });

  it('keeps the descriptions after the resident saves their topics', async () => {
    const response = await PUT(req('PUT', { topic_ids: [1] }));
    const { topics } = await response.json();

    expect(response.status).toBe(200);
    expect(topics[0]).toMatchObject({ topic_id: 1, name: 'Housing', description: HOUSING_DESCRIPTION, followed: true });
  });

  it('gives Housing that description in the database script', () => {
    const sql = readFileSync('supabase/topic_descriptions.sql', 'utf8');

    expect(sql).toContain('add column if not exists description');
    expect(sql).toContain(`('Housing', '${HOUSING_DESCRIPTION}')`);
  });
});
