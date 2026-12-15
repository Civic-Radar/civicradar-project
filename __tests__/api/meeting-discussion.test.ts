// Team add-on, YA: meeting discussion. Residents post on a meeting's page,
// reply (one level), edit or delete their own posts, and mark posts helpful.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
let db: Record<string, Row[]>;
let nextId = 100;
let failTable: string | null = null;

function table(name: string) {
  let rows = () => db[name];
  const filters: ((r: Row) => boolean)[] = [];
  const matching = () => rows().filter((r) => filters.every((f) => f(r)));
  const fail = () => (failTable === name ? { message: 'secret db detail' } : null);
  const builder = {
    select: () => builder,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), builder),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), builder),
    maybeSingle: async () => ({ data: fail() ? null : matching()[0] ?? null, error: fail() }),
    then: (resolve: (v: unknown) => void) => resolve({ data: fail() ? null : matching(), error: fail() }),
    insert: async (row: Row) => {
      if (fail()) return { error: fail() };
      db[name].push({ post_id: nextId++, created_at: new Date(Date.now() + nextId).toISOString(), edited_at: null, deleted_at: null, ...row });
      return { error: null };
    },
    upsert: async (row: Row) => {
      if (!db[name].some((r) => r.post_id === row.post_id && r.user_id === row.user_id)) db[name].push(row);
      return { error: null };
    },
    update: (changes: Row) => {
      const run = { eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), run), then: (resolve: (v: unknown) => void) => {
        matching().forEach((r) => Object.assign(r, changes));
        resolve({ error: null });
      } };
      return run;
    },
    delete: () => {
      const run = { eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), run), then: (resolve: (v: unknown) => void) => {
        const keep = rows().filter((r) => !filters.every((f) => f(r)));
        db[name] = keep;
        rows = () => db[name];
        resolve({ error: null });
      } };
      return run;
    },
  };
  return builder;
}

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: {
      getUser: async (token: string) =>
        token.startsWith('user-') ? { data: { user: { id: token.slice(5) } }, error: null } : { data: { user: null }, error: { message: 'bad' } },
    },
    from: (name: string) => table(name),
  })),
}));

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

import { GET, POST } from '../../app/api/meetings/[id]/posts/route';
import { DELETE as DELETE_POST, PATCH } from '../../app/api/meetings/[id]/posts/[postId]/route';
import { DELETE as UNLIKE, PUT as LIKE } from '../../app/api/meetings/[id]/posts/[postId]/like/route';
import { buildThreads, countPosts, parseId, parsePostBody, timeAgo, MAX_POST_LENGTH, type PostRow } from '../../lib/discussion';
import MeetingDiscussion from '../../app/(app)/meetings/[id]/MeetingDiscussion';

const req = (method: string, who: string | null, body?: unknown) =>
  new Request('http://localhost/api/meetings/1192/posts', {
    method,
    headers: { ...(who ? { authorization: `Bearer user-${who}` } : {}), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const json = async (res: Response) => ({ status: res.status, body: await res.json() });
const meeting = { params: { id: '1192' } };
const post = (postId: number) => ({ params: { id: '1192', postId: String(postId) } });

beforeEach(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  process.env.SUPABASE_URL = 'http://localhost';
  failTable = null;
  nextId = 100;
  db = {
    meetings: [{ meeting_id: 1192 }],
    myapp_profile: [{ id: 'ana', username: 'ana_salem', avatar_url: null }],
    meeting_posts: [],
    meeting_post_likes: [],
  };
  vi.stubGlobal('React', React);
});

describe('reading and posting', () => {
  it('needs a signed-in resident and a valid meeting', async () => {
    expect((await GET(req('GET', null), meeting)).status).toBe(401);
    expect((await GET(req('GET', 'ana'), { params: { id: 'abc' } })).status).toBe(400);
    expect((await POST(req('POST', 'ana', { body: 'Hi' }), { params: { id: '9999' } })).status).toBe(404);
  });

  it('starts empty, then shows a new post with the profile username', async () => {
    expect((await json(await GET(req('GET', 'ana'), meeting))).body.posts).toEqual([]);
    const { status, body } = await json(await POST(req('POST', 'ana', { body: '  I support the bike lanes.  ' }), meeting));
    expect(status).toBe(201);
    expect(body.posts).toHaveLength(1);
    expect(body.posts[0]).toMatchObject({ body: 'I support the bike lanes.', author: { name: 'ana_salem' }, mine: true, likes: 0, replies: [] });
  });

  it('calls a resident without a profile "Resident", and shows mine only to the author', async () => {
    await POST(req('POST', 'ben', { body: 'Parking worries me.' }), meeting);
    const { body } = await json(await GET(req('GET', 'ana'), meeting));
    expect(body.posts[0]).toMatchObject({ author: { name: 'Resident' }, mine: false });
  });

  it('refuses empty and too-long posts', async () => {
    expect((await POST(req('POST', 'ana', { body: '   ' }), meeting)).status).toBe(400);
    expect((await POST(req('POST', 'ana', { body: 'x'.repeat(MAX_POST_LENGTH + 1) }), meeting)).status).toBe(400);
  });

  it('files a reply to a reply under the top post (one level)', async () => {
    await POST(req('POST', 'ana', { body: 'Top' }), meeting);
    await POST(req('POST', 'ben', { body: 'Reply', parent_post_id: 100 }), meeting);
    const { body } = await json(await POST(req('POST', 'ana', { body: 'Reply to reply', parent_post_id: 101 }), meeting));
    expect(body.posts).toHaveLength(1);
    expect(body.posts[0].replies.map((r: { body: string }) => r.body)).toEqual(['Reply', 'Reply to reply']);
  });

  it('never sends database details', async () => {
    failTable = 'meeting_posts';
    const { status, body } = await json(await GET(req('GET', 'ana'), meeting));
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('secret');
  });
});

describe('editing and deleting', () => {
  beforeEach(async () => {
    await POST(req('POST', 'ana', { body: 'Original' }), meeting);
  });

  it('lets the author edit and marks it edited', async () => {
    const { body } = await json(await PATCH(req('PATCH', 'ana', { body: 'Changed' }), post(100)));
    expect(body.posts[0]).toMatchObject({ body: 'Changed', edited: true });
  });

  it("refuses to change someone else's post", async () => {
    expect((await PATCH(req('PATCH', 'ben', { body: 'Hacked' }), post(100))).status).toBe(403);
    expect((await DELETE_POST(req('DELETE', 'ben'), post(100))).status).toBe(403);
    expect(db.meeting_posts[0].body).toBe('Original');
  });

  it('removes a deleted post, or keeps "deleted" in its place when it has replies', async () => {
    expect((await json(await DELETE_POST(req('DELETE', 'ana'), post(100)))).body.posts).toEqual([]);

    await POST(req('POST', 'ana', { body: 'Second' }), meeting);
    await POST(req('POST', 'ben', { body: 'A reply', parent_post_id: 101 }), meeting);
    const { body } = await json(await DELETE_POST(req('DELETE', 'ana'), post(101)));
    expect(body.posts[0]).toMatchObject({ deleted: true, body: null, author: null });
    expect(body.posts[0].replies[0].body).toBe('A reply');
  });
});

describe('helpful', () => {
  it('counts one mark per resident and can be taken back', async () => {
    await POST(req('POST', 'ana', { body: 'Useful info' }), meeting);
    await LIKE(req('PUT', 'ben'), post(100));
    await LIKE(req('PUT', 'ben'), post(100));
    let { body } = await json(await LIKE(req('PUT', 'cy'), post(100)));
    expect(body.posts[0]).toMatchObject({ likes: 2, liked: true });
    ({ body } = await json(await UNLIKE(req('DELETE', 'cy'), post(100))));
    expect(body.posts[0]).toMatchObject({ likes: 1, liked: false });
  });
});

describe('helpers', () => {
  it('reads post text and ids safely', () => {
    expect(parsePostBody(' hi \r\n there ')).toBe('hi \n there');
    expect(parsePostBody(5)).toBeNull();
    expect(parseId('12')).toBe(12);
    expect(parseId(12)).toBe(12);
    expect(parseId('0')).toBeNull();
    expect(parseId('1e3')).toBeNull();
  });

  it('orders newest posts first and replies oldest first', () => {
    const row = (post_id: number, created_at: string, parent_post_id: number | null = null): PostRow => ({
      post_id, meeting_id: 1, user_id: 'a', parent_post_id, body: String(post_id), created_at, edited_at: null, deleted_at: null,
    });
    const threads = buildThreads(
      [row(1, '2026-12-01T00:00:00Z'), row(2, '2026-12-02T00:00:00Z'), row(3, '2026-12-03T00:00:00Z', 1), row(4, '2026-12-01T12:00:00Z', 1)],
      [],
      new Map(),
      'a',
    );
    expect(threads.map((t) => t.post_id)).toEqual([2, 1]);
    expect(threads[1].replies.map((r) => r.post_id)).toEqual([4, 3]);
    expect(countPosts(threads)).toBe(4);
  });

  it('says how long ago', () => {
    const now = Date.parse('2026-12-15T12:00:00Z');
    expect(timeAgo('2026-12-15T11:59:30Z', now)).toBe('just now');
    expect(timeAgo('2026-12-15T11:55:00Z', now)).toBe('5 min ago');
    expect(timeAgo('2026-12-15T09:00:00Z', now)).toBe('3 hr ago');
    expect(timeAgo('2026-12-14T12:00:00Z', now)).toBe('1 day ago');
    expect(timeAgo('2026-11-03T12:00:00Z', now)).toBe('Nov 3');
  });
});

describe('the meeting page', () => {
  it('shows the Discussion section under the documents', () => {
    const page = readFileSync('app/(app)/meetings/[id]/page.tsx', 'utf8');
    expect(page).toContain('<MeetingDiscussion meetingId={meeting.meeting_id} />');
    const html = renderToStaticMarkup(React.createElement(MeetingDiscussion, { meetingId: 1192 }));
    expect(html).toContain('Discussion');
    expect(html).toContain('aria-label="Share your thoughts on this meeting"');
    expect(html).toContain('Loading the discussion');
  });

  it('keeps the tables private to the server', () => {
    const sql = readFileSync('supabase/meeting_discussion.sql', 'utf8');
    expect(sql).toContain('alter table public.meeting_posts enable row level security;');
    expect(sql).toContain('alter table public.meeting_post_likes enable row level security;');
    expect(sql).not.toMatch(/create policy/i);
  });
});
