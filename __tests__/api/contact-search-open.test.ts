// Tests for SRS-309.4, AO, Open search result:
// "The system shall open the extraction that contains a contact when the user
//  selects that contact in the search results."
//
// Acceptance: Given a contact search result for Jane Doe from extraction E, When
// the user selects Jane Doe, Then extraction E opens.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildOfficialsList,
  contactExtractionHref,
  extractionHref,
  searchContacts,
  type ExtractionWithOfficials,
} from '../../lib/officialsList';

const page = readFileSync(join(process.cwd(), 'app/(app)/officials/page.tsx'), 'utf8').replace(/\r\n/g, '\n');

function extraction(id: number, completedAt: string, officials: ExtractionWithOfficials['officials']): ExtractionWithOfficials {
  return { extraction_id: id, completed_at: completedAt, document_id: 100 + id, source_document_title: `Document ${id}`, document: { town_id: 1 }, officials };
}

const JANE = { full_name: 'Jane Doe', title: 'City Clerk', role: null, email: 'jdoe@example.gov', phone: null };
const JOHN = { full_name: 'John Roe', title: 'Planner', role: null, email: 'jroe@example.gov', phone: null };

describe('SRS-309.4: selecting a contact in the results opens its extraction', () => {
  it('Jane Doe from extraction E opens extraction E (the acceptance example)', () => {
    const list = buildOfficialsList([extraction(42, '2026-10-20T12:00:00Z', [JANE]), extraction(43, '2026-10-21T12:00:00Z', [JOHN])]);
    const [jane] = searchContacts(list, 'jane');
    expect(contactExtractionHref(jane)).toBe('/extractions/42');
  });

  it('a contact found in several extractions opens the most recent one', () => {
    // Given newest first, to show the order the database returns does not matter.
    const list = buildOfficialsList([extraction(50, '2026-11-20T12:00:00Z', [JANE]), extraction(41, '2026-10-01T12:00:00Z', [JANE])]);
    expect(contactExtractionHref(searchContacts(list, 'clerk')[0])).toBe('/extractions/50');
  });

  it('each source document opens the extraction for that document', () => {
    const list = buildOfficialsList([extraction(41, '2026-10-01T12:00:00Z', [JANE]), extraction(50, '2026-11-20T12:00:00Z', [JANE])]);
    expect(searchContacts(list, 'jane')[0].sources.map(extractionHref)).toEqual(['/extractions/41', '/extractions/50']);
  });

  it('opens the same page as the Saved tab (SRS-304.1)', () => {
    expect(extractionHref({ extraction_id: 7 })).toBe('/extractions/7');
  });

  it('a contact with no source opens nothing instead of a broken page', () => {
    expect(contactExtractionHref({ sources: [] })).toBeNull();
  });

  it('in the results, the contact\'s name is a link to their extraction', () => {
    expect(page).toContain("key === 'full_name' && searching && contactExtractionHref(official)");
    expect(page).toMatch(/<Link href=\{contactExtractionHref\(official\)!\} data-testid="result-contact-link"/);
  });

  it('each source title in the results is a link to its extraction', () => {
    expect(page).toMatch(/<Link href=\{extractionHref\(source\)\} data-testid="result-extraction-link"[^>]*>\s*\{source\.title\}\s*<\/Link>/);
  });

  it('the name keeps its highlighted search words inside the link', () => {
    const link = page.slice(page.indexOf('data-testid="result-contact-link"'), page.indexOf('</Link>', page.indexOf('data-testid="result-contact-link"')));
    expect(link).toContain('<Highlighted text={value} terms={terms} />');
  });
});
