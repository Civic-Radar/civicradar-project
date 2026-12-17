import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentIdentification, DocumentState } from '../../app/(app)/documents/[id]/useDocument';

// @types/react-dom is not installed, so react-dom/server is loaded with only the
// one function this file uses typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

// The page gets its data only through useDocument, so the hook is replaced by
// whatever state a test sets. No fetch, no localStorage, no effects.
const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentState }));

vi.mock('../../app/(app)/documents/[id]/useDocument', () => ({
  useDocument: () => hook.state,
}));

// Nothing in this file reaches Supabase; the mock makes sure of it.
vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => {
    throw new Error('Supabase is not used in these tests');
  }),
}));

import DocumentDetailPage from '../../app/(app)/documents/[id]/page';

const CONSOLE_METHODS = ['log', 'error', 'warn', 'info', 'debug'] as const;

// SRS-206.1, word for word.
const PENDING_MESSAGE = 'Summary pending';
const FAILED_MESSAGE = 'A summary could not be generated for this document. You can still read the original PDF below.';
const DISCLAIMER = 'AI-generated summary. Verify against the source document.';
const SOURCE_PDF_TEXT = 'View source PDF';
// SRS-218.1: the PDF load failure message replaced "The PDF is not available.".
// This is the text as rendered, with the apostrophe escaped.
const NOT_AVAILABLE = 'This document&#x27;s file could not be loaded. The problem is with the file, not your connection.';
// The failure message box, directly after the summary section and last on the page.
const FAILURE_AFTER_SECTION = new RegExp(
  `<\\/section><div role="alert"[^>]*>(?:(?!<\\/?div)[\\s\\S])*${NOT_AVAILABLE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:(?!<\\/?div)[\\s\\S])*<\\/div><\\/div>`,
);
const SUMMARY_TEXT = 'The council approved the budget.';
const SIGNED_URL = 'https://example.supabase.co/storage/v1/object/sign/documents/1/1168.pdf?token=signed-token';
const SOURCE_URL = 'https://example.org/files/60.pdf';

const IDENTIFICATION = {
  document_id: 60,
  meeting_id: 42,
  town_id: 1,
  town_name: null,
  title: 'City Council Agenda Packet',
  document_type: 'Packet',
  source_url: SOURCE_URL,
  retrieved_at: '2026-10-01T12:00:00+00:00',
};

// Documents as the API returns them.
const PENDING_DOCUMENT: DocumentIdentification = {
  ...IDENTIFICATION,
  summary_status: 'Pending',
  summary_text: null,
  summary_generated_at: null,
  pdf_url: SIGNED_URL,
};
const FAILED_DOCUMENT: DocumentIdentification = { ...PENDING_DOCUMENT, summary_status: 'Failed' };
const COMPLETE_DOCUMENT: DocumentIdentification = {
  ...IDENTIFICATION,
  summary_status: 'Complete',
  summary_text: SUMMARY_TEXT,
  summary_generated_at: '2026-10-02T08:30:00+00:00',
  pdf_url: SIGNED_URL,
};

// Vitest compiles this project's JSX to React.createElement, and the page does
// not import React, so React is stubbed as a global for the render.
function renderLoaded(document: DocumentIdentification): string {
  hook.state = { status: 'loaded', document };
  return renderToStaticMarkup(React.createElement(DocumentDetailPage, { params: { id: '60' } }));
}

function summarySection(markup: string): string | undefined {
  return markup.match(/<section\b[^>]*>[\s\S]*?<\/section>/)?.[0];
}

function paragraphsIn(markup: string): string[] {
  return Array.from(markup.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g), ([, inner]) => inner);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('Network is disabled in tests');
    }),
  );
  for (const method of CONSOLE_METHODS) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  // Nothing reaches the network and nothing is logged, not even a React warning.
  expect(fetch).not.toHaveBeenCalled();
  for (const method of CONSOLE_METHODS) {
    expect(vi.mocked(console[method])).not.toHaveBeenCalled();
    vi.mocked(console[method]).mockRestore();
  }
  vi.unstubAllGlobals();
  hook.state = { status: 'loading' };
});

describe('Document detail page Pending message (SRS-206.1)', () => {
  it('shows the exact text once, as the only paragraph inside the Summary section', () => {
    const markup = renderLoaded(PENDING_DOCUMENT);
    const section = summarySection(markup) ?? '';

    expect(section).toMatch(/<h2\b[^>]*>Summary<\/h2>/);
    expect(paragraphsIn(section)).toEqual([PENDING_MESSAGE]);
    expect(markup.split(PENDING_MESSAGE)).toHaveLength(2);
    expect(markup.indexOf(PENDING_MESSAGE)).toBeGreaterThan(markup.indexOf('<section'));
    expect(markup.indexOf(PENDING_MESSAGE)).toBeLessThan(markup.indexOf('</section>'));
  });

  it('places the section directly before the PDF viewer, after the title and the Open on CivicClerk link', () => {
    const markup = renderLoaded(PENDING_DOCUMENT);

    expect(markup.split('<section').length - 1).toBe(1);
    expect(markup).toMatch(/<\/section><iframe\b/);
    expect(markup.match(/<iframe\b/g)).toHaveLength(1);
    expect(markup.indexOf('</h1>')).toBeGreaterThan(-1);
    expect(markup.indexOf('</h1>')).toBeLessThan(markup.indexOf('Open on CivicClerk'));
    expect(markup.indexOf('Open on CivicClerk')).toBeLessThan(markup.indexOf('<section'));
  });

  it('shows no AI-generated disclaimer and no View source PDF link', () => {
    const markup = renderLoaded(PENDING_DOCUMENT);

    expect(markup).not.toContain(DISCLAIMER);
    expect(markup).not.toContain(SOURCE_PDF_TEXT);
    // The only link on the page is Open on CivicClerk (SRS-207.4).
    expect(markup.match(/<a\b[^>]*>[\s\S]*?<\/a>/g)).toEqual([
      `<a href="${SOURCE_URL}" target="_blank" rel="noopener noreferrer" class="text-accent hover:underline">Open on CivicClerk</a>`,
    ]);
  });

  it('shows the PDF load failure message directly after the section when there is no PDF link (SRS-218.1)', () => {
    const markup = renderLoaded({ ...PENDING_DOCUMENT, pdf_url: null });

    expect(markup).not.toContain('<iframe');
    expect(summarySection(markup)).toContain(PENDING_MESSAGE);
    expect(markup).toMatch(
      FAILURE_AFTER_SECTION,
    );
  });

  it('does not show the text for a Complete document', () => {
    const markup = renderLoaded(COMPLETE_DOCUMENT);

    expect(markup).not.toContain(PENDING_MESSAGE);
    expect(summarySection(markup)).toContain(SUMMARY_TEXT);
    expect(summarySection(markup)).toContain(DISCLAIMER);
  });

  it('does not show the text for a Failed document', () => {
    const markup = renderLoaded(FAILED_DOCUMENT);

    expect(markup).not.toContain(PENDING_MESSAGE);
    expect(paragraphsIn(summarySection(markup) ?? '')).toEqual([FAILED_MESSAGE]);
  });

  it('shows no summary section and no text when the status is missing', () => {
    const markup = renderLoaded({
      ...PENDING_DOCUMENT,
      summary_status: undefined as unknown as DocumentIdentification['summary_status'],
    });

    expect(markup).not.toContain('<section');
    expect(markup).not.toContain(PENDING_MESSAGE);
    expect(markup).toMatch(/<\/p><iframe\b/);
  });
});
