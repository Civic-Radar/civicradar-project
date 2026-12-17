import { readFileSync } from 'fs';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

// SRS-220.5: each meeting's start time is stored exactly as the source provides it. The real CivicClerk
// client, the real saveMeetings and the real meetings list route run over one in-memory meetings table.
const db = vi.hoisted(() => ({ meetings: [] as Row[], nextId: 100 }));

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) },
    from(table: string) {
      if (table === 'governing_bodies') return { select: () => ({ eq: () => ({ is: async () => ({ data: [], error: null }) }) }) };
      if (table === 'towns') {
        return {
          select: () => ({
            is: () => ({
              order: async () => ({ data: [{ town_id: 1, name: 'Salem', meeting_time_zone: 'America/New_York' }, { town_id: 2, name: 'Pacific Town', meeting_time_zone: 'America/Los_Angeles' }], error: null }),
            }),
          }),
        };
      }
      if (table === 'documents') {
        const empty: Record<string, unknown> = { order: () => empty, range: async () => ({ data: [], error: null }) };
        return { select: () => ({ in: () => empty }) };
      }
      if (table !== 'meetings') throw new Error(`Unexpected table ${table}`);
      return {
        // An upsert on (town_id, source_meeting_id): update the row with that key, or insert a new one.
        upsert(rows: Row[], options: { onConflict: string }) {
          const key = options.onConflict.split(',');
          const saved = rows.map((incoming) => {
            const existing = db.meetings.find((row) => key.every((column) => row[column] === incoming[column]));
            if (existing) return Object.assign(existing, incoming);
            const stored = { ...incoming, meeting_id: db.nextId++ };
            db.meetings.push(stored);
            return stored;
          });
          return { select: async () => ({ data: saved.map((row) => ({ meeting_id: row.meeting_id })), error: null }) };
        },
        // Read in blocks (bug 1109): .order().order().range() answers the rows of the block.
        select: (columns: string) => {
          const rows = db.meetings.map((row) => Object.fromEntries(columns.split(',').map((name) => [name.trim(), row[name.trim()] ?? null])));
          const block: Record<string, unknown> = { order: () => block, range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }) };
          return block;
        },
      };
    },
  })),
}));

import { fetchMeetings } from '../../lib/sources/civicclerk';
import { saveMeetings } from '../../lib/retrieval/saveMeetings';
import { GET as listMeetings } from '../../app/api/meetings/route';
import { getSupabaseClient } from '../../lib/supabase';

const SALEM = { town_id: 1, meeting_time_zone: 'America/New_York' };
const PACIFIC = { town_id: 2, meeting_time_zone: 'America/Los_Angeles' };
const SALEM_FIXTURE = JSON.parse(readFileSync(join(__dirname, '../fixtures/civicclerk-events-salemma.json'), 'utf8')) as { value: { id: number; startDateTime: string }[] };
const FIRST_URL = 'https://salemma.api.civicclerk.com/v1/Events?$orderby=startDateTime desc';

function stubEvents(events: unknown[]) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    if (String(input) !== FIRST_URL) throw new Error(`Unexpected URL: ${String(input)}`);
    return new Response(JSON.stringify({ value: events }), { status: 200 });
  }));
}

function event(id: number, startDateTime: string | null) {
  return { id, eventName: `Meeting ${id}`, startDateTime, publishedFiles: [] };
}

async function retrieve(town: { town_id: number; meeting_time_zone: string }, events: unknown[]) {
  stubEvents(events);
  const supabase = getSupabaseClient() as unknown as Parameters<typeof saveMeetings>[0];
  await saveMeetings(supabase, town, (await fetchMeetings('salemma', 5)).meetings);
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.meetings = [];
  db.nextId = 100;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('The original start time is stored exactly as the source sends it (SRS-220.5)', () => {
  it('stores the source time "2026-09-24T19:00:00Z" unchanged in source_start_time', async () => {
    await retrieve(SALEM, [event(1192, '2026-09-24T19:00:00Z')]);

    expect(db.meetings[0].source_start_time).toBe('2026-09-24T19:00:00Z');
  });

  it.each([
    ['2026-09-24T19:00:00Z'],
    ['2026-09-24T19:00:00.000Z'],
    ['2026-09-24T19:00:00.5Z'],
    ['2026-09-24T19:00:00'],
    ['2026-09-24T19:00Z'],
    ['2026-12-10T19:00:00Z'],
  ])('keeps %j character for character', async (startDateTime) => {
    await retrieve(SALEM, [event(7, startDateTime)]);

    expect(db.meetings[0].source_start_time).toBe(startDateTime);
  });

  it('keeps a time the source sends that cannot be read as a date exactly as sent, with no local time', async () => {
    await retrieve(SALEM, [event(7, 'TBD'), event(8, '2026-02-30T10:00:00Z')]);

    expect(db.meetings.map((row) => [row.source_start_time, row.start_at])).toEqual([['TBD', null], ['2026-02-30T10:00:00Z', null]]);
  });

  it('keeps the original beside the local time, which is worked out separately: 19:00 stays 19:00 while start_at is 23:00 UTC in summer', async () => {
    await retrieve(SALEM, [event(1192, '2026-09-24T19:00:00Z')]);

    expect(db.meetings[0]).toMatchObject({ source_start_time: '2026-09-24T19:00:00Z', start_at: '2026-09-24T23:00:00.000Z' });
  });

  it('keeps the same original in winter, when the local time is worked out as five hours behind', async () => {
    await retrieve(SALEM, [event(1165, '2026-12-10T19:00:00Z')]);

    expect(db.meetings[0]).toMatchObject({ source_start_time: '2026-12-10T19:00:00Z', start_at: '2026-12-11T00:00:00.000Z' });
  });

  it('stores the same original whatever the town\'s time zone: only the local time changes', async () => {
    await retrieve(SALEM, [event(1, '2026-09-24T19:00:00Z')]);
    await retrieve(PACIFIC, [event(2, '2026-09-24T19:00:00Z')]);

    expect(db.meetings.map((row) => row.source_start_time)).toEqual(['2026-09-24T19:00:00Z', '2026-09-24T19:00:00Z']);
    expect(db.meetings.map((row) => row.start_at)).toEqual(['2026-09-24T23:00:00.000Z', '2026-09-25T02:00:00.000Z']);
  });

  it('stores null, not an invented time, when the source sends none', async () => {
    await retrieve(SALEM, [event(1, null), { id: 2, eventName: 'No time', publishedFiles: [] }]);

    expect(db.meetings.map((row) => row.source_start_time)).toEqual([null, null]);
  });

  it('stores the original of every one of Salem\'s 15 saved meetings exactly as CivicClerk sent it', async () => {
    await retrieve(SALEM, SALEM_FIXTURE.value);

    expect(db.meetings).toHaveLength(SALEM_FIXTURE.value.length);
    expect(db.meetings.map((row) => row.source_start_time)).toEqual(SALEM_FIXTURE.value.map((e) => e.startDateTime));
  });

  it('leaves the original as it was on a repeat retrieval, and follows the source when the source changes the time', async () => {
    await retrieve(SALEM, [event(1192, '2026-09-24T19:00:00Z')]);
    await retrieve(SALEM, [event(1192, '2026-09-24T19:00:00Z')]);
    expect(db.meetings.map((row) => row.source_start_time)).toEqual(['2026-09-24T19:00:00Z']);

    await retrieve(SALEM, [event(1192, '2026-09-24T20:30:00Z')]);

    expect(db.meetings).toHaveLength(1);
    expect(db.meetings[0]).toMatchObject({ source_start_time: '2026-09-24T20:30:00Z', start_at: '2026-09-25T00:30:00.000Z' });
  });
});

describe('The stored original is returned as stored (SRS-220.5)', () => {
  it('returns source_start_time exactly as stored from GET /api/meetings', async () => {
    await retrieve(SALEM, [event(1192, '2026-09-24T19:00:00Z'), event(1165, '2026-12-10T19:00:00')]);

    const response = await listMeetings(new Request('http://localhost/api/meetings', { headers: { authorization: 'Bearer valid-token' } }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meetings.map((m: Row) => [m.source_start_time, m.start_at])).toEqual([
      ['2026-09-24T19:00:00Z', '2026-09-24T23:00:00.000Z'],
      ['2026-12-10T19:00:00', '2026-12-11T00:00:00.000Z'],
    ]);
  });

  it('is a text column in the schema, so the value is kept as sent, and a parsed time needs an original', () => {
    const schema = readFileSync(join(__dirname, '../../supabase/schema.sql'), 'utf8');

    expect(schema).toMatch(/source_start_time VARCHAR\(64\), -- start time exactly as the source sent it \(SRS-220\.5\)/);
    expect(schema).toMatch(/start_at is null\s+or source_start_time is not null/);
  });
});
