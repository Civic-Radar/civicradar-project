import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PdfFileStatus } from '../../app/(app)/documents/[id]/pdfFileCheck';
import type { DocumentIdentification, DocumentState } from '../../app/(app)/documents/[id]/useDocument';

// SRS-218.2, MS, CivicClerk fallback link: the PDF load failure message always
// carries an "Open on CivicClerk" link that opens the document's CivicClerk page.

const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentState }));
vi.mock('../../app/(app)/documents/[id]/useDocument', () => ({ useDocument: () => hook.state }));

const check = vi.hoisted(() => ({ status: 'failed' as PdfFileStatus }));
vi.mock('../../app/(app)/documents/[id]/pdfFileCheck', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/(app)/documents/[id]/pdfFileCheck')>();
  return { ...actual, usePdfFileStatus: (pdfUrl: string | null) => (pdfUrl ? check.status : 'failed') };
});

import DocumentDetailPage from '../../app/(app)/documents/[id]/page';
import { CIVICCLERK_FALLBACK_LINK_TEXT, PDF_LOAD_FAILURE_MESSAGE, PdfLoadFailure } from '../../app/(app)/documents/[id]/PdfViewer';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

const PDF_LINK = '/api/documents/60/pdf?ticket=valid-ticket';
const CIVICCLERK_PAGE = 'https://salemma.portal.civicclerk.com/event/42/files/agenda/60';
const RENDERED_MESSAGE = PDF_LOAD_FAILURE_MESSAGE.replace(/'/g, '&#x27;');

function document(overrides: Partial<DocumentIdentification> = {}): DocumentIdentification {
  return {
    document_id: 60, meeting_id: 42, town_id: 1, town_name: null, title: 'City Council Agenda Packet', document_type: 'Packet',
    source_url: CIVICCLERK_PAGE, retrieved_at: '2026-10-01T12:00:00+00:00', summary_status: 'Complete',
    summary_text: 'The council approved the budget.', summary_generated_at: '2026-10-02T08:30:00+00:00', pdf_url: PDF_LINK,
    ...overrides,
  };
}

function renderPage(doc: DocumentIdentification, status: PdfFileStatus = 'failed'): string {
  vi.stubGlobal('React', React);
  hook.state = { status: 'loaded', document: doc };
  check.status = status;
  return renderToStaticMarkup(React.createElement(DocumentDetailPage, { params: { id: String(doc.document_id) } }));
}

// The failure message box, from its opening tag to its end.
function failureBox(markup: string): string | undefined {
  return markup.match(/<div role="alert"[^>]*>(?:(?!<\/?div)[\s\S])*<\/div>/)?.[0];
}

// Each link in the markup with its attributes and text.
function linksIn(markup: string) {
  return Array.from(markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g), ([, attributes, text]) => ({
    href: attributes.match(/href="([^"]*)"/)?.[1],
    target: attributes.match(/target="([^"]*)"/)?.[1],
    rel: attributes.match(/rel="([^"]*)"/)?.[1],
    text,
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Open on CivicClerk fallback link (SRS-218.2)', () => {
  it('uses the exact SRS link text', () => {
    expect(CIVICCLERK_FALLBACK_LINK_TEXT).toBe('Open on CivicClerk');
  });

  it("is inside the failure message and opens document X's CivicClerk page, as in the SRS example", () => {
    const box = failureBox(renderPage(document()));

    expect(box).toBeDefined();
    expect(box).toContain(RENDERED_MESSAGE);
    expect(linksIn(box!)).toEqual([
      { href: CIVICCLERK_PAGE, target: '_blank', rel: 'noopener noreferrer', text: 'Open on CivicClerk' },
    ]);
    // The link follows the message text.
    expect(box!.indexOf(RENDERED_MESSAGE)).toBeLessThan(box!.indexOf('<a '));
  });

  it('shows whenever the message shows, including when there is no stored PDF link', () => {
    const box = failureBox(renderPage(document({ pdf_url: null })));

    expect(linksIn(box!).map((link) => link.href)).toEqual([CIVICCLERK_PAGE]);
  });

  it("links each document to its own CivicClerk page", () => {
    const other = 'https://brooklinema.portal.civicclerk.com/event/7/files/minutes/61';
    const box = failureBox(renderPage(document({ document_id: 61, source_url: other })));

    expect(linksIn(box!).map((link) => link.href)).toEqual([other]);
  });

  it('is not shown when the message is not: the viewer keeps only the link under the title (SRS-207.4)', () => {
    for (const status of ['checking', 'loads', 'unknown'] as const) {
      const markup = renderPage(document(), status);

      expect(failureBox(markup)).toBeUndefined();
      expect(linksIn(markup).filter((link) => link.text === 'Open on CivicClerk')).toHaveLength(1);
    }
  });

  it('leaves out a link whose address is not http(s), and keeps the message', () => {
    vi.stubGlobal('React', React);
    const markup = renderToStaticMarkup(React.createElement(PdfLoadFailure, { sourceUrl: 'javascript:alert(1)' }));

    expect(markup).toContain(RENDERED_MESSAGE);
    expect(markup).not.toContain('<a ');
  });
});
