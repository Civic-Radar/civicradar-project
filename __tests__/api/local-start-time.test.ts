import { readFileSync } from 'fs';
import { join } from 'path';
import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MeetingDetails, MeetingDetailsState } from '../../app/(app)/meetings/[id]/useMeetingDetails';
import type { Meeting, MeetingsListState } from '../../app/(app)/meetings/useMeetingsList';

// @types/react-dom is not installed, so react-dom/server is loaded with only the
// one function this file uses typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type Row = Record<string, unknown>;

// SRS-220.6: a meeting's local start time is worked out with its town's configured meeting time zone when
// the meeting is retrieved. CivicClerk sends the town's wall-clock time with a "Z" that does not mean UTC:
// "2026-09-24T19:00:00Z" is 7:00 PM in the town. The pages get their data only through these hooks.
const hooks = vi.hoisted(() => ({
  detail: { status: 'loading' } as MeetingDetailsState,
  list: { status: 'loading' } as MeetingsListState,
}));

vi.mock('../../app/(app)/meetings/[id]/useMeetingDetails', () => ({ useMeetingDetails: () => hooks.detail }));
vi.mock('../../app/(app)/meetings/useMeetingsList', () => ({ useMeetingsList: () => hooks.list }));
vi.mock('../../app/admin/retrieval/useIsAdministrator', () => ({ useIsAdministrator: () => false }));

import { fetchMeetings } from '../../lib/sources/civicclerk';
import { saveMeetings, toStartAt } from '../../lib/retrieval/saveMeetings';
import MeetingDetailsPage from '../../app/(app)/meetings/[id]/page';
import MeetingsPage from '../../app/(app)/meetings/page';

const NEW_YORK = 'America/New_York';

// ---------------------------------------------------------------------------
// toStartAt
// ---------------------------------------------------------------------------

describe('toStartAt: the local start time from the town\'s time zone (SRS-220.6)', () => {
  it('turns 7:00 PM on 09/24/2026 in America/New_York into 7:00 PM EDT, which is 23:00 UTC', () => {
    expect(toStartAt('2026-09-24T19:00:00Z', NEW_YORK)).toBe('2026-09-24T23:00:00.000Z');
  });

  it('uses EST in winter: 7:00 PM on 12/10/2026 is 7:00 PM EST, which is 00:00 UTC the next day', () => {
    expect(toStartAt('2026-12-10T19:00:00Z', NEW_YORK)).toBe('2026-12-11T00:00:00.000Z');
  });

  it('reads the trailing "Z" as part of the town\'s wall-clock time, not as UTC, and gives the same instant without it', () => {
    expect(toStartAt('2026-09-24T19:00:00Z', NEW_YORK)).toBe(toStartAt('2026-09-24T19:00:00', NEW_YORK));
    expect(toStartAt('2026-09-24T19:00:00Z', NEW_YORK)).not.toBe('2026-09-24T19:00:00.000Z');
  });

  it.each([
    ['America/New_York', '2026-07-01T19:00:00Z', '2026-07-01T23:00:00.000Z'], // EDT, UTC-4
    ['America/New_York', '2026-01-15T19:00:00Z', '2026-01-16T00:00:00.000Z'], // EST, UTC-5
    ['America/Chicago', '2026-07-01T19:00:00Z', '2026-07-02T00:00:00.000Z'], // CDT, UTC-5
    ['America/Los_Angeles', '2026-07-01T19:00:00Z', '2026-07-02T02:00:00.000Z'], // PDT, UTC-7
    ['America/Los_Angeles', '2026-01-15T19:00:00Z', '2026-01-16T03:00:00.000Z'], // PST, UTC-8
    ['America/Phoenix', '2026-07-01T19:00:00Z', '2026-07-02T02:00:00.000Z'], // no daylight saving, UTC-7
    ['America/Phoenix', '2026-01-15T19:00:00Z', '2026-01-16T02:00:00.000Z'],
    ['Pacific/Honolulu', '2026-07-01T19:00:00Z', '2026-07-02T05:00:00.000Z'], // UTC-10
    ['UTC', '2026-07-01T19:00:00Z', '2026-07-01T19:00:00.000Z'],
  ])('with %s, a source time of %s is %s', (zone, source, expected) => {
    expect(toStartAt(source, zone)).toBe(expected);
  });

  it('follows the clock change days: the offset flips between before and after the change in the same zone', () => {
    // Daylight saving began on 2026-03-08 and ended on 2026-11-01 in America/New_York.
    expect(toStartAt('2026-03-07T12:00:00Z', NEW_YORK)).toBe('2026-03-07T17:00:00.000Z'); // EST
    expect(toStartAt('2026-03-08T12:00:00Z', NEW_YORK)).toBe('2026-03-08T16:00:00.000Z'); // EDT
    expect(toStartAt('2026-10-31T12:00:00Z', NEW_YORK)).toBe('2026-10-31T16:00:00.000Z'); // EDT
    expect(toStartAt('2026-11-01T12:00:00Z', NEW_YORK)).toBe('2026-11-01T17:00:00.000Z'); // EST
  });

  it('keeps seconds and milliseconds, and takes a time with no seconds as seconds 00', () => {
    expect(toStartAt('2026-09-24T19:00:30.250Z', NEW_YORK)).toBe('2026-09-24T23:00:30.250Z');
    expect(toStartAt('2026-09-24T19:00Z', NEW_YORK)).toBe('2026-09-24T23:00:00.000Z');
  });

  it('returns null for a time it cannot read, and for a date that does not exist', () => {
    for (const value of [null, '', 'TBD', 'September 24, 2026 7:00 PM', '2026-02-30T10:00:00Z', '2026-13-01T10:00:00Z', '2026-09-24T25:00:00Z']) {
      expect(toStartAt(value, NEW_YORK)).toBeNull();
    }
  });

  // For every hour of 2026 (and every half hour on the clock-change days), the instant it returns shows that same wall-clock time in the town's zone. This is
  // an independent check: it formats the answer back with Intl and compares it with the time that went in. The one
  // exception is the spring-forward gap, 2:00 to 2:59 AM on 2026-03-08 in the US zones, which does not exist on the
  // clock; a time there comes back exactly one hour earlier (2:30 AM shows as 1:30 AM). No meeting is held then, and
  // the test records it so a change to it is noticed.
  it.each([NEW_YORK, 'America/Chicago', 'America/Los_Angeles', 'America/Phoenix'])('round-trips every hour of 2026 in %s, and every half hour of the clock-change days', (zone) => {
    const show = new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const parts = (instant: string) => Object.fromEntries(show.formatToParts(new Date(instant)).map((p) => [p.type, p.value]));
    const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
    const differing: string[] = [];
    // Every hour of 2026, and every half hour of the two clock-change days (2026-03-08 and 2026-11-01).
    const yearStart = Date.UTC(2026, 0, 1);
    const minutes = new Set<number>();
    for (let minute = 0; minute < 365 * 24 * 60; minute += 60) minutes.add(minute);
    for (const day of [Date.UTC(2026, 2, 8), Date.UTC(2026, 10, 1)]) {
      for (let half = 0; half < 48; half += 1) minutes.add((day - yearStart) / 60_000 + half * 30);
    }
    let same = 0;
    for (const minute of minutes) {
      const text = new Date(yearStart + minute * 60_000).toISOString().slice(0, 16);
      const instant = toStartAt(`${text}:00Z`, zone);
      expect(instant).not.toBeNull();
      const p = parts(instant as string);
      const back = `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
      if (back === text) {
        same += 1;
      } else {
        differing.push(text);
        expect(minutesOf(text.slice(11))).toBe(minutesOf(`${p.hour}:${p.minute}`) + 60);
      }
    }
    expect(same + differing.length).toBe(minutes.size);
    differing.sort();
    expect(differing).toEqual(zone === 'America/Phoenix' ? [] : ['2026-03-08T02:00', '2026-03-08T02:30']);
  });
});

// ---------------------------------------------------------------------------
// Retrieval: the town's zone is used
// ---------------------------------------------------------------------------

const db = { meetings: [] as Row[], upserts: 0 };
function fakeSupabase(): SupabaseClient {
  return {
    from: (table: string) =>
      table === 'governing_bodies'
        ? { select: () => ({ eq: () => ({ is: async () => ({ data: [], error: null }) }) }) }
        : { upsert: (rows: Row[]) => (db.meetings.push(...rows), { select: async () => ({ data: rows.map((_, i) => ({ meeting_id: i + 1 })), error: null }) }) },
  } as unknown as SupabaseClient;
}
const FIRST_URL = 'https://salemma.api.civicclerk.com/v1/Events?$orderby=startDateTime desc';
const SALEM_FIXTURE = JSON.parse(readFileSync(join(__dirname, '../fixtures/civicclerk-events-salemma.json'), 'utf8')) as { value: { id: number; startDateTime: string }[] };

function stubEvents(events: unknown[]) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    if (String(input) !== FIRST_URL) throw new Error(`Unexpected URL: ${String(input)}`);
    return new Response(JSON.stringify({ value: events }), { status: 200 });
  }));
}

async function retrieve(zone: string, events: unknown[]) {
  stubEvents(events);
  await saveMeetings(fakeSupabase(), { town_id: 1, meeting_time_zone: zone }, (await fetchMeetings('salemma', 5)).meetings);
}

describe('Retrieval stores the local start time using the town\'s configured zone (SRS-220.6)', () => {
  beforeEach(() => {
    db.meetings = [];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stores 7:00 PM EDT on 09/24/2026 for a Salem meeting the source lists at 7:00 PM, beside the original', async () => {
    await retrieve(NEW_YORK, [{ id: 1192, eventName: 'City Council', startDateTime: '2026-09-24T19:00:00Z', publishedFiles: [] }]);

    expect(db.meetings[0]).toMatchObject({ source_start_time: '2026-09-24T19:00:00Z', start_at: '2026-09-24T23:00:00.000Z' });
  });

  it('uses the zone it is given: the same source time gives different local instants in different towns', async () => {
    const event = { id: 1, eventName: 'Meeting', startDateTime: '2026-09-24T19:00:00Z', publishedFiles: [] };

    await retrieve(NEW_YORK, [event]);
    await retrieve('America/Los_Angeles', [event]);

    expect(db.meetings.map((row) => row.start_at)).toEqual(['2026-09-24T23:00:00.000Z', '2026-09-25T02:00:00.000Z']);
  });

  it('works out the local time of every one of Salem\'s 15 saved meetings, EDT and EST both', async () => {
    await retrieve(NEW_YORK, SALEM_FIXTURE.value);

    expect(db.meetings).toHaveLength(SALEM_FIXTURE.value.length);
    for (const row of db.meetings) {
      expect(row.start_at).toBe(toStartAt(row.source_start_time as string, NEW_YORK));
      expect(row.start_at).not.toBeNull();
    }
    const offsets = new Set(db.meetings.map((row) => (Date.parse(row.start_at as string) - Date.parse(`${row.source_start_time}`.replace(/Z?$/, 'Z'))) / 3_600_000));
    expect(offsets).toEqual(new Set([4, 5]));
  });

  it('stores null for the local time when the source gives no readable time, and keeps the original', async () => {
    await retrieve(NEW_YORK, [{ id: 1, eventName: 'Meeting', startDateTime: 'TBD', publishedFiles: [] }]);

    expect(db.meetings[0]).toMatchObject({ source_start_time: 'TBD', start_at: null });
  });

  it('requires the town zone to be a valid one in the schema', () => {
    const schema = readFileSync(join(__dirname, '../../supabase/schema.sql'), 'utf8');

    expect(schema).toMatch(/meeting_time_zone VARCHAR\(64\) not null check \(is_valid_time_zone \(meeting_time_zone\)\)/);
  });
});

// ---------------------------------------------------------------------------
// The pages show the local time with its zone
// ---------------------------------------------------------------------------

function details(startAt: string, zone: string): MeetingDetails {
  return {
    meeting_id: 1, town_id: 1, title: 'City Council Regular Meeting', source_body_name: 'General', body_name: 'City Council', source_start_time: '2026-09-24T19:00:00Z',
    start_at: startAt, location: null, online_link: null, source_url: null, town_name: 'Salem', meeting_time_zone: zone, provides_agenda_items: false, provides_recordings: false,
  };
}

function renderDetails(meeting: MeetingDetails): string {
  hooks.detail = { status: 'loaded', meeting, documents: [], followedTownIds: [1], followedTopics: [], matchingMeetings: [] };
  return renderToStaticMarkup(React.createElement(MeetingDetailsPage, { params: { id: '1' } }));
}

const textOf = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&');

function dateAndTimeCell(markup: string): string {
  const match = markup.match(/Date &amp; time<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/i) ?? markup.match(/DATE &amp; TIME<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/i);
  return textOf(match?.[1] ?? '');
}

describe('The meeting details page shows the local time with its zone (SRS-220.6)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hooks.detail = { status: 'loading' };
    vi.unstubAllGlobals();
  });

  it('shows 7:00 PM EDT on Thursday, September 24, 2026 for the stored local start time', () => {
    const cell = dateAndTimeCell(renderDetails(details('2026-09-24T23:00:00.000Z', NEW_YORK)));

    expect(cell).toContain('Thursday, September 24, 2026');
    expect(cell).toContain('7:00 PM EDT');
  });

  it('shows EST for a winter date: 7:00 PM EST on Thursday, December 10, 2026', () => {
    const cell = dateAndTimeCell(renderDetails(details('2026-12-11T00:00:00.000Z', NEW_YORK)));

    expect(cell).toContain('Thursday, December 10, 2026');
    expect(cell).toContain('7:00 PM EST');
  });

  it('shows the town\'s own zone, not the machine\'s: a Pacific town shows PDT', () => {
    const cell = dateAndTimeCell(renderDetails(details('2026-09-25T02:00:00.000Z', 'America/Los_Angeles')));

    expect(cell).toContain('Thursday, September 24, 2026');
    expect(cell).toContain('7:00 PM PDT');
  });

  it('carries a Salem meeting through retrieval: source 7:00 PM on 09/24/2026, stored, shown as 7:00 PM EDT on 09/24/2026', async () => {
    db.meetings = [];
    await retrieve(NEW_YORK, [{ id: 1192, eventName: 'City Council', startDateTime: '2026-09-24T19:00:00Z', publishedFiles: [] }]);

    const cell = dateAndTimeCell(renderDetails(details(db.meetings[0].start_at as string, NEW_YORK)));

    expect(cell).toContain('Thursday, September 24, 2026');
    expect(cell).toContain('7:00 PM EDT');
    vi.unstubAllGlobals();
    vi.stubGlobal('React', React);
  });
});

function listed(startAt: string): Meeting {
  return {
    meeting_id: 1, town_id: 1, title: 'City Council Regular Meeting', source_body_name: 'City Council', source_start_time: '2026-09-24T19:00:00Z',
    start_at: startAt, location: null, online_link: null, source_url: null, document_count: 0,
  };
}

describe('The meetings list shows the local time with its zone (SRS-220.6)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hooks.list = { status: 'loading' };
    vi.unstubAllGlobals();
  });

  it.each([
    ['2026-09-24T23:00:00.000Z', 'Sep 24, 2026', '7:00 PM EDT'],
    ['2026-12-11T00:00:00.000Z', 'Dec 10, 2026', '7:00 PM EST'],
  ])('shows a stored start of %s as %s at %s', (startAt, date, time) => {
    hooks.list = { status: 'loaded', towns: [{ town_id: 1, name: 'Salem', meeting_time_zone: NEW_YORK }], meetings: [listed(startAt)], followedTownIds: [1] };

    const text = textOf(renderToStaticMarkup(React.createElement(MeetingsPage)));

    expect(text).toContain(date);
    expect(text).toContain(time);
  });
});
