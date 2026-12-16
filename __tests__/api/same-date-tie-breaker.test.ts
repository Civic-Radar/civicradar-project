import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// SRS-209.2, MS, Same-date tie-breaker: documents that share a meeting date are
// ordered by retrieval time, newest first, when the Documents page loads.

type Row = Record<string, string | number | null>;

// A small in-memory stand-in for the four tables GET /api/documents reads.
const db = vi.hoisted(() => ({
  follows: [] as Row[],
  documents: [] as Row[],
  towns: [] as Row[],
  meetings: [] as Row[],
}));

vi.mock('../../lib/supabase', () => {
  function from(table: string) {
    const source: Row[] =
      table === 'effective_followed_towns' ? db.follows
        : table === 'documents' ? db.documents
          : table === 'towns' ? db.towns
            : table === 'meetings' ? db.meetings
              : (() => { throw new Error(`No table ${table}`); })();
    let columns: string[] = [];
    const filters: ((row: Row) => boolean)[] = [];
    const orders: { column: string; ascending: boolean }[] = [];
    let rangeFrom = 0;
    let rangeTo = Infinity;
    const builder = {
      select(list: string) { columns = list.split(',').map((name) => name.trim()); return builder; },
      eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return builder; },
      in(column: string, values: unknown[]) { filters.push((row) => values.includes(row[column])); return builder; },
      order(column: string, options?: { ascending?: boolean }) {
        orders.push({ column, ascending: options?.ascending ?? true });
        return builder;
      },
      range(from: number, to: number) { rangeFrom = from; rangeTo = to; return builder; },
      then(resolve: (value: { data: Row[]; error: null }) => unknown) {
        const rows = source.filter((row) => filters.every((keep) => keep(row))).sort((a, b) => {
          for (const { column, ascending } of orders) {
            const x = column === 'retrieved_at' ? Date.parse(String(a[column])) : (a[column] as number);
            const y = column === 'retrieved_at' ? Date.parse(String(b[column])) : (b[column] as number);
            if (x !== y) return (x < y ? -1 : 1) * (ascending ? 1 : -1);
          }
          return 0;
        });
        return Promise.resolve({
          data: rows.slice(rangeFrom, rangeTo + 1).map((row) => Object.fromEntries(columns.map((column) => [column, row[column]]))),
          error: null,
        }).then(resolve);
      },
    };
    return builder;
  }
  const client = {
    auth: {
      getUser: async (token: string) =>
        token === 'valid-token'
          ? { data: { user: { id: 'user-1', email: 'resident@example.com' } }, error: null }
          : { data: { user: null }, error: { message: 'bad token' } },
    },
    from,
  };
  return { getSupabaseClient: () => client };
});

import { GET } from '../../app/api/documents/route';
import { newestMeetingFirst } from '../../lib/documentOrder';
import { meetingDateKey } from '../../lib/documentDates';

const TOWN = 1;

function storedDocument(id: number, retrievedAt: string): Row {
  return {
    document_id: id,
    meeting_id: 1000 + id,
    town_id: TOWN,
    title: `Document ${id}`,
    retrieved_at: retrievedAt,
    summary_status: 'Complete',
    document_type: 'Agenda',
  };
}

function storedMeeting(documentId: number, startAt: string | null): Row {
  return { meeting_id: 1000 + documentId, town_id: TOWN, start_at: startAt };
}

async function listedIds(): Promise<number[]> {
  const response = await GET(new Request('http://localhost/api/documents', { headers: { Authorization: 'Bearer valid-token' } }));
  expect(response.status).toBe(200);
  const body = await response.json();
  return body.documents.map((row: { document_id: number }) => row.document_id);
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.follows.splice(0, db.follows.length, { user_id: 'user-1', town_id: TOWN });
  db.towns.splice(0, db.towns.length, { town_id: TOWN, name: 'Salem', meeting_time_zone: 'America/New_York' });
  db.documents.length = 0;
  db.meetings.length = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('meetingDateKey (SRS-209.2)', () => {
  it('is the calendar date in the town time zone', () => {
    // 11:00 PM EDT on 09/15 is already 03:00 UTC on 09/16.
    expect(meetingDateKey('2026-09-16T03:00:00+00:00', 'America/New_York')).toBe('2026-09-15');
    expect(meetingDateKey('2026-09-16T03:00:00+00:00', 'UTC')).toBe('2026-09-16');
  });

  it('falls back to Eastern time for a missing or unknown zone', () => {
    expect(meetingDateKey('2026-09-16T03:00:00+00:00', null)).toBe('2026-09-15');
    expect(meetingDateKey('2026-09-16T03:00:00+00:00', 'Not/AZone')).toBe('2026-09-15');
  });

  it('is null with no or an unreadable start time', () => {
    expect(meetingDateKey(null, 'America/New_York')).toBeNull();
    expect(meetingDateKey('not a date', 'America/New_York')).toBeNull();
  });
});

describe('newestMeetingFirst, same meeting date (SRS-209.2)', () => {
  const entry = (id: number, meeting_start_at: string | null, retrieved_at: string | null, meeting_time_zone: string | null = 'America/New_York') =>
    ({ id, meeting_start_at, retrieved_at, meeting_time_zone });

  it('lists the 2:00 PM retrieval before the 9:00 AM retrieval for two documents dated 09/15/2026', () => {
    const sorted = newestMeetingFirst([
      entry(1, '2026-09-15T23:00:00+00:00', '2026-09-20T13:00:00+00:00'),
      entry(2, '2026-09-15T23:00:00+00:00', '2026-09-20T18:00:00+00:00'),
    ]);
    expect(sorted.map((e) => e.id)).toEqual([2, 1]);
  });

  it('uses retrieval time even when the meetings start at different times that day', () => {
    // Meeting A starts later in the day but its document was retrieved earlier.
    const sorted = newestMeetingFirst([
      entry(1, '2026-09-15T23:00:00+00:00', '2026-09-20T13:00:00+00:00'),
      entry(2, '2026-09-15T14:00:00+00:00', '2026-09-20T18:00:00+00:00'),
    ]);
    expect(sorted.map((e) => e.id)).toEqual([2, 1]);
  });

  it('treats two start times on one local day as one date, and a different local day as a different date', () => {
    // 03:00 UTC on 09/16 is 11:00 PM on 09/15 in New York, the same day as 09/15 noon.
    const sorted = newestMeetingFirst([
      entry(1, '2026-09-15T16:00:00+00:00', '2026-09-20T09:00:00+00:00'),
      entry(2, '2026-09-16T03:00:00+00:00', '2026-09-20T08:00:00+00:00'),
      entry(3, '2026-09-16T16:00:00+00:00', '2026-09-18T08:00:00+00:00'),
    ]);
    expect(sorted.map((e) => e.id)).toEqual([3, 1, 2]);
  });

  it('still runs the dates newest first (SRS-209.1)', () => {
    const sorted = newestMeetingFirst([
      entry(1, '2026-09-01T23:00:00+00:00', '2026-09-30T00:00:00+00:00'),
      entry(2, '2026-09-08T23:00:00+00:00', '2026-09-20T00:00:00+00:00'),
      entry(3, '2026-09-15T23:00:00+00:00', '2026-09-10T00:00:00+00:00'),
    ]);
    expect(sorted.map((e) => e.id)).toEqual([3, 2, 1]);
  });

  it('keeps the incoming order for the same date and the same retrieval time', () => {
    const sorted = newestMeetingFirst([
      entry(1, '2026-09-15T23:00:00+00:00', '2026-09-20T13:00:00+00:00'),
      entry(2, '2026-09-15T22:00:00+00:00', '2026-09-20T13:00:00+00:00'),
    ]);
    expect(sorted.map((e) => e.id)).toEqual([1, 2]);
  });

  it('keeps undated entries after every dated entry (SRS-209.3)', () => {
    const sorted = newestMeetingFirst([
      entry(1, null, '2026-09-30T00:00:00+00:00'),
      entry(2, '2026-09-01T23:00:00+00:00', '2026-09-02T00:00:00+00:00'),
    ]);
    expect(sorted.map((e) => e.id)).toEqual([2, 1]);
  });

  it('does not change the input array', () => {
    const input = [
      entry(1, '2026-09-15T23:00:00+00:00', '2026-09-20T13:00:00+00:00'),
      entry(2, '2026-09-15T23:00:00+00:00', '2026-09-20T18:00:00+00:00'),
    ];
    newestMeetingFirst(input);
    expect(input.map((e) => e.id)).toEqual([1, 2]);
  });
});

describe('GET /api/documents, same-date tie-breaker (SRS-209.2)', () => {
  it('lists the 2:00 PM document first for two documents dated 09/15/2026', async () => {
    db.documents.push(storedDocument(1, '2026-09-20T13:00:00+00:00'), storedDocument(2, '2026-09-20T18:00:00+00:00'));
    db.meetings.push(storedMeeting(1, '2026-09-15T23:00:00+00:00'), storedMeeting(2, '2026-09-15T23:00:00+00:00'));
    expect(await listedIds()).toEqual([2, 1]);
  });

  it('orders documents from different meetings on one date by retrieval time, not meeting start time', async () => {
    db.documents.push(
      storedDocument(1, '2026-09-20T09:00:00+00:00'),
      storedDocument(2, '2026-09-20T09:05:00+00:00'),
      storedDocument(3, '2026-09-10T09:00:00+00:00'),
    );
    db.meetings.push(
      storedMeeting(1, '2026-09-15T23:00:00+00:00'),
      storedMeeting(2, '2026-09-15T14:00:00+00:00'),
      storedMeeting(3, '2026-09-16T14:00:00+00:00'),
    );
    expect(await listedIds()).toEqual([3, 2, 1]);
  });
});
