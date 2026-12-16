import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SummaryProgressState } from '../../app/admin/summaries/useSummaryProgress';

// @types/react-dom is not installed, so react-dom/server is loaded with only the
// one function this file uses typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

// The page gets its data only through these hooks, so each is replaced by whatever
// state a test sets. No fetch, no localStorage, no effects.
const hooks = vi.hoisted(() => ({
  isAdministrator: null as boolean | null,
  progress: { status: 'loading' } as SummaryProgressState,
}));

vi.mock('../../app/admin/retrieval/useIsAdministrator', () => ({ useIsAdministrator: () => hooks.isAdministrator }));
vi.mock('../../app/admin/summaries/useSummaryProgress', () => ({ useSummaryProgress: () => hooks.progress }));

import SummaryProgressPage from '../../app/(app)/admin/summaries/page';

// Vitest compiles this project's JSX to React.createElement, and the page does
// not import React, so React is stubbed as a global for the render.
function render(): string {
  return renderToStaticMarkup(React.createElement(SummaryProgressPage));
}

function paragraphs(markup: string): string[] {
  return Array.from(markup.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g), ([, text]) => text.replace(/<[^>]+>/g, ''));
}

function load(complete: number, pending: number, failed: number) {
  hooks.progress = { status: 'loaded', progress: { complete, pending, failed } };
}

describe('Summary progress page: failed count (SRS-217.3)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
    hooks.isAdministrator = true;
  });

  afterEach(() => {
    hooks.isAdministrator = null;
    hooks.progress = { status: 'loading' };
  });

  it('shows "Failed: 2" on its own line when 2 documents have Failed summaries', () => {
    load(40, 6, 2);

    const markup = render();

    expect(paragraphs(markup)).toContain('Failed: 2');
    expect(markup).toContain('>Failed: 2</p>');
  });

  it('shows 0, not blank, when no document has a Failed summary', () => {
    load(40, 6, 0);

    expect(paragraphs(render())).toContain('Failed: 0');
  });

  it('shows the failed count apart from the completed and pending counts, each on its own line', () => {
    load(40, 6, 2);

    const lines = paragraphs(render());

    expect(lines.filter((line) => line.startsWith('Summarized:'))).toEqual(['Summarized: 40']);
    expect(lines.filter((line) => line.startsWith('Pending:'))).toEqual(['Pending: 6']);
    expect(lines.filter((line) => line.startsWith('Failed:'))).toEqual(['Failed: 2']);
  });

  it('follows the count the progress route returns, so a new count replaces the old one on the next load', () => {
    load(40, 6, 2);
    expect(paragraphs(render())).toContain('Failed: 2');

    load(40, 6, 9);
    const lines = paragraphs(render());
    expect(lines).toContain('Failed: 9');
    expect(lines).not.toContain('Failed: 2');
  });

  it('shows no failed count while loading, when signed out, or when the load fails', () => {
    for (const state of [{ status: 'loading' }, { status: 'signedOut' }, { status: 'loadFailed' }] as SummaryProgressState[]) {
      hooks.progress = state;
      expect(render()).not.toContain('Failed:');
    }
  });

  it('shows a resident no failed count', () => {
    hooks.isAdministrator = false;
    load(40, 6, 2);

    const markup = render();

    expect(markup).not.toContain('Failed:');
    expect(markup).toContain('Access denied. Only a system administrator can view summarization progress.');
  });
});
