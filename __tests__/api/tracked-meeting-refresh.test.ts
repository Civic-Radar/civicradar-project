import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

// SRS-221.1: every tracked meeting of a supported town is re-read during each scheduled check. The real retrieval
// run (the CivicClerk client, saveMeetings, retrieveDocuments, the unlisted-meeting step, the check records) runs
// over one in-memory database with a stand-in Storage. Only the network is stubbed, by a stand-in CivicClerk that
// answers the retrieval window's date filter the way the real one does, so what a check reads is what the window
// asks for. Meetings and files change between checks by editing the stand-in's events.
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  writes: [] as string[],
  nextId: {} as Record<string, number>,
  uploads: [] as string[],
}));

const ID_COLUMN: Record<string, string> = { source_checks: 'check_id', documents: 'document_id', summary_attempts: 'attempt_id', meetings: 'meeting_id' };

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  const sorts: { column: string; ascending: boolean }[] = [];
  let max = Infinity;
  let columns: string[] | null = null;
  let operation: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
  let payload: Row | Row[] = [];
  let upsertKey: string[] = [];
  let updateValues: Row = {};

  const project = (row: Row) => (columns ? Object.fromEntries(columns.map((name) => [name, row[name]])) : { ...row });
  const nowIso = () => '2026-12-12T12:00:00.000Z';

  function store(rows: Row[], incoming: Row): Row {
    const stored = { ...incoming } as Row;
    const idColumn = ID_COLUMN[table];
    if (idColumn && stored[idColumn] === undefined) stored[idColumn] = (db.nextId[table] = (db.nextId[table] ?? 0) + 1);
    if (table === 'source_checks') Object.assign(stored, { started_at: '2026-12-12T11:00:00.000Z', ended_at: null, changes_found: null });
    if (table === 'documents') Object.assign(stored, { retrieved_at: nowIso(), summary_status: 'Pending', summary_text: null, summary_generated_at: null });
    if (table === 'summary_attempts') Object.assign(stored, { started_at: nowIso(), claimed_at: null, outcome: 'In progress' });
    rows.push(stored);
    return stored;
  }

  function run(): { data: Row[]; error: null } {
    const rows = (db.tables[table] ??= []);
    if (operation === 'insert') {
      db.writes.push(`${table}.insert`);
      const written = (Array.isArray(payload) ? payload : [payload]).map((incoming) => store(rows, incoming));
      return { data: written, error: null };
    }
    if (operation === 'upsert') {
      db.writes.push(`${table}.upsert`);
      const written = (payload as Row[]).map((incoming) => {
        const existing = rows.find((row) => upsertKey.every((key) => row[key] === incoming[key]));
        return existing ? Object.assign(existing, incoming) : store(rows, incoming);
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
    return { data: sorted.slice(0, max).map(project), error: null };
  }

  const builder: Record<string, unknown> = {
    select(selected?: string) {
      if (selected) columns = selected.split(',').map((name) => name.trim());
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
    maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
    single: async () => ({ data: run().data[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
  };
  return builder;
}

const client = {
  auth: { getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) },
  from: (table: string) => query(table),
  rpc: async (name: string) => (db.writes.push(`rpc.${name}`), { data: null, error: null }),
  storage: {
    from: () => ({
      upload: async (path: string) => {
        if (db.uploads.includes(path)) return { data: null, error: { statusCode: '409', message: 'exists' } };
        db.uploads.push(path);
        return { data: { path }, error: null };
      },
    }),
  },
};

vi.mock('../../lib/supabase', () => ({ getSupabaseClient: vi.fn(() => client) }));

import { downloadFile, fetchAgendaItems, fetchMeetingFiles, fetchMeetings } from '../../lib/sources/civicclerk';
import { runTownRetrieval, type RetrievalRunTown } from '../../lib/retrieval/runTownRetrieval';

const SALEM = 1;
const SALEM_TOWN: RetrievalRunTown = { town_id: SALEM, source_account_id: 'salemma', meeting_time_zone: 'America/New_York', provides_agenda_items: false, provides_recordings: false };
const PDF = new TextEncoder().encode('%PDF-1.4 a stored file');

// The stand-in CivicClerk. Events are edited between checks; every request is recorded.
type Event = { id: number; eventName: string; startDateTime: string; categoryName: string; publishedFiles: { fileId: number; name: string; type: string }[] };
const source = { events: [] as Event[], requests: [] as string[], downloads: [] as string[] };

function stubCivicClerk() {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    source.requests.push(url);
    const stream = url.match(/GetMeetingFileStream\(fileId=(\d+),/);
    if (stream) {
      source.downloads.push(stream[1]);
      return new Response(PDF, { status: 200, headers: { 'content-type': 'application/pdf', 'content-length': String(PDF.length) } });
    }
    if (!url.startsWith('https://salemma.api.civicclerk.com/v1/Events?')) throw new Error(`Unexpected URL: ${url}`);
    // The retrieval window's date filter, answered as CivicClerk does: only events that start inside it, newest first.
    const filter = decodeURIComponent(url.match(/\$filter=([^&]*)/)?.[1] ?? '');
    const range = filter.match(/startDateTime ge (\S+) and startDateTime le (\S+)/);
    const inside = source.events
      .filter((event) => !range || (event.startDateTime >= range[1] && event.startDateTime <= range[2]))
      .sort((a, b) => b.startDateTime.localeCompare(a.startDateTime));
    return new Response(JSON.stringify({ value: inside }), { status: 200 });
  }));
}

const NOW = new Date('2026-12-12T12:00:00Z');
function daysFromNow(days: number): string {
  return new Date(NOW.getTime() + days * 86_400_000).toISOString().slice(0, 19) + 'Z';
}

function meetingEvent(id: number, startDateTime: string, files: Event['publishedFiles'] = []): Event {
  return { id, eventName: `Meeting ${id}`, startDateTime, categoryName: 'City Council', publishedFiles: files };
}

const AGENDA = { fileId: 1166, name: 'Agenda', type: 'Agenda' };
const MINUTES = { fileId: 1168, name: 'Minutes', type: 'Minutes' };

function check() {
  return runTownRetrieval(client as never, SALEM_TOWN, { fetchMeetings, fetchMeetingFiles, fetchAgendaItems, downloadFile }, { maxPages: 5, now: () => NOW });
}

const meetingRow = (sourceId: string) => db.tables.meetings.find((row) => row.source_meeting_id === sourceId);
const documentsOf = (sourceId: string) => db.tables.documents.filter((row) => row.meeting_id === meetingRow(sourceId)?.meeting_id);

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  for (const name of ['RETRIEVAL_WINDOW_DAYS_BACK', 'RETRIEVAL_WINDOW_DAYS_AHEAD', 'RETRIEVAL_MAX_FILE_MB', 'SUMMARY_API_KEY', 'SUMMARY_MODEL']) vi.stubEnv(name, '');
  db.writes = [];
  db.nextId = {};
  db.uploads = [];
  db.tables = {
    towns: [{ town_id: SALEM, name: 'Salem', source_account_id: 'salemma', meeting_time_zone: 'America/New_York', removed_at: null }],
    governing_bodies: [], source_checks: [], source_check_collections: [], meetings: [], documents: [], summary_attempts: [],
  };
  source.events = [];
  source.requests = [];
  source.downloads = [];
  stubCivicClerk();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('A tracked meeting is re-read on every check (SRS-221.1)', () => {
  it('retrieves and links the minutes published for a meeting from last week, at the next check', async () => {
    source.events = [meetingEvent(1192, daysFromNow(-7), [AGENDA])];
    await check();
    expect(documentsOf('1192').map((d) => d.source_file_id)).toEqual(['1166']);

    source.events = [meetingEvent(1192, daysFromNow(-7), [AGENDA, MINUTES])];
    const result = await check();

    expect(result).toEqual({ ok: true, saved: 1, complete: true });
    expect(documentsOf('1192').map((d) => [d.source_file_id, d.document_type])).toEqual([['1166', 'Agenda'], ['1168', 'Minutes']]);
    expect(db.tables.meetings).toHaveLength(1);
  });

  it('downloads only the new file at the second check, and stores no second copy of the agenda', async () => {
    source.events = [meetingEvent(1192, daysFromNow(-7), [AGENDA])];
    await check();
    source.downloads.length = 0;
    source.events = [meetingEvent(1192, daysFromNow(-7), [AGENDA, MINUTES])];

    await check();

    expect(source.downloads).toEqual(['1168']);
    expect(db.tables.documents).toHaveLength(2);
    expect(db.uploads).toEqual(['1/1166.pdf', '1/1168.pdf']);
  });

  it('records the second check as one that found something new, and a third with nothing new as one that found nothing', async () => {
    source.events = [meetingEvent(1192, daysFromNow(-7), [AGENDA])];
    await check();
    source.events = [meetingEvent(1192, daysFromNow(-7), [AGENDA, MINUTES])];
    await check();
    await check();

    expect(db.tables.source_checks.map((row) => row.changes_found)).toEqual([true, true, false]);
  });

  it('re-reads a meeting from the start of the window, 90 days back, but not one from before it', async () => {
    source.events = [meetingEvent(11, daysFromNow(-89), [AGENDA]), meetingEvent(12, daysFromNow(-91), [{ ...AGENDA, fileId: 1200 }])];

    await check();

    expect(db.tables.meetings.map((row) => row.source_meeting_id)).toEqual(['11']);
    expect(source.downloads).toEqual(['1166']);
  });

  it('does not re-read a meeting older than the window: minutes published for it later are not retrieved', async () => {
    source.events = [meetingEvent(1100, daysFromNow(-120), [AGENDA])];
    db.tables.meetings.push({ meeting_id: 9000, town_id: SALEM, source_meeting_id: '1100', title: 'Old meeting', start_at: `${daysFromNow(-120)}`, unlisted_at: null });
    db.tables.documents.push({ document_id: 9001, meeting_id: 9000, town_id: SALEM, source_file_id: '1166', title: 'Agenda', document_type: 'Agenda' });
    source.events = [meetingEvent(1100, daysFromNow(-120), [AGENDA, MINUTES])];

    await check();

    expect(source.downloads).toEqual([]);
    expect(db.tables.documents).toHaveLength(1);
    expect(meetingRow('1100')).toMatchObject({ title: 'Old meeting', unlisted_at: null });
  });

  it('re-reads a meeting up to the end of the window ahead, and links files published for it', async () => {
    source.events = [meetingEvent(21, daysFromNow(29))];
    await check();
    expect(documentsOf('21')).toEqual([]);

    source.events = [meetingEvent(21, daysFromNow(29), [AGENDA])];
    await check();

    expect(documentsOf('21').map((d) => d.source_file_id)).toEqual(['1166']);
  });

  it('keeps each file linked to its own meeting when several meetings gain files at once', async () => {
    source.events = [meetingEvent(31, daysFromNow(-3), [AGENDA]), meetingEvent(32, daysFromNow(-10), [{ ...AGENDA, fileId: 1170 }])];
    await check();
    source.events = [meetingEvent(31, daysFromNow(-3), [AGENDA, MINUTES]), meetingEvent(32, daysFromNow(-10), [{ ...AGENDA, fileId: 1170 }, { fileId: 1171, name: 'Minutes', type: 'Minutes' }])];

    await check();

    expect(documentsOf('31').map((d) => d.source_file_id)).toEqual(['1166', '1168']);
    expect(documentsOf('32').map((d) => d.source_file_id)).toEqual(['1170', '1171']);
  });

  it('asks CivicClerk for the same window on each check, so the same meetings are re-read each time', async () => {
    source.events = [meetingEvent(1192, daysFromNow(-7), [AGENDA])];

    await check();
    const first = source.requests.filter((url) => url.includes('Events?'));
    source.requests.length = 0;
    await check();
    const second = source.requests.filter((url) => url.includes('Events?'));

    expect(first.length).toBeGreaterThan(0);
    expect(second).toEqual(first);
    expect(decodeURIComponent(first[0])).toContain('startDateTime ge 2026-09-13T00:00:00Z and startDateTime le 2027-01-11T23:59:59Z');
  });

  it('uses a shorter window when the administrator sets one (SRS-220.1): a meeting 70 days back is not re-read with 60', async () => {
    vi.stubEnv('RETRIEVAL_WINDOW_DAYS_BACK', '60');
    source.events = [meetingEvent(41, daysFromNow(-59), [AGENDA]), meetingEvent(42, daysFromNow(-70), [{ ...AGENDA, fileId: 1180 }])];

    await check();

    expect(db.tables.meetings.map((row) => row.source_meeting_id)).toEqual(['41']);
  });
});

describe('Meetings beyond the end of the window ahead (SRS-221.1, Definition 3)', () => {
  // Definition 3 calls every future meeting tracked, while SRS-220.1 reads 30 days ahead. Retrieval follows SRS-220.1, so a
  // meeting more than 30 days ahead is not read until it comes within 30 days. This records that behavior.
  it('does not read a meeting 40 days ahead yet, and reads it once it is within 30 days', async () => {
    source.events = [meetingEvent(51, daysFromNow(40), [AGENDA])];
    await check();
    expect(db.tables.meetings).toHaveLength(0);

    // Ten days later the same meeting is 30 days ahead, inside the window.
    source.events = [meetingEvent(51, daysFromNow(40), [AGENDA])];
    const later = new Date(NOW.getTime() + 10 * 86_400_000);
    await runTownRetrieval(client as never, SALEM_TOWN, { fetchMeetings, fetchMeetingFiles, fetchAgendaItems, downloadFile }, { maxPages: 5, now: () => later });

    expect(db.tables.meetings.map((row) => row.source_meeting_id)).toEqual(['51']);
    expect(documentsOf('51').map((d) => d.source_file_id)).toEqual(['1166']);
  });
});
