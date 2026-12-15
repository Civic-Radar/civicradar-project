import { getAuthenticatedUser, getToken } from '../../../../lib/residentAuth';
import { formatDashboardStart } from '../../../../lib/dashboardMeetings';
import { DRAFT_FAILED, generateLetterDraft, parseDraftRequest, sendInfo, type LetterFacts, type SendInfo } from '../../../../lib/letters';

export const dynamic = 'force-dynamic';

type OfficialRow = {
  full_name: string;
  email: string | null;
  phone: string | null;
  title: string | null;
  role: string | null;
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
type AgendaRow = { title: string; item_text: string | null };

const failed = (status: number) => Response.json({ error: DRAFT_FAILED }, { status });

// SRS-508.1 to SRS-508.5, YA: POST /api/letters/draft writes a letter draft to
// an official about a meeting or agenda item. Signed-in residents only (401).
// The page sends ids only; the official, meeting and agenda item are read here
// with the query builder, so the prompt never carries names the browser made
// up. Any failure answers DRAFT_FAILED (SRS-508.5); details are only logged.
// Nothing is stored: the draft goes back to the page and nowhere else.
export async function POST(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError || !supabase) {
    console.error('Letter draft: Supabase credentials are not configured.');
    return failed(500);
  }
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const input = parseDraftRequest(body);
  if (!input) return Response.json({ error: 'Choose an official and a meeting first.' }, { status: 400 });

  const [officialResult, meetingResult] = await Promise.all([
    supabase
      .from('officials')
      .select('full_name, title, role, email, phone, body:governing_bodies(name, town:towns(name))')
      .eq('official_id', input.official_id)
      .maybeSingle(),
    supabase
      .from('meetings')
      .select('meeting_id, title, source_body_name, start_at, location, source_url, town:towns(name, meeting_time_zone)')
      .eq('meeting_id', input.meeting_id)
      .maybeSingle(),
  ]);
  if (officialResult.error || meetingResult.error) {
    console.error(`Letter draft: could not read the official or meeting: ${(officialResult.error ?? meetingResult.error)!.message}`);
    return failed(500);
  }
  const official = officialResult.data as unknown as OfficialRow | null;
  const meeting = meetingResult.data as unknown as MeetingRow | null;
  if (!official || !meeting) return Response.json({ error: 'That official or meeting could not be found.' }, { status: 404 });

  let agenda: AgendaRow | null = null;
  if (input.agenda_item_id !== null) {
    // The agenda item must belong to the chosen meeting.
    const { data, error } = await supabase
      .from('agenda_items')
      .select('title, item_text')
      .eq('agenda_item_id', input.agenda_item_id)
      .eq('meeting_id', input.meeting_id)
      .is('removed_at', null)
      .maybeSingle();
    if (error) {
      console.error(`Letter draft: could not read agenda item ${input.agenda_item_id}: ${error.message}`);
      return failed(500);
    }
    if (!data) return Response.json({ error: 'That agenda item could not be found.' }, { status: 404 });
    agenda = data as AgendaRow;
  }

  const facts: LetterFacts = {
    officialName: official.full_name,
    officialRole: official.role?.trim() || official.title?.trim() || null,
    bodyName: official.body?.name ?? null,
    townName: official.body?.town?.name ?? meeting.town?.name ?? 'your town',
    meetingTitle: meeting.title?.trim() || meeting.source_body_name || 'the meeting',
    meetingDate: meeting.start_at ? formatDashboardStart(meeting.start_at, meeting.town?.meeting_time_zone || 'America/New_York') : null,
    agendaItemTitle: agenda?.title ?? null,
    agendaItemText: agenda?.item_text ?? null,
    points: input.points,
  };

  try {
    const result = await generateLetterDraft(facts);
    if (!result.ok) {
      console.error(`Letter draft: generation failed (${result.reason}).`);
      return failed(result.reason === 'not_configured' ? 503 : 502);
    }
    // How to send it (team add-on): the official's listed contact, if any, and
    // the meeting's own page, date and place for a public comment.
    const send: SendInfo = sendInfo({
      officialName: official.full_name,
      email: official.email,
      phone: official.phone,
      bodyName: official.body?.name ?? null,
      townName: facts.townName,
      meetingId: meeting.meeting_id,
      meetingTitle: facts.meetingTitle,
      meetingDate: facts.meetingDate,
      startAt: meeting.start_at,
      location: meeting.location,
      sourceUrl: meeting.source_url,
    });
    return Response.json({ draft: result.draft, send }, { status: 200 });
  } catch (error) {
    console.error(`Letter draft: the model call failed: ${error instanceof Error ? error.message : String(error)}`);
    return failed(502);
  }
}
