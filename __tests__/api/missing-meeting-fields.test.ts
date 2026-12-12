import { readFileSync } from 'fs';
import { join } from 'path';
import { createRequire } from 'node:module';
import * as React from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingDetails, MeetingDetailsState } from '../../app/(app)/meetings/[id]/useMeetingDetails';
import type { Meeting, MeetingsListState } from '../../app/(app)/meetings/useMeetingsList';

// @types/react-dom is not installed, so react-dom/server is loaded with only the
// one function this file uses typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type Row = Record<string, unknown>;

// SRS-220.4: a meeting detail the source omits is stored as null and shown as "Not provided by the
// source". The pages get their data only through these hooks, so each is replaced by whatever state a
// test sets. No fetch, no localStorage, no effects.
const hooks = vi.hoisted(() => ({
  detail: { status: 'loading' } as MeetingDetailsState,
  list: { status: 'loading' } as MeetingsListState,
}));

vi.mock('../../app/(app)/meetings/[id]/useMeetingDetails', () => ({ useMeetingDetails: () => hooks.detail }));
vi.mock('../../app/(app)/meetings/useMeetingsList', () => ({ useMeetingsList: () => hooks.list }));
vi.mock('../../app/admin/retrieval/useIsAdministrator', () => ({ useIsAdministrator: () => false }));

import { fetchMeetings } from '../../lib/sources/civicclerk';
import { saveMeetings } from '../../lib/retrieval/saveMeetings';
import MeetingDetailsPage from '../../app/(app)/meetings/[id]/page';
import MeetingsPage from '../../app/(app)/meetings/page';

const NOT_PROVIDED = 'Not provided by the source';
const FIRST_URL = 'https://salemma.api.civicclerk.com/v1/Events?$orderby=startDateTime desc';
const SALEM_FIXTURE = JSON.parse(readFileSync(join(__dirname, '../fixtures/civicclerk-events-salemma.json'), 'utf8')) as { value: Row[] };

function stubEvents(events: unknown[]) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    if (String(input) !== FIRST_URL) throw new Error(`Unexpected URL: ${String(input)}`);
    return new Response(JSON.stringify({ value: events }), { status: 200 });
  }));
}

// ---------------------------------------------------------------------------
// The source: what an omitted detail reads as
// ---------------------------------------------------------------------------

describe('CivicClerk client: an omitted meeting detail reads as null (SRS-220.4)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads a meeting with only an id as having no title, body, start time, location or online link', async () => {
    stubEvents([{ id: 9, publishedFiles: [] }]);

    const { meetings } = await fetchMeetings('salemma', 5);

    expect(meetings[0]).toMatchObject({
      sourceMeetingId: '9', title: null, sourceBodyId: null, sourceBodyName: null, sourceStartTime: null, location: null, onlineLink: null,
    });
  });

  it.each([[''], ['   '], ['\n\t']])('reads empty or blank text %j as null, never as an empty string', async (blank) => {
    stubEvents([{ id: 9, eventName: blank, categoryName: blank, startDateTime: blank, eventLocation: { address1: blank, city: blank, state: blank, zipCode: blank }, publishedFiles: [] }]);

    const [m] = (await fetchMeetings('salemma', 5)).meetings;

    expect([m.title, m.sourceBodyName, m.sourceStartTime, m.location]).toEqual([null, null, null, null]);
  });

  it('reads a location with only some parts as those parts, with no placeholder for the missing ones', async () => {
    stubEvents([{ id: 9, eventLocation: { address1: 'Council Chambers', address2: '', city: 'Salem', state: 'MA', zipCode: '' }, publishedFiles: [] }]);

    const [m] = (await fetchMeetings('salemma', 5)).meetings;

    expect(m.location).toBe('Council Chambers, Salem, MA');
  });

  it('never reads an online participation link: CivicClerk sends none, and a zoomMeetingId is not a link', async () => {
    stubEvents([{ id: 9, zoomMeetingId: '123456789', eventLocation: null, publishedFiles: [] }]);

    const [m] = (await fetchMeetings('salemma', 5)).meetings;

    expect(m.onlineLink).toBeNull();
  });

  it('reads no online link for any of Salem\'s 15 saved meetings, and an empty string for none of the optional details', async () => {
    stubEvents(SALEM_FIXTURE.value);

    const { meetings } = await fetchMeetings('salemma', 5);

    expect(meetings.every((m) => m.onlineLink === null)).toBe(true);
    for (const m of meetings) {
      for (const value of [m.title, m.sourceBodyName, m.sourceStartTime, m.location]) expect(value).not.toBe('');
    }
  });
});

// ---------------------------------------------------------------------------
// Storage: null in the row
// ---------------------------------------------------------------------------

function fakeMeetingsTable(): { supabase: SupabaseClient; saved: Row[] } {
  const saved: Row[] = [];
  const supabase = {
    from: (table: string) =>
      table === 'governing_bodies'
        ? { select: () => ({ eq: () => ({ is: async () => ({ data: [], error: null }) }) }) }
        : {
            upsert: (rows: Row[]) => (saved.push(...rows), { select: async () => ({ data: rows.map((_, i) => ({ meeting_id: i + 1 })), error: null }) }),
          },
  } as unknown as SupabaseClient;
  return { supabase, saved };
}

describe('Storage: an omitted meeting detail is stored as null (SRS-220.4)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stores a meeting with no online participation link with online_link null', async () => {
    stubEvents([{ id: 9, eventName: 'City Council Regular Meeting', startDateTime: '2026-10-08T19:00:00Z', eventLocation: { address1: 'City Hall' }, publishedFiles: [] }]);
    const { supabase, saved } = fakeMeetingsTable();

    await saveMeetings(supabase, { town_id: 1, meeting_time_zone: 'America/New_York' }, (await fetchMeetings('salemma', 5)).meetings);

    expect(saved[0].online_link).toBeNull();
    expect(saved[0]).toMatchObject({ title: 'City Council Regular Meeting', location: 'City Hall' });
  });

  it('stores every omitted detail as null in one row, and none as an empty string', async () => {
    stubEvents([{ id: 9, publishedFiles: [] }]);
    const { supabase, saved } = fakeMeetingsTable();

    await saveMeetings(supabase, { town_id: 1, meeting_time_zone: 'America/New_York' }, (await fetchMeetings('salemma', 5)).meetings);

    expect(saved[0]).toMatchObject({
      title: null, source_body_id: null, source_body_name: null, source_start_time: null, start_at: null, location: null, online_link: null, body_id: null,
    });
    expect(Object.values(saved[0]).includes('')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The meeting details page
// ---------------------------------------------------------------------------

function details(overrides: Partial<MeetingDetails> = {}): MeetingDetails {
  return {
    meeting_id: 1165, town_id: 1, title: 'City Council Regular Meeting', source_body_name: 'General', body_name: 'City Council',
    source_start_time: '2026-12-10T19:00:00', start_at: '2026-12-11T00:00:00+00:00', location: 'Council Chambers\n93 Washington Street',
    online_link: null, source_url: 'https://example.portal.civicclerk.com/event/1165/overview', town_name: 'Salem',
    meeting_time_zone: 'America/New_York', provides_agenda_items: true, provides_recordings: false, ...overrides,
  };
}

function renderDetails(meeting: MeetingDetails): string {
  hooks.detail = { status: 'loaded', meeting, documents: [], followedTownIds: [1], followedTopics: [], matchingMeetings: [] };
  return renderToStaticMarkup(React.createElement(MeetingDetailsPage, { params: { id: '1165' } }));
}

const textOf = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#x27;/g, "'");

// Each info cell's label and value text, in order.
function cells(markup: string): [string, string][] {
  return Array.from(
    markup.matchAll(/<dt class="text-xs font-semibold uppercase[^"]*">([\s\S]*?)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/g),
    ([, label, value]) => [textOf(label), textOf(value)],
  );
}

describe('Meeting details page: a detail the source omitted is marked not provided (SRS-220.4)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hooks.detail = { status: 'loading' };
    vi.unstubAllGlobals();
  });

  it('marks the online participation link of a Salem meeting with none as "Not provided by the source"', () => {
    const online = cells(renderDetails(details({ online_link: null }))).find(([label]) => label === 'Online participation');

    expect(online?.[1]).toBe(NOT_PROVIDED);
  });

  it('marks an empty-string link as not provided too, and shows a real link as the link itself', () => {
    expect(cells(renderDetails(details({ online_link: '' }))).find(([label]) => label === 'Online participation')?.[1]).toBe(NOT_PROVIDED);

    const withLink = renderDetails(details({ online_link: 'https://example.com/join' }));

    expect(cells(withLink).find(([label]) => label === 'Online participation')?.[1]).toBe('https://example.com/join');
    expect(withLink).toContain('href="https://example.com/join"');
  });

  it('marks each omitted detail not provided and leaves the ones that exist as they are', () => {
    const markup = renderDetails(details({ location: null, online_link: null }));

    expect(cells(markup).find(([label]) => label === 'Location')?.[1]).toBe(NOT_PROVIDED);
    expect(cells(markup).find(([label]) => label === 'Online participation')?.[1]).toBe(NOT_PROVIDED);
    expect(cells(markup).find(([label]) => label === 'Date & time')?.[1]).toContain('Thursday, December 10, 2026');
    expect(markup).toContain('City Council Regular Meeting');
  });

  it('carries a meeting through the whole path: an event with no online link, retrieved and stored, shows "Not provided by the source"', async () => {
    stubEvents([{ id: 1165, eventName: 'City Council Regular Meeting', startDateTime: '2026-12-10T19:00:00Z', publishedFiles: [] }]);
    const { supabase, saved } = fakeMeetingsTable();
    await saveMeetings(supabase, { town_id: 1, meeting_time_zone: 'America/New_York' }, (await fetchMeetings('salemma', 5)).meetings);
    const row = saved[0];

    const markup = renderDetails(details({
      title: row.title as string, source_start_time: row.source_start_time as string, start_at: row.start_at as string,
      location: row.location as string | null, online_link: row.online_link as string | null,
    }));

    expect(cells(markup).find(([label]) => label === 'Online participation')?.[1]).toBe(NOT_PROVIDED);
    expect(cells(markup).find(([label]) => label === 'Location')?.[1]).toBe(NOT_PROVIDED);
    vi.unstubAllGlobals();
    vi.stubGlobal('React', React);
  });
});

// ---------------------------------------------------------------------------
// The meetings list page
// ---------------------------------------------------------------------------

function listed(overrides: Partial<Meeting> = {}): Meeting {
  return {
    meeting_id: 1, town_id: 1, title: 'City Council Regular Meeting', source_body_name: 'City Council', source_start_time: null,
    start_at: '2026-10-19T23:00:00+00:00', location: '93 Washington Street', online_link: null, source_url: 'https://example.com/meeting', document_count: 0, ...overrides,
  };
}

function renderList(meetings: Meeting[]): string {
  hooks.list = { status: 'loaded', towns: [{ town_id: 1, name: 'Salem', meeting_time_zone: 'America/New_York' }], meetings, followedTownIds: [1] };
  return renderToStaticMarkup(React.createElement(MeetingsPage));
}

describe('Meetings list page: a detail the source omitted is marked not provided (SRS-220.4)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hooks.list = { status: 'loading' };
    vi.unstubAllGlobals();
  });

  it('marks a meeting with no title as "Not provided by the source", and keeps the title of one that has it', () => {
    const markup = renderList([listed({ meeting_id: 1, title: null }), listed({ meeting_id: 2, title: 'Zoning Hearing' })]);

    const rows = Array.from(markup.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g), ([, row]) => textOf(row));
    expect(rows[0]).toContain(NOT_PROVIDED);
    expect(rows[1]).toContain('Zoning Hearing');
    expect(rows[1]).not.toContain(NOT_PROVIDED);
  });

  it('marks a meeting with no start time at all as not provided instead of showing a date', () => {
    const markup = renderList([listed({ start_at: null, source_start_time: null })]);

    expect(textOf(markup)).toContain(NOT_PROVIDED);
  });
});
