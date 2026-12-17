// The reasons a summary attempt can fail (SRS-210.4), stored as written in
// summary_attempts.failure_reason and shown on the summarization progress
// page (SRS-217.5). The column check in supabase/summary_failure_reason.sql
// allows exactly these.
export const FAILURE_REASONS = [
  'File too large',
  'File missing',
  'Not a PDF',
  'File unreadable',
  'Out of AI credits',
  'AI rate limit',
  'AI service error',
  'Summary too long',
  'Summary cut off',
  'Summary refused',
  'Empty summary',
  'Timed out',
] as const;

export type FailureReason = (typeof FAILURE_REASONS)[number];

// Shown for a Failed document whose last attempt has no reason, such as one
// closed before reasons were recorded (SRS-217.6).
export const REASON_NOT_RECORDED = 'Reason not recorded';

export function isFailureReason(value: unknown): value is FailureReason {
  return typeof value === 'string' && (FAILURE_REASONS as readonly string[]).includes(value);
}

// The reason for a stored file the summarizer could not be given.
export function readFailureReason(reason: 'missing' | 'not_pdf' | 'too_large' | 'unreadable' | 'error'): FailureReason {
  switch (reason) {
    case 'missing':
      return 'File missing';
    case 'not_pdf':
      return 'Not a PDF';
    case 'too_large':
      return 'File too large';
    default:
      return 'File unreadable';
  }
}

// The reason for an answer from the AI service that cannot be stored.
export function answerFailureReason(reason: 'over_word_limit' | 'cut_off' | 'refused' | 'no_text'): FailureReason {
  switch (reason) {
    case 'over_word_limit':
      return 'Summary too long';
    case 'cut_off':
      return 'Summary cut off';
    case 'refused':
      return 'Summary refused';
    default:
      return 'Empty summary';
  }
}
