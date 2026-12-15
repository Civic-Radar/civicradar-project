import { getAuthenticatedUser, getToken } from '../../../../../lib/residentAuth';
import { MAX_POST_LENGTH, POST_LOAD_ERROR, POST_SAVE_ERROR, parseId, parsePostBody } from '../../../../../lib/discussion';
import { findPost, loadDiscussion } from '../../../../../lib/discussionStore';

export const dynamic = 'force-dynamic';

// Meeting discussion (team add-on, YA).
//   GET  /api/meetings/[id]/posts   the meeting's posts and replies
//   POST /api/meetings/[id]/posts   { body, parent_post_id? } adds a post or a reply
// Any signed-in resident may read and post. A reply to a reply is filed under
// the top post, so threads stay one level deep. Database errors are logged,
// never sent.

async function start(request: Request, params: { id: string }) {
  const token = getToken(request);
  if (!token) return { error: Response.json({ error: 'Unauthorized' }, { status: 401 }) };
  const meetingId = parseId(params.id);
  if (meetingId === null) return { error: Response.json({ error: 'Invalid meeting id.' }, { status: 400 }) };
  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError || !supabase) return { error: Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 }) };
  if (!user) return { error: Response.json({ error: 'Invalid or expired token.' }, { status: 401 }) };
  return { meetingId, user, supabase };
}

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const s = await start(request, params);
  if ('error' in s) return s.error;
  const posts = await loadDiscussion(s.supabase, s.meetingId, s.user.id);
  if (!posts) return Response.json({ error: POST_LOAD_ERROR }, { status: 500 });
  return Response.json({ posts }, { status: 200 });
}

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const s = await start(request, params);
  if ('error' in s) return s.error;

  const input = (await request.json().catch(() => null)) as { body?: unknown; parent_post_id?: unknown } | null;
  const body = parsePostBody(input?.body);
  if (!body) return Response.json({ error: `Write something (up to ${MAX_POST_LENGTH.toLocaleString('en-US')} characters).` }, { status: 400 });

  const { data: meeting, error: meetingError } = await s.supabase.from('meetings').select('meeting_id').eq('meeting_id', s.meetingId).maybeSingle();
  if (meetingError) {
    console.error(`Meeting ${s.meetingId} discussion: could not read the meeting: ${meetingError.message}`);
    return Response.json({ error: POST_SAVE_ERROR }, { status: 500 });
  }
  if (!meeting) return Response.json({ error: 'That meeting could not be found.' }, { status: 404 });

  let parentId: number | null = null;
  if (input?.parent_post_id !== undefined && input?.parent_post_id !== null) {
    const requested = parseId(input.parent_post_id);
    if (requested === null) return Response.json({ error: 'Invalid post id.' }, { status: 400 });
    const parent = await findPost(s.supabase, s.meetingId, requested);
    if (parent === undefined) return Response.json({ error: POST_SAVE_ERROR }, { status: 500 });
    if (!parent || parent.deleted_at) return Response.json({ error: 'That post could not be found.' }, { status: 404 });
    parentId = parent.parent_post_id ?? parent.post_id;
  }

  const { error } = await s.supabase
    .from('meeting_posts')
    .insert({ meeting_id: s.meetingId, user_id: s.user.id, parent_post_id: parentId, body });
  if (error) {
    console.error(`Meeting ${s.meetingId} discussion: could not save a post: ${error.message}`);
    return Response.json({ error: POST_SAVE_ERROR }, { status: 500 });
  }

  const posts = await loadDiscussion(s.supabase, s.meetingId, s.user.id);
  if (!posts) return Response.json({ error: POST_LOAD_ERROR }, { status: 500 });
  return Response.json({ posts }, { status: 201 });
}
