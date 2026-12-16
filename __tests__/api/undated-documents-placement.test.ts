import { createRequire } from 'node:module';
import * as React from 'react';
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
      is(column: string, value: unknown) {
        record('is', [column, value]);
        filters.push({ kind: 'eq', column, value: value === null ? undefined : value });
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
                    ? (row[filter.column] ?? undefined) === filter.value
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
import { newestMeetingFirst } from '../../lib/documentOrder';

const TOWN_A = 1;
const TOWN_B = 2;
const USER = 'user-123'; // token "valid-token"

// ---------------------------------------------------------------------------
// The ordering helper
// ---------------------------------------------------------------------------

type Entry = { id: string; meeting_start_at: string | null; meeting_time_zone?: string | null; retrieved_at?: string | null };

function dated(index: number): Entry {
  // Ten different meeting days, 2026-09-01 to 2026-09-10, retrieved in no particular order.
  const day = String(index).padStart(2, '0');
  return { id: `dated-${index}`, meeting_start_at: `2026-09-${day}T16:00:00+00:00`, meeting_time_zone: 'America/New_York', retrieved_at: `2026-09-${day}T20:00:00+00:00` };
}

const TEN_DATED = Array.from({ length: 10 }, (_, i) => dated(i + 1));
const UNDATED: Entry = { id: 'undated', meeting_start_at: null, meeting_time_zone: 'America/New_York', retrieved_at: '2026-12-01T12:00:00+00:00' };
const ids = (entries: Entry[]) => entries.map((entry) => entry.id);

describe('newestMeetingFirst: documents with no meeting date go last (SRS-209.3)', () => {
  it('lists the one undated document 11th after 10 dated documents', () => {
    const sorted = newestMeetingFirst([...TEN_DATED, UNDATED]);

    expect(sorted).toHaveLength(11);
    expect(sorted[10].id).toBe('undated');
    expect(ids(sorted).slice(0, 10)).toEqual(Array.from({ length: 10 }, (_, i) => `dated-${10 - i}`));
  });

  it.each([['first', 0], ['in the middle', 5], ['last', 10]])('lists it 11th wherever it arrives in the input: %s', (_label, position) => {
    const input = [...TEN_DATED];
    input.splice(position, 0, UNDATED);

    const sorted = newestMeetingFirst(input);

    expect(ids(sorted).indexOf('undated')).toBe(10);
  });

  it('lists it after every dated document even when it was retrieved most recently', () => {
    const newestRetrieved = { ...UNDATED, retrieved_at: '2030-01-01T00:00:00+00:00' };
    const oldestRetrieved = { ...dated(1), retrieved_at: '2000-01-01T00:00:00+00:00' };

    const sorted = newestMeetingFirst([newestRetrieved, oldestRetrieved, ...TEN_DATED.slice(1)]);

    expect(sorted[sorted.length - 1].id).toBe('undated');
  });

  it.each([[''], ['   '], ['not a date'], ['2026-13-45T99:99:99Z']])('treats a start time of %j as undated and lists it last', (value) => {
    const sorted = newestMeetingFirst([{ ...UNDATED, id: 'odd', meeting_start_at: value }, ...TEN_DATED]);

    expect(sorted[10].id).toBe('odd');
  });

  it('keeps two undated documents in retrieval order, newest retrieved first', () => {
    const older = { ...UNDATED, id: 'older', retrieved_at: '2026-10-01T12:00:00+00:00' };
    const newer = { ...UNDATED, id: 'newer', retrieved_at: '2026-11-01T12:00:00+00:00' };

    expect(ids(newestMeetingFirst([older, newer, ...TEN_DATED]).slice(10))).toEqual(['newer', 'older']);
    expect(ids(newestMeetingFirst([newer, older, ...TEN_DATED]).slice(10))).toEqual(['newer', 'older']);
  });

  it('keeps two undated documents retrieved at the same time in the order they arrive (newest document id first from the route)', () => {
    const first = { ...UNDATED, id: 'doc-30' };
    const second = { ...UNDATED, id: 'doc-29' };

    expect(ids(newestMeetingFirst([first, second, ...TEN_DATED]).slice(10))).toEqual(['doc-30', 'doc-29']);
    expect(ids(newestMeetingFirst([second, first, ...TEN_DATED]).slice(10))).toEqual(['doc-29', 'doc-30']);
  });

  it('puts every undated document after every dated one, however many there are', () => {
    const undated = Array.from({ length: 4 }, (_, i) => ({ ...UNDATED, id: `u${i}`, retrieved_at: `2026-11-0${i + 1}T12:00:00+00:00` }));

    const sorted = newestMeetingFirst([...undated.slice(0, 2), ...TEN_DATED, ...undated.slice(2)]);

    expect(ids(sorted).slice(0, 10).every((id) => id.startsWith('dated'))).toBe(true);
    expect(ids(sorted).slice(10)).toEqual(['u3', 'u2', 'u1', 'u0']);
  });

  it('orders a list of only undated documents by retrieval, newest first', () => {
    const only = [{ ...UNDATED, id: 'a', retrieved_at: '2026-10-01T00:00:00+00:00' }, { ...UNDATED, id: 'b', retrieved_at: '2026-10-03T00:00:00+00:00' }, { ...UNDATED, id: 'c', retrieved_at: '2026-10-02T00:00:00+00:00' }];

    expect(ids(newestMeetingFirst(only))).toEqual(['b', 'c', 'a']);
  });

  it('does not change how the dated documents are ordered, drop any entry or alter its input', () => {
    const input = [UNDATED, ...TEN_DATED];
    const copy = input.map((entry) => ({ ...entry }));

    const withUndated = newestMeetingFirst(input);
    const withoutUndated = newestMeetingFirst(TEN_DATED);

    expect(ids(withUndated).slice(0, 10)).toEqual(ids(withoutUndated));
    expect(withUndated).toHaveLength(11);
    expect(input).toEqual(copy);
  });
});

// ---------------------------------------------------------------------------
// The list API
// ---------------------------------------------------------------------------

function storedDoc(id: number, townId: number): Row {
  return {
    document_id: id, meeting_id: 1000 + id, town_id: townId, title: `Document ${id}`, retrieved_at: `2026-09-${String(id).padStart(2, '0')}T12:00:00+00:00`,
    summary_status: 'Complete', document_type: 'Agenda',
  };
}

function list(scope?: 'all') {
  const url = scope ? `http://localhost/api/documents?scope=${scope}` : 'http://localhost/api/documents';
  return GET(new Request(url, { headers: { authorization: 'Bearer valid-token' } }));
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.calls.length = 0;
  db.failures = {};
  db.follows.splice(0, db.follows.length, { user_id: USER, town_id: TOWN_A }, { user_id: USER, town_id: TOWN_B });
  db.towns.splice(0, db.towns.length,
    { town_id: TOWN_A, name: 'Town A', meeting_time_zone: 'America/New_York', removed_at: null },
    { town_id: TOWN_B, name: 'Town B', meeting_time_zone: 'America/New_York', removed_at: null });
  db.bodies.splice(0, db.bodies.length);
  // Documents 1 to 10 have meetings with a start time, document 11 has a meeting with none.
  db.documents.splice(0, db.documents.length, ...Array.from({ length: 11 }, (_, i) => storedDoc(i + 1, TOWN_A)));
  db.meetings.splice(0, db.meetings.length, ...Array.from({ length: 10 }, (_, i) => ({
    meeting_id: 1000 + i + 1, start_at: `2026-09-${String(i + 1).padStart(2, '0')}T16:00:00+00:00`, body_id: null, source_body_name: null,
  })), { meeting_id: 1011, start_at: null, body_id: null, source_body_name: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/documents: undated documents are listed last (SRS-209.3)', () => {
  it('lists the undated document 11th when 10 documents have a meeting date', async () => {
    const body = await (await list()).json();

    expect(body.documents).toHaveLength(11);
    expect(body.documents[10]).toMatchObject({ document_id: 11, meeting_start_at: null });
    expect(body.documents.slice(0, 10).map((row: DocumentListEntry) => row.document_id)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  });

  it('lists a document whose meeting row is missing after the dated ones as well', async () => {
    db.meetings.splice(10, 1); // meeting 1011 is gone

    const body = await (await list()).json();

    expect(body.documents[10]).toMatchObject({ document_id: 11, meeting_start_at: null });
  });

  it('keeps two undated documents in the route\'s retrieval order, newest retrieved first', async () => {
    db.documents.push(storedDoc(12, TOWN_A));
    db.meetings.push({ meeting_id: 1012, start_at: null, body_id: null, source_body_name: null });

    const body = await (await list()).json();

    expect(body.documents.slice(10).map((row: DocumentListEntry) => row.document_id)).toEqual([12, 11]);
  });

  it('lists undated documents of every town after the dated ones of every town with All towns', async () => {
    db.documents.splice(0, db.documents.length,
      storedDoc(1, TOWN_A), storedDoc(2, TOWN_B), storedDoc(3, TOWN_A), storedDoc(4, TOWN_B));
    db.meetings.splice(0, db.meetings.length,
      { meeting_id: 1001, start_at: null, body_id: null, source_body_name: null }, // town A, undated
      { meeting_id: 1002, start_at: '2026-09-02T16:00:00+00:00', body_id: null, source_body_name: null }, // town B
      { meeting_id: 1003, start_at: '2026-09-03T16:00:00+00:00', body_id: null, source_body_name: null }, // town A
      { meeting_id: 1004, start_at: null, body_id: null, source_body_name: null }); // town B, undated

    const body = await (await list('all')).json();

    expect(body.documents.map((row: DocumentListEntry) => [row.document_id, row.town_name, row.meeting_start_at === null])).toEqual([
      [3, 'Town A', false], [2, 'Town B', false], [4, 'Town B', true], [1, 'Town A', true],
    ]);
  });
});

// ---------------------------------------------------------------------------
// The Documents page
// ---------------------------------------------------------------------------

function entry(document_id: number, meeting_start_at: string | null): DocumentListEntry {
  return {
    document_id, title: `Document ${document_id}`, town_id: 1, meeting_id: 9, retrieved_at: '2026-10-01T12:00:00+00:00', summary_status: 'Complete',
    document_type: 'Agenda', town_name: 'Town A', meeting_start_at, meeting_time_zone: 'America/New_York', body_name: null,
  };
}

// Vitest compiles this project's JSX to React.createElement, and the page does
// not import React, so React is stubbed as a global for the render.
function renderLoaded(documents: DocumentListEntry[]): string {
  hook.state = { status: 'loaded', documents, followsTowns: true };
  return renderToStaticMarkup(React.createElement(DocumentsPage));
}

function listItems(markup: string): string[] {
  return Array.from(markup.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g), ([, inner]) => inner);
}

describe('Documents page: the undated entry is the 11th (SRS-209.3)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hook.state = { status: 'loading' };
  });

  it('shows 10 dated entries and then the undated one as the 11th, with "Date not available"', async () => {
    const documents = (await (await list()).json()).documents as DocumentListEntry[];

    const items = listItems(renderLoaded(documents));

    expect(items).toHaveLength(11);
    expect(items[10]).toContain('Document 11');
    expect(items[10]).toContain('Date not available');
    for (const item of items.slice(0, 10)) expect(item).not.toContain('Date not available');
  });

  it('shows the entries in the order it is given, without moving the undated one', () => {
    const items = listItems(renderLoaded([entry(1, '2026-09-10T16:00:00+00:00'), entry(2, '2026-09-09T16:00:00+00:00'), entry(3, null)]));

    expect(items.map((item) => /Document (\d+)/.exec(item)?.[1])).toEqual(['1', '2', '3']);
  });
});
