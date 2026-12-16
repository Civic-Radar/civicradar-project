import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingFilesListing, MeetingListing } from '../../lib/sources/types';
import type { DocumentListEntry, DocumentsState } from '../../app/(app)/documents/useDocuments';

// @types/react-dom is not installed, so react-dom/server is loaded with only the
// one function this file uses typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type Row = Record<string, unknown>;

// SRS-208.4: a scheduled check that cannot reach CivicClerk keeps every document already retrieved.
// The real scheduled check and the real Documents list run here over one in-memory database. The
// source client is replaced by functions that fail. The database records and applies any delete, and
// there is no Storage, so a delete of a document, meeting or stored file would fail the tests.
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  writes: [] as string[],
  nextId: { source_checks: 1, meetings: 5000 } as Record<string, number>,
}));
const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentsState }));

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  const sorts: { column: string; ascending: boolean }[] = [];
  let max = Infinity;
  let rangeFrom = 0;
  let rangeTo = Infinity;
  let columns: string[] | null = null;
  let operation: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
  let payload: Row | Row[] = [];
  let upsertKey: string[] = [];
  let updateValues: Row = {};
  let written: Row[] = [];

  const project = (row: Row) => (columns ? Object.fromEntries(columns.map((name) => [name, row[name]])) : { ...row });

  function run(): { data: Row[]; error: null } {
    const rows = (db.tables[table] ??= []);
    if (operation === 'insert') {
      db.writes.push(`${table}.insert`);
      // A single row, or several at once (the collection results).
      written = (Array.isArray(payload) ? payload : [payload]).map((incoming) => {
        const stored = { ...incoming } as Row;
        if (table === 'source_checks') Object.assign(stored, { check_id: db.nextId.source_checks++, started_at: '2026-12-10T11:00:00.000Z', ended_at: null, changes_found: null });
        rows.push(stored);
        return stored;
      });
      return { data: written, error: null };
    }
    if (operation === 'upsert') {
      db.writes.push(`${table}.upsert`);
      written = (payload as Row[]).map((incoming) => {
        const existing = rows.find((row) => upsertKey.every((key) => row[key] === incoming[key]));
        if (existing) return Object.assign(existing, incoming);
        const stored = { ...incoming, meeting_id: db.nextId.meetings++ };
        rows.push(stored);
        return stored;
      });
      return { data: written, error: null };
    }
    const matching = rows.filter((row) => filters.every((match) => match(row)));
    if (operation === 'delete') {
      db.writes.push(`${table}.delete`);
      db.tables[table] = rows.filter((row) => !matching.includes(row));
      return { data: [], error: null };
    }
    if (operation === 'update') {
      db.writes.push(`${table}.update`);
      for (const row of matching) Object.assign(row, updateValues);
      return { data: [], error: null };
    }
    const sorted = [...matching].sort((a, b) => {
      for (const { column, ascending } of sorts) {
        if (a[column] === b[column]) continue;
        return ((a[column] as string | number) < (b[column] as string | number) ? -1 : 1) * (ascending ? 1 : -1);
      }
      return 0;
    });
    return { data: sorted.slice(rangeFrom, rangeTo + 1).slice(0, max).map(project), error: null };
  }

  const builder: Record<string, unknown> = {
    select(selected?: string) {
      if (selected && operation === 'select') columns = selected.split(',').map((name) => name.trim());
      else if (selected) columns = selected.split(',').map((name) => name.trim());
      return builder;
    },
    insert(row: Row | Row[]) { operation = 'insert'; payload = row; return builder; },
    upsert(rows: Row[], options?: { onConflict?: string }) { operation = 'upsert'; payload = rows; upsertKey = (options?.onConflict ?? '').split(','); return builder; },
    update(values: Row) { operation = 'update'; updateValues = values; return builder; },
    delete() { operation = 'delete'; return builder; },
    eq: (column: string, value: unknown) => (filters.push((row) => row[column] === value), builder),
    in: (column: string, values: unknown[]) => (filters.push((row) => values.includes(row[column])), builder),
    is: (column: string, value: unknown) => (filters.push((row) => (row[column] ?? null) === value), builder),
    not: (column: string, _operator: string, value: unknown) => (filters.push((row) => (row[column] ?? null) !== value), builder),
    gte: (column: string, value: string) => (filters.push((row) => String(row[column]) >= value), builder),
    lte: (column: string, value: string) => (filters.push((row) => String(row[column]) <= value), builder),
    order: (column: string, options?: { ascending?: boolean }) => (sorts.push({ column, ascending: options?.ascending ?? true }), builder),
    limit: (count: number) => ((max = count), builder),
    range: (from: number, to: number) => ((rangeFrom = from), (rangeTo = to), builder),
    maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
    single: async () => ({ data: run().data[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
  };
  return builder;
}

const client = {
  auth: {
    getUser: async (token: string) =>
      token === 'resident-token'
        ? { data: { user: { id: 'resident-1', email: 'resident@example.com' } }, error: null }
        : { data: { user: null }, error: { message: 'Invalid token' } },
  },
  // Only the tables a check and the list use, and no storage.
  from: (table: string) => query(table),
  rpc: async (name: string) => (db.writes.push(`rpc.${name}`), { data: null, error: null }),
};

vi.mock('../../lib/supabase', () => ({ getSupabaseClient: vi.fn(() => client) }));
vi.mock('../../lib/sources/civicclerk', () => ({
  fetchMeetings: vi.fn(),
  fetchMeetingFiles: vi.fn(),
  fetchMeetingRecordings: vi.fn(),
  fetchAgendaItems: vi.fn(),
  downloadFile: vi.fn(),
}));
vi.mock('../../lib/tagPendingMeetings', () => ({ tagPendingMeetings: vi.fn(async () => null) }));
vi.mock('../../app/(app)/documents/useDocuments', () => ({ useDocuments: () => hook.state }));

import { downloadFile, fetchMeetingFiles, fetchMeetings } from '../../lib/sources/civicclerk';
import { POST as scheduledCheck } from '../../app/api/retrieval/scheduled/route';
import { GET as listDocuments } from '../../app/api/documents/route';
import DocumentsPage from '../../app/(app)/documents/page';

const SALEM = 1;
const COUNT = 40;
const UNREACHABLE = new Error('CivicClerk could not be reached: fetch failed');

// 40 documents already retrieved, one per meeting, as retrieval stores them.
function seed() {
  db.writes.length = 0;
  db.nextId = { source_checks: 1, meetings: 5000 };
  db.tables = {
    towns: [{ town_id: SALEM, name: 'Salem', source_account_id: 'salemma', meeting_time_zone: 'America/New_York', provides_agenda_items: false, provides_recordings: false, removed_at: null }],
    effective_followed_towns: [{ user_id: 'resident-1', town_id: SALEM }],
    governing_bodies: [],
    source_checks: [],
    source_check_collections: [],
    meetings: Array.from({ length: COUNT }, (_, i) => ({
      meeting_id: 1000 + i + 1, town_id: SALEM, source_meeting_id: String(i + 1), title: `Meeting ${i + 1}`, source_body_name: 'City Council', body_id: null,
      start_at: `2026-10-${String((i % 28) + 1).padStart(2, '0')}T16:00:00+00:00`, unlisted_at: null, is_canceled: false,
    })),
    documents: Array.from({ length: COUNT }, (_, i) => ({
      document_id: i + 1, meeting_id: 1000 + i + 1, town_id: SALEM, title: `Document ${i + 1}`, document_type: i % 2 ? 'Packet' : 'Agenda',
      retrieved_at: `2026-10-${String((i % 28) + 1).padStart(2, '0')}T12:00:00+00:00`, summary_status: 'Complete', source_file_id: String(500 + i), storage_path: `1/${500 + i}.pdf`,
      mime_type: 'application/pdf', summary_text: 'A summary.', summary_generated_at: '2026-10-30T12:00:00+00:00', source_url: 'https://example.test/e',
    })),
  };
}

function runScheduledCheck() {
  return scheduledCheck(new Request('http://localhost/api/retrieval/scheduled', { method: 'POST', headers: { 'x-retrieval-schedule-secret': 'test-schedule-secret' } }));
}

async function documentsPage(): Promise<DocumentListEntry[]> {
  const response = await listDocuments(new Request('http://localhost/api/documents', { headers: { authorization: 'Bearer resident-token' } }));
  expect(response.status).toBe(200);
  return (await response.json()).documents as DocumentListEntry[];
}

const documentRows = () => db.tables.documents.map((row) => ({ ...row }));

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  vi.stubEnv('RETRIEVAL_SCHEDULE_SECRET', 'test-schedule-secret');
  seed();
  vi.mocked(fetchMeetings).mockReset().mockRejectedValue(UNREACHABLE);
  vi.mocked(fetchMeetingFiles).mockReset().mockRejectedValue(UNREACHABLE);
  vi.mocked(downloadFile).mockReset().mockRejectedValue(UNREACHABLE);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('A scheduled check that cannot reach CivicClerk keeps the documents (SRS-208.4)', () => {
  it('leaves 40 stored documents as 40, unchanged, after a check that fails', async () => {
    const before = documentRows();

    const response = await runScheduledCheck();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.towns).toEqual([{ townId: SALEM, status: 'failed' }]);
    expect(body.totals).toMatchObject({ checked: 0, failed: 1 });
    expect(db.tables.documents).toHaveLength(COUNT);
    expect(documentRows()).toEqual(before);
  });

  it('still lists all 40 documents on the Documents page after the failed check', async () => {
    const listedBefore = await documentsPage();
    await runScheduledCheck();
    const listedAfter = await documentsPage();

    expect(listedBefore).toHaveLength(COUNT);
    expect(listedAfter).toHaveLength(COUNT);
    expect(listedAfter).toEqual(listedBefore);
    expect(new Set(listedAfter.map((doc) => doc.document_id)).size).toBe(COUNT);
  });

  it('renders all 40 entries on the page, with "40 documents", from the list the API returns after the failed check', async () => {
    await runScheduledCheck();
    hook.state = { status: 'loaded', documents: await documentsPage(), followsTowns: true };
    vi.stubGlobal('React', React);

    const markup = renderToStaticMarkup(React.createElement(DocumentsPage));

    expect(markup.match(/<li\b/g)).toHaveLength(COUNT);
    expect(markup).toContain('>40 documents<');
    expect(markup).not.toContain('could not be loaded');
    vi.unstubAllGlobals();
    hook.state = { status: 'loading' };
  });

  it('keeps all 40 after several failed checks in a row', async () => {
    for (let run = 0; run < 3; run += 1) await runScheduledCheck();

    expect(await documentsPage()).toHaveLength(COUNT);
    expect(db.tables.source_checks).toHaveLength(3);
  });

  it('writes nothing to documents or meetings, and deletes nothing, when the meeting listing fails', async () => {
    await runScheduledCheck();

    expect(db.writes.filter((write) => write.startsWith('documents.') || write.startsWith('meetings.'))).toEqual([]);
    expect(db.writes.some((write) => write.includes('delete'))).toBe(false);
    // The failure is recorded where it belongs: the check row is closed and its collections are Failed (SRS-222.2).
    expect(db.tables.source_checks[0].ended_at).not.toBeNull();
    expect(db.tables.source_check_collections.map((row) => row.result)).toEqual(['Failed', 'Failed', 'Unsupported', 'Unsupported']);
  });

  it('makes no file request and starts no summary when the source cannot be reached', async () => {
    await runScheduledCheck();

    expect(fetchMeetingFiles).not.toHaveBeenCalled();
    expect(downloadFile).not.toHaveBeenCalled();
    expect(db.writes.some((write) => write.startsWith('summary_attempts'))).toBe(false);
  });

  it('keeps all 40 when the meetings are read but the file listing fails', async () => {
    const meeting: MeetingListing = {
      meetings: [{ sourceMeetingId: '41', title: 'New meeting', sourceBodyId: '1', sourceBodyName: 'City Council', sourceStartTime: '2026-12-10T19:00:00Z', location: null, onlineLink: null, sourceUrl: null }],
      complete: true,
      pagesRead: 1,
    };
    vi.mocked(fetchMeetings).mockReset().mockResolvedValue(meeting);

    const body = await (await runScheduledCheck()).json();

    expect(body.towns).toEqual([{ townId: SALEM, status: 'failed' }]);
    expect(db.tables.documents).toHaveLength(COUNT);
    expect(await documentsPage()).toHaveLength(COUNT);
    // The new meeting was saved before the file listing failed; no document was touched.
    expect(db.writes.filter((write) => write.startsWith('documents.'))).toEqual([]);
  });

  it('keeps all 40 when the listing stops part way, and does not mark the meetings it left out', async () => {
    const partial: MeetingListing = { meetings: [], complete: false, pagesRead: 1 };
    const noFiles: MeetingFilesListing = { filesByMeeting: new Map(), complete: false, pagesRead: 1 };
    vi.mocked(fetchMeetings).mockReset().mockResolvedValue(partial);
    vi.mocked(fetchMeetingFiles).mockReset().mockResolvedValue(noFiles);

    await runScheduledCheck();

    expect(await documentsPage()).toHaveLength(COUNT);
    expect(db.tables.meetings.every((meeting) => meeting.unlisted_at === null)).toBe(true);
    expect(db.writes.some((write) => write === 'rpc.process_successful_check')).toBe(false);
  });

  it('keeps all 40 documents for a resident who follows the town, and leaves the town on the list', async () => {
    await runScheduledCheck();

    expect(db.tables.towns).toHaveLength(1);
    expect(db.tables.effective_followed_towns).toHaveLength(1);
    expect((await documentsPage()).every((doc) => doc.town_name === 'Salem')).toBe(true);
  });
});
