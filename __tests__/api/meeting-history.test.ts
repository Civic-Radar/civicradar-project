// Tests for SRS-503.1, YA, History access; SRS-503.2, YA, Recorded updates display;
// and SRS-503.4, YA, Empty history message.
//
// SRS-503.1 acceptance: Given the user does not follow meeting 1192, When the user
// selects the history link on meeting 1192's details page, Then meeting 1192's
// update history opens.
// SRS-503.2 acceptance: Given a meeting's start moved from Tuesday to Thursday and a
// new agenda was later published, When the user opens its update history, Then both
// records are listed with the time change first, showing Tuesday as the previous
// value and Thursday as the new value.
// SRS-503.4 acceptance: Given meeting 1192 has zero update records, When the user
// opens its update history, Then "No changes have been recorded for this meeting."
// is displayed.
import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingDetails, MeetingDetailsState } from '../../app/(app)/meetings/[id]/useMeetingDetails';
import { NO_CHANGES, formatUpdateValue, sortUpdates, type MeetingUpdate } from '../../lib/meetingHistory';

// @types/react-dom is not installed, so react-dom/server is loaded with only the one function used here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type Row = Record<string, unknown>;

// Stored data: meeting 1192 (not followed by the user) and meeting 1200 with no updates.
// The records are stored newest first on purpose; the history lists them oldest first.
let updates: Row[] = [];
let failUpdates = false;
const queried: string[] = [];

const MEETINGS: Row[] = [
  { meeting_id: 1192, town_id: 1, title: 'Salem City Council Regular Meeting' },
  { meeting_id: 1200, town_id: 1, title: 'School Committee' },
];
const TOWNS: Row[] = [{ town_id: 1, name: 'Salem', meeting_time_zone: 'America/New_York' }];

// A small query builder: eq narrows the rows, order sorts them, and the builder
// resolves to { data, error } when awaited or through maybeSingle().
function query(table: string, rows: Row[]) {
  let result = [...rows];
  const orders: [string, boolean][] = [];
  const settle = () => {
    for (const [column, ascending] of [...orders].reverse()) {
      result.sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : String(a[column]) > String(b[column]) ? 1 : 0) * (ascending ? 1 : -1));
    }
    return result;
  };
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      result = result.filter((row) => row[column] === value);
      return builder;
    },
    order: (column: string, { ascending }: { ascending: boolean }) => {
      orders.push([column, ascending]);
      return builder;
    },
    maybeSingle: async () => ({ data: settle()[0] ?? null, error: null }),
    then: (resolve: (value: { data: Row[] | null; error: { message: string } | null }) => unknown) => {
      queried.push(table);
      if (table === 'meeting_updates' && failUpdates) return resolve({ data: null, error: { message: 'relation "x" violates secret detail' } });
      return resolve({ data: settle(), error: null });
    },
  };
  return builder;
}

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: {
      getUser: vi.fn(async (token: string) =>
        token === 'valid-token'
          ? { data: { user: { id: 'user-who-follows-nothing' } }, error: null }
          : { data: { user: null }, error: { message: 'Invalid token' } },
      ),
    },
    from: (table: string) => {
      const rows: Record<string, Row[]> = { meetings: MEETINGS, towns: TOWNS, meeting_updates: updates };
      if (!(table in rows)) throw new Error(`Unexpected table: ${table}`);
      return query(table, rows[table]);
    },
  })),
}));

// The meeting details page gets its data only through these hooks.
const hooks = vi.hoisted(() => ({ state: { status: 'loading' } as MeetingDetailsState }));
vi.mock('../../app/(app)/meetings/[id]/useMeetingDetails', () => ({ useMeetingDetails: () => hooks.state }));
vi.mock('../../app/admin/retrieval/useIsAdministrator', () => ({ useIsAdministrator: () => null }));

import { GET } from '../../app/api/meetings/[id]/history/route';
import MeetingDetailsPage from '../../app/(app)/meetings/[id]/page';
import HistoryList from '../../app/(app)/meetings/[id]/history/HistoryList';

async function getHistory(id: string, token: string | null = 'valid-token') {
  const res = await GET(new Request(`http://localhost/api/meetings/${id}/history`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  }), { params: { id } });
  return { status: res.status, body: await res.json() };
}

// Tuesday 09/22/2026 7:00 PM ET moved to Thursday 09/24/2026 7:00 PM ET, then an agenda was published.
const TIME_CHANGE: MeetingUpdate = {
  update_id: 501,
  update_type: 'Start time changed',
  detected_at: '2026-09-15T14:00:00Z',
  previous_value: '2026-09-22T23:00:00Z',
  new_value: '2026-09-24T23:00:00Z',
};
const NEW_AGENDA: MeetingUpdate = {
  update_id: 502,
  update_type: 'Document published',
  detected_at: '2026-09-18T16:30:00Z',
  previous_value: null,
  new_value: 'Agenda',
};

beforeEach(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  vi.stubGlobal('React', React);
  queried.length = 0;
  failUpdates = false;
  updates = [
    { ...NEW_AGENDA, meeting_id: 1192 },
    { ...TIME_CHANGE, meeting_id: 1192 },
  ];
});

afterEach(() => {
  vi.unstubAllGlobals();
  hooks.state = { status: 'loading' };
});

describe('History access (SRS-503.1)', () => {
  it("opens meeting 1192's update history for a user who does not follow it", async () => {
    const { status, body } = await getHistory('1192');

    expect(status).toBe(200);
    expect(body.meeting).toMatchObject({ meeting_id: 1192, title: 'Salem City Council Regular Meeting', town_name: 'Salem' });
  });

  it("shows a history link on meeting 1192's details page that opens its history", () => {
    const meeting = {
      meeting_id: 1192, town_id: 1, title: 'Salem City Council Regular Meeting', source_body_name: null, body_name: null,
      source_start_time: null, start_at: '2026-09-24T23:00:00Z', location: null, online_link: null, source_url: null,
      town_name: 'Salem', meeting_time_zone: 'America/New_York', provides_agenda_items: false, provides_recordings: false,
    } as MeetingDetails;
    hooks.state = { status: 'loaded', meeting, documents: [], agendaItems: [], followedTownIds: [], followedTopics: [] };

    const markup = renderToStaticMarkup(React.createElement(MeetingDetailsPage, { params: { id: '1192' } }));

    expect(markup).toMatch(/<a[^>]*href="\/meetings\/1192\/history"[^>]*>[\s\S]*?View update history<\/a>/);
  });

  it('requires a signed-in user', async () => {
    expect((await getHistory('1192', null)).status).toBe(401);
    expect((await getHistory('1192', 'bad-token')).status).toBe(401);
    expect(queried).toEqual([]);
  });

  it('answers 404 for a meeting that does not exist and 400 for an id that is not a number', async () => {
    expect((await getHistory('9999')).status).toBe(404);
    expect((await getHistory('12abc')).status).toBe(400);
  });

  it('never sends database error details to the browser', async () => {
    failUpdates = true;
    const { status, body } = await getHistory('1192');

    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('secret detail');
  });
});

describe('Recorded updates display (SRS-503.2)', () => {
  it('lists both records with the time change first, earliest detection first', async () => {
    const { body } = await getHistory('1192');

    expect(body.updates.map((u: MeetingUpdate) => u.update_id)).toEqual([501, 502]);
    expect(body.updates[0]).toMatchObject({
      update_type: 'Start time changed',
      detected_at: TIME_CHANGE.detected_at,
      previous_value: TIME_CHANGE.previous_value,
      new_value: TIME_CHANGE.new_value,
    });
  });

  it('shows Tuesday as the previous value and Thursday as the new value, with each detection time', () => {
    const markup = renderToStaticMarkup(React.createElement(HistoryList, { updates: [NEW_AGENDA, TIME_CHANGE], timeZone: 'America/New_York' }));

    // Time change first, even though it was passed second.
    expect(markup.indexOf('Start time changed')).toBeLessThan(markup.indexOf('Document published'));
    expect(markup).toMatch(/Previous:<\/dt><dd[^>]*>09\/22\/2026 7:00 PM ET<\/dd>/);
    expect(markup).toMatch(/New:<\/dt><dd[^>]*>09\/24\/2026 7:00 PM ET<\/dd>/);
    expect(markup).toContain('Detected <time dateTime="2026-09-15T14:00:00Z">09/15/2026 10:00 AM ET</time>');
    expect(markup).toMatch(/Previous:<\/dt><dd[^>]*>None<\/dd>[\s\S]*New:<\/dt><dd[^>]*>Agenda<\/dd>/);
  });

  it('keeps records detected at the same moment in the order they were stored', () => {
    const a = { ...TIME_CHANGE, update_id: 7, detected_at: '2026-09-15T14:00:00Z' };
    const b = { ...NEW_AGENDA, update_id: 6, detected_at: '2026-09-15T14:00:00Z' };
    expect(sortUpdates([a, b]).map((u) => u.update_id)).toEqual([6, 7]);
  });

  it('reads a cancellation flag as words', () => {
    expect(formatUpdateValue('Cancellation changed', 'true', 'America/New_York')).toBe('Canceled');
    expect(formatUpdateValue('Cancellation changed', 'false', 'America/New_York')).toBe('Not canceled');
  });
});

describe('Empty history message (SRS-503.4)', () => {
  it('returns no records for meeting 1200, which has none', async () => {
    const { status, body } = await getHistory('1200');

    expect(status).toBe(200);
    expect(body.updates).toEqual([]);
  });

  it('displays "No changes have been recorded for this meeting." for zero records', () => {
    const markup = renderToStaticMarkup(React.createElement(HistoryList, { updates: [], timeZone: 'America/New_York' }));

    expect(NO_CHANGES).toBe('No changes have been recorded for this meeting.');
    expect(markup).toContain('No changes have been recorded for this meeting.');
    expect(markup).not.toContain('<ol');
  });
});
