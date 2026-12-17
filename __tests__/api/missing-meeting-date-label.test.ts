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
import { fetchMeetings } from '../../lib/sources/civicclerk';
import { saveMeetings } from '../../lib/retrieval/saveMeetings';

const TOWN = 1;
const USER = 'user-123'; // token "valid-token"
const DATE_NOT_AVAILABLE = 'Date not available';

function storedDoc(id: number, retrievedAt: string): Row {
  return {
    document_id: id, meeting_id: 1000 + id, town_id: TOWN, title: `Document ${id}`, retrieved_at: retrievedAt,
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
  db.documents.splice(0, db.documents.length, storedDoc(3, '2026-09-03T12:00:00+00:00'), storedDoc(2, '2026-09-02T12:00:00+00:00'), storedDoc(1, '2026-09-01T12:00:00+00:00'));
  db.meetings.splice(0, db.meetings.length);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------------------
// From the source to the list API
// ---------------------------------------------------------------------------

const FIRST_URL = 'https://town-a.api.civicclerk.com/v1/Events?$orderby=startDateTime desc';

describe('A meeting with no date, from the source to the stored row (SRS-202.3)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['has no startDateTime', {}],
    ['has an empty startDateTime', { startDateTime: '' }],
    ['has a blank startDateTime', { startDateTime: '   ' }],
    ['has a null startDateTime', { startDateTime: null }],
  ])('reads a CivicClerk meeting that %s as having no start time', async (_label, fields) => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      if (String(input) !== FIRST_URL) throw new Error(`Unexpected URL: ${String(input)}`);
      return new Response(JSON.stringify({ value: [{ id: 9, eventName: 'Meeting 9', publishedFiles: [], ...fields }] }), { status: 200 });
    }));

    const { meetings } = await fetchMeetings('town-a', 5);

    expect(meetings[0].sourceStartTime).toBeNull();
  });

  it.each([[null], ['not a date'], ['2026-02-30T10:00:00Z']])('stores start_at as null, not a made-up date, for a source start time of %j', async (sourceStartTime) => {
    const upsert = vi.fn(() => ({ select: async () => ({ data: [], error: null }) }));
    const supabase = {
      from: (table: string) =>
        table === 'governing_bodies' ? { select: () => ({ eq: () => ({ is: async () => ({ data: [], error: null }) }) }) } : { upsert },
    } as unknown as SupabaseClient;
    const meeting = {
      sourceMeetingId: '9', title: 'Meeting 9', sourceBodyId: null, sourceBodyName: null, sourceStartTime,
      location: null, onlineLink: null, sourceUrl: null,
    };

    await saveMeetings(supabase, { town_id: TOWN, meeting_time_zone: 'America/New_York' }, [meeting]);

    const [row] = (upsert.mock.calls[0] as unknown as [Row[]])[0];
    expect(row.start_at).toBeNull();
  });
});

describe('GET /api/documents: a document with no meeting date (SRS-202.3)', () => {
  it('returns meeting_start_at null for a document whose meeting has no start time', async () => {
    db.meetings.splice(0, db.meetings.length, { meeting_id: 1001, start_at: null, body_id: null, source_body_name: null });

    const body = await (await list()).json();

    expect(body.documents.find((row: DocumentListEntry) => row.document_id === 1).meeting_start_at).toBeNull();
  });

  it('returns meeting_start_at null for a document whose meeting row cannot be found', async () => {
    const body = await (await list()).json();

    expect(body.documents.map((row: DocumentListEntry) => row.meeting_start_at)).toEqual([null, null, null]);
  });

  it('lists the undated documents after the dated one and keeps every one of them', async () => {
    db.meetings.splice(0, db.meetings.length, { meeting_id: 1001, start_at: '2026-09-15T16:00:00+00:00', body_id: null, source_body_name: null });

    const body = await (await list()).json();

    expect(body.documents.map((row: DocumentListEntry) => [row.document_id, row.meeting_start_at])).toEqual([
      [1, '2026-09-15T16:00:00+00:00'],
      [3, null],
      [2, null],
    ]);
  });
});

// ---------------------------------------------------------------------------
// The Documents page
// ---------------------------------------------------------------------------

function entry(document_id: number, meeting_start_at: string | null, town_name: string | null = 'Salem'): DocumentListEntry {
  return {
    document_id, title: `Document ${document_id}`, town_id: 1, meeting_id: 9, retrieved_at: '2026-10-01T12:00:00+00:00', summary_status: 'Complete',
    document_type: 'Agenda', town_name, meeting_start_at, meeting_time_zone: 'America/New_York', body_name: null,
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

describe('Documents page: "Date not available" on an entry with no meeting date (SRS-202.3)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hook.state = { status: 'loading' };
  });

  it('shows "Date not available" on the entry of a retrieved document with no meeting date', () => {
    const markup = renderLoaded([entry(7, null)]);

    expect(detailLines(markup)).toEqual([`Agenda · Salem · ${DATE_NOT_AVAILABLE}`]);
    expect(markup).toContain('Date not available');
  });

  it.each([[''], ['not a date'], ['2026-13-45T99:99:99Z']])('shows it, not a made-up date, for a start time of %j', (value) => {
    const [line] = detailLines(renderLoaded([entry(7, value)]));

    expect(line).toBe(`Agenda · Salem · ${DATE_NOT_AVAILABLE}`);
    for (const wrong of ['Invalid Date', '1970', '1969', 'NaN', 'null', 'undefined']) expect(line).not.toContain(wrong);
  });

  it('shows it for an entry with no town name too, and leaves the town out', () => {
    expect(detailLines(renderLoaded([entry(7, null, null)]))).toEqual([`Agenda · ${DATE_NOT_AVAILABLE}`]);
  });

  it('shows the date on a dated entry and the label only on the undated one, in one list', () => {
    const markup = renderLoaded([entry(1, '2026-09-15T16:00:00+00:00'), entry(2, null), entry(3, '2026-09-10T16:00:00+00:00')]);

    expect(detailLines(markup)).toEqual([
      'Agenda · Salem · 09/15/2026',
      `Agenda · Salem · ${DATE_NOT_AVAILABLE}`,
      'Agenda · Salem · 09/10/2026',
    ]);
  });
});
