// Tests for SRS-305.5, AO, Deletion success message:
// "The system shall display "Extraction deleted." when a deletion succeeds."
//
// Acceptance: Given the user confirms deletion, When the deletion succeeds,
// Then "Extraction deleted." is displayed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DELETION_SUCCESS_MESSAGE } from '../../lib/extractions';

const page = readFileSync(join(process.cwd(), 'app/(app)/extractions/page.tsx'), 'utf8').replace(/\r\n/g, '\n');

// The body of a function declared at the top of the page component.
function functionBody(name: string): string {
  const start = page.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  return page.slice(start, page.indexOf('\n  }\n', start));
}

describe('SRS-305.5: "Extraction deleted." is displayed when a deletion succeeds', () => {
  it('uses the exact SRS wording', () => {
    expect(DELETION_SUCCESS_MESSAGE).toBe('Extraction deleted.');
  });

  it('sets the message after the server confirms the deletion', () => {
    const body = functionBody('deleteExtraction');
    const success = body.indexOf('setDeletedMessage(DELETION_SUCCESS_MESSAGE)');
    expect(success).toBeGreaterThan(body.indexOf("method: 'DELETE'"));
    expect(success).toBeGreaterThan(body.indexOf('if (!res?.ok)'));
  });

  it('does not show the message when the deletion fails', () => {
    const body = functionBody('deleteExtraction');
    const failure = body.slice(body.indexOf('if (!res?.ok)'), body.indexOf('return;', body.indexOf('if (!res?.ok)')));
    expect(failure).toContain('setError(');
    expect(failure).not.toContain('DELETION_SUCCESS_MESSAGE');
  });

  it('shows the message on the page, where screen readers announce it', () => {
    expect(page).toMatch(/<p role="status" data-testid="deletion-success"[^>]*>\{deletedMessage\}<\/p>/);
    expect(page).toContain("alertClasses('success')}>{deletedMessage}");
  });

  it('clears an old message when another deletion starts', () => {
    expect(functionBody('confirmDeletion')).toContain("setDeletedMessage('')");
    expect(functionBody('deleteExtraction')).toContain("setDeletedMessage('')");
    expect(page).toContain('onClick={() => confirmDeletion(e.extraction_id)}');
  });

  it('cancelling the confirmation does not show the message', () => {
    expect(functionBody('cancelDeletion')).not.toContain('setDeletedMessage');
  });
});
