import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentListEntry, DocumentsState } from '../../app/(app)/documents/useDocuments';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type Row = Record<string, unknown>;

// Bug 1109: the Documents list and the Meetings list were cut off at 1,000 rows. The real routes and
// the real Documents page run here over a stand-in database that behaves like Supabase in the two ways
// that matter: one request returns at most 1,000 rows, and a request whose address is too long (an `in`
// filter holding thousands of ids) is refused. The stand-in's address limit is deliberately low, to
// catch id lists that grow with the data.
const MAX_ROWS = 1000;
const MAX_FILTER_CHARS = 8000;
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, requests: [] as string[], refused: 0, failTable: null as string | null, failNth: 0 }));
const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentsState }));

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  const sorts: { column: string; ascending: boolean; nullsFirst?: boolean }[] = [];
  let columns: string[] | null = null;
  let from = 0;
  let to = Infinity;
  let refused = false;

  function run(): { data: Row[] | null; error: { message: string } | null } {
    db.requests.push(table);
    if (db.failTable === table && db.requests.filter((name) => name === table).length === db.failNth) {
      return { data: null, error: { message: 'connection reset: secret database detail' } };
    }
    if (refused) {
      db.refused += 1;
      return { data: null, error: { message: 'Request-URI Too Long' } };
    }
    // effective_followed_towns is the view from supabase/schema.sql (bug #1082): a user's own follows plus
    // the towns their organization shares. These users belong to no organization, so it is their own follows.
    const source = table === 'effective_followed_towns' ? db.tables.user_followed_towns : db.tables[table];
    const matching = (source ?? []).filter((row) => filters.every((match) => match(row)));
    const sorted = [...matching].sort((a, b) => {
      for (const { column, ascending, nullsFirst } of sorts) {
        const x = a[column] as string | number | null;
        const y = b[column] as string | number | null;
        if (x === y) continue;
        if (x === null || x === undefined) return nullsFirst ? -1 : 1;
        if (y === null || y === undefined) return nullsFirst ? 1 : -1;
        return (x < y ? -1 : 1) * (ascending ? 1 : -1);
      }
      // Like PostgreSQL: rows that tie on every column asked for come back in an unspecified order, which
      // here changes with every request. A read that pages without a total order loses or repeats rows.
      const spin = (row: Row) => (Number(row.meeting_id ?? row.document_id) * 7919 + db.requests.length * 104729) % 1000003;
      return spin(a) - spin(b);
    });
    // Like Supabase: a request returns at most 1,000 rows, however many match, and says nothing.
    const window = sorted.slice(from, Math.min(to + 1, from + MAX_ROWS));
    return { data: window.map((row) => (columns ? Object.fromEntries(columns.map((name) => [name, row[name]])) : { ...row })), error: null };
  }

  const builder: Record<string, unknown> = {
    select(selected?: string) {
      if (selected) columns = selected.split(',').map((name) => name.trim());
      return builder;
    },
    eq: (column: string, value: unknown) => (filters.push((row) => row[column] === value), builder),
    in: (column: string, values: unknown[]) => {
      if (`${column}=in.(${values.join(',')})`.length > MAX_FILTER_CHARS) refused = true;
      filters.push((row) => values.includes(row[column]));
      return builder;
    },
    is: (column: string, value: unknown) => (filters.push((row) => (row[column] ?? null) === value), builder),
    order: (column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) => (
      sorts.push({ column, ascending: options?.ascending ?? true, nullsFirst: options?.nullsFirst }), builder
    ),
    range: (start: number, end: number) => ((from = start), (to = end), builder),
    limit: (count: number) => ((to = from + count - 1), builder),
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
  };
  return builder;
}

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: {
      getUser: async (token: string) =>
        token === 'resident-token'
          ? { data: { user: { id: 'resident-1', email: 'resident@example.com' } }, error: null }
          : { data: { user: null }, error: { message: 'Invalid token' } },
    },
    from: (table: string) => query(table),
  })),
}));
vi.mock('../../app/(app)/documents/useDocuments', () => ({ useDocuments: () => hook.state }));

import { GET as listDocuments } from '../../app/api/documents/route';
import { GET as listMeetings } from '../../app/api/meetings/route';
import DocumentsPage from '../../app/(app)/documents/page';

const DOCUMENTS = 1200;
const MEETINGS = 1100;

// Stand-in ids are six digits, like a database that has run for years, so the id lists are long.
const meetingIdOf = (n: number) => 100000 + n;
const dayOf = (n: number) => new Date(Date.UTC(2023, 0, 1 + n, 16)).toISOString();

function seed() {
  db.requests.length = 0;
  db.refused = 0;
  db.failTable = null;
  db.tables = {
    towns: [
      { town_id: 1, name: 'Salem', meeting_time_zone: 'America/New_York', removed_at: null },
      { town_id: 2, name: 'Brookline', meeting_time_zone: 'America/New_York', removed_at: null },
    ],
    user_followed_towns: [{ user_id: 'resident-1', town_id: 1 }, { user_id: 'resident-1', town_id: 2 }],
    governing_bodies: [],
    meetings: [],
    documents: [],
  };
}

// 1,200 documents, each with its own meeting on its own day. Higher n is newer in every way, so a read
// cut at 1,000 rows loses the oldest 200 (n = 1 to 200).
function seedDocuments() {
  seed();
  db.tables.meetings = Array.from({ length: DOCUMENTS }, (_, i) => ({
    meeting_id: meetingIdOf(i + 1), town_id: (i % 2) + 1, title: `Meeting ${i + 1}`, source_body_name: 'City Council', body_id: null, start_at: dayOf(i + 1),
  }));
  db.tables.documents = Array.from({ length: DOCUMENTS }, (_, i) => ({
    document_id: i + 1, town_id: (i % 2) + 1, meeting_id: meetingIdOf(i + 1), title: `Document ${i + 1}`, document_type: 'Agenda', summary_status: 'Complete',
    retrieved_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
  }));
}

// 1,100 meetings and 1,200 documents: the first 100 meetings hold two documents, the rest one.
function seedMeetings() {
  seed();
  db.tables.meetings = Array.from({ length: MEETINGS }, (_, i) => ({
    meeting_id: meetingIdOf(i + 1), town_id: (i % 2) + 1, title: `Meeting ${i + 1}`, source_body_name: 'City Council', source_start_time: dayOf(i + 1), start_at: dayOf(i + 1),
    location: null, online_link: null, source_url: null,
  }));
  db.tables.documents = Array.from({ length: DOCUMENTS }, (_, i) => ({
    document_id: i + 1, town_id: (i % 2) + 1, meeting_id: meetingIdOf(i < 100 ? i + 1 : i - 99), title: `Document ${i + 1}`,
  }));
}

const get = (path: string) => new Request(`http://localhost${path}`, { headers: { authorization: 'Bearer resident-token' } });

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('Bug 1109: the Documents list returns every document, however many there are', () => {
  it('returns all 1,200 documents with All towns, none dropped, each once', async () => {
    seedDocuments();

    const response = await listDocuments(get('/api/documents?scope=all'));
    const documents = (await response.json()).documents as DocumentListEntry[];

    expect(response.status).toBe(200);
    expect(documents).toHaveLength(DOCUMENTS);
    expect(new Set(documents.map((doc) => doc.document_id)).size).toBe(DOCUMENTS);
    expect(Math.min(...documents.map((doc) => doc.document_id))).toBe(1);
  });

  it('returns all 1,200 for the towns the resident follows too', async () => {
    seedDocuments();

    const documents = (await (await listDocuments(get('/api/documents'))).json()).documents as DocumentListEntry[];

    expect(documents).toHaveLength(DOCUMENTS);
  });

  it('keeps the order: newest meeting first', async () => {
    seedDocuments();

    const documents = (await (await listDocuments(get('/api/documents?scope=all'))).json()).documents as DocumentListEntry[];

    expect(documents.map((doc) => doc.document_id)).toEqual(Array.from({ length: DOCUMENTS }, (_, i) => DOCUMENTS - i));
  });

  it('gives every entry its town, meeting date and body, including the oldest', async () => {
    seedDocuments();

    const documents = (await (await listDocuments(get('/api/documents?scope=all'))).json()).documents as DocumentListEntry[];
    const oldest = documents.find((doc) => doc.document_id === 1)!;

    expect(oldest.town_name).toBe('Salem');
    expect(oldest.meeting_start_at).toBe(dayOf(1));
    expect(documents.every((doc) => doc.meeting_start_at !== null && doc.town_name !== null)).toBe(true);
  });

  it('is not refused by the database: no request carries an id list too long for its address', async () => {
    seedDocuments();

    const response = await listDocuments(get('/api/documents?scope=all'));

    expect(db.refused).toBe(0);
    expect(response.status).toBe(200);
  });

  it('shows "1200 documents" and 1,200 entries on the Documents page', async () => {
    seedDocuments();
    const documents = (await (await listDocuments(get('/api/documents?scope=all'))).json()).documents as DocumentListEntry[];
    hook.state = { status: 'loaded', documents, followsTowns: true };
    vi.stubGlobal('React', React);

    const markup = renderToStaticMarkup(React.createElement(DocumentsPage));

    expect(markup.match(/<li\b/g)).toHaveLength(DOCUMENTS);
    expect(markup).toContain('>1200 documents<');
    vi.unstubAllGlobals();
    hook.state = { status: 'loading' };
  });
});

describe('Bug 1109: the Meetings list returns every meeting with the right document count', () => {
  it('returns all 1,100 meetings, none dropped', async () => {
    seedMeetings();

    const response = await listMeetings(get('/api/meetings'));
    const meetings = (await response.json()).meetings as { meeting_id: number; document_count: number }[];

    expect(response.status).toBe(200);
    expect(meetings).toHaveLength(MEETINGS);
    expect(new Set(meetings.map((meeting) => meeting.meeting_id)).size).toBe(MEETINGS);
  });

  it("gives each meeting the number of its own documents, so the 1,200 documents are all counted", async () => {
    seedMeetings();
    const expected = new Map<number, number>();
    for (const row of db.tables.documents) expected.set(row.meeting_id as number, (expected.get(row.meeting_id as number) ?? 0) + 1);

    const meetings = (await (await listMeetings(get('/api/meetings'))).json()).meetings as { meeting_id: number; document_count: number }[];

    expect(meetings.reduce((sum, meeting) => sum + meeting.document_count, 0)).toBe(DOCUMENTS);
    for (const meeting of meetings) expect(meeting.document_count).toBe(expected.get(meeting.meeting_id) ?? 0);
  });

  it('is not refused by the database for a long meeting id list', async () => {
    seedMeetings();

    const response = await listMeetings(get('/api/meetings'));

    expect(db.refused).toBe(0);
    expect(response.status).toBe(200);
  });
});

describe('Bug 1109: paging keeps every row when many rows tie on the sort column', () => {
  it('returns each of 1,100 meetings once when all of them start at the same time', async () => {
    seedMeetings();
    for (const meeting of db.tables.meetings) Object.assign(meeting, { start_at: dayOf(1), source_start_time: dayOf(1) });

    const meetings = (await (await listMeetings(get('/api/meetings'))).json()).meetings as { meeting_id: number }[];

    expect(meetings).toHaveLength(MEETINGS);
    expect(new Set(meetings.map((meeting) => meeting.meeting_id)).size).toBe(MEETINGS);
  });

  it('returns each of 1,200 documents once when all of them were retrieved at the same time', async () => {
    seedDocuments();
    for (const document of db.tables.documents) document.retrieved_at = '2026-01-01T00:00:00.000Z';

    const documents = (await (await listDocuments(get('/api/documents?scope=all'))).json()).documents as DocumentListEntry[];

    expect(documents).toHaveLength(DOCUMENTS);
    expect(new Set(documents.map((doc) => doc.document_id)).size).toBe(DOCUMENTS);
  });
});

describe('Bug 1109: a failed block ends the read with the same fixed message as before', () => {
  it('answers the Documents list with the fixed message when the second block of documents fails', async () => {
    seedDocuments();
    db.failTable = 'documents';
    db.failNth = 2;

    const response = await listDocuments(get('/api/documents?scope=all'));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Documents could not be loaded. Please try again.' });
  });

  it('answers the Meetings list with the fixed message when the second block of documents fails', async () => {
    seedMeetings();
    db.failTable = 'documents';
    db.failNth = 2;

    const response = await listMeetings(get('/api/meetings'));
    const text = JSON.stringify(await response.json());

    expect(response.status).toBe(500);
    expect(text).toContain('The meetings could not be loaded. Please try again.');
    expect(text).not.toContain('secret database detail');
  });
});

describe('Bug 1109: smaller lists are unchanged', () => {
  it('returns 3 documents and 2 meetings as before', async () => {
    seed();
    db.tables.meetings = [1, 2].map((n) => ({ meeting_id: meetingIdOf(n), town_id: 1, title: `Meeting ${n}`, source_body_name: null, body_id: null, source_start_time: dayOf(n), start_at: dayOf(n), location: null, online_link: null, source_url: null }));
    db.tables.documents = [1, 2, 3].map((n) => ({ document_id: n, town_id: 1, meeting_id: meetingIdOf(n === 3 ? 2 : n), title: `Document ${n}`, document_type: 'Agenda', summary_status: 'Complete', retrieved_at: dayOf(n) }));

    const documents = (await (await listDocuments(get('/api/documents'))).json()).documents as DocumentListEntry[];
    const meetings = (await (await listMeetings(get('/api/meetings'))).json()).meetings as { document_count: number }[];

    expect(documents).toHaveLength(3);
    expect(meetings.map((meeting) => meeting.document_count).sort()).toEqual([1, 2]);
  });
});
