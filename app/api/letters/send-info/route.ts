import { getAuthenticatedUser, getToken } from '../../../../lib/residentAuth';
import { formatDashboardStart } from '../../../../lib/dashboardMeetings';
import { sendInfo } from '../../../../lib/letters';

export const dynamic = 'force-dynamic';

type OfficialRow = {
  full_name: string;
  email: string | null;
  phone: string | null;
  body: { name: string; town: { name: string } | null } | null;
};
type MeetingRow = {
  meeting_id: number;
  title: string | null;
  source_body_name: string | null;
  start_at: string | null;
  location: string | null;
  source_url: string | null;
  town: { name: string; meeting_time_zone: string | null } | null;
};

const id = (value: string | null) => (value && /^\d+$/.test(value) && Number(value) > 0 ? Number(value) : null);

// How to send it (team add-on, YA): GET /api/letters/send-info?official_id=&meeting_id=
// The "How to send it" box beside the letter form, before any draft: the
// official's listed contact, if any, and the chosen meeting's page, date and
// place. meeting_id is optional. Signed-in residents only (401).
export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError || !supabase) {
    console.error('Letter send info: Supabase credentials are not configured.');
    return Response.json({ error: 'Server configuration error.' }, { status: 500 });
  }
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const params = new URL(request.url).searchParams;
  const officialId = id(params.get('official_id'));
  const meetingId = id(params.get('meeting_id'));
  if (officialId === null) return Response.json({ error: 'Choose an official first.' }, { status: 400 });

  const [officialResult, meetingResult] = await Promise.all([
    supabase
      .from('officials')
      .select('full_name, email, phone, body:governing_bodies(name, town:towns(name))')
      .eq('official_id', officialId)
      .maybeSingle(),
    meetingId === null
      ? Promise.resolve({ data: null, error: null })
      : supabase
          .from('meetings')
          .select('meeting_id, title, source_body_name, start_at, location, source_url, town:towns(name, meeting_time_zone)')
          .eq('meeting_id', meetingId)
          .maybeSingle(),
  ]);
  if (officialResult.error || meetingResult.error) {
    console.error(`Letter send info: could not read the official or meeting: ${(officialResult.error ?? meetingResult.error)!.message}`);
    return Response.json({ error: 'Could not load how to send the letter.' }, { status: 500 });
  }
  const official = officialResult.data as unknown as OfficialRow | null;
  const meeting = meetingResult.data as unknown as MeetingRow | null;
  if (!official) return Response.json({ error: 'That official could not be found.' }, { status: 404 });

  const send = sendInfo({
    officialName: official.full_name,
    email: official.email,
    phone: official.phone,
    bodyName: official.body?.name ?? null,
    townName: official.body?.town?.name ?? meeting?.town?.name ?? 'your town',
    meetingId: meeting?.meeting_id ?? null,
    meetingTitle: meeting ? meeting.title?.trim() || meeting.source_body_name || 'the meeting' : null,
    meetingDate: meeting?.start_at ? formatDashboardStart(meeting.start_at, meeting.town?.meeting_time_zone || 'America/New_York') : null,
    startAt: meeting?.start_at ?? null,
    location: meeting?.location ?? null,
    sourceUrl: meeting?.source_url ?? null,
  });
  return Response.json({ send }, { status: 200 });
}
