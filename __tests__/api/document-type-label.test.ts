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
const TYPES = ['Agenda', 'Packet', 'Minutes', 'Other'] as const;

// ---------------------------------------------------------------------------
// From CivicClerk's file type to the stored type
// ---------------------------------------------------------------------------

const FIRST_URL = 'https://town-a.api.civicclerk.com/v1/Events?$orderby=startDateTime desc';

function stubFiles(files: { fileId: number; name: string; type?: string | null }[]) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    if (String(input) !== FIRST_URL) throw new Error(`Unexpected URL: ${String(input)}`);
    return new Response(JSON.stringify({ value: [{ id: 9, eventName: 'Meeting', startDateTime: '2026-12-10T19:00:00Z', publishedFiles: files }] }), { status: 200 });
  }));
}

describe('CivicClerk file type to document type (SRS-202.5)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The file types CivicClerk uses in Salem's and Brookline's listings (checked 2026-12-10 over
  // 1,252 events): Agenda, Agenda Packet, Minutes, Other and Notice.
  it.each([
    ['Agenda', 'Agenda'],
    ['Agenda Packet', 'Packet'],
    ['Minutes', 'Minutes'],
    ['Other', 'Other'],
    ['Notice', 'Other'],
  ])('classifies a CivicClerk %j file as %j', async (sourceType, expected) => {
    stubFiles([{ fileId: 1, name: 'A file', type: sourceType }]);

    const { filesByMeeting } = await fetchMeetingFiles('town-a', 5);

    expect(filesByMeeting.get('9')?.map((file) => [file.sourceFileType, file.documentType])).toEqual([[sourceType, expected]]);
  });

  it.each([[undefined], [null], [''], ['Something New'], ['minutes'], ['AGENDA']])('classifies a file with the type %j as Other, never a guess', async (sourceType) => {
    stubFiles([{ fileId: 1, name: 'A file', type: sourceType }]);

    const { filesByMeeting } = await fetchMeetingFiles('town-a', 5);

    expect(filesByMeeting.get('9')?.[0].documentType).toBe('Other');
  });

  it('gives each file of one meeting its own type', async () => {
    stubFiles([
      { fileId: 1, name: 'Agenda 12.21', type: 'Agenda' },
      { fileId: 2, name: 'Agenda pkt', type: 'Agenda Packet' },
      { fileId: 3, name: 'Minutes 12.21', type: 'Minutes' },
    ]);

    const { filesByMeeting } = await fetchMeetingFiles('town-a', 5);

    expect(filesByMeeting.get('9')?.map((file) => file.documentType)).toEqual(['Agenda', 'Packet', 'Minutes']);
  });

  it.each(TYPES)('stores the %s type from the source\'s file', async (type) => {
    const inserted: Row[] = [];
    const supabase = {
      from: () => ({
        insert: (row: Row) => (inserted.push(row), { select: () => ({ single: async () => ({ data: { document_id: 1 }, error: null }) }) }),
      }),
    } as unknown as SupabaseClient;
    const file = {
      sourceFileId: '500', fileName: 'A file', sourceFileType: 'x', documentType: type,
      downloadUrl: 'https://example.test/f/500', sourcePageUrl: 'https://example.test/e/9', sizeBytes: null,
    };

    await insertDocument(supabase, { meeting_id: 9, town_id: 1 }, file, { storagePath: '1/500.pdf', mimeType: 'application/pdf', sha256: 'a'.repeat(64), sizeBytes: 10 });

    expect(inserted[0].document_type).toBe(type);
  });
});

// ---------------------------------------------------------------------------
// The list API
// ---------------------------------------------------------------------------

function storedDoc(id: number, document_type: string): Row {
  return {
    document_id: id, meeting_id: 1000 + id, town_id: TOWN, title: `Document ${id}`, retrieved_at: `2026-09-${String(id).padStart(2, '0')}T12:00:00+00:00`,
    summary_status: 'Complete', document_type,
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
  db.documents.splice(0, db.documents.length, ...TYPES.map((type, index) => storedDoc(index + 1, type)));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/documents: document_type on each entry (SRS-202.5)', () => {
  it('returns each document\'s stored type, one value per entry, as one of Agenda, Packet, Minutes or Other', async () => {
    const body = await (await list()).json();

    expect(body.documents.map((row: DocumentListEntry) => [row.document_id, row.document_type]).sort()).toEqual([
      [1, 'Agenda'], [2, 'Packet'], [3, 'Minutes'], [4, 'Other'],
    ]);
    for (const row of body.documents) expect(typeof row.document_type).toBe('string');
  });

  it('reads document_type in the documents select', async () => {
    await list();

    const select = db.calls.find((call) => call.table === 'documents' && call.method === 'select');
    expect(String(select?.args[0])).toContain('document_type');
  });
});

// ---------------------------------------------------------------------------
// The Documents page
// ---------------------------------------------------------------------------

function entry(document_id: number, document_type: DocumentListEntry['document_type'], title = 'Meeting record 2026-10-01'): DocumentListEntry {
  return {
    document_id, title, town_id: 1, meeting_id: 9, retrieved_at: '2026-10-01T12:00:00+00:00', summary_status: 'Complete',
    document_type, town_name: 'Salem', meeting_start_at: '2026-10-01T16:00:00+00:00', meeting_time_zone: 'America/New_York', body_name: 'City Council',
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

function detailsLine(item: string): string {
  return (item.match(/<p class="mt-1 text-sm text-fg-muted">([\s\S]*?)<\/p>/)?.[1] ?? '').replace(/<!--[\s\S]*?-->/g, '');
}

// The words of an entry's text apart from its title, so a title that happens to say "Minutes" does not count.
function textApartFromTitle(item: string, title: string): string {
  return item.replace(/<[^>]*>/g, ' ').replace(title, ' ').replace(/\s+/g, ' ');
}

function labelsIn(text: string): string[] {
  return text.match(/\b(?:Agenda|Packet|Minutes|Other)\b/g) ?? [];
}

describe('Documents page: one type label on each list entry (SRS-202.5)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hook.state = { status: 'loading' };
  });

  it('shows exactly one type label, "Minutes", on the entry of a document CivicClerk classifies as minutes', () => {
    const [item] = listItems(renderLoaded([entry(7, 'Minutes')]));

    expect(detailsLine(item)).toBe('Minutes · City Council · Salem · 10/01/2026');
    expect(labelsIn(textApartFromTitle(item, 'Meeting record 2026-10-01'))).toEqual(['Minutes']);
  });

  it.each(TYPES)('shows %s as the entry\'s only label, and none of the other three', (type) => {
    const [item] = listItems(renderLoaded([entry(7, type)]));

    expect(labelsIn(textApartFromTitle(item, 'Meeting record 2026-10-01'))).toEqual([type]);
    expect(detailsLine(item).split(' · ')[0]).toBe(type);
  });

  it('does not repeat the label in the row: no badge, tile text or second mention beyond the details line', () => {
    const [item] = listItems(renderLoaded([entry(7, 'Minutes')]));

    expect(item.match(/Minutes/g)).toHaveLength(1);
    // The icon tile has no text and is hidden from assistive technology.
    expect(item).toMatch(/<div class="[^"]*"\s+aria-hidden="true"><svg\b/);
  });

  it('shows each entry its own single label in one list of all four types', () => {
    const items = listItems(renderLoaded(TYPES.map((type, index) => entry(index + 1, type))));

    expect(items.map((item) => labelsIn(textApartFromTitle(item, 'Meeting record 2026-10-01')))).toEqual([['Agenda'], ['Packet'], ['Minutes'], ['Other']]);
  });

  it('shows one label when the title itself names another type', () => {
    const title = 'Agenda Packet Minutes';
    const [item] = listItems(renderLoaded([entry(7, 'Packet', title)]));

    expect(detailsLine(item).split(' · ')[0]).toBe('Packet');
    expect(labelsIn(textApartFromTitle(item, title))).toEqual(['Packet']);
  });
});
