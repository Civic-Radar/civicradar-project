import type { FailureReason } from './failureReasons';

// The fields the Anthropic SDK's errors carry: APIError has the HTTP status
// and the API's error type; a request timeout is APIConnectionTimeoutError.
// Read by field so this file never loads the SDK: the summary job imports it,
// and summarizeDocument stays the only place the SDK is used.
type ErrorFields = { status?: unknown; type?: unknown; message?: unknown; name?: unknown; constructor?: { name?: unknown } };

// The failure reason for an error summarizeDocument threw (SRS-210.4,
// SRS-210.5). The API reports an empty credit balance as billing_error; older
// responses sent it as a 400 whose message says the credit balance is too low.
export function summaryErrorReason(error: unknown): FailureReason {
  if (!error || typeof error !== 'object') {
    return 'AI service error';
  }
  const { status, type, message } = error as ErrorFields;
  const className = (error as ErrorFields).constructor?.name;

  if (className === 'APIConnectionTimeoutError') {
    return 'Timed out';
  }
  if (type === 'billing_error' || (status === 400 && typeof message === 'string' && /credit balance/i.test(message))) {
    return 'Out of AI credits';
  }
  if (status === 429 || type === 'rate_limit_error') {
    return 'AI rate limit';
  }
  return 'AI service error';
}
