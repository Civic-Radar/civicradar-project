// Bug #1082: Documents, extraction documents and data freshness ignore towns shared
// by the organization.
//
// SRS-108.2 makes a town shared by a member's organization count as followed. The
// Documents list (SRS-201.1), the extraction page's documents (SRS-301.8) and data
// freshness (SRS-102.1) must list it too, the same as a town followed personally.
//
// Given reporter-1 is a member of Salem News, which shares Salem, and reporter-1
// follows Beverly personally but not Salem, When reporter-1 opens Documents, the
// extraction page and Preferences, Then Salem is included alongside Beverly.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const SALEM = 1;
const BEVERLY = 2;
const BROOKLINE = 3;
const SALEM_NEWS = 100;

const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, userId: 'reporter-1' }));

// effective_followed_towns is the view from supabase/schema.sql: a user's own follows
// and the towns shared by the organization they are a member of, once each.
function effectiveFollowedTowns(): Row[] {
  const rows = new Map<string, Row>();
  for (const row of db.tables.user_followed_towns ?? []) {
    rows.set(`${row.user_id}:${row.town_id}`, { user_id: row.user_id, town_id: row.town_id });
  }
  for (const member of db.tables.organization_members ?? []) {
    for (const shared of db.tables.organization_followed_towns ?? []) {
      if (shared.organization_id !== member.organization_id) continue;
      rows.set(`${member.user_id}:${shared.town_id}`, { user_id: member.user_id, town_id: shared.town_id });
    }
  }
  return [...rows.values()];
}

vi.mock('../../lib/supabase', () => {
  function query(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    const sorts: { column: string; ascending: boolean }[] = [];
    let max = Infinity;
    // The first row returned, set by range() (lib/pagedRead.ts reads lists in blocks).
    let offset = 0;

    function run() {
      const source = table === 'effective_followed_towns' ? effectiveFollowedTowns() : db.tables[table] ?? [];
      const rows = source.filter((row) => filters.every((match) => match(row)));
      rows.sort((a, b) => {
        for (const { column, ascending } of sorts) {
          if (a[column] === b[column]) continue;
          return ((a[column] as string | number) < (b[column] as string | number) ? -1 : 1) * (ascending ? 1 : -1);
        }
        return 0;
      });
      return { data: rows.slice(offset, offset + max), error: null };
    }

    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return builder;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((row) => values.includes(row[column]));
        return builder;
      },
      is: (column: string, value: unknown) => {
        filters.push((row) => (row[column] ?? null) === value);
        return builder;
      },
      not: (column: string, _operator: string, value: unknown) => {
        filters.push((row) => (row[column] ?? null) !== value);
        return builder;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        sorts.push({ column, ascending: options?.ascending ?? true });
        return builder;
      },
      limit: (count: number) => {
        max = count;
        return builder;
      },
      range: (start: number, end: number) => {
        offset = start;
        max = end - start + 1;
        return builder;
      },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  }

  return {
    getSupabaseClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: db.userId } }, error: null }) },
      from: (table: string) => query(table),
    }),
  };
});

import { GET as listDocuments } from '../../app/api/documents/route';
import { GET as listExtractableDocuments } from '../../app/api/extractions/documents/route';
import { GET as getDataFreshness } from '../../app/api/data-freshness/route';

const MEETING_SALEM = { meeting_id: 11, title: 'City Council', start_at: '2026-10-01T23:00:00Z', body_id: null, source_body_name: 'City Council' };
const MEETING_BEVERLY = { meeting_id: 12, title: 'Planning Board', start_at: '2026-10-02T23:00:00Z', body_id: null, source_body_name: 'Planning Board' };
const MEETING_BROOKLINE = { meeting_id: 13, title: 'Select Board', start_at: '2026-10-03T23:00:00Z', body_id: null, source_body_name: 'Select Board' };

function document(documentId: number, townId: number, meeting: Row): Row {
  return {
    document_id: documentId,
    title: `Agenda ${documentId}`,
    town_id: townId,
    meeting_id: meeting.meeting_id,
    retrieved_at: `2026-10-0${documentId}T12:00:00Z`,
    summary_status: 'Ready',
    document_type: 'Agenda',
    mime_type: 'application/pdf',
    file_size_bytes: 1000,
    meeting: { meeting_id: meeting.meeting_id, title: meeting.title, start_at: meeting.start_at },
  };
}

function check(checkId: number, townId: number): Row {
  return {
    check_id: checkId,
    town_id: townId,
    started_at: '2026-10-05T18:00:00Z',
    ended_at: '2026-10-05T18:05:00Z',
    changes_found: true,
    source_check_collections: [{ result: 'Succeeded' }],
  };
}

function request(path: string) {
  return new Request(`http://localhost${path}`, { headers: { Authorization: 'Bearer token' } });
}

async function documentTowns(): Promise<{ towns: number[]; followsTowns: boolean }> {
  const response = await listDocuments(request('/api/documents'));
  expect(response.status).toBe(200);
  const body = await response.json();
  return { towns: [...new Set<number>(body.documents.map((row: Row) => row.town_id as number))].sort(), followsTowns: body.follows_towns };
}

async function extractableTowns(): Promise<{ towns: number[]; followsAnyTown: boolean }> {
  const response = await listExtractableDocuments(request('/api/extractions/documents'));
  expect(response.status).toBe(200);
  const body = await response.json();
  return { towns: [...new Set<number>(body.documents.map((row: Row) => row.town_id as number))].sort(), followsAnyTown: body.followsAnyTown };
}

async function freshnessTowns(): Promise<string[]> {
  const response = await getDataFreshness(request('/api/data-freshness'));
  expect(response.status).toBe(200);
  const body = await response.json();
  return body.towns.map((row: Row) => row.name);
}

beforeEach(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  db.userId = 'reporter-1';
  db.tables = {
    towns: [
      { town_id: SALEM, name: 'Salem', meeting_time_zone: 'America/New_York', removed_at: null },
      { town_id: BEVERLY, name: 'Beverly', meeting_time_zone: 'America/New_York', removed_at: null },
      { town_id: BROOKLINE, name: 'Brookline', meeting_time_zone: 'America/New_York', removed_at: null },
    ],
    meetings: [MEETING_SALEM, MEETING_BEVERLY, MEETING_BROOKLINE],
    governing_bodies: [],
    documents: [document(1, SALEM, MEETING_SALEM), document(2, BEVERLY, MEETING_BEVERLY), document(3, BROOKLINE, MEETING_BROOKLINE)],
    source_checks: [check(1, SALEM), check(2, BEVERLY), check(3, BROOKLINE)],
    user_followed_towns: [{ user_id: 'reporter-1', town_id: BEVERLY }],
    organization_members: [{ organization_id: SALEM_NEWS, user_id: 'reporter-1' }],
    organization_followed_towns: [{ organization_id: SALEM_NEWS, town_id: SALEM }],
  };
});

describe('Towns shared by the organization in Documents, extraction documents and data freshness (bug #1082)', () => {
  it("lists the shared town's documents on Documents next to the personal town's", async () => {
    expect(await documentTowns()).toEqual({ towns: [SALEM, BEVERLY], followsTowns: true });
  });

  it('does not show the setup message to a member who follows towns only through the organization', async () => {
    db.tables.user_followed_towns = [];

    expect(await documentTowns()).toEqual({ towns: [SALEM], followsTowns: true });
  });

  it("lists the shared town's documents on the extraction page", async () => {
    expect(await extractableTowns()).toEqual({ towns: [SALEM, BEVERLY], followsAnyTown: true });
  });

  it('shows data freshness for the shared town, sorted by name with the personal town', async () => {
    expect(await freshnessTowns()).toEqual(['Beverly', 'Salem']);
  });

  it('still leaves out a town nobody shares or follows, and other users are unaffected', async () => {
    db.userId = 'resident-2';
    db.tables.user_followed_towns.push({ user_id: 'resident-2', town_id: BROOKLINE });

    expect(await documentTowns()).toEqual({ towns: [BROOKLINE], followsTowns: true });
    expect(await extractableTowns()).toEqual({ towns: [BROOKLINE], followsAnyTown: true });
    expect(await freshnessTowns()).toEqual(['Brookline']);
  });

  it('stops listing the shared town once the member is removed from the organization (SRS-108.4)', async () => {
    db.tables.organization_members = [];

    expect(await documentTowns()).toEqual({ towns: [BEVERLY], followsTowns: true });
    expect(await extractableTowns()).toEqual({ towns: [BEVERLY], followsAnyTown: true });
    expect(await freshnessTowns()).toEqual(['Beverly']);
  });
});
