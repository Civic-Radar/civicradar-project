// Tests for SRS-502.7, YA, Recording display.
//
// SRS-502.7 acceptance: Given Town A's source provides recordings and a Town A
// meeting has a recording link, When that meeting's details page opens, Then the
// recording link is displayed.
import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

let towns: Row[] = [];
let recordings: Row[] = [];
const queried: string[] = [];

const MEETINGS: Row[] = [
  { meeting_id: 10, town_id: 1, body_id: null, title: 'Town A City Council', source_body_name: 'City Council', source_start_time: null, start_at: null, location: null, online_link: null, source_url: null },
  { meeting_id: 20, town_id: 2, body_id: null, title: 'Salem Planning Board', source_body_name: 'Planning Board', source_start_time: null, start_at: null, location: null, online_link: null, source_url: null },
  { meeting_id: 30, town_id: 1, body_id: null, title: 'Town A Board of Health', source_body_name: 'Board of Health', source_start_time: null, start_at: null, location: null, online_link: null, source_url: null },
];

function query(table: string, rows: Row[]) {
  let result = [...rows];
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      result = result.filter((row) => row[column] === value);
      return builder;
    },
    is: (column: string, value: unknown) => {
      result = result.filter((row) => (row[column] ?? null) === value);
      return builder;
    },
    order: (column: string, { ascending }: { ascending: boolean }) => {
      result.sort((a, b) => ((a[column] as number) - (b[column] as number)) * (ascending ? 1 : -1));
      return builder;
    },
    maybeSingle: async () => ({ data: result[0] ?? null, error: null }),
    then: (resolve: (value: { data: Row[]; error: null }) => unknown) => {
      queried.push(table);
      return resolve({ data: result, error: null });
    },
  };
  return builder;
}

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) },
    from: (table: string) => {
      const rows: Record<string, Row[]> = { meetings: MEETINGS, towns, documents: [], agenda_items: [], meeting_recordings: recordings };
      if (!(table in rows)) throw new Error(`Unexpected table: ${table}`);
      return query(table, rows[table]);
    },
  })),
}));

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

import { GET } from '../../app/api/meetings/[id]/route';
import MeetingRecordings, { NO_RECORDINGS, recordingLabel } from '../../app/(app)/meetings/[id]/MeetingRecordings';

async function getMeeting(id: number) {
  const response = await GET(new Request(`http://localhost/api/meetings/${id}`, { headers: { Authorization: 'Bearer valid-token' } }), { params: { id: String(id) } });
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  vi.stubGlobal('React', React);
  queried.length = 0;
  towns = [
    { town_id: 1, name: 'Town A', meeting_time_zone: 'America/New_York', provides_agenda_items: false, provides_recordings: true },
    { town_id: 2, name: 'Salem', meeting_time_zone: 'America/New_York', provides_agenda_items: false, provides_recordings: false },
  ];
  recordings = [
    { recording_id: 7, meeting_id: 10, recording_url: 'https://www.youtube.com/watch?v=council-1210', baselined_at: null },
    { recording_id: 8, meeting_id: 20, recording_url: 'https://salem.example/planning.mp4', baselined_at: null },
  ];
});
afterEach(() => vi.unstubAllGlobals());

describe('SRS-502.7: Recording display', () => {
  it("shows a Town A meeting's recording link when Town A's source provides recordings", async () => {
    const { status, body } = await getMeeting(10);
    expect(status).toBe(200);
    expect(body.recordings).toEqual([{ recording_id: 7, recording_url: 'https://www.youtube.com/watch?v=council-1210' }]);

    const html = renderToStaticMarkup(React.createElement(MeetingRecordings, { recordings: body.recordings }));
    expect(html).toContain('href="https://www.youtube.com/watch?v=council-1210"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('Meeting recording');
    expect(html).toContain('youtube.com');
  });

  it("doesn't read or send recordings for a town whose source doesn't provide them (SRS-502.8 shows instead)", async () => {
    const { body } = await getMeeting(20);
    expect(body.recordings).toEqual([]);
    expect(body.meeting.provides_recordings).toBe(false);
    expect(queried).not.toContain('meeting_recordings');
  });

  it('says so when the source provides recordings but this meeting has none yet', async () => {
    const { body } = await getMeeting(30);
    expect(body.recordings).toEqual([]);
    const html = renderToStaticMarkup(React.createElement(MeetingRecordings, { recordings: [] }));
    expect(html).toContain(NO_RECORDINGS);
  });

  it('numbers several recordings and names each link by its site', () => {
    expect(recordingLabel('https://www.youtube.com/watch?v=1', 0, 2)).toEqual({ title: 'Meeting recording 1', host: 'youtube.com' });
    expect(recordingLabel('https://town.example/a.mp4', 0, 1)).toEqual({ title: 'Meeting recording', host: 'town.example' });
  });
});
