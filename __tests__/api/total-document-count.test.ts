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
const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentsState, scope: 'followed' as 'followed' | 'all' }));

vi.mock('../../app/(app)/documents/useDocuments', () => ({
  useDocuments: () => hook.state,
}));

// The scope the page lists, set by each test (the page itself keeps it in state, SRS-213.4).
vi.mock('../../app/(app)/documents/useDocumentScope', () => ({
  DEFAULT_SCOPE: 'followed',
  useDocumentScope: () => ({ scope: hook.scope, setScope: () => {} }),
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
import { documentCountText } from '../../app/(app)/documents/documentCount';
import { documentsOfType } from '../../app/(app)/documents/documentsOfType';

const TOWN_A = 1; // followed, 30 documents
const TOWN_B = 2; // not followed, 20 documents
const TOWN_C = 3; // removed from the catalog, 7 documents
const USER = 'user-123'; // token "valid-token"

function storedDoc(id: number, townId: number): Row {
  return {
    document_id: id, meeting_id: 1000 + id, town_id: townId, title: `Document ${id}`, retrieved_at: `2026-09-01T12:00:00+00:00`,
    summary_status: 'Complete', document_type: id % 3 === 0 ? 'Minutes' : id % 2 === 0 ? 'Packet' : 'Agenda',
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
  // The user follows Town A only. 30 documents in Town A, 20 in Town B, so 50 across the supported towns;
  // Town C has left the catalog and keeps 7 documents that no scope lists.
  db.follows.splice(0, db.follows.length, { user_id: USER, town_id: TOWN_A });
  db.towns.splice(0, db.towns.length,
    { town_id: TOWN_A, name: 'Town A', meeting_time_zone: 'America/New_York', removed_at: null },
    { town_id: TOWN_B, name: 'Town B', meeting_time_zone: 'America/New_York', removed_at: null },
    { town_id: TOWN_C, name: 'Town C', meeting_time_zone: 'America/New_York', removed_at: '2026-10-01T00:00:00+00:00' });
  db.bodies.splice(0, db.bodies.length);
  db.meetings.splice(0, db.meetings.length);
  db.documents.splice(0, db.documents.length,
    ...Array.from({ length: 30 }, (_, i) => storedDoc(i + 1, TOWN_A)),
    ...Array.from({ length: 20 }, (_, i) => storedDoc(i + 31, TOWN_B)),
    ...Array.from({ length: 7 }, (_, i) => storedDoc(i + 51, TOWN_C)));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// Vitest compiles this project's JSX to React.createElement, and the page does
// not import React, so React is stubbed as a global for the render.
function renderPage(scope: 'followed' | 'all', documents: DocumentListEntry[]): string {
  hook.scope = scope;
  hook.state = { status: 'loaded', documents, followsTowns: true };
  return renderToStaticMarkup(React.createElement(DocumentsPage));
}

function countLine(markup: string): string | null {
  return /<p>(\d+ documents?)<\/p>/.exec(markup)?.[1] ?? null;
}

function entry(document_id: number, document_type: DocumentListEntry['document_type'] = 'Agenda'): DocumentListEntry {
  return {
    document_id, title: `Document ${document_id}`, town_id: 1, meeting_id: 9, retrieved_at: '2026-10-01T12:00:00+00:00', summary_status: 'Complete',
    document_type, town_name: 'Town A', meeting_start_at: '2026-10-01T16:00:00+00:00', meeting_time_zone: 'America/New_York', body_name: null,
  };
}

describe('GET /api/documents: the documents in each scope (SRS-219.1)', () => {
  it('lists the 30 documents of the followed town for Towns I follow', async () => {
    const body = await (await list()).json();

    expect(body.documents).toHaveLength(30);
    expect(new Set(body.documents.map((row: DocumentListEntry) => row.town_id))).toEqual(new Set([TOWN_A]));
  });

  it('lists all 50 documents of the supported towns for All towns, and none of a removed town', async () => {
    const body = await (await list('all')).json();

    expect(body.documents).toHaveLength(50);
    expect(new Set(body.documents.map((row: DocumentListEntry) => row.town_id))).toEqual(new Set([TOWN_A, TOWN_B]));
  });

  it('lists each document once, so the number of entries is the number of documents', async () => {
    for (const scope of [undefined, 'all' as const]) {
      const ids = (await (await list(scope)).json()).documents.map((row: DocumentListEntry) => row.document_id);

      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe('Documents page: "N documents" for the current scope (SRS-219.1)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hook.state = { status: 'loading' };
    hook.scope = 'followed';
  });

  it('shows "30 documents" for the user who follows Town A, and "50 documents" after selecting All towns', async () => {
    const followed = (await (await list()).json()).documents as DocumentListEntry[];
    const all = (await (await list('all')).json()).documents as DocumentListEntry[];

    expect(countLine(renderPage('followed', followed))).toBe('30 documents');
    expect(countLine(renderPage('all', all))).toBe('50 documents');
  });

  it('shows "1 document" for a single document, not "1 documents"', () => {
    expect(countLine(renderPage('followed', [entry(1)]))).toBe('1 document');
  });

  it('shows "0 documents" when the scope has none', () => {
    expect(countLine(renderPage('followed', []))).toBe('0 documents');
  });

  it('puts the count above the document list', async () => {
    const documents = (await (await list()).json()).documents as DocumentListEntry[];

    const markup = renderPage('followed', documents);

    expect(markup.indexOf('>30 documents<')).toBeGreaterThan(-1);
    expect(markup.indexOf('>30 documents<')).toBeLessThan(markup.indexOf('<ul'));
  });

  it('counts the entries listed: the same number as list entries on the page', async () => {
    const documents = (await (await list('all')).json()).documents as DocumentListEntry[];

    const markup = renderPage('all', documents);

    expect(markup.match(/<li\b/g)).toHaveLength(50);
    expect(countLine(markup)).toBe('50 documents');
  });

  it('shows no "Showing M of N" form while no title search is active', async () => {
    const documents = (await (await list()).json()).documents as DocumentListEntry[];

    expect(renderPage('followed', documents)).not.toContain('Showing');
  });
});

describe('The count with a document type filter selected (SRS-219.1, UR-219 "my current view")', () => {
  // The SRS has no document type filter, so it does not say what the count does while one is selected. The page
  // counts the entries it lists, which is the "current view" UR-219 asks for. These tests record that behavior.
  const documents = [...Array.from({ length: 5 }, (_, i) => entry(i + 1, 'Agenda')), ...Array.from({ length: 3 }, (_, i) => entry(i + 6, 'Minutes'))];

  it('counts the documents of the selected type: 3 Minutes of 8 documents show "3 documents"', () => {
    const shown = documentsOfType(documents, 'Minutes');

    expect(documentCountText(shown.length, documents.length, false)).toBe('3 documents');
  });

  it('counts every document again when the filter is back on All documents', () => {
    const shown = documentsOfType(documents, '');

    expect(documentCountText(shown.length, documents.length, false)).toBe('8 documents');
  });

  it('keeps the scope total for the "Showing M of N" form of a title search, whatever the type filter keeps', () => {
    expect(documentCountText(2, documents.length, true)).toBe('Showing 2 of 8 documents');
  });
});
