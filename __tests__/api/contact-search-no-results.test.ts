// Tests for SRS-309.2, AO, Contact search no results:
// "The system shall display "No contacts match your search." when a submitted
//  contact search matches zero contacts."
//
// Acceptance: Given no saved contact's name, title, or role contains
// "treasurer", When the user searches "treasurer", Then "No contacts match your
// search." is displayed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NO_CONTACTS_MATCH_MESSAGE, searchContacts, type MyOfficial } from '../../lib/officialsList';

function official(full_name: string, title: string | null, role: string | null): MyOfficial {
  return {
    key: full_name, town_id: 1, town_name: 'Salem', full_name, title, role,
    email: 'treasurer@example.gov', phone: null, sources: [{ extraction_id: 1, document_id: 1, title: 'Treasurer report' }],
  };
}

const CONTACTS = [official('Jane Doe', 'City Clerk', null), official('John Roe', 'Planner', 'Reviews site plans')];
const page = readFileSync(join(process.cwd(), 'app/(app)/officials/page.tsx'), 'utf8').replace(/\r\n/g, '\n');

// The markup shown when the search matches nobody.
function noResultsBlock(): string {
  const start = page.indexOf('{searching && shown.length === 0 ? (');
  expect(start).toBeGreaterThan(-1);
  return page.slice(start, page.indexOf(') : null}', start));
}

describe('SRS-309.2: "No contacts match your search." when a search matches nobody', () => {
  it('uses the exact SRS wording', () => {
    expect(NO_CONTACTS_MATCH_MESSAGE).toBe('No contacts match your search.');
  });

  it('searching "treasurer" matches nobody when no name, title, or role contains it (the acceptance example)', () => {
    // The email and the document title contain "treasurer", but they are not searched.
    expect(searchContacts(CONTACTS, 'treasurer')).toEqual([]);
  });

  it('the page shows the message when a submitted search matches nobody', () => {
    expect(noResultsBlock()).toContain('{NO_CONTACTS_MATCH_MESSAGE}');
  });

  it('screen readers announce the message', () => {
    expect(noResultsBlock()).toContain('role="status"');
  });

  it('is shown only for a submitted search, not before one', () => {
    // searching is true only once a non-empty search has been submitted.
    expect(page).toContain("const searching = submittedSearch.trim() !== '';");
    expect(noResultsBlock()).toContain('searching && shown.length === 0');
  });

  it('is not shown when the search matches someone', () => {
    expect(searchContacts(CONTACTS, 'clerk')).toHaveLength(1);
    expect(noResultsBlock()).toContain('shown.length === 0');
  });

  it('is not the message for a user with no officials at all', () => {
    // That case has its own message, and the search box is not shown.
    expect(page).toContain('No officials with contact details yet.');
    expect(page).toContain('{!error && officials.length === 0 ? (');
  });

  it('keeps the count above it, such as "0 of 2 officials"', () => {
    expect(page).toContain('`${shown.length} of ${officials.length}');
  });
});
