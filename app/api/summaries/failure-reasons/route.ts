import { getAuthenticatedUser, getToken, type SupabaseClient } from '../../../../lib/residentAuth';
import { ROLE_CHECK_ERROR, isSystemAdministrator } from '../../../../lib/catalogAdmin';
import { readAllByIds, readAllRows } from '../../../../lib/pagedRead';
import { isFailureReason, type FailureReason } from '../../../../lib/summaries/failureReasons';

// Always read the current rows; never serve a build-time snapshot.
export const dynamic = 'force-dynamic';

const ADMIN_ONLY_ERROR = 'Only a system administrator can view summary failure reasons.';
const LOAD_ERROR = 'Summary failure reasons could not be loaded. Please try again.';

type AttemptRow = { document_id: number; attempt_number: number; failure_reason: string | null };

// The failure reason of each Failed document's last attempt, by document id;
// null when that attempt has none (SRS-217.6). null as a whole if a read fails.
async function lastFailureReasons(supabase: SupabaseClient): Promise<Record<string, FailureReason | null> | null> {
  const failed = await readAllRows<{ document_id: number }>((from, to) =>
    supabase.from('documents').select('document_id').eq('summary_status', 'Failed').order('document_id').range(from, to),
  );
  if (failed.error) return null;

  const ids = failed.data.map((row) => row.document_id);
  const attempts = await readAllByIds<AttemptRow, number>(ids, (group, from, to) =>
    supabase
      .from('summary_attempts')
      .select('document_id, attempt_number, failure_reason')
      .in('document_id', group)
      .order('attempt_id')
      .range(from, to),
  );
  if (attempts.error) return null;

  const last = new Map<number, AttemptRow>();
  for (const row of attempts.data) {
    const seen = last.get(row.document_id);
    if (!seen || row.attempt_number > seen.attempt_number) last.set(row.document_id, row);
  }

  const reasons: Record<string, FailureReason | null> = {};
  for (const id of ids) {
    const reason = last.get(id)?.failure_reason;
    reasons[id] = isFailureReason(reason) ? reason : null;
  }
  return reasons;
}

// SRS-217.5: why each Failed document's summary failed, for the summarization
// progress page. Only a signed-in system administrator can read it, like the
// counts (SRS-217.4).
export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const isAdmin = await isSystemAdministrator(supabase!, user.id);
  if (isAdmin === null) return Response.json({ error: ROLE_CHECK_ERROR }, { status: 500 });
  if (!isAdmin) return Response.json({ error: ADMIN_ONLY_ERROR }, { status: 403 });

  const reasons = await lastFailureReasons(supabase!);
  if (reasons === null) return Response.json({ error: LOAD_ERROR }, { status: 500 });

  return Response.json({ reasons }, { status: 200 });
}
