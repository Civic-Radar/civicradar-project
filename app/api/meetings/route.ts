import { readAllByIds, readAllRows } from '../../../lib/pagedRead';
import { getAuthenticatedUser, getToken } from '../../../lib/residentAuth';

// Always read the current rows; never serve a build-time snapshot.
export const dynamic = 'force-dynamic';

// Fixed message (#757): the database error is logged, never sent.
const LOAD_ERROR = 'The meetings could not be loaded. Please try again.';

// Returns supported towns and stored meeting details (SRS-220.3).
// Signed-in users only (#859): the Meetings page is a signed-in page, and the
// reads use the service role key, so a request without a valid token gets 401.
export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  // getAuthenticatedUser needs the service role key (RLS is deny-by-default).
  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError || !supabase) {
    return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  }
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const { data: towns, error: townsError } = await supabase
    .from('towns')
    .select('town_id, name, meeting_time_zone')
    .is('removed_at', null)
    .order('town_id', { ascending: true });

  if (townsError) {
    console.error(`Meetings list: could not read towns: ${townsError.message}`);
    return Response.json({ error: LOAD_ERROR }, { status: 500 });
  }

  // Bug 1109: read in blocks, so more than 1,000 meetings are returned whole. meeting_id last makes
  // the order total (several meetings can share a start time), so none falls between two blocks.
  const { data: meetings, error: meetingsError } = await readAllRows((from, to) =>
    supabase
      .from('meetings')
      .select(
        'meeting_id, town_id, title, source_body_name, source_start_time, start_at, location, online_link, source_url',
      )
      .order('start_at', { ascending: false, nullsFirst: false })
      .order('meeting_id', { ascending: false })
      .range(from, to),
  );

  if (meetingsError) {
    console.error(`Meetings list: could not read meetings: ${meetingsError.message}`);
    return Response.json({ error: LOAD_ERROR }, { status: 500 });
  }

  // Each meeting's linked document count for the Materials column, from one read for all listed meetings.
  const meetingRows = (meetings ?? []) as { meeting_id: number }[];
  const documentCounts = new Map<number, number>();
  if (meetingRows.length > 0) {
    // One row per document, so this read passes 1,000 rows long before the meetings do (bug 1109).
    const { data: documents, error: documentsError } = await readAllByIds(
      meetingRows.map((meeting) => meeting.meeting_id),
      (group, from, to) =>
        supabase
          .from('documents')
          .select('meeting_id')
          .in('meeting_id', group)
          .order('document_id', { ascending: true })
          .range(from, to),
    );

    if (documentsError) {
      console.error(`Meetings list: could not read documents: ${documentsError.message}`);
      return Response.json({ error: LOAD_ERROR }, { status: 500 });
    }

    for (const { meeting_id } of (documents ?? []) as { meeting_id: number }[]) {
      documentCounts.set(meeting_id, (documentCounts.get(meeting_id) ?? 0) + 1);
    }
  }

  const entries = meetingRows.map((meeting) => ({
    ...meeting,
    document_count: documentCounts.get(meeting.meeting_id) ?? 0,
  }));

  return Response.json({ towns, meetings: entries }, { status: 200 });
}
