// Tests for SRS-305.6, AO, Deletion failure message:
// "The system shall display "The extraction could not be deleted. Please try
//  again." when a deletion fails."
//
// Acceptance: Given the user confirms deletion, When the deletion fails, Then
// "The extraction could not be deleted. Please try again." is displayed and the
// extraction is still listed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETION_FAILURE_MESSAGE, DELETION_SUCCESS_MESSAGE } from '../../lib/extractions';

const page = readFileSync(join(process.cwd(), 'app/(app)/extractions/page.tsx'), 'utf8').replace(/\r\n/g, '\n');

// The body of a function declared at the top of the page component.
function functionBody(name: string): string {
  const start = page.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  return page.slice(start, page.indexOf('\n  }\n', start));
}

// The part of deleteExtraction that runs when the deletion fails.
function failureBranch(): string {
  const body = functionBody('deleteExtraction');
  const start = body.indexOf('if (!res?.ok)');
  expect(start).toBeGreaterThan(-1);
  return body.slice(start, body.indexOf('return;', start));
}

describe('SRS-305.6: the page shows the failure message and keeps the extraction', () => {
  it('uses the exact SRS wording', () => {
    expect(DELETION_FAILURE_MESSAGE).toBe('The extraction could not be deleted. Please try again.');
  });

  it('shows the SRS message for every failure, including a network failure', () => {
    // The request's .catch turns a network failure into res === null, which
    // takes the same branch.
    expect(functionBody('deleteExtraction')).toContain('.catch(() => null)');
    expect(failureBranch()).toContain('setError(DELETION_FAILURE_MESSAGE)');
    expect(failureBranch()).not.toContain('data.error');
  });

  it('keeps the extraction in the list when the deletion fails', () => {
    expect(failureBranch()).not.toContain('setExtractions');
    const body = functionBody('deleteExtraction');
    expect(body.indexOf('setExtractions(')).toBeGreaterThan(body.indexOf('if (!res?.ok)'));
  });

  it('does not say the extraction was deleted', () => {
    expect(failureBranch()).not.toContain(DELETION_SUCCESS_MESSAGE);
    expect(failureBranch()).not.toContain('DELETION_SUCCESS_MESSAGE');
  });

  it('shows the message where the page shows errors', () => {
    expect(page).toContain(`{error ? <p role="alert" className={alertClasses('error')}>{error}</p> : null}`);
  });

  it('a new attempt clears the old message', () => {
    expect(functionBody('deleteExtraction')).toContain("setError('')");
  });
});

// The server side: when the database cannot delete the row, the API answers
// with the same message, and the extraction is still there.
const ROW = { extraction_id: 5, user_id: 'user-a' };
let rows: number[] = [];
let deleteFails = true;

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-a' } }, error: null })) },
    from: () => {
      let op = 'select';
      const query: Record<string, unknown> = {
        select: () => query,
        delete: () => { op = 'delete'; return query; },
        eq: () => query,
        maybeSingle: async () => ({ data: rows.includes(ROW.extraction_id) ? ROW : null, error: null }),
        then: (resolve: (v: unknown) => unknown) => {
          if (op === 'delete' && deleteFails) return Promise.resolve({ data: null, error: { message: 'connection lost' } }).then(resolve);
          if (op === 'delete') rows = rows.filter((id) => id !== ROW.extraction_id);
          return Promise.resolve({ data: [], error: null }).then(resolve);
        },
      };
      return query;
    },
  })),
}));

import { DELETE } from '../../app/api/extractions/[id]/route';

const deleteRequest = () =>
  DELETE(new Request('http://localhost/api/extractions/5', { method: 'DELETE', headers: { authorization: 'Bearer t' } }), { params: { id: '5' } });

describe('SRS-305.6: the delete API when the deletion fails', () => {
  beforeEach(() => { rows = [ROW.extraction_id]; deleteFails = true; });

  it('answers with an error and the SRS message', async () => {
    const response = await deleteRequest();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: DELETION_FAILURE_MESSAGE });
  });

  it('does not send the raw database error to the browser', async () => {
    const response = await deleteRequest();
    expect(JSON.stringify(await response.json())).not.toContain('connection lost');
  });

  it('leaves the extraction in place', async () => {
    await deleteRequest();
    expect(rows).toEqual([ROW.extraction_id]);
  });

  it('deletes it when the user tries again and it works', async () => {
    await deleteRequest();
    deleteFails = false;
    const response = await deleteRequest();
    expect(response.status).toBe(200);
    expect(rows).toEqual([]);
  });
});
