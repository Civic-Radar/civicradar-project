import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

// SRS-221.3: a meeting's record is kept unchanged when that meeting is missing from a check that was not
// successful. The real scheduled check runs here, with the real CivicClerk client, the real meeting save
// and the real "no longer listed" step, over one in-memory database. Only the network is replaced: page 2
// of Salem's meeting list times out, so the meetings that would be on page 2 are missing from the listing.
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  writes: [] as string[],
  nextId: { source_checks: 1, meetings: 5000 } as Record<string, number>,
}));

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  const sorts: { column: string; ascending: boolean }[] = [];
  let max = Infinity;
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
    return { data: sorted.slice(0, max).map(project), error: null };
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
vi.mock('../../lib/supabase', () => ({ getSupabaseClient: vi.fn(() => client) }));
vi.mock('../../lib/tagPendingMeetings', () => ({ tagPendingMeetings: vi.fn(async () => null) }));

import { POST as scheduledCheck } from '../../app/api/retrieval/scheduled/route';

const SALEM = 1;
const PAGE_2_URL = 'https://salemma.api.civicclerk.com/v1/Events?$skip=15';
const NOW = new Date('2026-12-10T12:00:00Z');

// 40 Salem meetings already stored, as retrieval stores them, all inside the retrieval window.
function seedTown(meetings: Row[]) {
  db.writes.length = 0;
  db.nextId = { source_checks: 1, meetings: 5000 };
  db.tables = {
    towns: [{ town_id: SALEM, name: 'Salem', source_account_id: 'salemma', meeting_time_zone: 'America/New_York', provides_agenda_items: false, provides_recordings: false, removed_at: null }],
    user_followed_towns: [{ user_id: 'resident-1', town_id: SALEM }],
    governing_bodies: [],
    source_checks: [],
    source_check_collections: [],
    meetings,
    documents: [],
  };
}

function storedMeeting(id: number, startDateTime: string): Row {
  return {
    meeting_id: 1000 + id, town_id: SALEM, source_meeting_id: String(id), title: `Meeting ${id}`, source_body_name: 'City Council', body_id: null,
    start_at: startDateTime.replace('Z', '+00:00'), source_start_time: startDateTime, unlisted_at: null, is_canceled: false,
    location: null, online_link: null, source_url: `https://salemma.portal.civicclerk.com/event/${id}/overview`,
  };
}

const seedForty = () =>
  seedTown(Array.from({ length: 40 }, (_, i) => storedMeeting(i + 1, `2026-11-${String((i % 28) + 1).padStart(2, '0')}T21:00:00Z`)));

function event(id: number, startDateTime: string) {
  return { id, eventName: `Meeting ${id}`, startDateTime, eventBody: { id: 1, name: 'City Council' }, publishedFiles: [] };
}

// The source's first page lists meetings 1 to 15. A request for page 2 times out when failPage2 is set,
// and when it is not, the first page has no next page, so the listing is read in full.
function stubSource(pageOne: unknown[], failPage2: boolean) {
  const requested: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    requested.push(url);
    if (url === PAGE_2_URL) throw new DOMException('The operation timed out.', 'TimeoutError');
    return new Response(JSON.stringify(failPage2 ? { value: pageOne, '@odata.nextLink': PAGE_2_URL } : { value: pageOne }), { status: 200 });
  }));
  return requested;
}

function runScheduledCheck() {
  return scheduledCheck(new Request('http://localhost/api/retrieval/scheduled', { method: 'POST', headers: { 'x-retrieval-schedule-secret': 'test-schedule-secret' } }));
}

const meetingRows = () => db.tables.meetings.map((row) => ({ ...row }));
const byId = (rows: Row[], ids: number[]) => rows.filter((row) => ids.includes(Number(row.source_meeting_id)));
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  vi.stubEnv('RETRIEVAL_SCHEDULE_SECRET', 'test-schedule-secret');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const pageOne = () => range(1, 15).map((id) => event(id, `2026-11-${String(((id - 1) % 28) + 1).padStart(2, '0')}T21:00:00Z`));

describe('A check that is not successful keeps the meetings it did not list (SRS-221.3)', () => {
  it('SRS-221.3: when page 2 of the meeting list fails, the meetings that would be on page 2 keep their records unchanged', async () => {
    seedForty();
    const pageTwoBefore = byId(meetingRows(), range(16, 40));
    expect(pageTwoBefore).toHaveLength(25);
    const requested = stubSource(pageOne(), true);

    const body = await (await runScheduledCheck()).json();

    expect(requested).toContain(PAGE_2_URL);
    expect(body.towns).toEqual([{ townId: SALEM, status: 'checked', saved: 15, complete: false }]);
    expect(byId(meetingRows(), range(16, 40))).toEqual(pageTwoBefore);
  });

  it('SRS-221.3: the 25 are not marked as no longer listed, and none of the 40 is removed', async () => {
    seedForty();
    stubSource(pageOne(), true);

    await runScheduledCheck();

    expect(db.tables.meetings).toHaveLength(40);
    expect(db.tables.meetings.every((meeting) => meeting.unlisted_at === null)).toBe(true);
    expect(db.writes.some((write) => write.includes('delete'))).toBe(false);
  });

  it('does not count the check as successful', async () => {
    seedForty();
    stubSource(pageOne(), true);

    await runScheduledCheck();

    expect(db.writes).not.toContain('rpc.process_successful_check');
    expect(db.tables.source_checks[0].ended_at).not.toBeNull();
    expect(db.tables.source_check_collections.find((row) => row.collection === 'Meetings')?.result).toBe('Failed');
  });

  it('keeps them unchanged after several checks in a row that fail on page 2', async () => {
    seedForty();
    const pageTwoBefore = byId(meetingRows(), range(16, 40));
    stubSource(pageOne(), true);

    for (let run = 0; run < 3; run += 1) await runScheduledCheck();

    expect(byId(meetingRows(), range(16, 40))).toEqual(pageTwoBefore);
    expect(db.tables.meetings.every((meeting) => meeting.unlisted_at === null)).toBe(true);
  });

  it('control: when the source really lists only 15, a successful check marks the other 25 as no longer listed, and still removes none', async () => {
    seedForty();
    stubSource(pageOne(), false);

    const body = await (await runScheduledCheck()).json();

    expect(body.towns).toEqual([{ townId: SALEM, status: 'checked', saved: 15, complete: true }]);
    expect(db.writes).toContain('rpc.process_successful_check');
    expect(byId(meetingRows(), range(16, 40)).every((meeting) => typeof meeting.unlisted_at === 'string')).toBe(true);
    expect(byId(meetingRows(), range(1, 15)).every((meeting) => meeting.unlisted_at === null)).toBe(true);
    expect(db.tables.meetings).toHaveLength(40);
  });

  it("keeps Salem's real events unchanged when the second half of its list fails", async () => {
    const real = (JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'civicclerk-events-salemma.json'), 'utf8')) as { value: { id: number; startDateTime: string }[] }).value;
    vi.setSystemTime(new Date('2026-08-20T12:00:00Z'));
    seedTown(real.map((e) => ({ ...storedMeeting(e.id, e.startDateTime), title: `Salem ${e.id}` })));
    const firstHalf = real.slice(0, 8).map((e) => ({ ...e, publishedFiles: [] }));
    const secondHalfIds = real.slice(8).map((e) => e.id);
    const secondHalfBefore = byId(meetingRows(), secondHalfIds);
    expect(secondHalfBefore).toHaveLength(7);
    stubSource(firstHalf, true);

    await runScheduledCheck();

    expect(byId(meetingRows(), secondHalfIds)).toEqual(secondHalfBefore);
    expect(db.tables.meetings).toHaveLength(real.length);
    expect(db.tables.meetings.every((meeting) => meeting.unlisted_at === null)).toBe(true);
  });
});
