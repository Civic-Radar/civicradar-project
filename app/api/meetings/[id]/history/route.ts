import { getAuthenticatedUser, getToken } from '../../../../../lib/residentAuth';
import { sortUpdates, type MeetingUpdate } from '../../../../../lib/meetingHistory';

// Always read the current rows; never serve a build-time snapshot.
export const dynamic = 'force-dynamic';

// Fixed message: the database error is logged on the server, never sent.
const LOAD_ERROR = "This meeting's update history could not be loaded. Please try again.";

// SRS-503.1 / SRS-503.2 / SRS-503.4, YA: GET /api/meetings/[id]/history returns
// the meeting's title and town, and its update records (SRS-404.6) from earliest
// to latest detection time, each with its detection time, previous value and
// new value. Any signed-in user may read it, whether or not they follow the
// meeting (SRS-503.1). It only reads, so there is no ownership check; a request
// without a valid token gets 401.
export async function GET(request: Request, { params }: { params: { id: string } }) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const meetingId = Number(params.id);
  if (!/^\d+$/.test(params.id) || !Number.isSafeInteger(meetingId)) {
    return Response.json({ error: 'Invalid meeting id.' }, { status: 400 });
  }

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError || !supabase) {
    return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  }
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const { data: meeting, error: meetingError } = await supabase
    .from('meetings')
    .select('meeting_id, town_id, title')
    .eq('meeting_id', meetingId)
    .maybeSingle();

  if (meetingError) {
    console.error(`Meeting ${meetingId} history: could not read the meeting: ${meetingError.message}`);
    return Response.json({ error: LOAD_ERROR }, { status: 500 });
  }
  if (!meeting) return Response.json({ error: 'Meeting not found.' }, { status: 404 });

  const [town, updates] = await Promise.all([
    supabase.from('towns').select('name, meeting_time_zone').eq('town_id', meeting.town_id).maybeSingle(),
    supabase
      .from('meeting_updates')
      .select('update_id, update_type, detected_at, previous_value, new_value')
      .eq('meeting_id', meetingId)
      .order('detected_at', { ascending: true })
      .order('update_id', { ascending: true }),
  ]);

  if (town.error || updates.error) {
    console.error(`Meeting ${meetingId} history: could not read it: ${(town.error ?? updates.error)?.message}`);
    return Response.json({ error: LOAD_ERROR }, { status: 500 });
  }

  return Response.json(
    {
      meeting: {
        meeting_id: meeting.meeting_id,
        title: meeting.title,
        town_name: town.data?.name ?? null,
        meeting_time_zone: town.data?.meeting_time_zone ?? 'America/New_York',
      },
      // Sorted again here so the order never depends on the database.
      updates: sortUpdates((updates.data ?? []) as MeetingUpdate[]),
    },
    { status: 200 },
  );
}
