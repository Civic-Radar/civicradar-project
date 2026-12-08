// Tests for SRS-504.1, YA, Officials list; SRS-504.2, YA, Official selection;
// SRS-505.1, YA, Official role display; SRS-505.2, YA, Voting record display;
// SRS-505.3, YA, Voting record unavailable label. Also bugs #559 and #522.
//
// SRS-504.1 acceptance: Given the directory contains 12 officials, When the user opens
// the officials directory, Then 12 names are listed.
// SRS-504.2 acceptance: Given the officials directory is displayed, When the user selects
// an official, Then that official's information page opens.
// SRS-505.1 acceptance: Given an official's role is City Councilor, When the official's
// information page opens, Then "City Councilor" is displayed.
// SRS-505.2 acceptance: Given Town A's source publishes vote records and a Town A official
// has 4 recorded votes, When the official's information page opens, Then all 4 votes are displayed.
// SRS-505.3 acceptance: Given Salem's source does not publish vote records, When a Salem
// official's information page opens, Then the voting record area shows "Not available from this source".
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VOTES_NOT_AVAILABLE, filterOfficials, filterOptions, noOfficialsMessage, officialRole, type DirectoryOfficial, type OfficialInfo } from '../../lib/officialsDirectory';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type Row = Record<string, unknown>;

const TOWN_A = { name: 'Town A', meeting_time_zone: 'America/New_York', publishes_vote_records: true };
const SALEM = { name: 'Salem', meeting_time_zone: 'America/New_York', publishes_vote_records: false };
const COUNCIL_A = { name: 'Town A City Council', town: TOWN_A };
const COUNCIL_SALEM = { name: 'Salem City Council', town: SALEM };

// 12 officials: 6 in Town A, 6 in Salem. Official 1 is a Town A City Councilor with 4 votes.
const OFFICIALS: Row[] = Array.from({ length: 12 }, (_, i) => ({
  official_id: i + 1,
  full_name: `Official ${String.fromCharCode(65 + i)}`,
  title: i === 0 ? 'City Councilor' : 'Member',
  role: null,
  email: i === 0 ? 'a@example.gov' : null,
  phone: null,
  body: i < 6 ? COUNCIL_A : COUNCIL_SALEM,
}));

const meeting = (title: string, start_at: string) => ({ title, start_at });
const VOTES: Row[] = [
  { vote_id: 1, official_id: 1, vote_value: 'Yes', agenda_item: { title: 'Approve budget', meeting_id: 10, meeting: meeting('Council', '2026-09-01T23:00:00Z') } },
  { vote_id: 2, official_id: 1, vote_value: 'No', agenda_item: { title: 'Rezone Elm St', meeting_id: 10, meeting: meeting('Council', '2026-09-01T23:00:00Z') } },
  { vote_id: 3, official_id: 1, vote_value: 'Abstain', agenda_item: { title: 'Park hours', meeting_id: 11, meeting: meeting('Council', '2026-10-06T23:00:00Z') } },
  { vote_id: 4, official_id: 1, vote_value: 'Yes', agenda_item: { title: 'Minutes', meeting_id: 12, meeting: meeting('Council', '2026-11-03T23:00:00Z') } },
  // A Salem official's vote: never read, because Salem doesn't publish vote records.
  { vote_id: 5, official_id: 7, vote_value: 'Yes', agenda_item: { title: 'Salem item', meeting_id: 20, meeting: null } },
];

// Beverly is followed in the app but has no officials yet.
const TOWNS: Row[] = [{ name: 'Beverly' }, { name: 'Salem' }, { name: 'Town A' }];

let failOfficials = false;
const queried: string[] = [];

function query(table: string, rows: Row[]) {
  let result = [...rows];
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      result = result.filter((row) => row[column] === value);
      return builder;
    },
    order: () => builder,
    is: () => builder,
    maybeSingle: async () => {
      queried.push(table);
      return failOfficials ? { data: null, error: { message: 'secret detail' } } : { data: result[0] ?? null, error: null };
    },
    then: (resolve: (value: { data: Row[] | null; error: { message: string } | null }) => unknown) => {
      queried.push(table);
      if (failOfficials) return resolve({ data: null, error: { message: 'secret detail' } });
      return resolve({ data: result, error: null });
    },
  };
  return builder;
}

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: {
      getUser: vi.fn(async (token: string) =>
        token === 'valid-token'
          ? { data: { user: { id: 'user-1' } }, error: null }
          : { data: { user: null }, error: { message: 'Invalid token' } },
      ),
    },
    from: (table: string) => {
      if (table === 'officials') return query(table, OFFICIALS);
      if (table === 'official_votes') return query(table, VOTES);
      if (table === 'towns') return query(table, TOWNS);
      throw new Error(`Unexpected table: ${table}`);
    },
  })),
}));

import { GET as listGET } from '../../app/api/directory/route';
import { GET as officialGET } from '../../app/api/directory/[id]/route';
import DirectoryList from '../../app/(app)/directory/DirectoryList';
import OfficialDetails from '../../app/(app)/directory/[id]/OfficialDetails';

const auth = (token: string | null): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {});

async function getList(token: string | null = 'valid-token') {
  const res = await listGET(new Request('http://localhost/api/directory', { headers: auth(token) }));
  return { status: res.status, body: await res.json() };
}
async function getOfficial(id: string, token: string | null = 'valid-token') {
  const res = await officialGET(new Request(`http://localhost/api/directory/${id}`, { headers: auth(token) }), { params: { id } });
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  vi.stubGlobal('React', React);
  failOfficials = false;
  queried.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

describe('Officials list (SRS-504.1)', () => {
  it('lists all 12 names when the directory contains 12 officials', async () => {
    const { status, body } = await getList();
    expect(status).toBe(200);
    expect(body.officials).toHaveLength(12);

    const html = renderToStaticMarkup(React.createElement(DirectoryList, { officials: body.officials }));
    for (const row of OFFICIALS) expect(html).toContain(row.full_name as string);
    expect(html.match(/href="\/directory\/\d+"/g)).toHaveLength(12);
  });

  it('groups the officials by town', async () => {
    const { body } = await getList();
    const html = renderToStaticMarkup(React.createElement(DirectoryList, { officials: body.officials }));
    expect(html).toContain('Salem');
    expect(html).toContain('Town A');
    expect(html.indexOf('Salem')).toBeLessThan(html.indexOf('Town A'));
  });

  it('filters by name, title or role', () => {
    const list = OFFICIALS.map((row) => ({ ...row, body_name: null, town_name: null })) as unknown as DirectoryOfficial[];
    expect(filterOfficials(list, 'councilor')).toHaveLength(1);
    expect(filterOfficials(list, 'official c')).toHaveLength(1);
    expect(filterOfficials(list, '  ')).toHaveLength(12);
  });

  it('filters by town and by board, and offers only the boards of the chosen town', async () => {
    const { body } = await getList();
    const list = body.officials as DirectoryOfficial[];
    expect(filterOfficials(list, { town: 'Salem' })).toHaveLength(6);
    expect(filterOfficials(list, { body: 'Town A City Council' })).toHaveLength(6);
    expect(filterOfficials(list, { town: 'Salem', text: 'official g' }).map((o) => o.full_name)).toEqual(['Official G']);
    expect(filterOfficials(list, { town: 'Salem', body: 'Town A City Council' })).toHaveLength(0);

    expect(filterOptions(list)).toEqual({ towns: ['Salem', 'Town A'], bodies: ['Salem City Council', 'Town A City Council'] });
    expect(filterOptions(list, 'Salem').bodies).toEqual(['Salem City Council']);
  });

  it('lists every town in the Town filter, even one with no officials (Beverly)', async () => {
    const { body } = await getList();
    expect(body.towns).toEqual(['Beverly', 'Salem', 'Town A']);
    expect(filterOptions(body.officials, '', body.towns).towns).toEqual(['Beverly', 'Salem', 'Town A']);
    expect(filterOptions(body.officials, 'Beverly', body.towns).bodies).toEqual([]);
  });

  it('shows a "No officials found in Beverly yet" message when Beverly is chosen', async () => {
    const { body } = await getList();
    expect(filterOfficials(body.officials, { town: 'Beverly' })).toHaveLength(0);
    expect(noOfficialsMessage({ town: 'Beverly' }, false).title).toBe('No officials found in Beverly yet');
    expect(noOfficialsMessage({ text: 'zzz' }, true).title).toBe('No officials match "zzz"');
  });

  it('returns 401 without a valid token', async () => {
    expect((await getList(null)).status).toBe(401);
    expect((await getList('bad-token')).status).toBe(401);
    expect(queried).not.toContain('officials');
  });

  it('sends a generic error, never the database message', async () => {
    failOfficials = true;
    const { status, body } = await getList();
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('secret detail');
  });
});

describe('Official selection (SRS-504.2)', () => {
  it("each name links to that official's information page, and the page loads it", async () => {
    const { body: list } = await getList();
    const html = renderToStaticMarkup(React.createElement(DirectoryList, { officials: list.officials }));
    expect(html).toContain('href="/directory/1"');

    const { status, body } = await getOfficial('1');
    expect(status).toBe(200);
    expect(body.official).toMatchObject({ official_id: 1, full_name: 'Official A', town_name: 'Town A' });
  });

  it('returns 404 for an unknown official and 400 for a bad id', async () => {
    expect((await getOfficial('999')).status).toBe(404);
    expect((await getOfficial('abc')).status).toBe(400);
  });

  it('returns 401 without a valid token', async () => {
    expect((await getOfficial('1', null)).status).toBe(401);
  });
});

describe('Official role display (SRS-505.1)', () => {
  it('shows "City Councilor" when that is the role', async () => {
    const { body } = await getOfficial('1');
    const html = renderToStaticMarkup(React.createElement(OfficialDetails, { official: body.official as OfficialInfo }));
    expect(html).toMatch(/data-testid="official-role"[^>]*>City Councilor</);
  });

  it('prefers the role column over the title', () => {
    expect(officialRole({ title: 'Member', role: 'City Councilor' })).toBe('City Councilor');
    expect(officialRole({ title: 'City Councilor', role: null })).toBe('City Councilor');
    expect(officialRole({ title: null, role: '  ' })).toBeNull();
  });
});

describe('Voting record display (SRS-505.2)', () => {
  it("shows all 4 votes of a Town A official, newest meeting first", async () => {
    const { body } = await getOfficial('1');
    expect(body.official.publishes_vote_records).toBe(true);
    expect(body.official.votes).toHaveLength(4);
    expect(body.official.votes[0].agenda_item_title).toBe('Minutes');

    const html = renderToStaticMarkup(React.createElement(OfficialDetails, { official: body.official as OfficialInfo }));
    for (const title of ['Approve budget', 'Rezone Elm St', 'Park hours', 'Minutes']) expect(html).toContain(title);
    expect(html).not.toContain(VOTES_NOT_AVAILABLE);
  });
});

describe('Voting record unavailable label (SRS-505.3)', () => {
  it('shows "Not available from this source" for a Salem official', async () => {
    const { body } = await getOfficial('7');
    expect(body.official.town_name).toBe('Salem');
    expect(body.official.votes).toEqual([]);
    expect(queried).not.toContain('official_votes');

    const html = renderToStaticMarkup(React.createElement(OfficialDetails, { official: body.official as OfficialInfo }));
    expect(html).toMatch(/data-testid="votes-unavailable"[^>]*>Not available from this source</);
    expect(html).not.toContain('Salem item');
  });
});

describe('Navigation and search links (#559, #522)', () => {
  it('the sidebar has an Officials control that opens the directory (#559)', () => {
    const sidebar = readFileSync('app/components/Sidebar.tsx', 'utf8');
    expect(sidebar).toMatch(/name: "Officials", href: "\/directory"/);
  });

  it("an Official search result opens that official's page, not an empty page (#522)", () => {
    const search = readFileSync('app/api/search/route.ts', 'utf8');
    expect(search).toContain('href: `/directory/${row.official_id}`');
    expect(search).not.toContain("href: '/officials'");
  });
});
