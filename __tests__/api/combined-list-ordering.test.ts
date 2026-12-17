import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentScope } from '../../app/(app)/documents/ScopeControl';
import type { DocumentListEntry, DocumentsState } from '../../app/(app)/documents/useDocuments';

// SRS-213.3, MS, Combined list ordering: with "All towns" selected, the SRS-209.1
// sort (meeting date, newest first) runs across every town, with no grouping by town.

type Row = Record<string, string | number | null>;

const db = vi.hoisted(() => ({
  follows: [] as Row[],
  documents: [] as Row[],
  towns: [] as Row[],
  meetings: [] as Row[],
}));

// A small stand-in for the four tables GET /api/documents reads. order() sorts
// like the database, so the route gets the documents newest retrieved first.
vi.mock('../../lib/supabase', () => {
  function from(table: string) {
    const source: Row[] = ({ effective_followed_towns: db.follows, documents: db.documents, towns: db.towns, meetings: db.meetings } as Record<string, Row[]>)[table];
    if (!source) throw new Error(`No table ${table}`);
    let columns: string[] = [];
    const filters: ((row: Row) => boolean)[] = [];
    const orders: { column: string; ascending: boolean }[] = [];
    let rangeFrom = 0;
    let rangeTo = Infinity;
    const builder = {
      select(list: string) { columns = list.split(',').map((name) => name.trim()); return builder; },
      eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return builder; },
      in(column: string, values: unknown[]) { filters.push((row) => values.includes(row[column])); return builder; },
      is(column: string, value: unknown) { filters.push((row) => (row[column] ?? null) === value); return builder; },
      order(column: string, options?: { ascending?: boolean }) { orders.push({ column, ascending: options?.ascending ?? true }); return builder; },
      range(from: number, to: number) { rangeFrom = from; rangeTo = to; return builder; },
      then(resolve: (value: { data: Row[]; error: null }) => unknown) {
        const rows = source.filter((row) => filters.every((keep) => keep(row)));
        rows.sort((a, b) => {
          for (const { column, ascending } of orders) {
            const left = a[column] ?? '';
            const right = b[column] ?? '';
            if (left !== right) return (left < right ? -1 : 1) * (ascending ? 1 : -1);
          }
          return 0;
        });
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

const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentsState }));
vi.mock('../../app/(app)/documents/useDocuments', () => ({ useDocuments: () => hook.state }));
const scopeHook = vi.hoisted(() => ({ scope: 'all' as DocumentScope }));
vi.mock('../../app/(app)/documents/useDocumentScope', () => ({
  useDocumentScope: () => ({ scope: scopeHook.scope, setScope: () => {} }),
}));

import { GET } from '../../app/api/documents/route';
import DocumentsPage from '../../app/(app)/documents/page';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

function town(id: number, name: string) {
  db.towns.push({ town_id: id, name, meeting_time_zone: 'America/New_York', removed_at: null });
}

// One document of a town's meeting on the given day (6:00 PM Eastern), retrieved on retrievedDay.
function storeDocument(id: number, townId: number, meetingDay: string, retrievedDay: string) {
  db.documents.push({
    document_id: id, meeting_id: 100 + id, town_id: townId, title: `Document ${id}`,
    retrieved_at: `2026-${retrievedDay}T12:00:00+00:00`, summary_status: 'Complete', document_type: 'Agenda',
  });
  db.meetings.push({ meeting_id: 100 + id, start_at: `2026-${meetingDay}T22:00:00+00:00` });
}

async function allTowns(): Promise<{ document_id: number; town_name: string }[]> {
  const response = await GET(new Request('http://localhost/api/documents?scope=all', { headers: { Authorization: 'Bearer token' } }));
  return (await response.json()).documents;
}

function entry(id: number, townName: string, meetingDay: string): DocumentListEntry {
  return {
    document_id: id, title: `Document ${id}`, town_id: townName === 'Town A' ? 1 : 2, meeting_id: 100 + id,
    retrieved_at: '2026-09-01T12:00:00+00:00', summary_status: 'Complete', document_type: 'Agenda', town_name: townName,
    meeting_start_at: `2026-${meetingDay}T22:00:00+00:00`, meeting_time_zone: 'America/New_York', body_name: null,
  };
}

function render(documents: DocumentListEntry[]): string {
  vi.stubGlobal('React', React);
  hook.state = { status: 'loaded', documents, followsTowns: true };
  return renderToStaticMarkup(React.createElement(DocumentsPage));
}

const titlesInOrder = (markup: string) => Array.from(markup.matchAll(/href="\/documents\/\d+">([^<]*)<\/a>/g), ([, title]) => title);

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  for (const rows of [db.follows, db.documents, db.towns, db.meetings]) rows.length = 0;
  town(1, 'Town A');
  town(2, 'Town B');
  db.follows.push({ user_id: 'user-1', town_id: 1 });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('GET /api/documents?scope=all: one order across towns (SRS-213.3)', () => {
  it('puts the Town B 09/12 document above the Town A 09/10 document, as in the SRS example', async () => {
    storeDocument(1, 1, '09-10', '09-20');
    storeDocument(2, 2, '09-12', '09-13');

    const documents = await allTowns();

    expect(documents.map((row) => [row.document_id, row.town_name])).toEqual([[2, 'Town B'], [1, 'Town A']]);
  });

  it('interleaves the towns by meeting date instead of grouping them', async () => {
    storeDocument(1, 1, '09-15', '09-01');
    storeDocument(2, 2, '09-14', '09-02');
    storeDocument(3, 1, '09-13', '09-03');
    storeDocument(4, 2, '09-12', '09-04');

    const documents = await allTowns();

    expect(documents.map((row) => row.town_name)).toEqual(['Town A', 'Town B', 'Town A', 'Town B']);
    expect(documents.map((row) => row.document_id)).toEqual([1, 2, 3, 4]);
  });

  it('sorts by meeting date, not by when each town was retrieved', async () => {
    // Town A was retrieved last, but its meetings are older.
    storeDocument(1, 2, '09-20', '09-01');
    storeDocument(2, 1, '09-05', '09-30');

    const documents = await allTowns();

    expect(documents.map((row) => row.document_id)).toEqual([1, 2]);
  });

  it('keeps documents of meetings that start at the same time newest retrieved first, whatever their town', async () => {
    storeDocument(1, 1, '09-10', '09-11');
    storeDocument(2, 2, '09-10', '09-12');
    storeDocument(3, 1, '09-10', '09-13');

    const documents = await allTowns();

    expect(documents.map((row) => row.document_id)).toEqual([3, 2, 1]);
  });
});

describe('Documents page: All towns order (SRS-213.3)', () => {
  it('shows the Town B 09/12 entry above the Town A 09/10 entry, in the API order', () => {
    const markup = render([entry(2, 'Town B', '09-12'), entry(1, 'Town A', '09-10')]);

    expect(titlesInOrder(markup)).toEqual(['Document 2', 'Document 1']);
  });

  it('shows one list with no heading per town', () => {
    const markup = render([entry(1, 'Town A', '09-15'), entry(2, 'Town B', '09-14'), entry(3, 'Town A', '09-13')]);

    expect(Array.from(markup.matchAll(/<ul\b/g))).toHaveLength(1);
    expect(markup).not.toMatch(/<h[2-6]\b/);
    expect(titlesInOrder(markup)).toEqual(['Document 1', 'Document 2', 'Document 3']);
    expect(markup).toContain('Newest first');
  });
});
