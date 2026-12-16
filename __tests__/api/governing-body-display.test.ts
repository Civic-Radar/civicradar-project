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

const TOWN = 1;
const USER = 'user-123'; // token "valid-token"
const LOAD_ERROR = 'Documents could not be loaded. Please try again.';
const dbError = { message: 'relation "governing_bodies" does not exist (42P01)' };

function storedDoc(id: number, retrievedAt: string): Row {
  return {
    document_id: id, meeting_id: 1000 + id, town_id: TOWN, title: `Document ${id}`, retrieved_at: retrievedAt,
    summary_status: 'Complete', document_type: 'Agenda',
  };
}

function meeting(id: number, body_id: number | null, source_body_name: string | null): Row {
  return { meeting_id: 1000 + id, start_at: '2026-09-15T16:00:00+00:00', body_id, source_body_name };
}

function list() {
  return GET(new Request('http://localhost/api/documents', { headers: { authorization: 'Bearer valid-token' } }));
}

function callsTo(table: string, method?: string) {
  return db.calls.filter((call) => call.table === table && (!method || call.method === method));
}

async function bodyNames(): Promise<Record<number, string | null>> {
  const body = await (await list()).json();
  return Object.fromEntries(body.documents.map((row: DocumentListEntry) => [row.document_id, row.body_name]));
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.calls.length = 0;
  db.failures = {};
  db.follows.splice(0, db.follows.length, { user_id: USER, town_id: TOWN });
  db.towns.splice(0, db.towns.length, { town_id: TOWN, name: 'Town A', meeting_time_zone: 'America/New_York', removed_at: null });
  db.documents.splice(0, db.documents.length, storedDoc(3, '2026-09-03T12:00:00+00:00'), storedDoc(2, '2026-09-02T12:00:00+00:00'), storedDoc(1, '2026-09-01T12:00:00+00:00'));
  db.bodies.splice(0, db.bodies.length, { body_id: 7, name: 'Planning Board' }, { body_id: 8, name: 'Select Board' });
  db.meetings.splice(0, db.meetings.length, meeting(1, 7, 'PLANNING BD'), meeting(2, null, 'Zoning Board of Appeals'), meeting(3, null, null));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/documents: governing body on each entry (SRS-202.4)', () => {
  it('returns the governing body name for a document published by the Planning Board', async () => {
    const body = await (await list()).json();

    expect(body.documents.find((row: DocumentListEntry) => row.document_id === 1).body_name).toBe('Planning Board');
  });

  it('uses the catalog name, not the source name, when the meeting has a body', async () => {
    expect((await bodyNames())[1]).toBe('Planning Board');
  });

  it('falls back to the meeting source_body_name when the meeting has no catalog body', async () => {
    expect((await bodyNames())[2]).toBe('Zoning Board of Appeals');
  });

  it('falls back to the source name when the catalog row is missing or has no name', async () => {
    db.meetings.splice(0, db.meetings.length, meeting(1, 99, 'Conservation Commission'), meeting(2, 7, null), meeting(3, 8, null));
    db.bodies.splice(0, db.bodies.length, { body_id: 7, name: 'Planning Board' }, { body_id: 8, name: '  ' });

    expect(await bodyNames()).toEqual({ 1: 'Conservation Commission', 2: 'Planning Board', 3: null });
  });

  it('returns body_name null when the meeting has neither a body nor a source name', async () => {
    expect((await bodyNames())[3]).toBeNull();
  });

  it('keeps every existing field, the order and the status code', async () => {
    const response = await list();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.documents.map((row: DocumentListEntry) => row.document_id)).toEqual([3, 2, 1]);
    expect(Object.keys(body.documents[0]).sort()).toEqual([
      'body_name', 'document_id', 'document_type', 'meeting_id', 'meeting_start_at', 'meeting_time_zone', 'retrieved_at',
      'summary_status', 'title', 'town_id', 'town_name',
    ]);
  });

  it('reads meetings once with the body columns, and the bodies once for the distinct body ids', async () => {
    db.meetings.splice(0, db.meetings.length, meeting(1, 7, null), meeting(2, 7, null), meeting(3, 8, null));

    await list();

    expect(callsTo('meetings', 'select')).toEqual([{ table: 'meetings', method: 'select', args: ['meeting_id, start_at, body_id, source_body_name'] }]);
    expect(callsTo('governing_bodies')).toEqual([
      { table: 'governing_bodies', method: 'select', args: ['body_id, name'] },
      { table: 'governing_bodies', method: 'in', args: ['body_id', [7, 8]] },
      // Bug 1109: read in blocks with a total order, so a long list is returned whole.
      { table: 'governing_bodies', method: 'order', args: ['body_id', { ascending: true }] },
    ]);
  });

  it('does not read governing_bodies when no listed meeting has a body id', async () => {
    db.meetings.splice(0, db.meetings.length, meeting(1, null, 'Planning Board'), meeting(2, null, null), meeting(3, null, null));

    expect((await bodyNames())[1]).toBe('Planning Board');
    expect(callsTo('governing_bodies')).toEqual([]);
  });

  it('returns 500 with the fixed message, not the database error, when the bodies read fails', async () => {
    db.failures.governing_bodies = dbError;

    const response = await list();
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: LOAD_ERROR });
    expect(text).not.toContain('governing_bodies');
    expect(text).not.toContain('42P01');
  });
});

function entry(document_id: number, body_name: string | null): DocumentListEntry {
  return {
    document_id, title: `Document ${document_id}`, town_id: 1, meeting_id: 9, retrieved_at: '2026-10-01T12:00:00+00:00',
    summary_status: 'Complete', document_type: 'Agenda', town_name: 'Town A', meeting_start_at: '2026-09-15T16:00:00+00:00',
    meeting_time_zone: 'America/New_York', body_name,
  };
}

// Vitest compiles this project's JSX to React.createElement, and the page does
// not import React, so React is stubbed as a global for the render.
function renderLoaded(documents: DocumentListEntry[]): string {
  hook.state = { status: 'loaded', documents, followsTowns: true };
  return renderToStaticMarkup(React.createElement(DocumentsPage));
}

function detailLines(markup: string): string[] {
  return Array.from(markup.matchAll(/<li\b[^>]*>[\s\S]*?<p class="mt-1 text-sm text-fg-muted">([\s\S]*?)<\/p>/g), ([, text]) => text.replace(/<!--[\s\S]*?-->/g, ''));
}

beforeEach(() => {
  vi.stubGlobal('React', React);
});

describe('Documents page: governing body on each list entry (SRS-202.4)', () => {
  it('shows "Planning Board" on the entry of a document published by the Planning Board', () => {
    const markup = renderLoaded([entry(1, 'Planning Board')]);

    expect(detailLines(markup)).toEqual(['Agenda · Planning Board · Town A · 09/15/2026']);
  });

  it('shows the source name the API fell back to, like any other body name', () => {
    expect(detailLines(renderLoaded([entry(1, 'Zoning Board of Appeals')]))).toEqual(['Agenda · Zoning Board of Appeals · Town A · 09/15/2026']);
  });

  it('shows no placeholder and no empty separator when the document has no body', () => {
    const [line] = detailLines(renderLoaded([entry(1, null)]));

    expect(line).toBe('Agenda · Town A · 09/15/2026');
    expect(line).not.toMatch(/·\s*·/);
    expect(line).not.toContain('Unknown');
    expect(line).not.toContain('null');
  });

  it('shows each entry its own body, in the list order', () => {
    expect(detailLines(renderLoaded([entry(2, 'Select Board'), entry(1, null), entry(3, 'Planning Board')]))).toEqual([
      'Agenda · Select Board · Town A · 09/15/2026',
      'Agenda · Town A · 09/15/2026',
      'Agenda · Planning Board · Town A · 09/15/2026',
    ]);
  });
});
