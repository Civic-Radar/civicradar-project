import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingDetailsState } from '../../app/(app)/meetings/[id]/useMeetingDetails';
import type { MeetingsListState } from '../../app/(app)/meetings/useMeetingsList';

// @types/react-dom is not installed, so react-dom/server is loaded with only the
// one function this file uses typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type Row = Record<string, unknown>;

// SRS-220.8: a retrieved meeting keeps its record when the source lists no documents for it. The real
// retrieval run (the CivicClerk client, saveMeetings, retrieveDocuments, the unlisted-meeting step), the real
// meetings routes and the real pages run over one in-memory database. Only the network is stubbed.
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  writes: [] as string[],
  nextId: { source_checks: 1, meetings: 5000 } as Record<string, number>,
}));
const hooks = vi.hoisted(() => ({ detail: { status: 'loading' } as MeetingDetailsState, list: { status: 'loading' } as MeetingsListState }));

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
vi.mock('../../app/(app)/meetings/[id]/useMeetingDetails', () => ({ useMeetingDetails: () => hooks.detail }));
vi.mock('../../app/(app)/meetings/useMeetingsList', () => ({ useMeetingsList: () => hooks.list }));
vi.mock('../../app/admin/retrieval/useIsAdministrator', () => ({ useIsAdministrator: () => false }));

import { fetchMeetingFiles, fetchMeetings } from '../../lib/sources/civicclerk';
import { downloadFile, fetchAgendaItems } from '../../lib/sources/civicclerk';
import { runTownRetrieval, type RetrievalRunTown } from '../../lib/retrieval/runTownRetrieval';
import { GET as listMeetings } from '../../app/api/meetings/route';
import { GET as getMeeting } from '../../app/api/meetings/[id]/route';
import MeetingDetailsPage from '../../app/(app)/meetings/[id]/page';
import MeetingsPage from '../../app/(app)/meetings/page';

const SALEM = 1;
const SALEM_TOWN: RetrievalRunTown = {
  town_id: SALEM, source_account_id: 'salemma', meeting_time_zone: 'America/New_York', provides_agenda_items: false, provides_recordings: false,
};
const NOW = () => new Date('2026-12-12T12:00:00Z');
const NO_DOCUMENTS = 'No documents have been published for this meeting yet.';

// CivicClerk's two passes (meetings, files) read the same event pages, so one stand-in answers both.
function stubSource(events: unknown[]) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    if (!String(input).startsWith('https://salemma.api.civicclerk.com/v1/Events?')) throw new Error(`Unexpected URL: ${String(input)}`);
    return new Response(JSON.stringify({ value: events }), { status: 200 });
  }));
}

function event(id: number, startDateTime: string, publishedFiles: unknown[] = []) {
  return { id, eventName: `Meeting ${id}`, startDateTime, categoryName: 'City Council', publishedFiles };
}

const FUTURE = '2027-01-04T18:00:00Z'; // after the run's "now" of 2026-12-12

function retrieve() {
  return runTownRetrieval(client as never, SALEM_TOWN, { fetchMeetings, fetchMeetingFiles, fetchAgendaItems, downloadFile }, { maxPages: 5, now: NOW });
}

function seed() {
  db.writes.length = 0;
  db.nextId = { source_checks: 1, meetings: 5000 };
  db.tables = {
    towns: [{ town_id: SALEM, name: 'Salem', source_account_id: 'salemma', meeting_time_zone: 'America/New_York', provides_agenda_items: false, provides_recordings: false, removed_at: null }],
    governing_bodies: [], source_checks: [], source_check_collections: [], meetings: [], documents: [],
  };
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  seed();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const meetingRow = (sourceId: string) => db.tables.meetings.find((row) => row.source_meeting_id === sourceId);
const documentsOf = (meetingId: unknown) => db.tables.documents.filter((row) => row.meeting_id === meetingId);

describe('A meeting the source lists with no documents keeps its record (SRS-220.8)', () => {
  it('stores a future meeting with zero published documents, with zero linked documents', async () => {
    stubSource([event(1199, FUTURE)]);

    const result = await retrieve();

    expect(result).toEqual({ ok: true, saved: 1, complete: true });
    const row = meetingRow('1199');
    expect(row).toMatchObject({ town_id: SALEM, source_meeting_id: '1199', title: 'Meeting 1199', unlisted_at: null });
    expect(Date.parse(row?.start_at as string)).toBeGreaterThan(NOW().getTime());
    expect(documentsOf(row?.meeting_id)).toEqual([]);
    expect(db.tables.documents).toHaveLength(0);
  });

  it('stores a past meeting with no documents too', async () => {
    stubSource([event(1100, '2026-06-11T19:00:00Z')]);

    await retrieve();

    expect(meetingRow('1100')).toBeDefined();
    expect(db.tables.documents).toHaveLength(0);
  });

  it('keeps one record per meeting across a repeat retrieval, still with no documents and not marked as no longer listed', async () => {
    stubSource([event(1199, FUTURE)]);

    await retrieve();
    const idAfterFirst = meetingRow('1199')?.meeting_id;
    await retrieve();

    expect(db.tables.meetings).toHaveLength(1);
    expect(meetingRow('1199')).toMatchObject({ meeting_id: idAfterFirst, unlisted_at: null });
    expect(db.tables.documents).toHaveLength(0);
  });

  it('keeps a meeting with no documents beside one whose document is already stored, and links only the one that has it', async () => {
    db.tables.meetings.push({ meeting_id: 2000, town_id: SALEM, source_meeting_id: '1165', title: 'Old', start_at: '2026-12-11T00:00:00+00:00', unlisted_at: null });
    db.tables.documents.push({ document_id: 1, meeting_id: 2000, town_id: SALEM, source_file_id: '500', title: 'Agenda', document_type: 'Agenda' });
    stubSource([
      event(1165, '2026-12-10T19:00:00Z', [{ fileId: 500, name: 'Agenda', type: 'Agenda' }]),
      event(1199, FUTURE),
    ]);

    await retrieve();

    expect(db.tables.meetings.map((row) => row.source_meeting_id).sort()).toEqual(['1165', '1199']);
    expect(documentsOf(meetingRow('1165')?.meeting_id)).toHaveLength(1);
    expect(documentsOf(meetingRow('1199')?.meeting_id)).toHaveLength(0);
    expect(db.tables.documents).toHaveLength(1);
  });

  it('does not count a meeting with no documents against the check: documents are recorded Complete, not Failed', async () => {
    stubSource([event(1199, FUTURE)]);

    await retrieve();

    expect(Object.fromEntries(db.tables.source_check_collections.map((row) => [row.collection, row.result]))).toMatchObject({ Meetings: 'Complete', Documents: 'Complete' });
  });

  it('writes no document, deletes no meeting, and touches no file when a meeting has no documents', async () => {
    stubSource([event(1199, FUTURE)]);

    await retrieve();

    expect(db.writes.filter((write) => write.startsWith('documents.'))).toEqual([]);
    expect(db.writes.some((write) => write.includes('delete'))).toBe(false);
  });
});

function request(path: string) {
  return new Request(`http://localhost${path}`, { headers: { authorization: 'Bearer resident-token' } });
}

describe('The meeting with no documents through the meetings routes and pages (SRS-220.8)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hooks.detail = { status: 'loading' };
    hooks.list = { status: 'loading' };
    vi.unstubAllGlobals();
  });

  it('lists the meeting with a document count of 0', async () => {
    stubSource([event(1199, FUTURE)]);
    await retrieve();

    const response = await listMeetings(request('/api/meetings'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meetings).toHaveLength(1);
    expect(body.meetings[0]).toMatchObject({ meeting_id: meetingRow('1199')?.meeting_id, document_count: 0 });
  });

  it('returns the meeting with an empty documents array from GET /api/meetings/[id]', async () => {
    stubSource([event(1199, FUTURE)]);
    await retrieve();
    const id = String(meetingRow('1199')?.meeting_id);

    const response = await getMeeting(request(`/api/meetings/${id}`), { params: { id } });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meeting).toMatchObject({ meeting_id: Number(id), title: 'Meeting 1199', no_longer_listed: false });
    expect(body.documents).toEqual([]);
  });

  it('shows "No documents have been published for this meeting yet." on the meeting page for it', async () => {
    stubSource([event(1199, FUTURE)]);
    await retrieve();
    const id = String(meetingRow('1199')?.meeting_id);
    const body = await (await getMeeting(request(`/api/meetings/${id}`), { params: { id } })).json();

    hooks.detail = { status: 'loaded', meeting: body.meeting, documents: body.documents, agendaItems: [], followedTownIds: [SALEM], followedTopics: [], matchingMeetings: [] } as MeetingDetailsState;
    const text = renderToStaticMarkup(React.createElement(MeetingDetailsPage, { params: { id } })).replace(/<[^>]*>/g, '').replace(/&#x27;/g, "'");

    expect(text).toContain(NO_DOCUMENTS);
  });

  it('shows the meeting on the Meetings list with "0 documents"', async () => {
    stubSource([event(1199, FUTURE)]);
    await retrieve();
    const body = await (await listMeetings(request('/api/meetings'))).json();

    hooks.list = { status: 'loaded', towns: body.towns, meetings: body.meetings, followedTownIds: [SALEM] };
    const text = renderToStaticMarkup(React.createElement(MeetingsPage)).replace(/<[^>]*>/g, ' ');

    expect(text).toContain('Meeting 1199');
    expect(text).toContain('0 documents');
  });
});
