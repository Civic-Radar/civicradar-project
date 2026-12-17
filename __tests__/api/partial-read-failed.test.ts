import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingRecordingsListing } from '../../lib/sources/types';

type Row = Record<string, unknown>;

// One in-memory database for both halves: the retrieval run writes its check and collection
// rows into it, and the data freshness route reads them back, as in Supabase.
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, rowIds: ['11', '12', '13'] as string[] }));

// The steps that store meetings, documents and agenda items are replaced, so only what a
// run records about its collections is real. The listing client is the real one.
vi.mock('../../lib/retrieval/saveMeetings', () => ({
  saveMeetings: vi.fn(async (_supabase: unknown, _town: unknown, meetings: unknown[]) => meetings.length),
}));
vi.mock('../../lib/retrieval/saveRecordings', () => ({ saveRecordings: vi.fn(async () => 0) }));
vi.mock('../../lib/retrieval/retrieveDocuments', () => ({
  loadMeetings: vi.fn(async (_supabase: unknown, townId: number, ids: string[]) => {
    const rows = new Map<string, { meeting_id: number; town_id: number }>();
    for (const id of ids) if (db.rowIds.includes(id)) rows.set(id, { meeting_id: 1000 + Number(id), town_id: townId });
    return rows;
  }),
  retrieveDocuments: vi.fn(async () => ({ stored: 0, alreadyRetrieved: 0, failed: 0, skipped: 0 })),
}));
vi.mock('../../lib/retrieval/markUnlistedMeetings', () => ({ markUnlistedMeetings: vi.fn(async () => 0) }));

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  const sorts: { column: string; ascending: boolean }[] = [];
  let max = Infinity;

  function run() {
    let rows = (db.tables[table] ?? []).filter((row) => filters.every((match) => match(row)));
    rows = [...rows].sort((a, b) => {
      for (const { column, ascending } of sorts) {
        if (a[column] === b[column]) continue;
        return ((a[column] as string | number) < (b[column] as string | number) ? -1 : 1) * (ascending ? 1 : -1);
      }
      return 0;
    });
    rows = rows.slice(0, max);
    if (table === 'source_checks') {
      rows = rows.map((row) => ({
        ...row,
        source_check_collections: (db.tables.source_check_collections ?? [])
          .filter((collection) => collection.check_id === row.check_id)
          .map((collection) => ({ result: collection.result })),
      }));
    }
    return { data: rows, error: null };
  }

  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return builder; },
    in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return builder; },
    is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return builder; },
    not: (column: string, _operator: string, value: unknown) => { filters.push((row) => (row[column] ?? null) !== value); return builder; },
    order: (column: string, options?: { ascending?: boolean }) => { sorts.push({ column, ascending: options?.ascending ?? true }); return builder; },
    limit: (count: number) => { max = count; return builder; },
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
  };
  return builder;
}

// The run's client: the same tables, plus the writes a run makes. A new check starts one
// hour after the previous one, and the database fills in started_at.
function createRunClient(): SupabaseClient {
  return {
    from(table: string) {
      if (table === 'source_checks') {
        return {
          insert: () => ({
            select: () => ({
              single: async () => {
                const rows = db.tables.source_checks;
                const checkId = rows.length + 1;
                const startedAt = new Date(Date.UTC(2026, 11, 10, 8 + checkId, 0, 0)).toISOString();
                rows.push({ check_id: checkId, town_id: SALEM_ID, started_at: startedAt, ended_at: null, changes_found: null });
                return { data: { check_id: checkId, started_at: startedAt }, error: null };
              },
            }),
          }),
          update: (values: Row) => ({
            eq: async (_column: string, checkId: number) => {
              Object.assign(db.tables.source_checks.find((row) => row.check_id === checkId)!, values);
              return { data: null, error: null };
            },
          }),
        };
      }
      if (table === 'source_check_collections') {
        return { insert: async (rows: Row[]) => (db.tables.source_check_collections.push(...rows), { data: null, error: null }) };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    rpc: async () => ({ error: null }),
  } as unknown as SupabaseClient;
}

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: {
      getUser: vi.fn(async (token: string) =>
        token === 'resident-token'
          ? { data: { user: { id: 'resident-1', email: 'resident@example.com' } }, error: null }
          : { data: { user: null }, error: { message: 'Invalid token' } },
      ),
    },
    from: vi.fn((table: string) => query(table)),
  })),
}));

import { GET as getFreshness } from '../../app/api/data-freshness/route';
import { fetchMeetingFiles, fetchMeetings } from '../../lib/sources/civicclerk';
import { runTownRetrieval, type RetrievalRunTown, type RetrievalSource } from '../../lib/retrieval/runTownRetrieval';

const SALEM_ID = 1;
const SALEM: RetrievalRunTown = {
  town_id: SALEM_ID, source_account_id: 'salemma', meeting_time_zone: 'America/New_York',
  provides_agenda_items: false, provides_recordings: false,
};
const TOWN_A: RetrievalRunTown = { ...SALEM, town_id: 2, source_account_id: 'town-a', provides_recordings: true };

// ---------------------------------------------------------------------------
// A stand-in for the source: two pages of events. Which request fails is set per test.
// ---------------------------------------------------------------------------

const PAGE_2_URL = 'https://salemma.api.civicclerk.com/v1/Events?$skip=2';

function event(id: number) {
  return { id, eventName: `Meeting ${id}`, startDateTime: '2026-12-10T19:00:00Z', publishedFiles: [], externalMediaUrl: '' };
}

// Page 2 is requested once per listing, meetings first and then files. failPage2On names
// the listing whose page-2 request times out; "none" lets every page through.
function stubSource(failPage2On: 'none' | 'meetings' | 'files') {
  let page2Requests = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url === PAGE_2_URL) {
      page2Requests += 1;
      const failing = (failPage2On === 'meetings' && page2Requests === 1) || (failPage2On === 'files' && page2Requests === 2);
      if (failing) throw new DOMException('The operation timed out.', 'TimeoutError');
      return new Response(JSON.stringify({ value: [event(13)] }), { status: 200 });
    }
    return new Response(JSON.stringify({ value: [event(11), event(12)], '@odata.nextLink': PAGE_2_URL }), { status: 200 });
  }));
}

const source = (extra: Partial<RetrievalSource> = {}): RetrievalSource => ({
  fetchMeetings, fetchMeetingFiles, fetchAgendaItems: vi.fn(async () => []), downloadFile: vi.fn(), ...extra,
});

// Each run ends 30 minutes after the check it opens starts.
function runCheck(town: RetrievalRunTown, runSource: RetrievalSource, maxPages = 5) {
  const now = () => new Date(Date.UTC(2026, 11, 10, 8 + db.tables.source_checks.length + 1, 30, 0));
  return runTownRetrieval(createRunClient(), town, runSource, { maxPages, now });
}

function recorded(checkId: number): Record<string, unknown> {
  return Object.fromEntries(db.tables.source_check_collections.filter((row) => row.check_id === checkId).map((row) => [row.collection, row.result]));
}

async function freshness() {
  const response = await getFreshness(new Request('http://localhost/api/data-freshness', { headers: { authorization: 'Bearer resident-token' } }));
  expect(response.status).toBe(200);
  return (await response.json()).towns[0] as { last_successful_check: string | null; latest_check_failed: boolean; no_new_information: boolean };
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.rowIds = ['11', '12', '13'];
  db.tables = {
    towns: [{ town_id: SALEM_ID, name: 'Salem', meeting_time_zone: 'America/New_York', removed_at: null }],
    effective_followed_towns: [{ user_id: 'resident-1', town_id: SALEM_ID }],
    source_checks: [],
    source_check_collections: [],
  };
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('A partly read collection is recorded as Failed (SRS-222.3)', () => {
  it('records Documents Failed, and Meetings Complete, when page 2 of the document collection times out', async () => {
    stubSource('files');

    const result = await runCheck(SALEM, source());

    expect(result).toEqual({ ok: true, saved: 3, complete: false });
    expect(recorded(1)).toEqual({ Meetings: 'Complete', Documents: 'Failed', 'Agenda items': 'Unsupported', Recordings: 'Unsupported' });
  });

  it('records Meetings Failed, and Documents Complete, when page 2 of the meeting collection times out', async () => {
    stubSource('meetings');

    const result = await runCheck(SALEM, source());

    expect(result).toEqual({ ok: true, saved: 2, complete: false });
    expect(recorded(1)).toEqual({ Meetings: 'Failed', Documents: 'Complete', 'Agenda items': 'Unsupported', Recordings: 'Unsupported' });
  });

  it('records both Complete, as before, when every page is read', async () => {
    stubSource('none');

    await runCheck(SALEM, source());

    expect(recorded(1)).toEqual({ Meetings: 'Complete', Documents: 'Complete', 'Agenda items': 'Unsupported', Recordings: 'Unsupported' });
  });

  it('records both Failed when the read stops at the page bound with pages left', async () => {
    stubSource('none');

    const result = await runCheck(SALEM, source(), 1);

    expect(result).toEqual({ ok: true, saved: 2, complete: false });
    expect(recorded(1)).toMatchObject({ Meetings: 'Failed', Documents: 'Failed' });
  });

  it('records Recordings Failed when the recording listing is only partly read', async () => {
    stubSource('none');
    const partial = vi.fn(async (): Promise<MeetingRecordingsListing> => ({ recordingsByMeeting: new Map(), complete: false, pagesRead: 1 }));

    await runCheck(TOWN_A, source({ fetchMeetingRecordings: partial }));

    expect(recorded(1)).toMatchObject({ Recordings: 'Failed' });
  });

  it('keeps the meetings it read from the pages before the one that failed', async () => {
    stubSource('meetings');

    const result = await runCheck(SALEM, source());

    expect(result).toMatchObject({ ok: true, saved: 2 });
  });

  it('still closes the check and does not advance the baselines after a partial read', async () => {
    stubSource('files');
    const rpc = vi.fn(async () => ({ error: null }));
    const client = createRunClient() as unknown as { rpc: typeof rpc };
    client.rpc = rpc;

    await runTownRetrieval(client as unknown as SupabaseClient, SALEM, source(), { maxPages: 5, now: () => new Date(Date.UTC(2026, 11, 10, 9, 30, 0)) });

    expect(db.tables.source_checks[0].ended_at).not.toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('Why a listing stopped is logged by town and listing (SRS-222.3)', () => {
  it('says the page bound was reached when pages were left', async () => {
    stubSource('none');

    await runCheck(SALEM, source(), 1);

    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('town 1 meeting listing stopped at the page bound (1 pages) with pages left'));
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('town 1 file listing stopped at the page bound'));
  });

  it('says a page could not be read when one fails, and not that the bound was reached', async () => {
    stubSource('files');

    await runCheck(SALEM, source());

    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('town 1 file listing stopped after 1 pages because a page could not be read'));
    expect(console.warn).not.toHaveBeenCalledWith(expect.stringContaining('page bound'));
    expect(console.warn).not.toHaveBeenCalledWith(expect.stringContaining('meeting listing'));
  });

  it('logs nothing about a listing that was read in full', async () => {
    stubSource('none');

    await runCheck(SALEM, source());

    expect(console.warn).not.toHaveBeenCalled();
  });
});

describe('Data freshness after a partly read collection (SRS-222.3, SRS-102.2)', () => {
  it('reports the latest check as failed, and keeps the last successful time from the check before', async () => {
    stubSource('none');
    await runCheck(SALEM, source());
    const afterGoodCheck = await freshness();
    expect(afterGoodCheck.latest_check_failed).toBe(false);
    expect(afterGoodCheck.last_successful_check).not.toBeNull();

    stubSource('files');
    await runCheck(SALEM, source());
    const afterPartialCheck = await freshness();

    expect(afterPartialCheck.latest_check_failed).toBe(true);
    expect(afterPartialCheck.last_successful_check).toBe(afterGoodCheck.last_successful_check);
  });

  it('reports the latest check as failed when the read stopped at the page bound', async () => {
    stubSource('none');

    await runCheck(SALEM, source(), 1);

    expect((await freshness()).latest_check_failed).toBe(true);
  });

  it('reports the town healthy again after a later check reads every page', async () => {
    stubSource('files');
    await runCheck(SALEM, source());
    expect((await freshness()).latest_check_failed).toBe(true);

    stubSource('none');
    await runCheck(SALEM, source());
    const healthy = await freshness();

    expect(healthy.latest_check_failed).toBe(false);
    expect(healthy.last_successful_check).not.toBeNull();
  });
});
