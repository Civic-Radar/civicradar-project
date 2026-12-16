import type { SupabaseClient } from '@supabase/supabase-js';
import type { FailureReason } from './failureReasons';

// An attempt still In progress this long after it started (or was last
// claimed) has no job working on it, so POST /api/summaries/process may take it.
export const STALE_ATTEMPT_MINUTES = 15;

// A summary_attempts row that is In progress. startedAt is the value as read,
// used by claimAttempt to check nobody else claimed it since. claimedAt is
// null until a job first claims the attempt.
export interface InProgressAttempt {
  attemptId: number;
  documentId: number;
  startedAt: string;
  claimedAt: string | null;
}

interface AttemptRow {
  attempt_id: number;
  document_id: number;
  started_at: string;
  claimed_at: string | null;
}

const ATTEMPT_COLUMNS = 'attempt_id, document_id, started_at, claimed_at';

function toAttempt(row: AttemptRow): InProgressAttempt {
  return {
    attemptId: row.attempt_id,
    documentId: row.document_id,
    startedAt: row.started_at,
    claimedAt: row.claimed_at ?? null,
  };
}

// True for an attempt a job claimed and did not finish: it was claimed and its
// started_at (reset by each claim) is past the stale window (SRS-210.1). An
// attempt never claimed is never abandoned.
export function isAbandoned(attempt: InProgressAttempt): boolean {
  const staleBefore = Date.now() - STALE_ATTEMPT_MINUTES * 60 * 1000;
  // PostgREST returns microseconds; keep milliseconds so every engine parses it.
  // An unreadable time is never abandoned, so the attempt runs normally.
  const startedAt = Date.parse(attempt.startedAt.replace(/(\.\d{3})\d+/, '$1'));
  return attempt.claimedAt !== null && startedAt < staleBefore;
}

// Records attempt 1 for a newly inserted document (SRS-204.1). outcome and
// started_at keep their defaults (In progress, now). Throws on any insert error.
export async function insertFirstAttempt(supabase: SupabaseClient, documentId: number): Promise<InProgressAttempt> {
  const { data, error } = await supabase
    .from('summary_attempts')
    .insert({ document_id: documentId, attempt_number: 1 })
    .select(ATTEMPT_COLUMNS)
    .single();

  if (error) {
    throw new Error(`Could not insert summary attempt for document ${documentId} (${error.code}): ${error.message}`);
  }

  return toAttempt(data);
}

// Claims an attempt by compare-and-set on started_at: the update only matches
// while the attempt is In progress and started_at is still the value read, so
// of two overlapping callers only one gets the row back. The new started_at
// also keeps it out of the stale window, and claimed_at records that a job
// took it. Returns null when the claim is lost.
export async function claimAttempt(
  supabase: SupabaseClient,
  attempt: InProgressAttempt,
): Promise<InProgressAttempt | null> {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from('summary_attempts')
    .update({ started_at: now, claimed_at: now })
    .eq('attempt_id', attempt.attemptId)
    .eq('outcome', 'In progress')
    .eq('started_at', attempt.startedAt)
    .select(ATTEMPT_COLUMNS);

  if (error) {
    throw new Error(`Could not claim summary attempt ${attempt.attemptId}: ${error.message}`);
  }

  return data && data.length > 0 ? toAttempt(data[0]) : null;
}

// Oldest In progress attempts that started before the stale window, at most
// limit, with claimed_at so the job can tell an abandoned attempt from one
// never run. Throws on any failed read.
export async function findInProgressAttempts(supabase: SupabaseClient, limit: number): Promise<InProgressAttempt[]> {
  const staleBefore = new Date(Date.now() - STALE_ATTEMPT_MINUTES * 60 * 1000).toISOString();

  const { data, error } = await supabase
    .from('summary_attempts')
    .select(ATTEMPT_COLUMNS)
    .eq('outcome', 'In progress')
    .lt('started_at', staleBefore)
    .order('started_at', { ascending: true })
    .order('attempt_id', { ascending: true })
    .limit(limit);

  if (error) {
    throw new Error(`Could not read summary attempts: ${error.message}`);
  }

  return (data ?? []).map(toAttempt);
}

// The most Pending documents one findDocumentsWithoutAttempt call reads.
const MAX_PENDING_DOCUMENTS_READ = 1000;

// Pending documents retrieved before the stale window that have no summary
// attempt at all, oldest first, at most limit. A failed first-attempt insert
// leaves a document like this, and no In progress attempt would ever bring it
// back (SRS-204.1, #513). The window gives a running retrieval time to record
// the attempt itself. Throws on any failed read.
export async function findDocumentsWithoutAttempt(supabase: SupabaseClient, limit: number): Promise<number[]> {
  if (limit <= 0) {
    return [];
  }

  const staleBefore = new Date(Date.now() - STALE_ATTEMPT_MINUTES * 60 * 1000).toISOString();

  const { data: pending, error: pendingError } = await supabase
    .from('documents')
    .select('document_id')
    .eq('summary_status', 'Pending')
    .lt('retrieved_at', staleBefore)
    .order('retrieved_at', { ascending: true })
    .order('document_id', { ascending: true })
    .limit(MAX_PENDING_DOCUMENTS_READ);

  if (pendingError) {
    throw new Error(`Could not read Pending documents: ${pendingError.message}`);
  }

  const pendingIds = (pending ?? []).map((row: { document_id: number }) => row.document_id);
  if (pendingIds.length === 0) {
    return [];
  }

  const { data: withAttempts, error: attemptsError } = await supabase
    .from('summary_attempts')
    .select('document_id')
    .in('document_id', pendingIds);

  if (attemptsError) {
    throw new Error(`Could not read summary attempts: ${attemptsError.message}`);
  }

  const hasAttempt = new Set((withAttempts ?? []).map((row: { document_id: number }) => row.document_id));
  return pendingIds.filter((id) => !hasAttempt.has(id)).slice(0, limit);
}

// The In progress attempt of a document. The unique index on running attempts
// allows at most one. Throws on a failed read or when there is none.
async function findRunningAttempt(supabase: SupabaseClient, documentId: number): Promise<InProgressAttempt> {
  const { data, error } = await supabase
    .from('summary_attempts')
    .select(ATTEMPT_COLUMNS)
    .eq('document_id', documentId)
    .eq('outcome', 'In progress')
    .maybeSingle();

  if (error) {
    throw new Error(`Could not read the next summary attempt for document ${documentId}: ${error.message}`);
  }
  if (!data) {
    throw new Error(`Could not read the next summary attempt for document ${documentId}: none found`);
  }
  return toAttempt(data);
}

// What finish_summary_attempt did: 'closed' changed rows, retry closed the
// attempt as Failed and recorded nextAttempt, 'failed' closed it as Failed
// and set the document Failed, the others changed nothing and say why.
export type FinishResult =
  | 'closed'
  | 'failed'
  | 'attempt_not_found'
  | 'attempt_not_in_progress'
  | 'document_not_pending'
  | { kind: 'retry'; nextAttempt: InProgressAttempt };

// failureReason is stored on a Failed attempt (SRS-210.4); left out, none is stored.
export type AttemptFinish = { outcome: 'Succeeded'; summaryText: string } | { outcome: 'Failed'; failureReason?: FailureReason };

const FINISH_RESULTS = [
  'closed',
  'retry',
  'failed',
  'attempt_not_found',
  'attempt_not_in_progress',
  'document_not_pending',
] as const;

// Closes an attempt through the finish_summary_attempt SQL function, in one
// transaction (SRS-204.1). Succeeded also stores the text and sets the document
// Complete. Failed closes the attempt and, below 3 consecutive failures,
// records the next attempt, which is read back as nextAttempt. At 3 it sets
// the document Failed instead (SRS-210.1).
// Throws on any rpc error, never with error.details, which can hold the
// summary text.
export async function finishAttempt(
  supabase: SupabaseClient,
  attempt: Pick<InProgressAttempt, 'attemptId' | 'documentId'>,
  finish: AttemptFinish,
): Promise<FinishResult> {
  const { attemptId } = attempt;
  const { data, error } = await supabase.rpc('finish_summary_attempt', {
    p_attempt_id: attemptId,
    p_outcome: finish.outcome,
    p_summary_text: finish.outcome === 'Succeeded' ? finish.summaryText : null,
    ...(finish.outcome === 'Failed' && finish.failureReason ? { p_failure_reason: finish.failureReason } : {}),
  });

  if (error) {
    throw new Error(
      `Could not finish summary attempt ${attemptId} as ${finish.outcome} (${error.code}): ${error.message}`,
    );
  }
  if (!FINISH_RESULTS.includes(data)) {
    throw new Error(`Could not finish summary attempt ${attemptId} as ${finish.outcome}: unexpected result`);
  }

  if (data === 'retry') {
    return { kind: 'retry', nextAttempt: await findRunningAttempt(supabase, attempt.documentId) };
  }
  return data;
}
