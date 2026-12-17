import { newestMeetingFirst } from '../../../lib/documentOrder';
import { readAllByIds, readAllRows } from '../../../lib/pagedRead';
import { getAuthenticatedUser, getToken } from '../../../lib/residentAuth';

// Always read the current rows; never serve a build-time snapshot.
export const dynamic = 'force-dynamic';

const LOAD_ERROR = 'Documents could not be loaded. Please try again.';

type MeetingRow = {
  meeting_id: number;
  start_at: string | null;
  body_id: number | null;
  source_body_name: string | null;
};
type TownRow = { town_id: number; name: string | null; meeting_time_zone: string | null };

// Lists the documents from the signed-in resident's followed towns (SRS-201.1),
// or with ?scope=all from every supported town (SRS-213.2), sorted by meeting
// date, newest first (SRS-209.1), across all the towns at once (SRS-213.3).
// The database returns them newest
// retrieved_at first, then newest document_id, and that order is kept for
// documents whose meetings start at the same time.
export async function GET(request: Request) {
  // Any other scope value lists the followed towns, the page's default.
  const allTowns = new URL(request.url).searchParams.get('scope') === 'all';

  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  // Own follows and the towns shared by the user's organization (SRS-108.2, bug #1082).
  const { data: follows, error: followsError } = await supabase!
    .from('effective_followed_towns')
    .select('town_id')
    .eq('user_id', user.id);

  if (followsError) return Response.json({ error: LOAD_ERROR }, { status: 500 });

  // follows_towns tells the page whether the user follows any town, so it can
  // show the setup message (SRS-201.3) rather than an empty list.
  const followedTownIds = ((follows ?? []) as { town_id: number }[]).map((row) => row.town_id);
  const followsTowns = followedTownIds.length > 0;
  if (!allTowns && !followsTowns) return Response.json({ documents: [], follows_towns: false }, { status: 200 });

  // SRS-213.2: All towns is every supported town, the catalog entries still
  // shown in selection lists, whether or not the user follows it.
  let townIds = followedTownIds;
  let townRows: TownRow[] | null = null;
  if (allTowns) {
    const { data: supported, error: supportedError } = await supabase!
      .from('towns')
      .select('town_id, name, meeting_time_zone')
      .is('removed_at', null);

    if (supportedError) return Response.json({ error: LOAD_ERROR }, { status: 500 });
    townRows = (supported ?? []) as TownRow[];
    townIds = townRows.map((row) => row.town_id);
    if (townIds.length === 0) return Response.json({ documents: [], follows_towns: followsTowns }, { status: 200 });
  }

  // Bug 1109: read in blocks, so a list of more than 1,000 documents is returned whole. document_id
  // last makes the order total, so no document falls between two blocks.
  const { data: documents, error } = await readAllRows((from, to) =>
    supabase!
      .from('documents')
      .select('document_id, title, town_id, meeting_id, retrieved_at, summary_status, document_type')
      .in('town_id', townIds)
      .order('retrieved_at', { ascending: false })
      .order('document_id', { ascending: false })
      .range(from, to),
  );

  if (error) return Response.json({ error: LOAD_ERROR }, { status: 500 });

  // Each entry's town name for its tag (SRS-212.1) and the town's meeting time
  // zone, so the page shows the meeting date in the town's zone (SRS-202.2).
  // documents has no foreign key to towns, so no embed. All towns already read them.
  if (!townRows) {
    const { data: towns, error: townsError } = await supabase!
      .from('towns')
      .select('town_id, name, meeting_time_zone')
      .in('town_id', townIds);

    if (townsError) return Response.json({ error: LOAD_ERROR }, { status: 500 });
    townRows = (towns ?? []) as TownRow[];
  }

  const townNames = new Map(townRows.map((row) => [row.town_id, row.name]));
  const townZones = new Map(townRows.map((row) => [row.town_id, row.meeting_time_zone]));

  // Each entry's meeting start time for its date and the meeting's body, from one read
  // for all listed meetings.
  const documentRows = (documents ?? []) as { town_id: number; meeting_id: number }[];
  const meetingIds = Array.from(new Set(documentRows.map((row) => row.meeting_id)));
  const meetingStarts = new Map<number, string | null>();
  const meetingBodies = new Map<number, { body_id: number | null; source_body_name: string | null }>();
  if (meetingIds.length > 0) {
    // In groups of ids, so the filter never outgrows the request address (bug 1109).
    const { data: meetings, error: meetingsError } = await readAllByIds(meetingIds, (group, from, to) =>
      supabase!
        .from('meetings')
        .select('meeting_id, start_at, body_id, source_body_name')
        .in('meeting_id', group)
        .order('meeting_id', { ascending: true })
        .range(from, to),
    );

    if (meetingsError) return Response.json({ error: LOAD_ERROR }, { status: 500 });

    for (const row of (meetings ?? []) as MeetingRow[]) {
      meetingStarts.set(row.meeting_id, row.start_at);
      meetingBodies.set(row.meeting_id, { body_id: row.body_id ?? null, source_body_name: row.source_body_name ?? null });
    }
  }

  // SRS-202.4: the governing body's name for each entry, from one read of the bodies the
  // meetings point to. body_id is NULL when the source body name matched no catalog body.
  const bodyIds = Array.from(
    new Set(Array.from(meetingBodies.values(), (meeting) => meeting.body_id).filter((id): id is number => id !== null)),
  );
  const bodyNames = new Map<number, string | null>();
  if (bodyIds.length > 0) {
    const { data: bodies, error: bodiesError } = await readAllByIds(bodyIds, (group, from, to) =>
      supabase!
        .from('governing_bodies')
        .select('body_id, name')
        .in('body_id', group)
        .order('body_id', { ascending: true })
        .range(from, to),
    );

    if (bodiesError) return Response.json({ error: LOAD_ERROR }, { status: 500 });

    for (const row of (bodies ?? []) as { body_id: number; name: string | null }[]) bodyNames.set(row.body_id, row.name);
  }

  // The catalog name, falling back to the name the source gave, as the meeting pages do.
  // Empty names count as missing, so the page never shows an empty separator.
  function bodyNameOf(meetingId: number): string | null {
    const meeting = meetingBodies.get(meetingId);
    if (!meeting) return null;
    const catalogName = meeting.body_id !== null ? bodyNames.get(meeting.body_id)?.trim() : '';
    return catalogName || meeting.source_body_name?.trim() || null;
  }

  const entries = documentRows.map((row) => ({
    ...row,
    town_name: townNames.get(row.town_id) ?? null,
    meeting_start_at: meetingStarts.get(row.meeting_id) ?? null,
    meeting_time_zone: townZones.get(row.town_id) ?? null,
    body_name: bodyNameOf(row.meeting_id),
  }));

  return Response.json({ documents: newestMeetingFirst(entries), follows_towns: followsTowns }, { status: 200 });
}
