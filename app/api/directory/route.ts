import { getAuthenticatedUser, getToken } from '../../../lib/residentAuth';
import type { DirectoryOfficial } from '../../../lib/officialsDirectory';

export const dynamic = 'force-dynamic';

// Fixed message: the database error is logged on the server, never sent.
const LOAD_ERROR = 'The officials directory could not be loaded. Please try again.';

type Row = {
  official_id: number;
  full_name: string;
  title: string | null;
  role: string | null;
  body: { name: string; town: { name: string } | null } | null;
};

// SRS-504.1, YA, Officials list: GET /api/directory returns every official in the
// directory with their title, role, governing body and town. Signed-in users
// only (401 without a valid token). It only reads, through the Supabase query
// builder; the officials table has RLS on, so the service role key is used here
// on the server and never sent to the browser.
export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError || !supabase) {
    return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  }
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const { data, error } = await supabase
    .from('officials')
    .select('official_id, full_name, title, role, body:governing_bodies(name, town:towns(name))')
    .order('full_name', { ascending: true });

  if (error) {
    console.error(`Officials directory: could not read the officials: ${error.message}`);
    return Response.json({ error: LOAD_ERROR }, { status: 500 });
  }

  // Every active town, so the Town filter lists towns that have no officials yet.
  const { data: townRows, error: townsError } = await supabase
    .from('towns')
    .select('name')
    .is('removed_at', null)
    .order('name', { ascending: true });

  if (townsError) {
    console.error(`Officials directory: could not read the towns: ${townsError.message}`);
    return Response.json({ error: LOAD_ERROR }, { status: 500 });
  }

  const officials: DirectoryOfficial[] = ((data ?? []) as unknown as Row[]).map((row) => ({
    official_id: row.official_id,
    full_name: row.full_name,
    title: row.title,
    role: row.role,
    body_name: row.body?.name ?? null,
    town_name: row.body?.town?.name ?? null,
  }));

  const towns = ((townRows ?? []) as { name: string }[]).map((row) => row.name);
  return Response.json({ officials, towns }, { status: 200 });
}
