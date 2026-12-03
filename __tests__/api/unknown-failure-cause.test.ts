// Tests for SRS-307.3, AO, Unknown failure cause:
// "The system shall display "Something went wrong. Please try again." when a
//  failed extraction's cause is not one of the known causes in SRS-307.2."
//
// Acceptance: Given an extraction failed for a cause not listed in SRS-307.2,
// When the failure message is displayed, Then "Something went wrong. Please try
// again." is displayed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FAILURE_CAUSE_MESSAGES, UNKNOWN_FAILURE_MESSAGE, failedExtractionMessage } from '../../lib/extractions';

const OWNER = { id: 'user-a', email: 'a@example.com' };
type Row = Record<string, unknown>;
let rows: Row[] = [];

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: OWNER }, error: null })) },
    from: vi.fn(() => {
      const filters: [string, unknown][] = [];
      const matching = () => rows.filter((r) => filters.every(([c, v]) => r[c] === v));
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn((c: string, v: unknown) => { filters.push([c, v]); return query; }),
        order: vi.fn(async () => ({ data: [], error: null })),
        maybeSingle: vi.fn(async () => ({ data: matching()[0] ?? null, error: null })),
      };
      return query;
    }),
  })),
}));

import { GET } from '../../app/api/extractions/[id]/route';

async function open(status: string, failureCause: string | null) {
  rows = [{
    extraction_id: 26, user_id: OWNER.id, document_id: 25, source_document_title: 'Salem City Council Regular Meeting September 10, 2026',
    status, failure_cause: failureCause, requested_at: '2026-10-22T05:42:36Z', completed_at: '2026-10-22T05:42:37Z',
  }];
  const response = await GET(new Request('http://localhost/api/extractions/26', { headers: { authorization: 'Bearer t' } }), { params: { id: '26' } });
  return (await response.json()).extraction;
}

beforeEach(() => { rows = []; });

describe('SRS-307.3: a failure with an unknown cause says "Something went wrong. Please try again."', () => {
  it('uses the exact SRS wording', () => {
    expect(UNKNOWN_FAILURE_MESSAGE).toBe('Something went wrong. Please try again.');
  });

  it('shows the message for a failure with cause Other (for example a stopped server, bug #517)', async () => {
    expect((await open('Failed', 'Other')).failure_message).toBe(UNKNOWN_FAILURE_MESSAGE);
  });

  it('shows the message when no cause was recorded', async () => {
    expect((await open('Failed', null)).failure_message).toBe(UNKNOWN_FAILURE_MESSAGE);
  });

  it('shows the message for a cause the app does not know', () => {
    expect(failedExtractionMessage('Timed out')).toBe(UNKNOWN_FAILURE_MESSAGE);
  });

  it.each(Object.entries(FAILURE_CAUSE_MESSAGES))('a known cause (%s) keeps its own message instead', async (cause, message) => {
    const extraction = await open('Failed', cause);
    expect(extraction.failure_message).toBe(message);
    expect(extraction.failure_message).not.toBe(UNKNOWN_FAILURE_MESSAGE);
  });

  it.each(['Queued', 'Processing', 'Completed'])('an extraction that is %s shows no failure message', async (status) => {
    expect((await open(status, null)).failure_message).toBeNull();
  });

  it('the extraction page shows the message under "Extraction was not completed."', () => {
    const page = readFileSync(join(process.cwd(), 'app/(app)/extractions/[id]/page.tsx'), 'utf8');
    const failed = page.slice(page.indexOf("extraction?.status === 'Failed' ?"), page.indexOf('SRS-307.5: a Failed extraction can be retried'));
    expect(failed).toContain('Extraction was not completed.');
    expect(failed).toContain('{extraction.failure_message}');
  });
});
