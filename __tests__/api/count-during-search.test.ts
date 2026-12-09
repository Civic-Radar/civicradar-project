import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentScope } from '../../app/(app)/documents/ScopeControl';
import type { DocumentListEntry, DocumentsState } from '../../app/(app)/documents/useDocuments';
import type { TitleSearch as TitleSearchHook, TitleSearchState } from '../../app/(app)/documents/useTitleSearch';

// SRS-219.2, MS, Count during search: while a title search is active, the count
// reads "Showing M of N documents", where N is the count for the current scope.

const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentsState }));
vi.mock('../../app/(app)/documents/useDocuments', () => ({ useDocuments: () => hook.state }));

const search = vi.hoisted(() => ({ state: null as null | TitleSearchHook }));
vi.mock('../../app/(app)/documents/useTitleSearch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/(app)/documents/useTitleSearch')>();
  return { ...actual, useTitleSearch: () => search.state };
});

const scopeHook = vi.hoisted(() => ({ scope: 'followed' as DocumentScope }));
vi.mock('../../app/(app)/documents/useDocumentScope', () => ({
  useDocumentScope: () => ({ scope: scopeHook.scope, setScope: () => {} }),
}));

import DocumentsPage from '../../app/(app)/documents/page';
import { documentCountText } from '../../app/(app)/documents/documentCount';
import { NO_RESULTS_MESSAGE } from '../../app/(app)/documents/documentsMessages';
import { INITIAL_TITLE_SEARCH, titleSearchReducer } from '../../app/(app)/documents/useTitleSearch';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

// count documents; the first `matching` have "Planning" in the title.
function documents(count: number, matching: number): DocumentListEntry[] {
  return Array.from({ length: count }, (_, index) => {
    const id = index + 1;
    return {
      document_id: id, title: id <= matching ? `Planning Board ${id}` : `City Council ${id}`, town_id: 1, meeting_id: 100 + id,
      retrieved_at: '2026-09-01T12:00:00+00:00', summary_status: 'Complete', document_type: 'Agenda',
      town_name: 'Salem', meeting_start_at: '2026-09-01T23:00:00+00:00', meeting_time_zone: 'America/New_York', body_name: null,
    };
  });
}

function steps(...actions: Parameters<typeof titleSearchReducer>[1][]): TitleSearchState {
  return actions.reduce(titleSearchReducer, INITIAL_TITLE_SEARCH);
}

const searchingPlanning = () => steps({ type: 'typed', value: 'planning' }, { type: 'submitted' });

function render(docs: DocumentListEntry[], searchState: TitleSearchState, scope: DocumentScope = 'followed'): string {
  vi.stubGlobal('React', React);
  hook.state = { status: 'loaded', documents: docs, followsTowns: true };
  search.state = { ...searchState, type: vi.fn(), submit: vi.fn(), clear: vi.fn() };
  scopeHook.scope = scope;
  return renderToStaticMarkup(React.createElement(DocumentsPage));
}

// The count line, the first paragraph beside the Newest first label.
function countLine(markup: string): string | undefined {
  return markup.match(/<div class="mt-6 flex[^"]*"><p>([^<]*)<\/p>/)?.[1];
}

const listEntries = (markup: string) => Array.from(markup.matchAll(/<li\b/g)).length;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('documentCountText (SRS-219.2)', () => {
  it('reads "Showing 4 of 30 documents" for the SRS example', () => {
    expect(documentCountText(4, 30, true)).toBe('Showing 4 of 30 documents');
  });

  it('counts zero matches and a scope of one document', () => {
    expect(documentCountText(0, 30, true)).toBe('Showing 0 of 30 documents');
    expect(documentCountText(1, 1, true)).toBe('Showing 1 of 1 document');
  });

  it('keeps "N documents" when no search is active (SRS-219.1)', () => {
    expect(documentCountText(30, 30, false)).toBe('30 documents');
    expect(documentCountText(1, 1, false)).toBe('1 document');
  });
});

describe('Documents page: count during search (SRS-219.2)', () => {
  it('shows "Showing 4 of 30 documents" when a search matches 4 of the 30 in scope, as in the SRS example', () => {
    const markup = render(documents(30, 4), searchingPlanning());

    expect(countLine(markup)).toBe('Showing 4 of 30 documents');
    expect(listEntries(markup)).toBe(4);
  });

  it('shows "30 documents" before a search is submitted', () => {
    expect(countLine(render(documents(30, 4), INITIAL_TITLE_SEARCH))).toBe('30 documents');
    expect(countLine(render(documents(30, 4), steps({ type: 'typed', value: 'planning' })))).toBe('30 documents');
  });

  it('goes back to "30 documents" when the search is cleared (SRS-216.4)', () => {
    const cleared = titleSearchReducer(searchingPlanning(), { type: 'cleared' });

    expect(countLine(render(documents(30, 4), cleared))).toBe('30 documents');
  });

  it('counts the All towns scope as N when it is selected', () => {
    const markup = render(documents(50, 4), searchingPlanning(), 'all');

    expect(countLine(markup)).toBe('Showing 4 of 50 documents');
  });

  it('shows "Showing 0 of 30 documents" with the no-results message when nothing matches', () => {
    const markup = render(documents(30, 0), searchingPlanning());

    expect(countLine(markup)).toBe('Showing 0 of 30 documents');
    expect(markup).toContain(NO_RESULTS_MESSAGE);
  });

});
