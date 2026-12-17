import { withAvatarLink } from './avatarLink';
import { buildThreads, DEFAULT_AUTHOR, type Author, type LikeRow, type PostRow, type PostView } from './discussion';
import type { SupabaseClient } from './residentAuth';

// Meeting discussion (team add-on, YA): reading a meeting's posts with their
// authors and helpful marks. Used by the routes under app/api/meetings/[id]/posts.

const POST_COLUMNS = 'post_id, meeting_id, user_id, parent_post_id, body, created_at, edited_at, deleted_at';

/** The meeting's discussion for this viewer, or null when it could not be read. */
export async function loadDiscussion(supabase: SupabaseClient, meetingId: number, viewerId: string): Promise<PostView[] | null> {
  const { data: posts, error } = await supabase.from('meeting_posts').select(POST_COLUMNS).eq('meeting_id', meetingId);
  if (error) {
    console.error(`Meeting ${meetingId} discussion: could not read posts: ${error.message}`);
    return null;
  }
  const rows = (posts ?? []) as PostRow[];
  if (rows.length === 0) return [];

  const postIds = rows.map((p) => p.post_id);
  const userIds = [...new Set(rows.map((p) => p.user_id))];
  const [likesResult, profilesResult] = await Promise.all([
    supabase.from('meeting_post_likes').select('post_id, user_id').in('post_id', postIds),
    supabase.from('myapp_profile').select('id, username, avatar_url').in('id', userIds),
  ]);
  if (likesResult.error || profilesResult.error) {
    console.error(`Meeting ${meetingId} discussion: could not read likes or authors: ${(likesResult.error ?? profilesResult.error)!.message}`);
    return null;
  }

  const authors = new Map<string, Author>();
  for (const profile of (profilesResult.data ?? []) as { id: string; username: string | null; avatar_url: string | null }[]) {
    const linked = withAvatarLink(profile);
    authors.set(profile.id, { name: profile.username?.trim() || DEFAULT_AUTHOR, avatar_url: linked.avatar_url ?? null });
  }
  return buildThreads(rows, (likesResult.data ?? []) as LikeRow[], authors, viewerId);
}

/** One post of this meeting (deleted or not), or null when there is none; undefined when it could not be read. */
export async function findPost(supabase: SupabaseClient, meetingId: number, postId: number): Promise<PostRow | null | undefined> {
  const { data, error } = await supabase
    .from('meeting_posts')
    .select(POST_COLUMNS)
    .eq('post_id', postId)
    .eq('meeting_id', meetingId)
    .maybeSingle();
  if (error) {
    console.error(`Meeting ${meetingId} discussion: could not read post ${postId}: ${error.message}`);
    return undefined;
  }
  return (data as PostRow | null) ?? null;
}
