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

function load(complete: number, pending: number, failed = 0) {
  hooks.progress = { status: 'loaded', progress: { complete, pending, failed } };
}

describe('Summary progress page: pending count (SRS-217.2)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
    hooks.isAdministrator = true;
  });

  afterEach(() => {
    hooks.isAdministrator = null;
    hooks.progress = { status: 'loading' };
  });

  it('shows "Pending: 6" on its own line when 6 documents have Pending summaries', () => {
    load(40, 6);

    const markup = render();

    expect(paragraphs(markup)).toContain('Pending: 6');
    expect(markup).toContain('>Pending: 6</p>');
  });

  it('shows 0, not blank, when no document has a Pending summary', () => {
    load(40, 0);

    expect(paragraphs(render())).toContain('Pending: 0');
  });

  it('shows the pending count apart from the completed count, each on its own line', () => {
    load(40, 6);

    const lines = paragraphs(render());

    expect(lines.filter((line) => line.startsWith('Summarized:'))).toEqual(['Summarized: 40']);
    expect(lines.filter((line) => line.startsWith('Pending:'))).toEqual(['Pending: 6']);
  });

  it('follows the count the progress route returns, so a new count replaces the old one on the next load', () => {
    load(40, 6);
    expect(paragraphs(render())).toContain('Pending: 6');

    load(40, 11);
    const lines = paragraphs(render());
    expect(lines).toContain('Pending: 11');
    expect(lines).not.toContain('Pending: 6');
  });

  it('shows no pending count while loading, when signed out, or when the load fails', () => {
    for (const state of [{ status: 'loading' }, { status: 'signedOut' }, { status: 'loadFailed' }] as SummaryProgressState[]) {
      hooks.progress = state;
      expect(render()).not.toContain('Pending:');
    }
  });

  it('shows a resident no pending count', () => {
    hooks.isAdministrator = false;
    load(40, 6);

    const markup = render();

    expect(markup).not.toContain('Pending:');
    expect(markup).toContain('Access denied. Only a system administrator can view summarization progress.');
  });
});
