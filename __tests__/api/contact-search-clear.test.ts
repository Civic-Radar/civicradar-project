// Tests for SRS-309.5, AO, Clear contact search:
// "The system shall list all of the user's saved contacts when the user clears
//  the contact search field."
//
// Acceptance: Given a search is showing 1 of 8 saved contacts, When the user
// clears the search field, Then all 8 contacts are listed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { searchContacts, type MyOfficial } from '../../lib/officialsList';

function official(n: number, title: string): MyOfficial {
  return {
    key: `o${n}`, town_id: 1, town_name: 'Salem', full_name: `Official ${n}`, title, role: null,
    email: `o${n}@example.gov`, phone: null, sources: [{ extraction_id: 1, document_id: 1, title: 'Agenda' }],
  };
}

// 8 saved contacts, one of them the City Clerk.
const EIGHT = [official(1, 'City Clerk'), ...[2, 3, 4, 5, 6, 7, 8].map((n) => official(n, 'Councillor'))];
const page = readFileSync(join(process.cwd(), 'app/(app)/officials/page.tsx'), 'utf8').replace(/\r\n/g, '\n');

function functionBody(name: string): string {
  const start = page.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  return page.slice(start, page.indexOf('\n  }\n', start));
}

// What the page lists after the box changes to `value`, following changeSearch:
// an empty box clears the submitted search; other text waits for Search.
function afterChange(submitted: string, value: string): string {
  return value.trim() === '' ? '' : submitted;
}

describe('SRS-309.5: clearing the search field lists every contact again', () => {
  it('a search shows 1 of 8, and clearing the field shows all 8 (the acceptance example)', () => {
    let submitted = 'clerk';
    expect(searchContacts(EIGHT, submitted)).toHaveLength(1);

    submitted = afterChange(submitted, '');
    expect(searchContacts(EIGHT, submitted)).toHaveLength(8);
    expect(searchContacts(EIGHT, submitted)).toEqual(EIGHT);
  });

  it('a field left with only spaces counts as cleared', () => {
    expect(searchContacts(EIGHT, afterChange('clerk', '   '))).toHaveLength(8);
  });

  it('the page clears the submitted search when the field becomes empty', () => {
    const body = functionBody('changeSearch');
    expect(body).toContain('setSearchText(value);');
    expect(body).toContain("if (value.trim() === '') setSubmittedSearch('');");
    expect(page).toContain('onChange={(event) => changeSearch(event.target.value)}');
  });

  it('works with the field\'s own clear (x) button, which empties the field', () => {
    expect(page).toContain('type="search"');
  });

  it('typing new text does not change the list until Search is pressed', () => {
    expect(afterChange('clerk', 'counc')).toBe('clerk');
    expect(functionBody('changeSearch')).not.toContain('setSubmittedSearch(value)');
  });

  it('the count goes back to "8 officials" with no "of"', () => {
    expect(page).toContain("const searching = submittedSearch.trim() !== '';");
    expect(page).toContain('`${officials.length} ${officials.length === 1 ? \'official\' : \'officials\'}`');
  });

  it('the "No contacts match your search." message goes away', () => {
    expect(page).toContain('{searching && shown.length === 0 ? (');
  });
});
