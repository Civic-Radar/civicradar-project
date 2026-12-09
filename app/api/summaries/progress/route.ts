import { getAuthenticatedUser, getToken, type SupabaseClient } from '../../../../lib/residentAuth';
import { ROLE_CHECK_ERROR, isSystemAdministrator } from '../../../../lib/catalogAdmin';

// Always count the current rows; never serve a build-time snapshot.
export const dynamic = 'force-dynamic';

const ADMIN_ONLY_ERROR = 'Only a system administrator can view summary progress.';
const LOAD_ERROR = 'Summary progress could not be loaded. Please try again.';

// How many documents have this stored summary status. null if it can't be counted.
// documents.summary_status is stored (Pending, Complete or Failed), so no join is needed.
async function countWithStatus(supabase: SupabaseClient, status: 'Complete' | 'Pending' | 'Failed'): Promise<number | null> {
  const { count, error } = await supabase
    .from('documents')
    .select('document_id', { count: 'exact', head: true })
    .eq('summary_status', status);
  if (error || count === null) return null;
  return count;
}

// SRS-217.1: the number of documents per summary status, for the summarization
// progress page. Only a signed-in system administrator can read it. The counts are
// read on every request, so they are never older than the request (SRS-NFR-13).
export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const isAdmin = await isSystemAdministrator(supabase!, user.id);
  if (isAdmin === null) return Response.json({ error: ROLE_CHECK_ERROR }, { status: 500 });
  if (!isAdmin) return Response.json({ error: ADMIN_ONLY_ERROR }, { status: 403 });

  const [complete, pending, failed] = await Promise.all([
    countWithStatus(supabase!, 'Complete'),
    countWithStatus(supabase!, 'Pending'),
    countWithStatus(supabase!, 'Failed'),
  ]);
  if (complete === null || pending === null || failed === null) {
    return Response.json({ error: LOAD_ERROR }, { status: 500 });
  }

  return Response.json({ complete, pending, failed }, { status: 200 });
}
