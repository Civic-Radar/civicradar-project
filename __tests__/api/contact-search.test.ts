// Tests for SRS-309.1, AO, Contact search:
// "The system shall list the user's saved contacts whose name, title, or role
//  contains the query text, ignoring letter case, when the user submits a
//  contact search."
//
// Acceptance: Given saved contacts "Jane Doe, City Clerk" and "John Roe,
// Planner", When the user searches "clerk", Then only Jane Doe is listed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { searchContacts, type MyOfficial } from '../../lib/officialsList';

function official(full_name: string, title: string | null, role: string | null, extra: Partial<MyOfficial> = {}): MyOfficial {
  return {
    key: full_name, town_id: 1, town_name: 'Salem', full_name, title, role,
    email: `${full_name.split(' ')[0].toLowerCase()}@example.gov`, phone: null,
    sources: [{ extraction_id: 1, document_id: 1, title: 'Salem City Council Agenda' }], ...extra,
  };
}

const JANE = official('Jane Doe', 'City Clerk', 'Keeps the official records');
const JOHN = official('John Roe', 'Planner', 'Reviews site plans');
const MARY = official('Mary Major', 'Councillor', 'Ward 2 representative');
const CONTACTS = [JANE, JOHN, MARY];
const names = (list: MyOfficial[]) => list.map((o) => o.full_name);

describe('SRS-309.1: contact search by name, title, or role', () => {
  it('searching "clerk" lists only Jane Doe, the City Clerk (the acceptance example)', () => {
    expect(names(searchContacts([JANE, JOHN], 'clerk'))).toEqual(['Jane Doe']);
  });

  it('matches the name', () => {
    expect(names(searchContacts(CONTACTS, 'Roe'))).toEqual(['John Roe']);
  });

  it('matches the title', () => {
    expect(names(searchContacts(CONTACTS, 'Councillor'))).toEqual(['Mary Major']);
  });

  it('matches the role', () => {
    expect(names(searchContacts(CONTACTS, 'site plans'))).toEqual(['John Roe']);
  });

  it('matches part of a word', () => {
    expect(names(searchContacts(CONTACTS, 'plan'))).toEqual(['John Roe']);
  });

  it.each(['CLERK', 'Clerk', 'cLeRk'])('ignores letter case (%s)', (query) => {
    expect(names(searchContacts(CONTACTS, query))).toEqual(['Jane Doe']);
  });

  it('ignores spaces around the search text', () => {
    expect(names(searchContacts(CONTACTS, '  clerk  '))).toEqual(['Jane Doe']);
  });

  it('lists every contact that matches, in the same order', () => {
    expect(names(searchContacts(CONTACTS, 'r'))).toEqual(['Jane Doe', 'John Roe', 'Mary Major']);
    expect(names(searchContacts(CONTACTS, 'ma'))).toEqual(['Mary Major']);
  });

  it('does not search the email, phone, town, or documents', () => {
    const withDetails = official('Pat Lee', 'Treasurer', null, { email: 'clerk-office@example.gov', phone: '978-555-0100', town_name: 'Clerkville' });
    expect(searchContacts([withDetails], 'clerk')).toEqual([]);
    expect(searchContacts([withDetails], '555')).toEqual([]);
    expect(searchContacts([JANE], 'Agenda')).toEqual([]);
  });

  it('skips a missing title or role without failing', () => {
    expect(names(searchContacts([official('Sam Poe', null, null)], 'sam'))).toEqual(['Sam Poe']);
    expect(searchContacts([official('Sam Poe', null, null)], 'clerk')).toEqual([]);
  });

  it('an empty search lists every contact', () => {
    expect(searchContacts(CONTACTS, '')).toEqual(CONTACTS);
    expect(searchContacts(CONTACTS, '   ')).toEqual(CONTACTS);
  });

  // The site search's rules (searchTerms, SRS-506), reused here.
  it('matches several words in any order, across name, title, and role', () => {
    expect(names(searchContacts(CONTACTS, 'city clerk'))).toEqual(['Jane Doe']);
    expect(names(searchContacts(CONTACTS, 'clerk city'))).toEqual(['Jane Doe']);
    expect(names(searchContacts(CONTACTS, 'jane records'))).toEqual(['Jane Doe']);
  });

  it('every word must match', () => {
    expect(searchContacts(CONTACTS, 'clerk planner')).toEqual([]);
  });

  it('ignores common words such as "the" and "of"', () => {
    expect(names(searchContacts(CONTACTS, 'the clerk of the city'))).toEqual(['Jane Doe']);
  });

  it('"Mayor\'s" finds the Mayor, with a straight or curly apostrophe', () => {
    const mayor = official('Dominick Pangallo', 'Mayor', null);
    expect(names(searchContacts([mayor, JOHN], "mayor's"))).toEqual(['Dominick Pangallo']);
    expect(names(searchContacts([mayor, JOHN], 'Mayor’s'))).toEqual(['Dominick Pangallo']);
  });

  it('ignores punctuation in the search', () => {
    expect(names(searchContacts(CONTACTS, 'clerk!'))).toEqual(['Jane Doe']);
  });

  it('does not change the list it was given', () => {
    const list = [...CONTACTS];
    searchContacts(list, 'clerk');
    expect(list).toEqual(CONTACTS);
  });
});

describe('SRS-309.1: the Officials tab search box', () => {
  const page = readFileSync(join(process.cwd(), 'app/(app)/officials/page.tsx'), 'utf8').replace(/\r\n/g, '\n');

  it('has a labelled search box and a Search button in a form', () => {
    expect(page).toContain('<form role="search" onSubmit={submitSearch}');
    expect(page).toContain('htmlFor="contact-search"');
    expect(page).toContain('id="contact-search"');
    expect(page).toMatch(/<button type="submit" data-testid="contact-search-submit"[^>]*>\s*Search\s*<\/button>/);
  });

  it('filters only when the search is submitted, not on every key', () => {
    expect(page).toContain('onChange={(event) => changeSearch(event.target.value)}');
    // Typing only changes the box; only an empty box changes the list (SRS-309.5).
    expect(page).toMatch(/function changeSearch\(value: string\) \{\s*setSearchText\(value\);\s*if \(value\.trim\(\) === ''\) setSubmittedSearch\(''\);\s*\}/);
    expect(page).toContain('setSubmittedSearch(searchText)');
    expect(page).toContain('const shown = searchContacts(officials, submittedSearch);');
  });

  it('submitting does not reload the page', () => {
    expect(page).toContain('event.preventDefault();');
  });

  it('lists only the matching officials, still split by town', () => {
    expect(page).toContain('groupByTown(shown)');
    expect(page).not.toContain('groupByTown(officials)');
  });

  it('shows how many officials match', () => {
    expect(page).toContain('`${shown.length} of ${officials.length}');
  });

  it('highlights the searched words in the name, title, and role, like the Search page', () => {
    expect(page).toContain("import { matchRanges, searchTerms } from '../../../lib/search';");
    expect(page).toContain("const SEARCHED_FIELDS = new Set(['full_name', 'title', 'role']);");
    expect(page).toContain('<Highlighted text={value} terms={terms} />');
    expect(page).toContain('<mark key={index}');
  });
});
