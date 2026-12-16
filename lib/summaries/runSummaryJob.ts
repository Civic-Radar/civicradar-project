import type { SupabaseClient } from '@supabase/supabase-js';
import type { DocumentType } from '../sources/types';
import {
  claimAttempt,
  finishAttempt,
  insertFirstAttempt,
  isAbandoned,
  type FinishResult,
  type InProgressAttempt,
} from './attempts';
import { DOCUMENTS_BUCKET, standardStoragePath } from '../retrieval/storeDocumentFile';
import { MAX_PDF_BYTES, readStoredPdf, type StoredPdfResult } from './readStoredPdf';
import { summarizeDocument, type SummaryResult } from './summarize';
import { summaryErrorReason } from './summaryErrorReason';
import { answerFailureReason, readFailureReason, type FailureReason } from './failureReasons';

// Cost caps: the most summary jobs one retrieval run or one process call starts.
export const MAX_SUMMARY_STARTS_PER_RUN = 5;
export const MAX_SUMMARIES_PER_PROCESS_CALL = 5;

// The most attempts one runSummaryJob call runs for its document, the same as
// the 3-attempt limit in finish_summary_attempt (SRS-210.1).
export const MAX_ATTEMPTS_PER_JOB = 3;

// How long the link to a PDF over MAX_PDF_BYTES stays valid (SRS-204.6): the
// 15-minute stale window, longer than one attempt's request and its retry.
export const PDF_LINK_SECONDS = 15 * 60;

const SUMMARY_SETTINGS = ['SUMMARY_API_KEY','SUMMARY_MODEL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;

// Names (never values) of the settings a summary job needs that are not set.
// Checked once before any job starts, so a missing setting leaves attempts
// In progress instead of failing each one.
export function missingSummarySettings(): string[] {
  return SUMMARY_SETTINGS.filter((name) => !process.env[name]?.trim());
}

type ProducedSummary =
  | { kind: 'succeeded'; attemptId: number; documentId: number; text: string; wordCount: number }
  | {
      kind: 'failed';
      attemptId: number;
      documentId: number;
      stage: 'read' | 'summarize' | 'timeout';
      reason: string;
      // Stored on the attempt (SRS-210.4).
      failureReason: FailureReason;
      message?: string;
    };

// finish is what finish_summary_attempt did with the result: 'closed' stored
// it, retry closed a failure and recorded the next attempt, anything else
// changed nothing.
export type SummaryJobOutcome =
  | { kind: 'skipped'; documentId: number; reason: 'not_claimed' | 'not_pending' }
  | (ProducedSummary & { finish: FinishResult });

interface SummaryDocumentRow {
  document_id: number;
  town_id: number;
  source_file_id?: string | null;
  title: string;
  document_type: DocumentType;
  storage_path: string;
  mime_type: string;
  summary_status: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unexpected error';
}

async function loadDocument(supabase: SupabaseClient, documentId: number): Promise<SummaryDocumentRow> {
  const { data, error } = await supabase
    .from('documents')
    .select('document_id, town_id, source_file_id, title, document_type, storage_path, mime_type, summary_status')
    .eq('document_id', documentId)
    .maybeSingle();

  if (error) {
    throw new Error(`Could not read document: ${error.message}`);
  }
  if (!data) {
    throw new Error('Document not found');
  }
  return data;
}

async function loadTownName(supabase: SupabaseClient, townId: number): Promise<string> {
  const { data, error } = await supabase.from('towns').select('name').eq('town_id', townId).maybeSingle();

  if (error) {
    throw new Error(`Could not read town ${townId}: ${error.message}`);
  }
  if (!data) {
    throw new Error(`Town ${townId} not found`);
  }
  return data.name;
}

// Reads the stored PDF and summarizes it. A throw from either step is a failed
// attempt too, as readStoredPdf and summarizeDocument document.
async function produceSummary(
  supabase: SupabaseClient,
  attemptId: number,
  document: SummaryDocumentRow,
  townName: string,
): Promise<ProducedSummary> {
  const failed = (
    stage: 'read' | 'summarize',
    reason: string,
    failureReason: FailureReason,
    message?: string,
  ): ProducedSummary => ({
    kind: 'failed',
    attemptId,
    documentId: document.document_id,
    stage,
    reason,
    failureReason,
    message,
  });

  let stored: StoredPdfResult;
  try {
    stored = await readStoredPdf(supabase, {
      storagePath: document.storage_path,
      mimeType: document.mime_type,
      fallbackPath: document.source_file_id
        ? standardStoragePath(document.town_id, document.source_file_id, document.mime_type)
        : undefined,
    });
  } catch (error: unknown) {
    return failed('read', 'error', readFailureReason('error'), errorMessage(error));
  }
  if (!stored.ok) {
    return failed('read', stored.reason, readFailureReason(stored.reason));
  }

  // A PDF over MAX_PDF_BYTES is sent as a time-limited link the AI service
  // downloads itself (SRS-204.6). Never logged: the link opens the file.
  let pdfUrl: string | undefined;
  if (stored.sizeBytes > MAX_PDF_BYTES) {
    const { data, error } = await supabase.storage.from(DOCUMENTS_BUCKET).createSignedUrl(stored.path, PDF_LINK_SECONDS);
    if (error || !data?.signedUrl) {
      return failed(
        'read',
        'error',
        readFailureReason('error'),
        `Could not create a link to the stored PDF: ${error?.message ?? 'no link returned'}`,
      );
    }
    pdfUrl = data.signedUrl;
  }

  let summary: SummaryResult;
  try {
    summary = await summarizeDocument({
      pdfBytes: stored.pdfBytes,
      ...(pdfUrl ? { pdfUrl } : {}),
      documentType: document.document_type,
      title: document.title,
      townName,
    });
  } catch (error: unknown) {
    return failed('summarize', 'error', summaryErrorReason(error), errorMessage(error));
  }
  if (!summary.ok) {
    return failed('summarize', summary.reason, answerFailureReason(summary.reason));
  }

  return {
    kind: 'succeeded',
    attemptId,
    documentId: document.document_id,
    text: summary.text,
    wordCount: summary.wordCount,
  };
}

function finishLabel(finish: FinishResult): string {
  return typeof finish === 'string' ? finish : finish.kind;
}

// Never logs the summary text or the file.
function logOutcome(outcome: SummaryJobOutcome): void {
  if (outcome.kind === 'skipped') {
    return;
  }

  const where = `Summary job: document ${outcome.documentId} attempt ${outcome.attemptId}`;
  if (outcome.kind === 'succeeded') {
    if (outcome.finish === 'closed') {
      console.log(`${where} succeeded (${outcome.wordCount} words), stored, status Complete`);
    } else {
      console.error(`${where} succeeded (${outcome.wordCount} words), not stored: ${finishLabel(outcome.finish)}`);
    }
    return;
  }

  const detail = outcome.message ? `: ${outcome.message}` : '';
  let closed: string;
  if (outcome.finish === 'closed' || outcome.finish === 'failed') {
    closed = 'attempt closed as Failed';
  } else if (typeof outcome.finish !== 'string') {
    closed = `attempt closed as Failed, next attempt ${outcome.finish.nextAttempt.attemptId} recorded`;
  } else {
    closed = `attempt not closed: ${outcome.finish}`;
  }
  console.error(`${where} failed at ${outcome.stage}: ${outcome.reason}${detail}, ${closed}`);
  if (outcome.finish === 'failed') {
    console.error(`Summary job: document ${outcome.documentId} status Failed after ${MAX_ATTEMPTS_PER_JOB} failed attempts`);
  }
}

// Claims an In progress attempt, loads its document and town name, reads the
// stored PDF, summarizes it and finishes the attempt (SRS-204.1): a summary is
// stored and the attempt closed as Succeeded, any failure closes it as Failed.
// An abandoned attempt (claimed before by a job that did not finish) is closed
// as Failed at stage timeout without running, so it counts as a failure
// (SRS-210.1, SRS-NFR-8). A lost claim or a document that is no longer Pending
// is skipped. A failed database read or finish throws and leaves the attempt
// In progress for POST /api/summaries/process, which times it out later.
async function runAttempt(supabase: SupabaseClient, attempt: InProgressAttempt): Promise<SummaryJobOutcome> {
  // Decided on the values as read, before this claim sets claimed_at.
  const abandoned = isAbandoned(attempt);
  const claimed = await claimAttempt(supabase, attempt);
  if (!claimed) {
    return { kind: 'skipped', documentId: attempt.documentId, reason: 'not_claimed' };
  }

  if (abandoned) {
    const finish = await finishAttempt(supabase, attempt, { outcome: 'Failed', failureReason: 'Timed out' });
    const outcome: SummaryJobOutcome = {
      kind: 'failed',
      attemptId: attempt.attemptId,
      documentId: attempt.documentId,
      stage: 'timeout',
      reason: 'not_finished',
      failureReason: 'Timed out',
      finish,
    };
    logOutcome(outcome);
    return outcome;
  }

  const document = await loadDocument(supabase, attempt.documentId);
  if (document.summary_status !== 'Pending') {
    return { kind: 'skipped', documentId: attempt.documentId, reason: 'not_pending' };
  }

  const townName = await loadTownName(supabase, document.town_id);
  const produced = await produceSummary(supabase, attempt.attemptId, document, townName);
  const finish = await finishAttempt(
    supabase,
    attempt,
    produced.kind === 'succeeded'
      ? { outcome: 'Succeeded', summaryText: produced.text }
      : { outcome: 'Failed', failureReason: produced.failureReason },
  );

  const outcome: SummaryJobOutcome = { ...produced, finish };
  logOutcome(outcome);
  return outcome;
}

// Runs an attempt and, while a failure records the next attempt, runs that one
// right away (SRS-210.1), at most MAX_ATTEMPTS_PER_JOB attempts in all. Stops
// on any other result. Returns the last attempt's outcome. A throw leaves the
// current attempt In progress for POST /api/summaries/process.
export async function runSummaryJob(
  supabase: SupabaseClient,
  attempt: InProgressAttempt,
): Promise<SummaryJobOutcome> {
  let outcome = await runAttempt(supabase, attempt);
  for (let runs = 1; runs < MAX_ATTEMPTS_PER_JOB; runs++) {
    if (outcome.kind !== 'failed' || typeof outcome.finish === 'string') {
      break;
    }
    outcome = await runAttempt(supabase, outcome.finish.nextAttempt);
  }
  return outcome;
}

function logJobError(documentId: number, error: unknown): void {
  console.error(`Summary job: document ${documentId} failed: ${errorMessage(error)}`);
}

// Runs the jobs one at a time, in order. One job's error is logged and the
// next one still runs.
async function runJobsInOrder(supabase: SupabaseClient, attempts: InProgressAttempt[]): Promise<void> {
  for (const attempt of attempts) {
    await runSummaryJob(supabase, attempt).catch((error: unknown) => logJobError(attempt.documentId, error));
  }
}

// Used by a retrieval run: recordAttempt inserts attempt 1 for each new
// document and queues the first MAX_SUMMARY_STARTS_PER_RUN of them. startJobs,
// called after the run, works through the queue in one promise that is not
// awaited. Attempts past the cap, or recorded while a setting is missing, stay
// In progress for POST /api/summaries/process.
export function createSummaryStarter(supabase: SupabaseClient, townId: number) {
  const missing = missingSummarySettings();
  const queued: InProgressAttempt[] = [];
  let recorded = 0;

  return {
    // Never throws. A failed insert is tried once more (#513). If that fails
    // too, it is logged and the document has no attempt until POST
    // /api/summaries/process picks up Pending documents with none.
    async recordAttempt(documentId: number): Promise<void> {
      let attempt: InProgressAttempt;
      try {
        attempt = await insertFirstAttempt(supabase, documentId).catch(() => insertFirstAttempt(supabase, documentId));
      } catch (error: unknown) {
        console.error(`Summary start: document ${documentId} has no summary attempt: ${errorMessage(error)}`);
        return;
      }

      recorded += 1;
      if (queued.length < MAX_SUMMARY_STARTS_PER_RUN) {
        queued.push(attempt);
      }
    },

    startJobs(): void {
      if (recorded === 0) {
        return;
      }

      if (missing.length > 0) {
        console.error(
          `Summary start: town ${townId} recorded ${recorded} attempts, started 0, missing ${missing.join(', ')}. They stay In progress for POST /api/summaries/process`,
        );
        return;
      }

      console.log(
        `Summary start: town ${townId} recorded ${recorded} attempts, starting ${queued.length}, left ${recorded - queued.length} for POST /api/summaries/process`,
      );

      const attempts = [...queued];
      void runJobsInOrder(supabase, attempts).catch((error: unknown) => {
        console.error(`Summary job: town ${townId} queued jobs stopped: ${errorMessage(error)}`);
      });
    },
  };
}
