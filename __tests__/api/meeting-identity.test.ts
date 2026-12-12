import { readFileSync } from 'fs';
import { join } from 'path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingFilesListing, MeetingListing, SourceMeeting } from '../../lib/sources/types';

type Row = Record<string, unknown>;

// SRS-220.2: two retrieved meetings are the same meeting only when their town and source meeting
// identifier both match. Title, date and body play no part. The real saveMeetings and the real
// retrieval run run over a stand-in meetings table that applies the table's unique key
// (town_id, source_meeting_id) the way an upsert on it does.
const db = vi.hoisted(() => ({ meetings: [] as Row[], upserts: [] as { rows: Row[]; options: Row | undefined }[], nextId: 100 }));

vi.mock('../../lib/retrieval/retrieveDocuments', () => ({
  loadMeetings: vi.fn(async (_supabase: unknown, townId: number, ids: string[]) => {
    const rows = new Map<string, { meeting_id: number; town_id: number }>();
    for (const row of db.meetings) {
      if (row.town_id === townId && ids.includes(row.source_meeting_id as string)) rows.set(row.source_meeting_id as string, { meeting_id: row.meeting_id as number, town_id: townId });
    }
    return rows;
  }),
  retrieveDocuments: vi.fn(async () => ({ stored: 0, alreadyRetrieved: 0, failed: 0, skipped: 0 })),
}));
vi.mock('../../lib/retrieval/markUnlistedMeetings', () => ({ markUnlistedMeetings: vi.fn(async () => 0) }));

import { fetchMeetings } from '../../lib/sources/civicclerk';
import { saveMeetings } from '../../lib/retrieval/saveMeetings';
import { runTownRetrieval, type RetrievalRunTown, type RetrievalSource } from '../../lib/retrieval/runTownRetrieval';

// An upsert on (town_id, source_meeting_id): a row whose key exists is updated, any other is inserted.
function createFakeSupabase(): SupabaseClient {
  return {
    from(table: string) {
      if (table === 'governing_bodies') return { select: () => ({ eq: () => ({ is: async () => ({ data: [], error: null }) }) }) };
      if (table === 'source_checks') {
        return {
          insert: () => ({ select: () => ({ single: async () => ({ data: { check_id: 1, started_at: '2026-12-10T11:00:00.000Z' }, error: null }) }) }),
          update: () => ({ eq: async () => ({ data: null, error: null }) }),
        };
      }
      if (table === 'source_check_collections') return { insert: async () => ({ data: null, error: null }) };
      if (table !== 'meetings') throw new Error(`Unexpected table ${table}`);
      return {
        upsert(rows: Row[], options?: Row) {
          db.upserts.push({ rows: rows.map((row) => ({ ...row })), options });
          const key = String(options?.onConflict ?? '').split(',');
          const saved = rows.map((incoming) => {
            const existing = db.meetings.find((row) => key.every((column) => row[column] === incoming[column]));
            if (existing) return Object.assign(existing, incoming);
            const stored = { ...incoming, meeting_id: db.nextId++ };
            db.meetings.push(stored);
            return stored;
          });
          return { select: async () => ({ data: saved.map((row) => ({ meeting_id: row.meeting_id })), error: null }) };
        },
      };
    },
    rpc: async () => ({ error: null }),
  } as unknown as SupabaseClient;
}

const SALEM = { town_id: 1, meeting_time_zone: 'America/New_York' };
const BROOKLINE = { town_id: 2, meeting_time_zone: 'America/New_York' };

function meeting(sourceMeetingId: string, fields: Partial<SourceMeeting> = {}): SourceMeeting {
  return {
    sourceMeetingId, title: 'City Council Regular Meeting', sourceBodyId: '26', sourceBodyName: 'City Council',
    sourceStartTime: '2026-10-08T19:00:00Z', location: 'City Hall', onlineLink: null, sourceUrl: `https://example.test/event/${sourceMeetingId}`, ...fields,
  };
}

beforeEach(() => {
  db.meetings = [];
  db.upserts = [];
  db.nextId = 100;
});

describe('saveMeetings: a meeting is identified by its town and source meeting id (SRS-220.2)', () => {
  it('makes two separate meeting records for two Salem meetings with the same title and date but different source ids', async () => {
    const supabase = createFakeSupabase();

    await saveMeetings(supabase, SALEM, [meeting('1103'), meeting('1186')]);

    expect(db.meetings).toHaveLength(2);
    expect(db.meetings.map((row) => row.source_meeting_id)).toEqual(['1103', '1186']);
    expect(new Set(db.meetings.map((row) => row.meeting_id)).size).toBe(2);
    expect(db.meetings.every((row) => row.title === 'City Council Regular Meeting' && row.start_at === db.meetings[0].start_at)).toBe(true);
  });

  it('makes one record when the same source meeting id is retrieved twice', async () => {
    const supabase = createFakeSupabase();

    await saveMeetings(supabase, SALEM, [meeting('1103')]);
    await saveMeetings(supabase, SALEM, [meeting('1103')]);

    expect(db.meetings).toHaveLength(1);
  });

  it('keeps the same record, with its meeting_id, when the same source id comes back with a different title, date and body', async () => {
    const supabase = createFakeSupabase();
    await saveMeetings(supabase, SALEM, [meeting('1103')]);
    const idBefore = db.meetings[0].meeting_id;

    await saveMeetings(supabase, SALEM, [meeting('1103', { title: 'Renamed Meeting', sourceStartTime: '2026-11-12T19:00:00Z', sourceBodyName: 'Planning Board' })]);

    expect(db.meetings).toHaveLength(1);
    expect(db.meetings[0]).toMatchObject({ meeting_id: idBefore, title: 'Renamed Meeting', source_body_name: 'Planning Board' });
  });

  it('makes two records for the same source meeting id in two different towns', async () => {
    const supabase = createFakeSupabase();

    await saveMeetings(supabase, SALEM, [meeting('1103')]);
    await saveMeetings(supabase, BROOKLINE, [meeting('1103')]);

    expect(db.meetings.map((row) => [row.town_id, row.source_meeting_id])).toEqual([[1, '1103'], [2, '1103']]);
  });

  it('handles meetings of one retrieval that share a title and date alongside ones that do not', async () => {
    const supabase = createFakeSupabase();

    await saveMeetings(supabase, SALEM, [meeting('1'), meeting('2'), meeting('3', { sourceStartTime: '2026-10-09T19:00:00Z' }), meeting('4', { title: 'Another' })]);

    expect(db.meetings.map((row) => row.source_meeting_id)).toEqual(['1', '2', '3', '4']);
  });

  it('asks the database to match on the town and the source meeting id, and nothing else', async () => {
    await saveMeetings(createFakeSupabase(), SALEM, [meeting('1103')]);

    expect(db.upserts).toHaveLength(1);
    expect(db.upserts[0].options).toEqual({ onConflict: 'town_id,source_meeting_id' });
  });

  it('is defined as the table\'s unique key in the schema', () => {
    const schema = readFileSync(join(__dirname, '../../supabase/schema.sql'), 'utf8');

    expect(schema).toMatch(/unique \(town_id, source_meeting_id\),\s*-- meeting identity \(SRS-220\.2\)/);
  });
});

// ---------------------------------------------------------------------------
// The source id comes from CivicClerk's own event id
// ---------------------------------------------------------------------------

const SALEM_FIXTURE = JSON.parse(readFileSync(join(__dirname, '../fixtures/civicclerk-events-salemma.json'), 'utf8')) as { value: { id: number; startDateTime: string }[] };
const FIRST_URL = 'https://salemma.api.civicclerk.com/v1/Events?$orderby=startDateTime desc';

function stubEvents(events: unknown[]) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    if (String(input) !== FIRST_URL) throw new Error(`Unexpected URL: ${String(input)}`);
    return new Response(JSON.stringify({ value: events }), { status: 200 });
  }));
}

describe('CivicClerk client: the source meeting id is the event id (SRS-220.2)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('gives two events with the same name and start time their own ids', async () => {
    stubEvents([
      { id: 16280, eventName: 'Select Board Regular Meeting', startDateTime: '2027-04-13T17:30:00Z', categoryName: 'Select Board', publishedFiles: [] },
      { id: 16738, eventName: 'Select Board Regular Meeting', startDateTime: '2027-04-13T17:30:00Z', categoryName: 'Select Board', publishedFiles: [] },
    ]);

    const { meetings } = await fetchMeetings('salemma', 5);

    expect(meetings.map((m) => m.sourceMeetingId)).toEqual(['16280', '16738']);
    expect(meetings[0].title).toBe(meetings[1].title);
    expect(meetings[0].sourceStartTime).toBe(meetings[1].sourceStartTime);
  });

  it('gives each of Salem\'s 15 saved events its own source id, including the two pairs that share a date', async () => {
    stubEvents(SALEM_FIXTURE.value);

    const { meetings } = await fetchMeetings('salemma', 5);
    await saveMeetings(createFakeSupabase(), SALEM, meetings);

    expect(meetings.map((m) => m.sourceMeetingId)).toEqual(SALEM_FIXTURE.value.map((event) => String(event.id)));
    expect(db.meetings).toHaveLength(SALEM_FIXTURE.value.length);
    const sameDay = db.meetings.filter((row) => String(row.source_start_time).startsWith('2026-05-14'));
    expect(sameDay.map((row) => row.source_meeting_id).sort()).toEqual(['1103', '1186']);
  });
});

// ---------------------------------------------------------------------------
// Retrieval run twice
// ---------------------------------------------------------------------------

const SALEM_TOWN: RetrievalRunTown = { town_id: 1, source_account_id: 'salemma', meeting_time_zone: 'America/New_York', provides_agenda_items: false, provides_recordings: false };

describe('Retrieval for Salem run twice (SRS-220.2)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function sourceOf(meetings: SourceMeeting[]): RetrievalSource {
    return {
      fetchMeetings: vi.fn(async (): Promise<MeetingListing> => ({ meetings, complete: true, pagesRead: 1 })),
      fetchMeetingFiles: vi.fn(async (): Promise<MeetingFilesListing> => ({ filesByMeeting: new Map(), complete: true, pagesRead: 1 })),
      fetchAgendaItems: vi.fn(),
      downloadFile: vi.fn(),
    } as RetrievalSource;
  }

  it('leaves the meeting row count, and every meeting_id, unchanged on the second run', async () => {
    const supabase = createFakeSupabase();
    const meetings = [meeting('1103'), meeting('1186'), meeting('1159', { sourceStartTime: '2026-06-11T19:00:00Z' })];
    const options = { maxPages: 5, now: () => new Date('2026-12-10T12:00:00Z') };

    const first = await runTownRetrieval(supabase, SALEM_TOWN, sourceOf(meetings), options);
    const rowsAfterFirst = db.meetings.map((row) => ({ ...row }));
    const second = await runTownRetrieval(supabase, SALEM_TOWN, sourceOf(meetings), options);

    expect(first).toEqual({ ok: true, saved: 3, complete: true });
    expect(second).toEqual({ ok: true, saved: 3, complete: true });
    expect(db.meetings).toHaveLength(3);
    expect(db.meetings.map((row) => row.meeting_id)).toEqual(rowsAfterFirst.map((row) => row.meeting_id));
  });

  it('adds only the meeting that is new when a later run lists one more', async () => {
    const supabase = createFakeSupabase();
    const options = { maxPages: 5, now: () => new Date('2026-12-10T12:00:00Z') };
    await runTownRetrieval(supabase, SALEM_TOWN, sourceOf([meeting('1103'), meeting('1186')]), options);

    await runTownRetrieval(supabase, SALEM_TOWN, sourceOf([meeting('1103'), meeting('1186'), meeting('1187')]), options);

    expect(db.meetings.map((row) => row.source_meeting_id)).toEqual(['1103', '1186', '1187']);
  });
});
