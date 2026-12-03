// Tests for SRS-309.3, AO, Search result source:
// "The system shall display the source document title with each contact search
//  result when contact search results are displayed."
//
// Acceptance: Given a contact search returns Jane Doe from document X, When the
// results are displayed, Then document X's title is shown with Jane Doe.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildOfficialsList, searchContacts, type ExtractionWithOfficials } from '../../lib/officialsList';

const page = readFileSync(join(process.cwd(), 'app/(app)/officials/page.tsx'), 'utf8').replace(/\r\n/g, '\n');

// The markup each search result uses for its source documents.
function sourceBlock(): string {
  const start = page.indexOf('data-testid="result-source"');
  expect(start).toBeGreaterThan(-1);
  return page.slice(page.lastIndexOf('{searching ? (', start), page.indexOf(') : null}', start));
}

function extraction(id: number, title: string, officials: ExtractionWithOfficials['officials']): ExtractionWithOfficials {
  return { extraction_id: id, completed_at: `2026-10-${10 + id}T12:00:00Z`, document_id: 100 + id, source_document_title: title, document: { town_id: 1 }, officials };
}

const JANE = { full_name: 'Jane Doe', title: 'City Clerk', role: null, email: 'jdoe@example.gov', phone: null };
const JOHN = { full_name: 'John Roe', title: 'Planner', role: null, email: 'jroe@example.gov', phone: null };

describe('SRS-309.3: each search result shows its source document title', () => {
  it('a search for Jane Doe returns her with document X\'s title (the acceptance example)', () => {
    const list = buildOfficialsList([extraction(1, 'Document X', [JANE]), extraction(2, 'Document Y', [JOHN])]);
    const [result] = searchContacts(list, 'jane');
    expect(result.full_name).toBe('Jane Doe');
    expect(result.sources.map((s) => s.title)).toEqual(['Document X']);
  });

  it('a contact found in several documents lists every title', () => {
    const list = buildOfficialsList([extraction(1, 'Document X', [JANE]), extraction(2, 'Document Z', [JANE])]);
    expect(searchContacts(list, 'clerk')[0].sources.map((s) => s.title)).toEqual(['Document X', 'Document Z']);
  });

  it('a result does not get the titles of another contact\'s documents', () => {
    const list = buildOfficialsList([extraction(1, 'Document X', [JANE]), extraction(2, 'Document Y', [JOHN])]);
    expect(searchContacts(list, 'jane')[0].sources.map((s) => s.title)).not.toContain('Document Y');
  });

  it('the page shows each source title with the result', () => {
    const block = sourceBlock();
    expect(block).toContain('official.sources.map((source) =>');
    expect(block).toContain('{source.title}');
  });

  it('labels them "Source document" or "Source documents"', () => {
    expect(sourceBlock()).toContain("Source {official.sources.length === 1 ? 'document' : 'documents'}");
  });

  it('is shown while search results are displayed', () => {
    expect(sourceBlock().startsWith('{searching ? (')).toBe(true);
  });

  it('each official keeps the "Found in" menu as well', () => {
    expect(page).toContain('<FoundInMenu');
  });
});
