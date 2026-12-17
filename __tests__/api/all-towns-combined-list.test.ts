import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentScope } from '../../app/(app)/documents/ScopeControl';
import type { DocumentListEntry, DocumentsState } from '../../app/(app)/documents/useDocuments';

// SRS-213.2, MS, All-towns combined list: with "All towns" selected, the
// Documents page lists the documents from every supported town in one list.

type Row = Record<string, string | number | null>;

const db = vi.hoisted(() => ({
  follows: [] as Row[],
  documents: [] as Row[],
  towns: [] as Row[],
  meetings: [] as Row[],
  tablesRead: [] as string[],
}));

// A small stand-in for the four tables GET /api/documents reads.
vi.mock('../../lib/supabase', () => {
  function from(table: string) {
    db.tablesRead.push(table);
    const source: Row[] = ({ effective_followed_towns: db.follows, documents: db.documents, towns: db.towns, meetings: db.meetings } as Record<string, Row[]>)[table];
    if (!source) throw new Error(`No table ${table}`);
    let columns: string[] = [];
    const filters: ((row: Row) => boolean)[] = [];
    let rangeFrom = 0;
    let rangeTo = Infinity;
    const builder = {
      select(list: string) { columns = list.split(',').map((name) => name.trim()); return builder; },
      eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return builder; },
      in(column: string, values: unknown[]) { filters.push((row) => values.includes(row[column])); return builder; },
      is(column: string, value: unknown) { filters.push((row) => (row[column] ?? null) === value); return builder; },
      order() { return builder; },
      range(from: number, to: number) { rangeFrom = from; rangeTo = to; return builder; },
      then(resolve: (value: { data: Row[]; error: null }) => unknown) {
        const rows = source.filter((row) => filters.every((keep) => keep(row)));
        return Promise.resolve({
          data: rows.slice(rangeFrom, rangeTo + 1).map((row) => Object.fromEntries(columns.map((column) => [column, row[column] ?? null]))),
          error: null,
        }).then(resolve);
      },
    };
    return builder;
  }
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'user-1', email: 'resident@example.com' } }, error: null }) },
    from,
  };
  return { getSupabaseClient: () => client };
});

// The page's data and scope come from these two hooks; each test sets them.
const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentsState, scopes: [] as string[] }));
vi.mock('../../app/(app)/documents/useDocuments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/(app)/documents/useDocuments')>();
  return {
    ...actual,
    useDocuments: (scope: string) => {
      hook.scopes.push(scope);
      return hook.state;
    },
  };
});
const scopeHook = vi.hoisted(() => ({ scope: 'followed' as DocumentScope }));
vi.mock('../../app/(app)/documents/useDocumentScope', () => ({
  useDocumentScope: () => ({ scope: scopeHook.scope, setScope: () => {} }),
}));

import { GET } from '../../app/api/documents/route';
import DocumentsPage from '../../app/(app)/documents/page';
import { documentsUrl } from '../../app/(app)/documents/useDocuments';
import { ALL_TOWNS_EMPTY_MESSAGE, EMPTY_LIST_MESSAGE, SETUP_MESSAGE } from '../../app/(app)/documents/documentsMessages';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

// The SRS example: the user follows Town A; 5 Town A documents and 3 Town B documents exist.
function storeExample() {
  db.towns.push(
    { town_id: 1, name: 'Town A', meeting_time_zone: 'America/New_York', removed_at: null },
    { town_id: 2, name: 'Town B', meeting_time_zone: 'America/New_York', removed_at: null },
  );
  db.follows.push({ user_id: 'user-1', town_id: 1 });
  for (let id = 1; id <= 8; id += 1) {
    db.documents.push({
      document_id: id, meeting_id: 100 + id, town_id: id <= 5 ? 1 : 2, title: `Document ${id}`,
      retrieved_at: `2026-09-0${id}T12:00:00+00:00`, summary_status: 'Complete', document_type: 'Agenda',
    });
    db.meetings.push({ meeting_id: 100 + id, start_at: `2026-09-0${id}T23:00:00+00:00` });
  }
}

async function list(query = '') {
  const response = await GET(new Request(`http://localhost/api/documents${query}`, { headers: { Authorization: 'Bearer token' } }));
  return { status: response.status, body: await response.json() };
}

const ids = (body: { documents: { document_id: number }[] }) => body.documents.map((row) => row.document_id).sort((a, b) => a - b);

function entry(id: number, townId: number, townName: string): DocumentListEntry {
  return {
    document_id: id, title: `Document ${id}`, town_id: townId, meeting_id: 100 + id, retrieved_at: '2026-09-01T12:00:00+00:00',
    summary_status: 'Complete', document_type: 'Agenda', town_name: townName, meeting_start_at: `2026-09-0${id}T23:00:00+00:00`,
    meeting_time_zone: 'America/New_York', body_name: null,
  };
}

const EIGHT: DocumentListEntry[] = Array.from({ length: 8 }, (_, index) => {
  const id = 8 - index;
  return id <= 5 ? entry(id, 1, 'Town A') : entry(id, 2, 'Town B');
});

function render(scope: DocumentScope, state: DocumentsState): string {
  vi.stubGlobal('React', React);
  scopeHook.scope = scope;
  hook.state = state;
  return renderToStaticMarkup(React.createElement(DocumentsPage));
}

const textOf = (markup: string) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const listEntries = (markup: string) => Array.from(markup.matchAll(/<li\b/g)).length;

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  for (const rows of [db.follows, db.documents, db.towns, db.meetings, db.tablesRead, hook.scopes]) rows.length = 0;
  storeExample();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('GET /api/documents?scope=all (SRS-213.2)', () => {
  it('returns all 8 documents from Town A and Town B in one list, as in the SRS example', async () => {
    const { status, body } = await list('?scope=all');

    expect(status).toBe(200);
    expect(ids(body)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(new Set(body.documents.map((row: { town_name: string }) => row.town_name))).toEqual(new Set(['Town A', 'Town B']));
  });

  it('still returns only the 5 Town A documents without the scope', async () => {
    const { body } = await list();

    expect(ids(body)).toEqual([1, 2, 3, 4, 5]);
  });

  it('treats any other scope value as Towns I follow', async () => {
    const { body } = await list('?scope=everything');

    expect(ids(body)).toEqual([1, 2, 3, 4, 5]);
  });

  it('leaves out a town removed from the catalog', async () => {
    db.towns.push({ town_id: 3, name: 'Town C', meeting_time_zone: 'America/New_York', removed_at: '2026-10-01T00:00:00+00:00' });
    db.documents.push({
      document_id: 9, meeting_id: 109, town_id: 3, title: 'Document 9',
      retrieved_at: '2026-09-09T12:00:00+00:00', summary_status: 'Complete', document_type: 'Agenda',
    });

    const { body } = await list('?scope=all');

    expect(ids(body)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('lists every town for a user who follows zero towns, and still reports follows_towns false', async () => {
    db.follows.length = 0;

    const { body } = await list('?scope=all');

    expect(ids(body)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(body.follows_towns).toBe(false);
  });

  it('reads the towns once, with the names and time zones for every entry', async () => {
    const { body } = await list('?scope=all');

    expect(db.tablesRead).toEqual(['effective_followed_towns', 'towns', 'documents', 'meetings']);
    const six = body.documents.find((row: { document_id: number }) => row.document_id === 6);
    expect(six).toMatchObject({ town_name: 'Town B', meeting_time_zone: 'America/New_York', meeting_start_at: '2026-09-06T23:00:00+00:00' });
  });

  it('returns an empty list when the catalog has no supported town', async () => {
    db.towns.length = 0;

    const { body } = await list('?scope=all');

    expect(body).toEqual({ documents: [], follows_towns: true });
  });

  it('still requires sign-in', async () => {
    const response = await GET(new Request('http://localhost/api/documents?scope=all'));
    expect(response.status).toBe(401);
  });
});

describe('useDocuments: the address for each scope', () => {
  it('asks for every town only with All towns', () => {
    expect(documentsUrl('all')).toBe('/api/documents?scope=all');
    expect(documentsUrl('followed')).toBe('/api/documents');
  });
});

describe('Documents page: All towns (SRS-213.2)', () => {
  it('loads the documents for the selected scope', () => {
    render('all', { status: 'loading' });
    render('followed', { status: 'loading' });

    expect(hook.scopes).toEqual(['all', 'followed']);
  });

  it('shows all 8 documents, from both towns, in one list', () => {
    const markup = render('all', { status: 'loaded', documents: EIGHT, followsTowns: true });

    expect(Array.from(markup.matchAll(/<ul\b/g))).toHaveLength(1);
    expect(listEntries(markup)).toBe(8);
    expect(textOf(markup)).toContain('Town A');
    expect(textOf(markup)).toContain('Town B');
    expect(textOf(markup)).toContain('8 documents');
  });

  it('shows the list, not the setup message, to a user who follows zero towns', () => {
    const markup = render('all', { status: 'loaded', documents: EIGHT, followsTowns: false });

    expect(textOf(markup)).not.toContain(SETUP_MESSAGE);
    expect(listEntries(markup)).toBe(8);
  });

  it('still shows the setup message with Towns I follow selected (SRS-201.3)', () => {
    const markup = render('followed', { status: 'loaded', documents: [], followsTowns: false });

    expect(textOf(markup)).toContain(SETUP_MESSAGE);
    expect(listEntries(markup)).toBe(0);
  });

  it('names every town, not the followed ones, when All towns has no documents', () => {
    const all = render('all', { status: 'loaded', documents: [], followsTowns: true });
    expect(textOf(all)).toContain(ALL_TOWNS_EMPTY_MESSAGE);
    expect(textOf(all)).not.toContain(EMPTY_LIST_MESSAGE);

    const followed = render('followed', { status: 'loaded', documents: [], followsTowns: true });
    expect(textOf(followed)).toContain(EMPTY_LIST_MESSAGE);
  });
});
