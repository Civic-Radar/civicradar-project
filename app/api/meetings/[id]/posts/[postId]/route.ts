import { getAuthenticatedUser, getToken } from '../../../../../../lib/residentAuth';
import { MAX_POST_LENGTH, POST_LOAD_ERROR, POST_SAVE_ERROR, parseId, parsePostBody } from '../../../../../../lib/discussion';
import { findPost, loadDiscussion } from '../../../../../../lib/discussionStore';

export const dynamic = 'force-dynamic';

// Meeting discussion (team add-on, YA): a resident's own post.
//   PATCH  /api/meetings/[id]/posts/[postId]   { body } edits it
//   DELETE /api/meetings/[id]/posts/[postId]   deletes it
// Only the author may do either (403 otherwise). A deleted post keeps its row
// (deleted_at) so its replies still show under "This post was deleted".

type Params = { params: { id: string; postId: string } };

async function ownPost(request: Request, params: Params['params']) {
  const token = getToken(request);
  if (!token) return { error: Response.json({ error: 'Unauthorized' }, { status: 401 }) };
  const meetingId = parseId(params.id);
  const postId = parseId(params.postId);
  if (meetingId === null || postId === null) return { error: Response.json({ error: 'Invalid id.' }, { status: 400 }) };
  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError || !supabase) return { error: Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 }) };
  if (!user) return { error: Response.json({ error: 'Invalid or expired token.' }, { status: 401 }) };

  const post = await findPost(supabase, meetingId, postId);
  if (post === undefined) return { error: Response.json({ error: POST_SAVE_ERROR }, { status: 500 }) };
  if (!post || post.deleted_at) return { error: Response.json({ error: 'That post could not be found.' }, { status: 404 }) };
  if (post.user_id !== user.id) return { error: Response.json({ error: 'You can only change your own posts.' }, { status: 403 }) };
  return { meetingId, postId, user, supabase };
}

async function reply(s: { supabase: Parameters<typeof loadDiscussion>[0]; meetingId: number; user: { id: string } }) {
  const posts = await loadDiscussion(s.supabase, s.meetingId, s.user.id);
  if (!posts) return Response.json({ error: POST_LOAD_ERROR }, { status: 500 });
  return Response.json({ posts }, { status: 200 });
}

export async function PATCH(request: Request, { params }: Params) {
  const s = await ownPost(request, params);
  if ('error' in s) return s.error;
  const input = (await request.json().catch(() => null)) as { body?: unknown } | null;
  const body = parsePostBody(input?.body);
  if (!body) return Response.json({ error: `Write something (up to ${MAX_POST_LENGTH.toLocaleString('en-US')} characters).` }, { status: 400 });

  const { error } = await s.supabase
    .from('meeting_posts')
    .update({ body, edited_at: new Date().toISOString() })
    .eq('post_id', s.postId)
    .eq('user_id', s.user.id);
  if (error) {
    console.error(`Meeting ${s.meetingId} discussion: could not edit post ${s.postId}: ${error.message}`);
    return Response.json({ error: POST_SAVE_ERROR }, { status: 500 });
  }
  return reply(s);
}

export async function DELETE(request: Request, { params }: Params) {
  const s = await ownPost(request, params);
  if ('error' in s) return s.error;
  const { error } = await s.supabase
    .from('meeting_posts')
    .update({ deleted_at: new Date().toISOString() })
    .eq('post_id', s.postId)
    .eq('user_id', s.user.id);
  if (error) {
    console.error(`Meeting ${s.meetingId} discussion: could not delete post ${s.postId}: ${error.message}`);
    return Response.json({ error: 'Your post could not be deleted. Please try again.' }, { status: 500 });
  }
  return reply(s);
}
