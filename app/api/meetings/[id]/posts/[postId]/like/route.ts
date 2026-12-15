import { getAuthenticatedUser, getToken } from '../../../../../../../lib/residentAuth';
import { POST_LOAD_ERROR, parseId } from '../../../../../../../lib/discussion';
import { findPost, loadDiscussion } from '../../../../../../../lib/discussionStore';

export const dynamic = 'force-dynamic';

// Meeting discussion (team add-on, YA): "Helpful".
//   PUT    /api/meetings/[id]/posts/[postId]/like   marks the post helpful
//   DELETE /api/meetings/[id]/posts/[postId]/like   takes the mark back
// One mark per resident per post; marking twice changes nothing.

const LIKE_ERROR = 'That could not be saved. Please try again.';
type Params = { params: { id: string; postId: string } };

async function toggle(request: Request, params: Params['params'], on: boolean) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const meetingId = parseId(params.id);
  const postId = parseId(params.postId);
  if (meetingId === null || postId === null) return Response.json({ error: 'Invalid id.' }, { status: 400 });
  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError || !supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const post = await findPost(supabase, meetingId, postId);
  if (post === undefined) return Response.json({ error: LIKE_ERROR }, { status: 500 });
  if (!post || post.deleted_at) return Response.json({ error: 'That post could not be found.' }, { status: 404 });

  const { error } = on
    ? await supabase.from('meeting_post_likes').upsert({ post_id: postId, user_id: user.id }, { onConflict: 'post_id,user_id', ignoreDuplicates: true })
    : await supabase.from('meeting_post_likes').delete().eq('post_id', postId).eq('user_id', user.id);
  if (error) {
    console.error(`Meeting ${meetingId} discussion: could not ${on ? 'mark' : 'unmark'} post ${postId}: ${error.message}`);
    return Response.json({ error: LIKE_ERROR }, { status: 500 });
  }

  const posts = await loadDiscussion(supabase, meetingId, user.id);
  if (!posts) return Response.json({ error: POST_LOAD_ERROR }, { status: 500 });
  return Response.json({ posts }, { status: 200 });
}

export function PUT(request: Request, { params }: Params) {
  return toggle(request, params, true);
}

export function DELETE(request: Request, { params }: Params) {
  return toggle(request, params, false);
}
