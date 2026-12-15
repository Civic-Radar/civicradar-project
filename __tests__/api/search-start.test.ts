// Team add-on, YA: the search page before a search. Recent searches (this
// browser, one list per user), suggested searches from followed topics, and
// cards to browse meetings, documents and officials.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SUGGESTIONS,
  addRecentSearch,
  countLabel,
  parseRecentSearches,
  recentSearchesKey,
  suggestedSearches,
} from '../../lib/searchStart';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => React.createElement('a', { href, ...rest }, children),
}));
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};
import SearchStart from '../../app/(app)/search/SearchStart';
import SearchPage from '../../app/(app)/search/page';

beforeEach(() => vi.stubGlobal('React', React));

const noop = () => {};
const render = (props: Partial<React.ComponentProps<typeof SearchStart>> = {}) =>
  renderToStaticMarkup(
    React.createElement(SearchStart, {
      recent: [],
      suggestions: suggestedSearches([]),
      fromTopics: false,
      counts: { meetings: null, documents: null, officials: null },
      onPick: noop,
      onClearRecent: noop,
      ...props,
    }),
  );

describe('recent searches', () => {
  it('keeps one list per user', () => {
    expect(recentSearchesKey('u1')).not.toBe(recentSearchesKey('u2'));
  });

  it('puts the newest first, drops an older copy in any letter case, and keeps five', () => {
    let list: string[] = [];
    for (const q of ['parking', 'zoning', 'budget', 'bike lanes', 'trees', 'Parking ']) list = addRecentSearch(list, q);
    expect(list).toEqual(['Parking', 'trees', 'bike lanes', 'budget', 'zoning']);
    expect(addRecentSearch(list, '   ')).toBe(list);
    expect(addRecentSearch([], '  school   budget ')).toEqual(['school budget']);
  });

  it('reads only a saved list of words', () => {
    expect(parseRecentSearches(null)).toEqual([]);
    expect(parseRecentSearches('not json')).toEqual([]);
    expect(parseRecentSearches('{"a":1}')).toEqual([]);
    expect(parseRecentSearches('["parking", 3, "", "zoning"]')).toEqual(['parking', 'zoning']);
    expect(parseRecentSearches(JSON.stringify(['a', 'b', 'c', 'd', 'e', 'f']))).toHaveLength(5);
  });
});

describe('suggested searches', () => {
  it('starts with followed topics, then common searches, no repeats, at most six', () => {
    expect(suggestedSearches(['Housing', 'Parking'])).toEqual(['Housing', 'Parking', 'school budget', 'zoning', 'bike lanes', 'affordable housing']);
    expect(suggestedSearches([])).toEqual(DEFAULT_SUGGESTIONS);
    expect(suggestedSearches(['Housing'], ['School Budget'])).toEqual(['Housing', 'parking', 'zoning', 'bike lanes', 'affordable housing', 'public hearing']);
  });

  it('counts read naturally', () => {
    expect(countLabel(1, 'meeting', 'meetings')).toBe('1 meeting');
    expect(countLabel(1204, 'document', 'documents')).toBe('1,204 documents');
    expect(countLabel(null, 'official', 'officials')).toBeNull();
  });
});

describe('the panel before a search', () => {
  it('shows suggestions and the three browse cards, and no recent list when there is none', () => {
    const html = render();
    expect(html).toContain('Try searching for');
    expect(html).toContain('A few things residents often look up.');
    expect(html).toContain('school budget');
    expect(html).toContain('href="/meetings"');
    expect(html).toContain('href="/documents"');
    expect(html).toContain('href="/directory"');
    expect(html).not.toContain('Recent searches');
  });

  it('shows recent searches with Clear, topic wording, and counts once loaded', () => {
    const html = render({
      recent: ['parking downtown'],
      suggestions: suggestedSearches(['Housing']),
      fromTopics: true,
      counts: { meetings: 24, documents: 1, officials: 31 },
    });
    expect(html).toContain('Recent searches');
    expect(html).toContain('>Clear</button>');
    expect(html).toContain('parking downtown');
    expect(html).toContain('Starting with the topics you follow.');
    expect(html).toContain('24 meetings');
    expect(html).toContain('1 document<');
    expect(html).toContain('31 officials');
  });

  it('is on the search page when it opens', () => {
    const html = renderToStaticMarkup(React.createElement(SearchPage));
    expect(html).toContain('data-testid="search-start"');
  });
});

describe('the search page', () => {
  const page = readFileSync('app/(app)/search/page.tsx', 'utf8');

  it('remembers searches the resident meant, not half-typed live ones', () => {
    expect(page).toMatch(/runSearch\(query\);\s*if \(query\.trim\(\)\) remember\(query\);/);
    expect(page).toContain("closest('a')) remember(outcome.query)");
    expect(page).not.toMatch(/setOutcome\(\{ status: 'done'[^\n]*\n[^\n]*\bremember\(/);
  });
});
