import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingFilesListing, MeetingListing, MeetingRecordingsListing, SourceMeeting } from '../../lib/sources/types';

// runTownRetrieval itself runs. The steps that store meetings, documents, agenda items
// and unlisted meetings are replaced, so each test decides how every collection's read
// ends, and only the check row and its collection rows are the real thing under test.
const steps = vi.hoisted(() => ({ rowIds: ['11', '12'] as string[] }));

vi.mock('../../lib/retrieval/saveMeetings', () => ({
  saveMeetings: vi.fn(async (_supabase: unknown, _town: unknown, meetings: unknown[]) => meetings.length),
}));
vi.mock('../../lib/retrieval/saveAgendaItems', () => ({ saveAgendaItems: vi.fn(async () => 1) }));
vi.mock('../../lib/retrieval/saveRecordings', () => ({ saveRecordings: vi.fn(async () => 0) }));
vi.mock('../../lib/retrieval/retrieveDocuments', () => ({
  loadMeetings: vi.fn(async (_supabase: unknown, townId: number, ids: string[]) => {
    const rows = new Map<string, { meeting_id: number; town_id: number }>();
    for (const id of ids) if (steps.rowIds.includes(id)) rows.set(id, { meeting_id: 1000 + Number(id), town_id: townId });
    return rows;
  }),
  retrieveDocuments: vi.fn(async () => ({ stored: 0, alreadyRetrieved: 0, failed: 0, skipped: 0 })),
}));
vi.mock('../../lib/retrieval/markUnlistedMeetings', () => ({ markUnlistedMeetings: vi.fn(async () => 0) }));

import { retrieveDocuments } from '../../lib/retrieval/retrieveDocuments';
import { saveMeetings } from '../../lib/retrieval/saveMeetings';
import { runTownRetrieval, type RetrievalRunTown, type RetrievalSource } from '../../lib/retrieval/runTownRetrieval';

type Row = Record<string, unknown>;

// Salem: meetings and documents only. Town A: every collection.
const SALEM: RetrievalRunTown = {
  town_id: 1, source_account_id: 'salemma', meeting_time_zone: 'America/New_York',
  provides_agenda_items: false, provides_recordings: false,
};
const TOWN_A: RetrievalRunTown = { ...SALEM, town_id: 2, source_account_id: 'town-a', provides_agenda_items: true, provides_recordings: true };

function meeting(sourceMeetingId: string): SourceMeeting {
  return {
    sourceMeetingId, title: 'Board Meeting', sourceBodyId: '1', sourceBodyName: 'Board', sourceStartTime: '2026-12-10T19:00:00Z',
    location: null, onlineLink: null, sourceUrl: null, agendaRef: `9${sourceMeetingId}`,
  };
}

function makeSource(overrides: Partial<RetrievalSource> = {}): RetrievalSource {
  return {
    fetchMeetings: vi.fn(async (): Promise<MeetingListing> => ({ meetings: [meeting('11'), meeting('12')], complete: true, pagesRead: 1 })),
    fetchMeetingFiles: vi.fn(async (): Promise<MeetingFilesListing> => ({ filesByMeeting: new Map(), complete: true, pagesRead: 1 })),
    fetchMeetingRecordings: vi.fn(async (): Promise<MeetingRecordingsListing> => ({
      recordingsByMeeting: new Map([['11', [{ recordingUrl: 'https://town-a.example/rec' }]]]), complete: true, pagesRead: 1,
    })),
    fetchAgendaItems: vi.fn(async () => []),
    downloadFile: vi.fn(),
    ...overrides,
  } as RetrievalSource;
}

// The check row and its collection rows, with the order the writes happened in.
function createChecks(options: { collectionsError?: string } = {}) {
  const collections: Row[] = [];
  const order: string[] = [];
  const closed: Row[] = [];
  const rpcs: string[] = [];

  const supabase = {
    from(table: string) {
      if (table === 'source_checks') {
        return {
          insert: () => ({ select: () => ({ single: async () => ({ data: { check_id: 7, started_at: '2026-12-10T11:00:00.000Z' }, error: null }) }) }),
          update: (values: Row) => ({ eq: async () => { order.push('check closed'); closed.push(values); return { data: null, error: null }; } }),
        };
      }
      if (table === 'source_check_collections') {
        return {
          insert: async (rows: Row[]) => {
            order.push('collections written');
            if (options.collectionsError) return { data: null, error: { message: options.collectionsError } };
            collections.push(...rows);
            return { data: null, error: null };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    rpc: async (name: string) => { rpcs.push(name); return { error: null }; },
  } as unknown as SupabaseClient;

  const results = () => Object.fromEntries(collections.map((row) => [row.collection, row.result]));
  return { supabase, collections, order, closed, rpcs, results };
}

const NOW = () => new Date('2026-12-10T12:00:00Z');
const run = (checks: ReturnType<typeof createChecks>, town: RetrievalRunTown, source: RetrievalSource) =>
  runTownRetrieval(checks.supabase, town, source, { maxPages: 5, now: NOW });

beforeEach(() => {
  steps.rowIds = ['11', '12'];
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(saveMeetings).mockClear();
});

describe('Collection result record (SRS-222.2)', () => {
  it('records meetings Complete, documents Complete and agenda items Unsupported for Salem', async () => {
    const checks = createChecks();

    await run(checks, SALEM, makeSource());

    expect(checks.results()).toEqual({
      Meetings: 'Complete', Documents: 'Complete', 'Agenda items': 'Unsupported', Recordings: 'Unsupported',
    });
  });

  it('writes one row per collection for the check, four in all', async () => {
    const checks = createChecks();

    await run(checks, SALEM, makeSource());

    expect(checks.collections).toHaveLength(4);
    expect(checks.collections.every((row) => row.check_id === 7)).toBe(true);
    expect(checks.collections.map((row) => row.collection).sort()).toEqual(['Agenda items', 'Documents', 'Meetings', 'Recordings']);
  });

  it('records every collection Complete for a town that provides agenda items and recordings', async () => {
    const checks = createChecks();

    await run(checks, TOWN_A, makeSource());

    expect(checks.results()).toEqual({ Meetings: 'Complete', Documents: 'Complete', 'Agenda items': 'Complete', Recordings: 'Complete' });
  });

  it('writes the results before the check is closed, so a check never shows as ended without them', async () => {
    const checks = createChecks();

    await run(checks, SALEM, makeSource());

    expect(checks.order).toEqual(['collections written', 'check closed']);
  });

  it('records agenda items Failed when an agenda cannot be read, and the rest as they were', async () => {
    const checks = createChecks();
    const source = makeSource({ fetchAgendaItems: vi.fn(async () => { throw new Error('agenda 500'); }) });

    await run(checks, TOWN_A, source);

    expect(checks.results()).toEqual({ Meetings: 'Complete', Documents: 'Complete', 'Agenda items': 'Failed', Recordings: 'Complete' });
  });

  it('records recordings Failed when the recording listing fails', async () => {
    const checks = createChecks();
    const source = makeSource({ fetchMeetingRecordings: vi.fn(async () => { throw new Error('recordings 500'); }) });

    await run(checks, TOWN_A, source);

    expect(checks.results()).toEqual({ Meetings: 'Complete', Documents: 'Complete', 'Agenda items': 'Complete', Recordings: 'Failed' });
  });

  it('records documents Failed when a file could not be retrieved, though its listing was complete', async () => {
    const checks = createChecks();
    vi.mocked(retrieveDocuments).mockResolvedValueOnce({ stored: 0, alreadyRetrieved: 0, failed: 1, skipped: 0 });

    await run(checks, SALEM, makeSource());

    expect(checks.results()).toMatchObject({ Meetings: 'Complete', Documents: 'Failed' });
  });
});

describe('Collection result record when the run ends early (SRS-222.2)', () => {
  it('records every collection not reached as Failed, and one the town does not provide as Unsupported, when the meeting listing fails', async () => {
    const checks = createChecks();
    const source = makeSource({ fetchMeetings: vi.fn(async () => { throw new Error('CivicClerk could not be reached'); }) });

    const result = await run(checks, SALEM, source);

    expect(result).toMatchObject({ ok: false, status: 502 });
    expect(checks.results()).toEqual({
      Meetings: 'Failed', Documents: 'Failed', 'Agenda items': 'Unsupported', Recordings: 'Unsupported',
    });
    expect(checks.order).toEqual(['collections written', 'check closed']);
  });

  it('records the collections a town provides as Failed when the meeting listing fails', async () => {
    const checks = createChecks();
    const source = makeSource({ fetchMeetings: vi.fn(async () => { throw new Error('CivicClerk could not be reached'); }) });

    await run(checks, TOWN_A, source);

    expect(checks.results()).toEqual({ Meetings: 'Failed', Documents: 'Failed', 'Agenda items': 'Failed', Recordings: 'Failed' });
  });

  it('records meetings Failed when they could not be saved, and the rest as not reached', async () => {
    const checks = createChecks();
    vi.mocked(saveMeetings).mockRejectedValueOnce(new Error('Could not save meetings'));

    const result = await run(checks, SALEM, makeSource());

    expect(result).toMatchObject({ ok: false, status: 500 });
    expect(checks.results()).toEqual({
      Meetings: 'Failed', Documents: 'Failed', 'Agenda items': 'Unsupported', Recordings: 'Unsupported',
    });
  });

  it('records meetings Complete and documents Failed when the file listing fails', async () => {
    const checks = createChecks();
    const source = makeSource({ fetchMeetingFiles: vi.fn(async () => { throw new Error('files 500'); }) });

    const result = await run(checks, SALEM, source);

    expect(result).toMatchObject({ ok: false, status: 502 });
    expect(checks.results()).toMatchObject({ Meetings: 'Complete', Documents: 'Failed' });
  });

  it('records documents Failed when the document step stops', async () => {
    const checks = createChecks();
    vi.mocked(retrieveDocuments).mockRejectedValueOnce(new Error('documents failed'));

    const result = await run(checks, SALEM, makeSource());

    expect(result).toMatchObject({ ok: false, status: 500 });
    expect(checks.results()).toMatchObject({ Meetings: 'Complete', Documents: 'Failed' });
  });
});

describe('Collection result record: what it does not change', () => {
  // SRS-222.3: a collection read in part is Failed, never Complete (SRS-220.1). The listing
  // client tells the run only that it is incomplete, and why is covered in
  // partial-read-failed.test.ts.
  it('records a collection read in part as Failed, and still returns what was read', async () => {
    const checks = createChecks();
    const source = makeSource({
      fetchMeetings: vi.fn(async (): Promise<MeetingListing> => ({ meetings: [meeting('11')], complete: false, pagesRead: 1 })),
      fetchMeetingFiles: vi.fn(async (): Promise<MeetingFilesListing> => ({ filesByMeeting: new Map(), complete: false, pagesRead: 1 })),
    });

    const result = await run(checks, SALEM, source);

    expect(result).toEqual({ ok: true, saved: 1, complete: false });
    expect(checks.results()).toEqual({
      Meetings: 'Failed', Documents: 'Failed', 'Agenda items': 'Unsupported', Recordings: 'Unsupported',
    });
  });

  it('still closes the check and returns the same result when the rows cannot be written', async () => {
    const checks = createChecks({ collectionsError: 'permission denied' });

    const result = await run(checks, SALEM, makeSource());

    expect(result).toEqual({ ok: true, saved: 2, complete: true });
    expect(checks.closed).toHaveLength(1);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('results could not be saved: permission denied'));
  });

  it('still records the changes and advances the baselines only after a fully successful run', async () => {
    const complete = createChecks();
    await run(complete, SALEM, makeSource());
    expect(complete.rpcs).toEqual(['process_successful_check']);

    const failed = createChecks();
    await run(failed, TOWN_A, makeSource({ fetchAgendaItems: vi.fn(async () => { throw new Error('agenda 500'); }) }));
    expect(failed.rpcs).toEqual([]);
  });

  it('writes no collection rows when the check itself could not be opened', async () => {
    const collections: Row[] = [];
    const supabase = {
      from: (table: string) => {
        if (table === 'source_checks') {
          return { insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { message: 'insert failed' } }) }) }) };
        }
        return { insert: async (rows: Row[]) => (collections.push(...rows), { error: null }) };
      },
    } as unknown as SupabaseClient;

    const result = await runTownRetrieval(supabase, SALEM, makeSource(), { maxPages: 5, now: NOW });

    expect(result).toEqual({ ok: false, status: 500, error: 'Retrieval could not start.' });
    expect(collections).toEqual([]);
  });
});
