// Meeting discussion (team add-on, YA): residents post about a meeting on its
// page, reply to posts (one level), edit or delete their own, and mark posts
// helpful. Stored in meeting_posts and meeting_post_likes
// (supabase/meeting_discussion.sql), read and written only by the API routes
// with the service role key.

export const MAX_POST_LENGTH = 2000;
export const POST_LOAD_ERROR = "This meeting's discussion could not be loaded. Please try again.";
export const POST_SAVE_ERROR = 'Your post could not be saved. Please try again.';
export const DEFAULT_AUTHOR = 'Resident';

export type PostRow = {
  post_id: number;
  meeting_id: number;
  user_id: string;
  parent_post_id: number | null;
  body: string;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
};

export type LikeRow = { post_id: number; user_id: string };
export type Author = { name: string; avatar_url: string | null };

export type PostView = {
  post_id: number;
  body: string | null; // null when deleted
  author: Author | null; // null when deleted
  created_at: string;
  edited: boolean;
  deleted: boolean;
  mine: boolean;
  likes: number;
  liked: boolean;
  replies: PostView[];
};

/** The post text, trimmed, or null when it is empty, too long, or not text. */
export function parsePostBody(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const body = value.replace(/\r\n/g, '\n').trim();
  if (body.length === 0 || body.length > MAX_POST_LENGTH) return null;
  return body;
}

/** A positive whole-number id from a route segment or request body, or null. */
export function parseId(value: unknown): number | null {
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^\d+$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * The discussion as the page shows it: newest posts first, each with its
 * replies oldest first. A deleted post is left out, unless it has replies, when
 * it stays as "This post was deleted" so the replies still make sense.
 */
export function buildThreads(
  posts: PostRow[],
  likes: LikeRow[],
  authors: Map<string, Author>,
  viewerId: string,
): PostView[] {
  const likeCount = new Map<number, number>();
  const likedByViewer = new Set<number>();
  for (const like of likes) {
    likeCount.set(like.post_id, (likeCount.get(like.post_id) ?? 0) + 1);
    if (like.user_id === viewerId) likedByViewer.add(like.post_id);
  }

  const view = (post: PostRow, replies: PostView[]): PostView => {
    const deleted = post.deleted_at !== null;
    return {
      post_id: post.post_id,
      body: deleted ? null : post.body,
      author: deleted ? null : authors.get(post.user_id) ?? { name: DEFAULT_AUTHOR, avatar_url: null },
      created_at: post.created_at,
      edited: !deleted && post.edited_at !== null,
      deleted,
      mine: !deleted && post.user_id === viewerId,
      likes: deleted ? 0 : likeCount.get(post.post_id) ?? 0,
      liked: !deleted && likedByViewer.has(post.post_id),
      replies,
    };
  };

  const byTime = (a: PostRow, b: PostRow) => a.created_at.localeCompare(b.created_at) || a.post_id - b.post_id;
  const repliesOf = new Map<number, PostRow[]>();
  for (const post of posts) {
    if (post.parent_post_id === null) continue;
    const list = repliesOf.get(post.parent_post_id) ?? [];
    list.push(post);
    repliesOf.set(post.parent_post_id, list);
  }

  return posts
    .filter((post) => post.parent_post_id === null)
    .sort((a, b) => byTime(b, a))
    .map((post) => {
      const replies = (repliesOf.get(post.post_id) ?? [])
        .filter((reply) => reply.deleted_at === null)
        .sort(byTime)
        .map((reply) => view(reply, []));
      return { post, replies };
    })
    .filter(({ post, replies }) => post.deleted_at === null || replies.length > 0)
    .map(({ post, replies }) => view(post, replies));
}

/** How many posts and replies are showing, for "3 comments". */
export function countPosts(threads: PostView[]): number {
  return threads.reduce((n, t) => n + (t.deleted ? 0 : 1) + t.replies.length, 0);
}

/** "just now", "5 min ago", "3 hr ago", "2 days ago", else "Dec 3" (or "Dec 3, 2025" in another year). */
export function timeAgo(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  const sameYear = new Date(then).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) }).format(new Date(then));
}
