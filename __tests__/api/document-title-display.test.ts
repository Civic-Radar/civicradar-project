import { readFileSync } from 'fs';
import { join } from 'path';
import { createRequire } from 'node:module';
import * as React from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentListEntry, DocumentsState } from '../../app/(app)/documents/useDocuments';

// @types/react-dom is not installed, so react-dom/server is loaded with only the
// one function this file uses typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type Row = Record<string, string | number | null>;
type Call = { table: string; method: string; args: unknown[] };

// A small stand-in for the five tables the list route reads. select, eq and in
// decide what comes back; order is recorded only, because the fixtures are
// stored in the route's order (the order itself is covered in document-list.test.ts).
const db = vi.hoisted(() => ({
  follows: [] as Row[],
  documents: [] as Row[],
  towns: [] as Row[],
  meetings: [] as Row[],
  bodies: [] as Row[],
  calls: [] as Call[],
  failures: {} as Record<string, { message: string }>,
}));

// The page gets its data only through useDocuments, so the hook is replaced by
// whatever state a test sets. No fetch, no localStorage, no effects.
const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentsState }));

vi.mock('../../app/(app)/documents/useDocuments', () => ({
  useDocuments: () => hook.state,
}));

vi.mock('../../lib/supabase', () => {
  function from(table: string) {
    const tables: Record<string, Row[]> = {
      effective_followed_towns: db.follows,
      documents: db.documents,
      towns: db.towns,
      meetings: db.meetings,
      governing_bodies: db.bodies,
    };
    const rows = tables[table];
    if (!rows) throw new Error(`The stand-in has no table ${table}`);

    let columns: string[] | null = null;
    const filters: { kind: 'eq' | 'in'; column: string; value: unknown }[] = [];
    const record = (method: string, args: unknown[]) => db.calls.push({ table, method, args });

    let rangeFrom = 0;

    let rangeTo = Infinity;

    const builder: unknown = {
      select(selected: string) {
        record('select', [selected]);
        columns = selected.split(',').map((name) => name.trim());
        return builder;
      },
      eq(column: string, value: unknown) {
        record('eq', [column, value]);
        filters.push({ kind: 'eq', column, value });
        return builder;
      },
      in(column: string, values: unknown[]) {
        record('in', [column, values]);
        filters.push({ kind: 'in', column, value: values });
        return builder;
      },
      order(...args: unknown[]) {
        record('order', args);
        return builder;
      },
      range(from: number, to: number) { rangeFrom = from; rangeTo = to; return builder; },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        return Promise.resolve()
          .then(() => {
            const failure = db.failures[table];
            if (failure) return { data: null, error: failure };
            if (!columns) throw new Error(`${table}: the query ran without select()`);
            const picked = columns;
            const data = rows
              .filter((row) =>
                filters.every((filter) =>
                  filter.kind === 'eq'
                    ? row[filter.column] === filter.value
                    : (filter.value as unknown[]).includes(row[filter.column]),
                ),
              )
              .map((row) => Object.fromEntries(picked.map((column) => [column, row[column]])));
            return { data: data.slice(rangeFrom, rangeTo + 1), error: null };
          })
          .then(resolve, reject);
      },
    };
    return builder;
  }

  return {
    getSupabaseClient: vi.fn(() => ({
      auth: {
        getUser: vi.fn(async (token: string) =>
          token === 'valid-token'
            ? { data: { user: { id: 'user-123', email: 'resident@example.com' } }, error: null }
            : { data: { user: null }, error: { message: 'Invalid token' } },
        ),
      },
      from,
    })),
  };
});

import { GET } from '../../app/api/documents/route';
import DocumentsPage from '../../app/(app)/documents/page';
import { fetchMeetingFiles } from '../../lib/sources/civicclerk';
import { insertDocument } from '../../lib/retrieval/insertDocument';

const TOWN = 1;
const USER = 'user-123'; // token "valid-token"

// Titles as the live Documents page shows them (2026-12-11), each matching the file name
// CivicClerk publishes: the title is the source's own name for the file, in its own case and
// punctuation, and is not the meeting's name or a made-up label.
const PUBLISHED_TITLES = [
  'City Council Regular Meeting',
  'City Council Regular Meeting, January 23, 2025',
  'Salem City Council Special Meeting January 4, 2026',
  'Joint Public Hearing with the Planning Board November 13, 2025',
  '2026 11 17 Advisory Committee Meeting Agenda Packet Final',
  '2026 10 20 Advisory Committee Agenda UPDATE 2',
  '1/4/27 Agenda',
  'agenda v1',
  'Agenda 12.21.2026 - 1',
  'AGENDA & MINUTES (Draft)',
];

function storedDoc(id: number, title: string): Row {
  return {
    document_id: id, meeting_id: 1000 + id, town_id: TOWN, title, retrieved_at: `2026-09-${String(id).padStart(2, '0')}T12:00:00+00:00`,
    summary_status: 'Complete', document_type: 'Agenda',
  };
}

function list() {
  return GET(new Request('http://localhost/api/documents', { headers: { authorization: 'Bearer valid-token' } }));
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.calls.length = 0;
  db.failures = {};
  db.follows.splice(0, db.follows.length, { user_id: USER, town_id: TOWN });
  db.towns.splice(0, db.towns.length, { town_id: TOWN, name: 'Salem', meeting_time_zone: 'America/New_York', removed_at: null });
  db.bodies.splice(0, db.bodies.length);
  db.meetings.splice(0, db.meetings.length);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/documents: the title as published (SRS-202.1)', () => {
  it('returns each document\'s stored title unchanged', async () => {
    db.documents.splice(0, db.documents.length, ...PUBLISHED_TITLES.map((title, index) => storedDoc(index + 1, title)));

    const body = await (await list()).json();

    expect(body.documents.map((row: DocumentListEntry) => row.title).sort()).toEqual([...PUBLISHED_TITLES].sort());
  });

  it('does not trim, re-case or otherwise reshape a title', async () => {
    const odd = ['  spaced  title ', 'lower case', 'UPPER CASE', 'Tabs\tand  double  spaces'];
    db.documents.splice(0, db.documents.length, ...odd.map((title, index) => storedDoc(index + 1, title)));

    const body = await (await list()).json();

    expect(body.documents.map((row: DocumentListEntry) => row.title).sort()).toEqual([...odd].sort());
  });

  it('returns the document title, not the name of its meeting or its governing body', async () => {
    db.documents.splice(0, db.documents.length, storedDoc(1, 'City Council Regular Meeting'));
    db.meetings.splice(0, db.meetings.length, { meeting_id: 1001, start_at: '2026-09-15T16:00:00+00:00', body_id: null, source_body_name: 'Planning Board' });

    const [row] = (await (await list()).json()).documents;

    expect(row.title).toBe('City Council Regular Meeting');
    expect(row.body_name).toBe('Planning Board');
  });
});

function entry(document_id: number, title: string): DocumentListEntry {
  return {
    document_id, title, town_id: 1, meeting_id: 9, retrieved_at: '2026-10-01T12:00:00+00:00', summary_status: 'Complete',
    document_type: 'Agenda', town_name: 'Salem', meeting_start_at: '2026-10-01T16:00:00+00:00', meeting_time_zone: 'America/New_York',
    body_name: 'City Council',
  };
}

// Vitest compiles this project's JSX to React.createElement, and the page does
// not import React, so React is stubbed as a global for the render.
function renderLoaded(documents: DocumentListEntry[]): string {
  hook.state = { status: 'loaded', documents, followsTowns: true };
  return renderToStaticMarkup(React.createElement(DocumentsPage));
}

function unescapeHtml(text: string): string {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
}

function listItems(markup: string): string[] {
  return Array.from(markup.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g), ([, inner]) => inner);
}

// The link inside one list entry, which is the entry's title.
function titleLink(item: string): { href: string; text: string } | null {
  const match = item.match(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/);
  return match ? { href: match[1], text: unescapeHtml(match[2].replace(/<[^>]*>/g, '')) } : null;
}

describe('Documents page: the title on each list entry (SRS-202.1)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hook.state = { status: 'loading' };
  });

  it('shows "City Council Regular Meeting" on the entry of a document with that title', () => {
    const markup = renderLoaded([entry(7, 'City Council Regular Meeting')]);

    const [item] = listItems(markup);
    expect(titleLink(item)?.text).toBe('City Council Regular Meeting');
    expect(markup).toContain('>City Council Regular Meeting</a>');
  });

  it('makes the title the link to the document\'s detail page', () => {
    const markup = renderLoaded([entry(7, 'City Council Regular Meeting'), entry(60, 'Minutes')]);

    expect(listItems(markup).map(titleLink)).toEqual([
      { href: '/documents/7', text: 'City Council Regular Meeting' },
      { href: '/documents/60', text: 'Minutes' },
    ]);
  });

  it.each(PUBLISHED_TITLES)('shows the published title %j exactly as it is, with no label added or removed', (title) => {
    const [item] = listItems(renderLoaded([entry(7, title)]));

    expect(titleLink(item)?.text).toBe(title);
  });

  it('shows each entry its own title when documents share a meeting, never one title for both', () => {
    const markup = renderLoaded([
      { ...entry(2, 'Agenda 12.21.2026 - 1'), meeting_id: 9 },
      { ...entry(1, 'Agenda pkt - 1'), meeting_id: 9, document_type: 'Packet' },
    ]);

    expect(listItems(markup).map((item) => titleLink(item)?.text)).toEqual(['Agenda 12.21.2026 - 1', 'Agenda pkt - 1']);
  });

  it('shows a very long title in full, without cutting the text', () => {
    const title = `Special Joint Meeting ${'of the Committee '.repeat(40)}Final`;

    const [item] = listItems(renderLoaded([entry(7, title)]));

    expect(title.length).toBeGreaterThan(500);
    expect(titleLink(item)?.text).toBe(title);
  });

  it('shows the title once per entry, apart from the details line', () => {
    const [item] = listItems(renderLoaded([entry(7, 'City Council Regular Meeting')]));

    expect(item.split('City Council Regular Meeting')).toHaveLength(2);
    expect(item).toContain('Agenda · City Council · Salem · 10/01/2026');
  });
});

// ---------------------------------------------------------------------------
// From the source to the stored title
// ---------------------------------------------------------------------------

const FIXTURE = JSON.parse(readFileSync(join(__dirname, '../fixtures/civicclerk-events-salemma.json'), 'utf8')) as {
  value: { id: number; publishedFiles?: { fileId: number; name: string; type: string }[] }[];
};
const FIRST_URL = 'https://salemma.api.civicclerk.com/v1/Events?$orderby=startDateTime desc';

describe('Title from the source to the stored document (SRS-202.1)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads each file\'s name from CivicClerk unchanged, for every file in Salem\'s saved listing', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      if (String(input) !== FIRST_URL) throw new Error(`Unexpected URL: ${String(input)}`);
      return new Response(JSON.stringify({ value: FIXTURE.value }), { status: 200 });
    }));

    const { filesByMeeting } = await fetchMeetingFiles('salemma', 5);

    const published = FIXTURE.value.flatMap((e) => (e.publishedFiles ?? []).map((f) => [String(e.id), f.name]));
    const read = [...filesByMeeting].flatMap(([id, files]) => files.map((f) => [id, f.fileName]));
    expect(published.length).toBeGreaterThan(0);
    expect(read).toEqual(published);
  });

  it('stores the file\'s name as the document\'s title, unchanged', async () => {
    const inserted: Row[] = [];
    const supabase = {
      from: () => ({
        insert: (row: Row) => (inserted.push(row), { select: () => ({ single: async () => ({ data: { document_id: 1 }, error: null }) }) }),
      }),
    } as unknown as SupabaseClient;
    const file = {
      sourceFileId: '500', fileName: 'City Council Regular Meeting', sourceFileType: 'Agenda', documentType: 'Agenda' as const,
      downloadUrl: 'https://example.test/f/500', sourcePageUrl: 'https://example.test/e/9', sizeBytes: null,
    };

    await insertDocument(supabase, { meeting_id: 9, town_id: 1 }, file, { storagePath: '1/500.pdf', mimeType: 'application/pdf', sha256: 'a'.repeat(64), sizeBytes: 10 });

    expect(inserted[0].title).toBe('City Council Regular Meeting');
  });
});
