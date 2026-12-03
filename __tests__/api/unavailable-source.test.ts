// Tests for SRS-303.3, AO, Unavailable source message:
// "The system shall display "The source document is no longer available." when
//  the user selects the source link and the source document cannot be found."
//
// Acceptance: Given document X has been removed from Civic Radar, When the user
// selects the source link on its extraction result, Then "The source document is
// no longer available." is displayed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SOURCE_UNAVAILABLE_MESSAGE, sourceDocumentHref } from '../../lib/extractions';

const page = readFileSync(join(process.cwd(), 'app/(app)/extractions/[id]/page.tsx'), 'utf8').replace(/\r\n/g, '\n');

// The markup between the "Document" heading and the status.
function documentSection(): string {
  const start = page.indexOf('{sourceHref ? (');
  expect(start).toBeGreaterThan(-1);
  return page.slice(start, page.indexOf('SRS-306.1: the current status', start));
}

describe('SRS-303.3: a removed source document says it is no longer available', () => {
  it('uses the exact SRS wording', () => {
    expect(SOURCE_UNAVAILABLE_MESSAGE).toBe('The source document is no longer available.');
  });

  it('a removed document (document_id is null) has no page to open', () => {
    // documents removed from Civic Radar set extractions.document_id to null
    // (on delete set null in supabase/schema.sql).
    expect(sourceDocumentHref({ document_id: null })).toBeNull();
  });

  it('an existing document still opens its page (SRS-303.2)', () => {
    expect(sourceDocumentHref({ document_id: 25 })).toBe('/documents/25');
    expect(documentSection()).toMatch(/<Link href=\{sourceHref\} data-testid="source-document-link"/);
  });

  it('the removed document\'s title is still a link the user can select', () => {
    const removed = documentSection().slice(documentSection().indexOf(') : ('));
    expect(removed).toMatch(/<button\s+type="button"\s+data-testid="source-document-link"/);
    expect(removed).toContain('onClick={() => setSourceUnavailable(true)}');
    expect(removed).toContain('{extraction.source_document_title}');
  });

  it('selecting it shows the message', () => {
    const section = documentSection();
    expect(section).toContain('{!sourceHref && sourceUnavailable ? (');
    expect(section).toContain('{SOURCE_UNAVAILABLE_MESSAGE}');
  });

  it('the message is not shown before the link is selected', () => {
    expect(page).toContain('const [sourceUnavailable, setSourceUnavailable] = useState(false);');
  });

  it('screen readers announce the message', () => {
    const section = documentSection();
    const message = section.slice(section.indexOf('data-testid="source-unavailable"') - 40);
    expect(message).toContain('role="status"');
  });

  it('the removed document\'s schema rule is still in place', () => {
    const schema = readFileSync(join(process.cwd(), 'supabase/schema.sql'), 'utf8');
    expect(schema).toMatch(/document_id BIGINT references documents \(document_id\) on delete set null/);
  });
});
