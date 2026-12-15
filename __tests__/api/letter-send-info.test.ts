// Team add-on, YA: the "How to send it" box is always on the letter page,
// beside the form on wide screens. It starts general, fills in when an official
// is chosen (GET /api/letters/send-info), and adds the meeting's links when a
// meeting is chosen, before any draft.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const OFFICIALS: Row[] = [
  { official_id: 2, full_name: 'Alice Merkl', email: null, phone: null, body: { name: 'Salem City Council', town: { name: 'Salem' } } },
  { official_id: 3, full_name: 'Pat Doe', email: 'pdoe@salem.com', phone: null, body: { name: 'Salem City Council', town: { name: 'Salem' } } },
];
const MEETINGS: Row[] = [
  {
    meeting_id: 1192,
    title: 'City Council Regular Meeting',
    source_body_name: 'City Council',
    start_at: '2099-12-18T00:00:00Z',
    location: 'City Hall',
    source_url: 'https://salemma.portal.civicclerk.com/event/1/overview',
    town: { name: 'Salem', meeting_time_zone: 'America/New_York' },
  },
];
const tablesRead: string[] = [];

function query(rows: Row[]) {
  let result = [...rows];
  const builder = {
    select: () => builder,
    eq: (c: string, v: unknown) => ((result = result.filter((r) => r[c] === v)), builder),
    maybeSingle: async () => ({ data: result[0] ?? null, error: null }),
  };
  return builder;
}

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: {
      getUser: async (token: string) =>
        token === 'valid-token' ? { data: { user: { id: 'u1' } }, error: null } : { data: { user: null }, error: { message: 'bad' } },
    },
    from: (table: string) => {
      tablesRead.push(table);
      return query(({ officials: OFFICIALS, meetings: MEETINGS } as Record<string, Row[]>)[table]);
    },
  })),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => React.createElement('a', { href, ...rest }, children),
}));
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

import { GET } from '../../app/api/letters/send-info/route';
import { sendInfo } from '../../lib/letters';
import HowToSend from '../../app/(app)/letters/HowToSend';

async function get(params: string, token: string | null = 'valid-token') {
  const res = await GET(new Request(`http://localhost/api/letters/send-info?${params}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }));
  return { status: res.status, body: await res.json() };
}
const render = (send: ReturnType<typeof sendInfo> | null, letter: string | null = null) =>
  renderToStaticMarkup(React.createElement(HowToSend, { send, letter }));

beforeEach(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  process.env.SUPABASE_URL = 'http://localhost';
  tablesRead.length = 0;
  vi.stubGlobal('React', React);
});
afterEach(() => vi.unstubAllGlobals());

describe('GET /api/letters/send-info', () => {
  it('needs a signed-in resident', async () => {
    expect((await get('official_id=2', null)).status).toBe(401);
    expect((await get('official_id=2', 'bad-token')).status).toBe(401);
  });

  it('needs an official', async () => {
    expect((await get('')).status).toBe(400);
    expect((await get('official_id=abc')).status).toBe(400);
    expect((await get('official_id=404')).status).toBe(404);
  });

  it('works with an official only: no meeting is read and no meeting links are given', async () => {
    const { status, body } = await get('official_id=2');
    expect(status).toBe(200);
    expect(tablesRead).toEqual(['officials']);
    expect(body.send).toMatchObject({ officialName: 'Alice Merkl', townName: 'Salem', clerk: 'City Clerk', meetingPage: null, sourceUrl: null, upcoming: false });
  });

  it("adds the meeting's page, link, date and place when a meeting is chosen", async () => {
    const { body } = await get('official_id=3&meeting_id=1192');
    expect(body.send).toMatchObject({
      email: 'pdoe@salem.com',
      meetingPage: '/meetings/1192',
      sourceUrl: 'https://salemma.portal.civicclerk.com/event/1/overview',
      meetingTitle: 'City Council Regular Meeting',
      location: 'City Hall',
      upcoming: true,
    });
  });
});

describe('the box before a draft', () => {
  it('is general before an official is chosen', () => {
    const html = render(null);
    expect(html).toContain('How to send it');
    expect(html).toContain('Choose an official to see how to reach them');
    expect(html).toContain('Send it as a written public comment');
    expect(html).toContain('City or Town Clerk');
    expect(html).not.toContain('Meeting in Civic Radar');
  });

  it('names the town and clerk once an official is chosen, and asks for a meeting for the links', () => {
    const send = sendInfo({ officialName: 'Alice Merkl', email: null, phone: null, bodyName: 'Salem City Council', townName: 'Salem', meetingId: null, meetingTitle: null, meetingDate: null, startAt: null, location: null, sourceUrl: 'https://x.test' });
    const html = render(send);
    expect(html).toContain('Can&#x27;t find Alice Merkl&#x27;s contact in Civic Radar?');
    expect(html).toContain('City Clerk in Salem');
    expect(html).toContain('Salem&#x27;s website');
    expect(html).toContain('Choose a meeting for a link to its agenda.');
    expect(html).not.toContain('https://x.test');
  });

  it('offers the Email button before a draft, and says to generate the draft to fill it in', () => {
    const send = sendInfo({ officialName: 'Pat Doe', email: 'pdoe@salem.com', phone: null, bodyName: 'Salem City Council', townName: 'Salem', meetingId: 1192, meetingTitle: 'City Council Regular Meeting', meetingDate: '12/17/2099', startAt: '2099-12-18T00:00:00Z', location: null, sourceUrl: null });
    const html = render(send);
    expect(html).toContain('href="mailto:pdoe%40salem.com?subject=');
    expect(html).toContain('Generate your draft first, and this button fills it in for you.');
    expect(render(send, 'Dear Pat Doe,')).toContain('Opens your own email app with the letter');
  });
});

describe('the letter page', () => {
  const page = readFileSync('app/(app)/letters/page.tsx', 'utf8');

  it('always shows the box in a side column on wide screens, not only after a draft', () => {
    expect(page).toMatch(/xl:grid-cols-\[minmax\(0,48rem\)_20rem\]/);
    expect(page).toMatch(/<aside className="xl:sticky xl:top-24">\s*<HowToSend/);
    expect(page).not.toMatch(/draft\.status === 'ready'[^\n]*\n[^\n]*<HowToSend/);
  });

  it('loads the box when the official or meeting changes', () => {
    expect(page).toContain('/api/letters/send-info?');
    expect(page).toContain('[officialId, meetingId]');
  });
});
