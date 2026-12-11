import { readFileSync } from 'fs';
import { join } from 'path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchMeetings, isMarkedCanceled } from '../../lib/sources/civicclerk';
import { markUnlistedMeetings } from '../../lib/retrieval/markUnlistedMeetings';
import { saveMeetings } from '../../lib/retrieval/saveMeetings';
import type { SourceMeeting } from '../../lib/sources/types';

type Row = Record<string, unknown>;

// CivicClerk has no cancellation field. These are the wordings Brookline's source
// actually uses in an event's name, notice or description (checked 2026-12-10 against
// its newest 1,200 events: 30 say canceled, 6 more say postponed or rescheduled, and
// Salem's 52 say neither), and the other wordings the rule must leave alone.
const CANCELED_WORDINGS = [
  'CANCELLED',
  'CANCELED ',
  'Canceled',
  'Advisory Committee Meeting - CANCELLED',
  'CANCELED: Indigenous Peoples Celebration Committee Meeting',
  '[CANCELED] Shared Mobility Advisory Committee Meeting',
  'Traffic Calming Subcommittee (Canceled)',
  'Canceled Public Safety Subcommittee Hearing WA 19',
  'This meeting has been cancelled.',
  'THIS MEETING HAS BEEN CANCELED.',
  'This Meeting Has Been Cancelled',
  'This hearing has been canceled',
  'CANCELED-QUORUM NOT PRESENT',
  'CANCELLED — NO QUORUM',
  'CANCELED - LACK OF QUORUM',
  'Please join in with the Public Safety Subcommittee joint meeting\r\nThis meeting is cancelled',
];

const NOT_CANCELED_WORDINGS = [
  'Hearing Postponed ',
  'POSTPONED TO OCTOBER 14, 2026 at 7:00 pm',
  'Conservation Commission Meeting - Rescheduled',
  'RESCHEDULED TO 2/25',
  'Zoning Board of Appeals Public Hearing - CONTINUED (POSTPONED)',
  'This workshop has been rescheduled to a future date.',
  'City Council Regular Meeting',
  'Public hearing on the cancellation policy',
  'The uncanceled items remain on the agenda',
  'This meeting has not been canceled',
  'This meeting has NOT been cancelled.',
  "The meeting isn't canceled",
  "The meeting isn’t cancelled",
  'The meeting will not be canceled',
  'Never canceled, always held',
  '',
  '   ',
];

describe('isMarkedCanceled (SRS-221.2)', () => {
  it.each(CANCELED_WORDINGS)('counts %j as canceled', (wording) => {
    expect(isMarkedCanceled(wording)).toBe(true);
  });

  it.each(NOT_CANCELED_WORDINGS)('does not count %j as canceled', (wording) => {
    expect(isMarkedCanceled(wording)).toBe(false);
  });

  it('reads the name, the notice and the description, and counts any one of them', () => {
    expect(isMarkedCanceled('Board Meeting - CANCELLED', '', '')).toBe(true);
    expect(isMarkedCanceled('Board Meeting', 'CANCELLED', null)).toBe(true);
    expect(isMarkedCanceled('Board Meeting', undefined, 'This meeting has been cancelled.')).toBe(true);
  });

  it('is false when no text is given at all', () => {
    expect(isMarkedCanceled()).toBe(false);
    expect(isMarkedCanceled(null, undefined, '')).toBe(false);
  });

  it('counts a cancellation that is stated after a negated one', () => {
    expect(isMarkedCanceled('The first item is not canceled. The second meeting is canceled.')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The CivicClerk client
// ---------------------------------------------------------------------------

const SALEM_FIXTURE = JSON.parse(readFileSync(join(__dirname, '../fixtures/civicclerk-events-salemma.json'), 'utf8')) as {
  value: { id: number; [field: string]: unknown }[];
};
const FIRST_URL = 'https://town-a.api.civicclerk.com/v1/Events?$orderby=startDateTime desc';

function stubEvents(events: unknown[]) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    if (String(input) !== FIRST_URL) throw new Error(`Unexpected URL: ${String(input)}`);
    return new Response(JSON.stringify({ value: events }), { status: 200 });
  }));
}

function event(id: number, fields: Row = {}) {
  return { id, eventName: `Meeting ${id}`, startDateTime: '2026-12-10T19:00:00Z', publishedFiles: [], ...fields };
}

describe('CivicClerk client: the canceled mark (SRS-221.2)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('marks a meeting canceled when the source says so in its name, notice or description', async () => {
    stubEvents([
      event(1, { eventName: 'Advisory Committee Meeting - CANCELLED' }),
      event(2, { eventNotice: 'THIS MEETING HAS BEEN CANCELED.' }),
      event(3, { eventDescription: 'Canceled' }),
      event(4),
    ]);

    const { meetings } = await fetchMeetings('town-a', 5);

    expect(meetings.map((meeting) => [meeting.sourceMeetingId, meeting.isCanceled])).toEqual([
      ['1', true], ['2', true], ['3', true], ['4', false],
    ]);
  });

  it('does not mark a postponed or rescheduled meeting, or one whose agenda file is named canceled', async () => {
    stubEvents([
      event(1, { eventNotice: 'POSTPONED TO OCTOBER 14, 2026 at 7:00 pm' }),
      event(2, { eventName: 'Conservation Commission Meeting - Rescheduled' }),
      event(3, { agendaName: 'CANCELED: Subcommittee Meeting' }),
    ]);

    const { meetings } = await fetchMeetings('town-a', 5);

    expect(meetings.map((meeting) => meeting.isCanceled)).toEqual([false, false, false]);
  });

  it('does not mark a meeting for being deleted, unpublished or archived, which the source sets on no event we checked', async () => {
    stubEvents([event(1, { isDeleted: true }), event(2, { isArchived: true }), event(3, { isPublished: 'Draft' })]);

    const { meetings } = await fetchMeetings('town-a', 5);

    expect(meetings.map((meeting) => meeting.isCanceled)).toEqual([false, false, false]);
  });

  it('marks none of Salem\'s saved meetings, and states false for each rather than leaving it out', async () => {
    stubEvents(SALEM_FIXTURE.value);

    const { meetings } = await fetchMeetings('town-a', 5);

    expect(meetings).toHaveLength(SALEM_FIXTURE.value.length);
    expect(meetings.every((meeting) => meeting.isCanceled === false)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Saving: a stand-in for the meetings table with the real save and unlisted steps
// ---------------------------------------------------------------------------

function createMeetingsTable() {
  const meetings = new Map<string, Row>();
  let nextId = 1;

  const supabase = {
    from(table: string) {
      if (table === 'governing_bodies') {
        return { select: () => ({ eq: () => ({ is: async () => ({ data: [], error: null }) }) }) };
      }
      if (table !== 'meetings') throw new Error(`Unexpected table ${table}`);

      return {
        // An upsert on (town_id, source_meeting_id) updates the sent columns and keeps the others.
        upsert: (rows: Row[]) => {
          const saved = rows.map((row) => {
            const key = `${row.town_id}:${row.source_meeting_id}`;
            const existing = meetings.get(key);
            const stored = { is_canceled: false, unlisted_at: null, ...existing, ...row, meeting_id: existing?.meeting_id ?? nextId++ };
            meetings.set(key, stored);
            return stored;
          });
          return { select: async () => ({ data: saved.map((row) => ({ meeting_id: row.meeting_id })), error: null }) };
        },
        select: () => {
          const filters: ((row: Row) => boolean)[] = [];
          const query: Record<string, unknown> = {
            eq: (column: string, value: unknown) => (filters.push((row) => row[column] === value), query),
            is: (column: string, value: unknown) => (filters.push((row) => row[column] === value), query),
            gte: (column: string, value: string) => (filters.push((row) => String(row[column]) >= value), query),
            lte: (column: string, value: string) => (filters.push((row) => String(row[column]) <= value), query),
            then: (resolve: (value: unknown) => unknown) =>
              Promise.resolve({ data: [...meetings.values()].filter((row) => filters.every((f) => f(row))), error: null }).then(resolve),
          };
          return query;
        },
        update: (values: Row) => ({
          in: async (_column: string, ids: number[]) => {
            for (const row of meetings.values()) if (ids.includes(row.meeting_id as number)) Object.assign(row, values);
            return { error: null };
          },
        }),
      };
    },
  } as unknown as SupabaseClient;

  const byId = (sourceMeetingId: string) => meetings.get(`1:${sourceMeetingId}`);
  return { supabase, byId };
}

const TOWN = { town_id: 1, meeting_time_zone: 'America/New_York' };
const WINDOW = { from: '2026-09-01T00:00:00Z', to: '2027-03-01T00:00:00Z' };

function listing(sourceMeetingId: string, isCanceled?: boolean): SourceMeeting {
  return {
    sourceMeetingId, title: `Meeting ${sourceMeetingId}`, sourceBodyId: '1', sourceBodyName: 'Board',
    sourceStartTime: '2026-12-10T19:00:00Z', location: null, onlineLink: null, sourceUrl: null, agendaRef: null,
    ...(isCanceled === undefined ? {} : { isCanceled }),
  };
}

describe('Saving the canceled mark (SRS-221.2)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records meeting 1192 as canceled when the source marks it canceled, at the next check', async () => {
    const table = createMeetingsTable();

    await saveMeetings(table.supabase, TOWN, [listing('1192', false)]);
    expect(table.byId('1192')?.is_canceled).toBe(false);

    await saveMeetings(table.supabase, TOWN, [listing('1192', true)]);
    expect(table.byId('1192')?.is_canceled).toBe(true);
  });

  it('does not record meeting 1192 as canceled when a successful check no longer lists it', async () => {
    const table = createMeetingsTable();
    await saveMeetings(table.supabase, TOWN, [listing('1192', false), listing('1165', false)]);

    // The next successful check lists only 1165.
    await saveMeetings(table.supabase, TOWN, [listing('1165', false)]);
    await markUnlistedMeetings(table.supabase, 1, new Set(['1165']), WINDOW, new Date('2026-12-01T12:00:00Z'));

    expect(table.byId('1192')?.is_canceled).toBe(false);
    expect(table.byId('1192')?.unlisted_at).not.toBeNull(); // it is only unlisted (SRS-221.3)
    expect(table.byId('1165')?.is_canceled).toBe(false);
  });

  it('leaves a meeting the source marked canceled as canceled when it is missing from a later listing', async () => {
    const table = createMeetingsTable();
    await saveMeetings(table.supabase, TOWN, [listing('1192', true), listing('1165', false)]);

    await saveMeetings(table.supabase, TOWN, [listing('1165', false)]);
    await markUnlistedMeetings(table.supabase, 1, new Set(['1165']), WINDOW, new Date('2026-12-01T12:00:00Z'));

    // Missing does not change the mark in either direction.
    expect(table.byId('1192')?.is_canceled).toBe(true);
  });

  it('sets it back to false only when the source stops marking the meeting canceled', async () => {
    const table = createMeetingsTable();

    await saveMeetings(table.supabase, TOWN, [listing('1192', true)]);
    await saveMeetings(table.supabase, TOWN, [listing('1192', true)]);
    expect(table.byId('1192')?.is_canceled).toBe(true);

    await saveMeetings(table.supabase, TOWN, [listing('1192', false)]);
    expect(table.byId('1192')?.is_canceled).toBe(false);
  });

  it('writes false for a meeting from a source that sets no mark, and never marks a meeting for another reason', async () => {
    const table = createMeetingsTable();

    await saveMeetings(table.supabase, TOWN, [listing('1192')]);

    expect(table.byId('1192')?.is_canceled).toBe(false);
  });

  it('writes is_canceled with the other meeting columns, one value per listed meeting', async () => {
    const upsert = vi.fn(() => ({ select: async () => ({ data: [], error: null }) }));
    const supabase = {
      from: (table: string) =>
        table === 'governing_bodies'
          ? { select: () => ({ eq: () => ({ is: async () => ({ data: [], error: null }) }) }) }
          : { upsert },
    } as unknown as SupabaseClient;

    await saveMeetings(supabase, TOWN, [listing('1', true), listing('2', false), listing('3')]);

    const rows = (upsert.mock.calls[0] as unknown as [Row[]])[0];
    expect(rows.map((row) => row.is_canceled)).toEqual([true, false, false]);
  });
});
