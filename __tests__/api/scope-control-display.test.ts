import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentListEntry, DocumentsState } from '../../app/(app)/documents/useDocuments';

// SRS-213.1, MS, Scope control display: a signed-in user who opens the Documents
// page sees a scope control with the options "Towns I follow" and "All towns",
// even when they follow zero towns.

const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentsState }));
vi.mock('../../app/(app)/documents/useDocuments', () => ({ useDocuments: () => hook.state }));

import DocumentsPage from '../../app/(app)/documents/page';
import ScopeControl, { SCOPE_CONTROL_LABEL, SCOPE_OPTIONS } from '../../app/(app)/documents/ScopeControl';
import { SETUP_MESSAGE } from '../../app/(app)/documents/documentsMessages';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

function entry(id: number): DocumentListEntry {
  return {
    document_id: id, title: `Document ${id}`, town_id: 1, meeting_id: 100 + id, retrieved_at: '2026-09-01T12:00:00+00:00',
    summary_status: 'Complete', document_type: 'Agenda', town_name: 'Salem', meeting_start_at: '2026-09-01T23:00:00+00:00',
    meeting_time_zone: 'America/New_York', body_name: null,
  };
}

function render(state: DocumentsState): string {
  vi.stubGlobal('React', React);
  hook.state = state;
  return renderToStaticMarkup(React.createElement(DocumentsPage));
}

const textOf = (markup: string) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

// Each radio of the scope control with its label text and whether it is checked.
function scopeOptions(markup: string) {
  return Array.from(
    markup.matchAll(/<input\b([^>]*name="document-scope"[^>]*)\/?>\s*<span[^>]*>([^<]*)<\/span>/g),
    ([, attributes, label]) => ({
      value: attributes.match(/value="([^"]*)"/)?.[1],
      label,
      checked: /\bchecked=""/.test(attributes),
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Scope control: options (SRS-213.1)', () => {
  it('has exactly the two SRS options, in order', () => {
    expect(SCOPE_OPTIONS.map((option) => option.label)).toEqual(['Towns I follow', 'All towns']);
  });

  it('is a group of radio buttons named by a legend', () => {
    vi.stubGlobal('React', React);
    const markup = renderToStaticMarkup(React.createElement(ScopeControl, { scope: 'followed', onScopeChange: () => {} }));

    expect(markup).toMatch(new RegExp(`<fieldset\\b[^>]*><legend class="sr-only">${SCOPE_CONTROL_LABEL}</legend>`));
    expect(Array.from(markup.matchAll(/type="radio"/g))).toHaveLength(2);
  });

  it('marks the given scope as the selected one', () => {
    vi.stubGlobal('React', React);
    const markup = renderToStaticMarkup(React.createElement(ScopeControl, { scope: 'all', onScopeChange: () => {} }));

    expect(scopeOptions(markup).map(({ label, checked }) => [label, checked])).toEqual([['Towns I follow', false], ['All towns', true]]);
  });
});

describe('Documents page: scope control display (SRS-213.1)', () => {
  it('shows the control to a signed-in user who follows zero towns, as in the SRS example', () => {
    const markup = render({ status: 'loaded', documents: [], followsTowns: false });

    expect(scopeOptions(markup).map((option) => option.label)).toEqual(['Towns I follow', 'All towns']);
    expect(textOf(markup)).toContain(SETUP_MESSAGE);
  });

  it('shows the control above the setup message', () => {
    const markup = render({ status: 'loaded', documents: [], followsTowns: false });

    expect(markup.indexOf('name="document-scope"')).toBeLessThan(markup.indexOf(SETUP_MESSAGE));
  });

  it('shows the control to a user who follows towns, under the filters (as on the Meetings page) and above the list', () => {
    const markup = render({ status: 'loaded', documents: [entry(1), entry(2)], followsTowns: true });

    expect(scopeOptions(markup)).toHaveLength(2);
    expect(markup.indexOf('<select')).toBeLessThan(markup.indexOf('name="document-scope"'));
    expect(markup.indexOf('name="document-scope"')).toBeLessThan(markup.indexOf('<li'));
  });

  it('shows one control, with Towns I follow selected when the page opens', () => {
    const markup = render({ status: 'loaded', documents: [entry(1)], followsTowns: true });

    expect(Array.from(markup.matchAll(/<fieldset\b/g))).toHaveLength(1);
    expect(scopeOptions(markup).map(({ value, checked }) => [value, checked])).toEqual([['followed', true], ['all', false]]);
  });

  it('stays shown while the documents load and when they fail to load', () => {
    expect(scopeOptions(render({ status: 'loading' }))).toHaveLength(2);
    expect(scopeOptions(render({ status: 'loadFailed' }))).toHaveLength(2);
  });

  it('is not shown to a signed-out visitor', () => {
    expect(scopeOptions(render({ status: 'signedOut' }))).toHaveLength(0);
  });
});
