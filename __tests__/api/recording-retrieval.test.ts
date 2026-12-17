import { readFileSync } from 'fs';
import { join } from 'path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  MeetingFilesListing,
  MeetingListing,
  MeetingRecordingsListing,
  SourceMeeting,
} from '../../lib/sources/types';

// The orchestration tests run runTownRetrieval itself. Its meeting, document and
// unlisted-meeting steps are replaced, so only the recording pass and the check
// row are real. The client tests below use the real client with fetch stubbed.
const steps = vi.hoisted(() => ({ listedMeetingIds: [] as string[] }));

vi.mock('../../lib/retrieval/saveMeetings', () => ({
  saveMeetings: vi.fn(async (_supabase: unknown, _town: unknown, meetings: unknown[]) => meetings.length),
}));
vi.mock('../../lib/retrieval/retrieveDocuments', () => ({
  // A meeting's row id is 1000 plus its source id; an id in the "no row" list has none.
  loadMeetings: vi.fn(async (_supabase: unknown, townId: number, ids: string[]) => {
    const rows = new Map<string, { meeting_id: number; town_id: number }>();
    for (const id of ids) {
      if (!steps.listedMeetingIds.includes(id)) continue;
      rows.set(id, { meeting_id: 1000 + Number(id), town_id: townId });
    }
    return rows;
  }),
  retrieveDocuments: vi.fn(async () => ({ stored: 0, alreadyRetrieved: 0, failed: 0, skipped: 0 })),
}));
vi.mock('../../lib/retrieval/markUnlistedMeetings', () => ({ markUnlistedMeetings: vi.fn(async () => 0) }));

import * as civicclerk from '../../lib/sources/civicclerk';
import { saveRecordings } from '../../lib/retrieval/saveRecordings';
import { runTownRetrieval, type RetrievalRunTown, type RetrievalSource } from '../../lib/retrieval/runTownRetrieval';

type Row = Record<string, unknown>;

// ---------------------------------------------------------------------------
// The CivicClerk client: which field carries a recording link, and what it does with it
// ---------------------------------------------------------------------------

// Field names come from the source's own responses (checked 2026-12-10): a live
// Brookline event with a recording sets hasMedia true and externalMediaUrl to the
// link, sometimes with spaces around it. Salem's saved sample, and Salem's whole
// live listing of 52 events, leave every media field empty. The links below are
// invented, with the same shape.
const SALEM_FIXTURE = JSON.parse(readFileSync(join(__dirname, '../fixtures/civicclerk-events-salemma.json'), 'utf8')) as {
  value: { id: number; [field: string]: unknown }[];
};

const NEXT_LINK = 'https://town-a.api.civicclerk.com/v1/Events?$skip=2';
const FIRST_URL = 'https://town-a.api.civicclerk.com/v1/Events?$orderby=startDateTime desc';

function event(id: number, externalMediaUrl: string | null | undefined, hasMedia = Boolean(externalMediaUrl?.trim())) {
  return { id, eventName: `Meeting ${id}`, startDateTime: '2026-12-10T19:00:00Z', publishedFiles: [], hasMedia, externalMediaUrl };
}

function stubPages(pages: Record<string, unknown | 'fail'>) {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const answer = pages[String(input)];
    if (answer === undefined) throw new Error(`Unexpected URL: ${String(input)}`);
    return answer === 'fail' ? new Response('Server error', { status: 500 }) : new Response(JSON.stringify(answer), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function listed(listing: MeetingRecordingsListing): Record<string, string[]> {
  return Object.fromEntries([...listing.recordingsByMeeting].map(([id, recordings]) => [id, recordings.map((r) => r.recordingUrl)]));
}

describe('CivicClerk client: fetchMeetingRecordings (SRS-220.10)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lists the link each meeting publishes, keyed by the source meeting id', async () => {
    stubPages({
      [FIRST_URL]: { value: [event(11, 'https://town-a.zoomgov.com/rec/share/abc'), event(12, 'https://youtu.be/xyz')] },
    });

    const result = await civicclerk.fetchMeetingRecordings('town-a', 5);

    expect(listed(result)).toEqual({ '11': ['https://town-a.zoomgov.com/rec/share/abc'], '12': ['https://youtu.be/xyz'] });
    expect(result.complete).toBe(true);
  });

  it('trims the spaces the source leaves around a link', async () => {
    stubPages({ [FIRST_URL]: { value: [event(11, '  https://town-a.zoomgov.com/rec/share/abc \n')] } });

    expect(listed(await civicclerk.fetchMeetingRecordings('town-a', 5))).toEqual({
      '11': ['https://town-a.zoomgov.com/rec/share/abc'],
    });
  });

  it('maps a meeting with no link to an empty list, never to a missing meeting', async () => {
    stubPages({ [FIRST_URL]: { value: [event(11, ''), event(12, '   '), event(13, null), event(14, undefined), event(15, '', true)] } });

    expect(listed(await civicclerk.fetchMeetingRecordings('town-a', 5))).toEqual({
      '11': [], '12': [], '13': [], '14': [], '15': [],
    });
  });

  it('skips a value that is not an http(s) link, or longer than the column, and still lists the meeting', async () => {
    stubPages({
      [FIRST_URL]: {
        value: [
          event(11, 'not a link'),
          event(12, 'ftp://town-a.example/recording'),
          event(13, `https://town-a.example/${'a'.repeat(2048)}`),
          event(14, 'https://town-a.example/ok'),
        ],
      },
    });

    expect(listed(await civicclerk.fetchMeetingRecordings('town-a', 5))).toEqual({
      '11': [], '12': [], '13': [], '14': ['https://town-a.example/ok'],
    });
    expect(console.warn).toHaveBeenCalledTimes(3);
  });

  it('lists no recording for any of Salem\'s saved meetings', async () => {
    stubPages({ [FIRST_URL]: { value: SALEM_FIXTURE.value } });

    const result = await civicclerk.fetchMeetingRecordings('town-a', 5);

    expect(result.recordingsByMeeting.size).toBe(SALEM_FIXTURE.value.length);
    expect([...result.recordingsByMeeting.values()].every((recordings) => recordings.length === 0)).toBe(true);
  });

  it('reads the next page, and says the list is incomplete when pages are left at the bound', async () => {
    const fetchMock = stubPages({
      [FIRST_URL]: { value: [event(11, 'https://town-a.example/a')], '@odata.nextLink': NEXT_LINK },
      [NEXT_LINK]: { value: [event(12, 'https://town-a.example/b')] },
    });

    const both = await civicclerk.fetchMeetingRecordings('town-a', 5);
    expect(Object.keys(listed(both))).toEqual(['11', '12']);
    expect(both.complete).toBe(true);

    fetchMock.mockClear();
    const bounded = await civicclerk.fetchMeetingRecordings('town-a', 1);
    expect(Object.keys(listed(bounded))).toEqual(['11']);
    expect(bounded.complete).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('limits the request to the retrieval window when given one', async () => {
    const fetchMock = stubPages({});
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ value: [] }), { status: 200 }));

    await civicclerk.fetchMeetingRecordings('town-a', 5, { from: '2026-09-01T00:00:00Z', to: '2027-01-01T00:00:00Z' });

    expect(decodeURIComponent(String(fetchMock.mock.calls[0][0]))).toContain(
      'startDateTime ge 2026-09-01T00:00:00Z and startDateTime le 2027-01-01T00:00:00Z',
    );
  });

  it('throws when the first page fails, so a failure is never read as "no recordings"', async () => {
    stubPages({ [FIRST_URL]: 'fail' });

    await expect(civicclerk.fetchMeetingRecordings('town-a', 5)).rejects.toThrow('status 500');
  });

  it('throws when the source cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network down'); }));

    await expect(civicclerk.fetchMeetingRecordings('town-a', 5)).rejects.toThrow('could not be reached');
  });
});

// ---------------------------------------------------------------------------
// saveRecordings
// ---------------------------------------------------------------------------

// A stand-in for meeting_recordings with its unique key (meeting_id, recording_url).
// An upsert that ignores duplicates inserts only the new rows and returns them.
function createRecordingsTable(options: { failWith?: string } = {}) {
  const rows: Row[] = [];
  const upserts: { rows: Row[]; options: Record<string, unknown> | undefined }[] = [];
  let nextId = 1;

  const supabase = {
    from(table: string) {
      if (table !== 'meeting_recordings') throw new Error(`Unexpected table ${table}`);
      return {
        upsert(sent: Row[], upsertOptions?: Record<string, unknown>) {
          upserts.push({ rows: sent.map((row) => ({ ...row })), options: upsertOptions });
          return {
            select: async () => {
              if (options.failWith) return { data: null, error: { message: options.failWith } };
              const inserted: Row[] = [];
              for (const row of sent) {
                const exists = rows.some((r) => r.meeting_id === row.meeting_id && r.recording_url === row.recording_url);
                if (exists && upsertOptions?.ignoreDuplicates) continue;
                if (exists) return { data: null, error: { message: 'duplicate key value violates unique constraint' } };
                const stored = { ...row, recording_id: nextId++, baselined_at: null };
                rows.push(stored);
                inserted.push({ recording_id: stored.recording_id });
              }
              return { data: inserted, error: null };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;

  return { supabase, rows, upserts };
}

describe('saveRecordings (SRS-220.10)', () => {
  it('stores each link with its meeting and returns how many are new', async () => {
    const table = createRecordingsTable();

    const stored = await saveRecordings(table.supabase, 501, [{ recordingUrl: 'https://town-a.example/a' }, { recordingUrl: 'https://town-a.example/b' }]);

    expect(stored).toBe(2);
    expect(table.rows.map((row) => [row.meeting_id, row.recording_url])).toEqual([
      [501, 'https://town-a.example/a'],
      [501, 'https://town-a.example/b'],
    ]);
  });

  it('adds no duplicate when the same link is saved again, and reports nothing new', async () => {
    const table = createRecordingsTable();
    const recordings = [{ recordingUrl: 'https://town-a.example/a' }];

    await saveRecordings(table.supabase, 501, recordings);
    const again = await saveRecordings(table.supabase, 501, recordings);

    expect(again).toBe(0);
    expect(table.rows).toHaveLength(1);
  });

  it('keeps the same link under two meetings as two rows', async () => {
    const table = createRecordingsTable();
    const recordings = [{ recordingUrl: 'https://town-a.example/a' }];

    await saveRecordings(table.supabase, 501, recordings);
    await saveRecordings(table.supabase, 502, recordings);

    expect(table.rows).toHaveLength(2);
  });

  it('sends one row for a link listed twice, and never sends baselined_at', async () => {
    const table = createRecordingsTable();

    await saveRecordings(table.supabase, 501, [{ recordingUrl: 'https://town-a.example/a' }, { recordingUrl: 'https://town-a.example/a' }]);

    expect(table.upserts).toHaveLength(1);
    expect(table.upserts[0].rows).toEqual([{ meeting_id: 501, recording_url: 'https://town-a.example/a' }]);
    expect(table.upserts[0].options).toEqual({ onConflict: 'meeting_id,recording_url', ignoreDuplicates: true });
  });

  it('makes no write for an empty list', async () => {
    const table = createRecordingsTable();

    expect(await saveRecordings(table.supabase, 501, [])).toBe(0);
    expect(table.upserts).toEqual([]);
  });

  it('throws when the write fails', async () => {
    const table = createRecordingsTable({ failWith: 'permission denied' });

    await expect(saveRecordings(table.supabase, 501, [{ recordingUrl: 'https://town-a.example/a' }])).rejects.toThrow(
      'Could not save recordings: permission denied',
    );
  });
});

// ---------------------------------------------------------------------------
// runTownRetrieval
// ---------------------------------------------------------------------------

const TOWN_A: RetrievalRunTown = {
  town_id: 1,
  source_account_id: 'town-a',
  meeting_time_zone: 'America/New_York',
  provides_agenda_items: false,
  provides_recordings: true,
};
const SALEM: RetrievalRunTown = { ...TOWN_A, town_id: 2, source_account_id: 'salemma', provides_recordings: false };

function meeting(sourceMeetingId: string): SourceMeeting {
  return {
    sourceMeetingId, title: 'Board Meeting', sourceBodyId: '1', sourceBodyName: 'Board', sourceStartTime: '2026-12-10T19:00:00Z',
    location: null, onlineLink: null, sourceUrl: `https://example.test/event/${sourceMeetingId}`, agendaRef: null,
  };
}

function recordingsListing(byMeeting: Record<string, string[]>, complete = true): MeetingRecordingsListing {
  return {
    recordingsByMeeting: new Map(Object.entries(byMeeting).map(([id, urls]) => [id, urls.map((recordingUrl) => ({ recordingUrl }))])),
    complete,
    pagesRead: 1,
  };
}

// The check row, the baseline update and meeting_recordings, recorded.
function createRun(options: { failSaveFor?: number[] } = {}) {
  const recordings = createRecordingsTable();
  const checks: Row[] = [];
  const updates: Row[] = [];
  const rpcs: string[] = [];
  const tables: string[] = [];

  const supabase = {
    from(table: string) {
      tables.push(table);
      if (table === 'source_checks') {
        return {
          insert: () => ({ select: () => ({ single: async () => { checks.push({}); return { data: { check_id: 1, started_at: '2026-12-10T11:00:00.000Z' }, error: null }; } }) }),
          update: (values: Row) => ({ eq: async () => { updates.push(values); return { data: null, error: null }; } }),
        };
      }
      if (table === 'meeting_recordings') {
        const real = (recordings.supabase as unknown as { from: (t: string) => { upsert: (rows: Row[], o?: Record<string, unknown>) => { select: () => Promise<unknown> } } }).from(table);
        return {
          upsert: (rows: Row[], upsertOptions?: Record<string, unknown>) => {
            if (options.failSaveFor?.includes(rows[0].meeting_id as number)) {
              return { select: async () => ({ data: null, error: { message: 'write failed' } }) };
            }
            return real.upsert(rows, upsertOptions);
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    rpc: async (name: string) => { rpcs.push(name); return { error: null }; },
  } as unknown as SupabaseClient;

  return { supabase, recordings, checks, updates, rpcs, tables };
}

function createSource(overrides: Partial<RetrievalSource> & { meetings?: string[] } = {}) {
  const ids = overrides.meetings ?? ['11', '12'];
  steps.listedMeetingIds = ids;
  const source = {
    fetchMeetings: vi.fn(async (): Promise<MeetingListing> => ({ meetings: ids.map(meeting), complete: true, pagesRead: 1 })),
    fetchMeetingFiles: vi.fn(async (): Promise<MeetingFilesListing> => ({ filesByMeeting: new Map(), complete: true, pagesRead: 1 })),
    fetchMeetingRecordings: vi.fn(async () => recordingsListing({ '11': ['https://town-a.example/rec/11'], '12': [] })),
    fetchAgendaItems: vi.fn(),
    downloadFile: vi.fn(),
    ...overrides,
  } as RetrievalSource;
  return source;
}

const NOW = () => new Date('2026-12-10T12:00:00Z');

describe('runTownRetrieval: recording retrieval (SRS-220.10)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stores the recording link with the meeting for a town verified to provide recordings', async () => {
    const run = createRun();
    const source = createSource();

    const result = await runTownRetrieval(run.supabase, TOWN_A, source, { maxPages: 5, now: NOW });

    expect(result).toEqual({ ok: true, saved: 2, complete: true });
    expect(source.fetchMeetingRecordings).toHaveBeenCalledTimes(1);
    expect(source.fetchMeetingRecordings).toHaveBeenCalledWith('town-a', 5, expect.objectContaining({ from: expect.any(String), to: expect.any(String) }));
    expect(run.recordings.rows.map((row) => [row.meeting_id, row.recording_url, row.baselined_at])).toEqual([
      [1011, 'https://town-a.example/rec/11', null],
    ]);
  });

  it('makes no recording request and touches no recordings table for a town not verified (Salem)', async () => {
    const run = createRun();
    const source = createSource();

    const result = await runTownRetrieval(run.supabase, SALEM, source, { maxPages: 5, now: NOW });

    expect(result.ok).toBe(true);
    expect(source.fetchMeetingRecordings).not.toHaveBeenCalled();
    expect(run.tables).not.toContain('meeting_recordings');
    expect(run.recordings.rows).toEqual([]);
  });

  it.each([[undefined], [null]])('makes no recording request when provides_recordings is %s', async (flag) => {
    const run = createRun();
    const source = createSource();

    await runTownRetrieval(run.supabase, { ...TOWN_A, provides_recordings: flag }, source, { maxPages: 5, now: NOW });

    expect(source.fetchMeetingRecordings).not.toHaveBeenCalled();
    expect(run.recordings.rows).toEqual([]);
  });

  it('adds no duplicate when the same meeting is retrieved again', async () => {
    const run = createRun();

    await runTownRetrieval(run.supabase, TOWN_A, createSource(), { maxPages: 5, now: NOW });
    await runTownRetrieval(run.supabase, TOWN_A, createSource(), { maxPages: 5, now: NOW });

    expect(run.recordings.rows).toHaveLength(1);
  });

  it('makes no recording write for a meeting with no link', async () => {
    const run = createRun();
    const source = createSource({ fetchMeetingRecordings: vi.fn(async () => recordingsListing({ '11': [], '12': [] })) });

    await runTownRetrieval(run.supabase, TOWN_A, source, { maxPages: 5, now: NOW });

    expect(run.tables).not.toContain('meeting_recordings');
  });

  it('logs a failed listing, still finishes the run, and does not count the check as successful', async () => {
    const run = createRun();
    const source = createSource({ fetchMeetingRecordings: vi.fn(async () => { throw new Error('CivicClerk request failed with status 500'); }) });

    const result = await runTownRetrieval(run.supabase, TOWN_A, source, { maxPages: 5, now: NOW });

    expect(result).toEqual({ ok: true, saved: 2, complete: false });
    expect(source.fetchMeetingFiles).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Recording retrieval: town 1 listing failed'));
    expect(run.recordings.rows).toEqual([]);
    expect(run.rpcs).toEqual([]);
    expect(run.updates).toHaveLength(1);
  });

  it('stores the other meetings\' links when one save fails, and does not count the check as successful', async () => {
    const run = createRun({ failSaveFor: [1011] });
    const source = createSource({
      fetchMeetingRecordings: vi.fn(async () => recordingsListing({ '11': ['https://town-a.example/rec/11'], '12': ['https://town-a.example/rec/12'] })),
    });

    const result = await runTownRetrieval(run.supabase, TOWN_A, source, { maxPages: 5, now: NOW });

    expect(result.ok).toBe(true);
    expect(run.recordings.rows.map((row) => row.meeting_id)).toEqual([1012]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('meeting 11 failed at save'));
    expect(run.rpcs).toEqual([]);
  });

  it('counts a verified town whose source cannot list recordings as a failed read', async () => {
    const run = createRun();
    const source = createSource({ fetchMeetingRecordings: undefined });

    const result = await runTownRetrieval(run.supabase, TOWN_A, source, { maxPages: 5, now: NOW });

    expect(result.ok).toBe(true);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('source has no recording listing'));
    expect(run.rpcs).toEqual([]);
  });

  it('says the retrieval is incomplete when the recording listing stopped at the page bound', async () => {
    const run = createRun();
    const source = createSource({ fetchMeetingRecordings: vi.fn(async () => recordingsListing({ '11': [] }, false)) });

    const result = await runTownRetrieval(run.supabase, TOWN_A, source, { maxPages: 5, now: NOW });

    expect(result).toEqual({ ok: true, saved: 2, complete: false });
    expect(run.rpcs).toEqual([]);
  });

  it('records the changes and advances the baselines after a successful run with recordings', async () => {
    const run = createRun();

    await runTownRetrieval(run.supabase, TOWN_A, createSource(), { maxPages: 5, now: NOW });

    expect(run.rpcs).toEqual(['process_successful_check']);
  });

  // The meetings already have rows here (the stand-in's lookup finds them) and no document is
  // stored, so a new recording link is the only thing that can count as a change.
  it('counts a newly stored recording link as a change (changes_found), and a repeat run as none', async () => {
    const run = createRun();

    await runTownRetrieval(run.supabase, TOWN_A, createSource(), { maxPages: 5, now: NOW });
    await runTownRetrieval(run.supabase, TOWN_A, createSource(), { maxPages: 5, now: NOW });

    expect(run.updates.map((update) => update.changes_found)).toEqual([true, false]);
    expect(run.recordings.rows).toHaveLength(1);
  });

  it('does not count a run with no recording link as a change', async () => {
    const run = createRun();
    const source = createSource({ fetchMeetingRecordings: vi.fn(async () => recordingsListing({ '11': [], '12': [] })) });

    await runTownRetrieval(run.supabase, TOWN_A, source, { maxPages: 5, now: NOW });

    expect(run.updates.map((update) => update.changes_found)).toEqual([false]);
  });
});
