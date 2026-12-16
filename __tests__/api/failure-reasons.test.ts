import { describe, expect, it } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import {
  FAILURE_REASONS,
  REASON_NOT_RECORDED,
  answerFailureReason,
  isFailureReason,
  readFailureReason,
} from '../../lib/summaries/failureReasons';
import { summaryErrorReason } from '../../lib/summaries/summaryErrorReason';
import { failureReasonText } from '../../app/(app)/admin/summaries/queueFilter';

// SRS-210.4 and SRS-210.5: every way a summary attempt can fail maps to one of
// the 12 reasons. Errors are built with the real SDK classes, so the fields
// summaryErrorReason reads are the ones the SDK sets.
function apiError(status: number, type: string, message: string) {
  return Anthropic.APIError.generate(status, { type: 'error', error: { type, message } }, undefined, new Headers());
}

describe('failure reasons (SRS-210.4)', () => {
  it('has the 12 reasons the SRS lists, in its order', () => {
    expect(FAILURE_REASONS).toEqual([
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
    ]);
    expect(isFailureReason('File too large')).toBe(true);
    expect(isFailureReason(REASON_NOT_RECORDED)).toBe(false);
    expect(isFailureReason(null)).toBe(false);
  });

  it('maps each stored-file problem to its reason', () => {
    expect(readFailureReason('too_large')).toBe('File too large');
    expect(readFailureReason('missing')).toBe('File missing');
    expect(readFailureReason('not_pdf')).toBe('Not a PDF');
    expect(readFailureReason('unreadable')).toBe('File unreadable');
    expect(readFailureReason('error')).toBe('File unreadable');
  });

  it('maps each unusable answer to its reason', () => {
    expect(answerFailureReason('over_word_limit')).toBe('Summary too long');
    expect(answerFailureReason('cut_off')).toBe('Summary cut off');
    expect(answerFailureReason('refused')).toBe('Summary refused');
    expect(answerFailureReason('no_text')).toBe('Empty summary');
  });
});

describe('summaryErrorReason (SRS-210.4, SRS-210.5)', () => {
  it('records Out of AI credits for a billing error', () => {
    expect(summaryErrorReason(apiError(400, 'billing_error', 'Your credit balance is too low.'))).toBe('Out of AI credits');
  });

  it('records Out of AI credits for a 400 whose message says the credit balance is too low', () => {
    const error = apiError(
      400,
      'invalid_request_error',
      'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.',
    );
    expect(summaryErrorReason(error)).toBe('Out of AI credits');
  });

  it('records AI rate limit, not Out of AI credits, for a rate limit error', () => {
    expect(summaryErrorReason(apiError(429, 'rate_limit_error', 'Number of request tokens has exceeded your rate limit.'))).toBe('AI rate limit');
  });

  it('records Timed out for a request that timed out', () => {
    expect(summaryErrorReason(new Anthropic.APIConnectionTimeoutError())).toBe('Timed out');
  });

  it('records AI service error for anything else', () => {
    expect(summaryErrorReason(apiError(529, 'overloaded_error', 'Overloaded'))).toBe('AI service error');
    expect(summaryErrorReason(apiError(400, 'invalid_request_error', 'A maximum of 600 PDF pages may be provided.'))).toBe('AI service error');
    expect(summaryErrorReason(new Error('Summary is not configured: SUMMARY_API_KEY is not set'))).toBe('AI service error');
    expect(summaryErrorReason('not an error')).toBe('AI service error');
  });
});

describe('failureReasonText (SRS-217.5, SRS-217.6)', () => {
  it("shows the last attempt's reason", () => {
    expect(failureReasonText(41, { '41': 'File too large' })).toBe('File too large');
  });

  it('shows Reason not recorded when the last attempt has none', () => {
    expect(failureReasonText(41, { '41': null })).toBe('Reason not recorded');
  });

  it('shows nothing while reasons are not loaded', () => {
    expect(failureReasonText(41, null)).toBeNull();
  });
});
