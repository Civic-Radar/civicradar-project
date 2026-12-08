import { getAuthenticatedUser, getToken } from '../../../../lib/residentAuth';
import { sortVotes, type OfficialInfo, type OfficialVote } from '../../../../lib/officialsDirectory';

export const dynamic = 'force-dynamic';

// Fixed message: the database error is logged on the server, never sent.
const LOAD_ERROR = "This official's information could not be loaded. Please try again.";

type OfficialRow = {
  official_id: number;
  full_name: string;
  title: string | null;
  role: string | null;
  email: string | null;
  phone: string | null;
  body: { name: string; town: { name: string; meeting_time_zone: string | null; publishes_vote_records: boolean } | null } | null;
};

type VoteRow = {
  vote_id: number;
  vote_value: string;
  agenda_item: { title: string; meeting_id: number; meeting: { title: string | null; start_at: string | null } | null } | null;
};

// SRS-504.2 / 505.1 / 505.2 / 505.3, YA: GET /api/directory/[id] returns one
// official's information page: name, title, role (SRS-505.1), body and town, and
// whether the town's source publishes vote records. When it does, the official's
// recorded votes come too (SRS-505.2); when it doesn't, none are read (SRS-505.3).
// Signed-in users only (401). Read only, through the Supabase query builder.
export async function GET(request: Request, { params }: { params: { id: string } }) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const officialId = Number(params.id);
  if (!/^\d+$/.test(params.id) || !Number.isSafeInteger(officialId)) {
    return Response.json({ error: 'Invalid official id.' }, { status: 400 });
  }

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError || !supabase) {
    return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  }
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const { data, error } = await supabase
    .from('officials')
    .select(
      'official_id, full_name, title, role, email, phone, body:governing_bodies(name, town:towns(name, meeting_time_zone, publishes_vote_records))',
    )
    .eq('official_id', officialId)
    .maybeSingle();

  if (error) {
    console.error(`Official ${officialId}: could not read the official: ${error.message}`);
    return Response.json({ error: LOAD_ERROR }, { status: 500 });
  }
  if (!data) return Response.json({ error: 'Official not found.' }, { status: 404 });

  const official = data as unknown as OfficialRow;
  const town = official.body?.town ?? null;
  const publishes = town?.publishes_vote_records === true;

  let votes: OfficialVote[] = [];
  if (publishes) {
    const { data: voteRows, error: votesError } = await supabase
      .from('official_votes')
      .select('vote_id, vote_value, agenda_item:agenda_items(title, meeting_id, meeting:meetings(title, start_at))')
      .eq('official_id', officialId);

    if (votesError) {
      console.error(`Official ${officialId}: could not read the votes: ${votesError.message}`);
      return Response.json({ error: LOAD_ERROR }, { status: 500 });
    }
    votes = sortVotes(
      ((voteRows ?? []) as unknown as VoteRow[]).map((row) => ({
        vote_id: row.vote_id,
        vote_value: row.vote_value,
        agenda_item_title: row.agenda_item?.title ?? 'Agenda item',
        meeting_id: row.agenda_item?.meeting_id ?? null,
        meeting_title: row.agenda_item?.meeting?.title ?? null,
        meeting_start_at: row.agenda_item?.meeting?.start_at ?? null,
      })),
    );
  }

  const info: OfficialInfo = {
    official_id: official.official_id,
    full_name: official.full_name,
    title: official.title,
    role: official.role,
    email: official.email,
    phone: official.phone,
    body_name: official.body?.name ?? null,
    town_name: town?.name ?? null,
    meeting_time_zone: town?.meeting_time_zone || 'America/New_York',
    publishes_vote_records: publishes,
    votes,
  };

  return Response.json({ official: info }, { status: 200 });
}
