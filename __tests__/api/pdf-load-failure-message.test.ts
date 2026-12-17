import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PdfFileStatus } from '../../app/(app)/documents/[id]/pdfFileCheck';
import type { DocumentIdentification, DocumentState } from '../../app/(app)/documents/[id]/useDocument';

// SRS-218.1, MS, PDF load failure message: when the stored PDF cannot be
// retrieved or rendered, the detail page shows "This document's file could not
// be loaded. The problem is with the file, not your connection." where the PDF
// viewer would appear.

const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentState }));
vi.mock('../../app/(app)/documents/[id]/useDocument', () => ({ useDocument: () => hook.state }));

// The page tests set the check's result; the checkPdfFile tests use the real one.
const check = vi.hoisted(() => ({ status: null as PdfFileStatus | null }));
vi.mock('../../app/(app)/documents/[id]/pdfFileCheck', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/(app)/documents/[id]/pdfFileCheck')>();
  return {
    ...actual,
    usePdfFileStatus: (pdfUrl: string | null) => check.status ?? actual.usePdfFileStatus(pdfUrl),
  };
});

import DocumentDetailPage from '../../app/(app)/documents/[id]/page';
import { PDF_LOAD_FAILURE_MESSAGE } from '../../app/(app)/documents/[id]/PdfViewer';
import { checkPdfFile, usePdfFileStatus } from '../../app/(app)/documents/[id]/pdfFileCheck';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

const PDF_LINK = '/api/documents/60/pdf?ticket=valid-ticket';
const RENDERED_MESSAGE = PDF_LOAD_FAILURE_MESSAGE.replace(/'/g, '&#x27;');

const DOCUMENT: DocumentIdentification = {
  document_id: 60, meeting_id: 42, town_id: 1, town_name: null, title: 'City Council Agenda Packet', document_type: 'Packet',
  source_url: 'https://salemma.portal.civicclerk.com/event/42/files/agenda/60', retrieved_at: '2026-10-01T12:00:00+00:00',
  summary_status: 'Complete', summary_text: 'The council approved the budget.', summary_generated_at: '2026-10-02T08:30:00+00:00',
  pdf_url: PDF_LINK,
};

function renderPage(document: DocumentIdentification, status: PdfFileStatus | null): string {
  vi.stubGlobal('React', React);
  hook.state = { status: 'loaded', document };
  check.status = status;
  return renderToStaticMarkup(React.createElement(DocumentDetailPage, { params: { id: '60' } }));
}

const bytes = (text: string) => new TextEncoder().encode(text);

// A fetch that answers with the given status and body, and records what was asked.
function answer(status: number, body: Uint8Array | string | null) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFile = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? bytes(body) : body, { status });
  }) as unknown as typeof fetch;
  return { fetchFile, calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  check.status = null;
});

describe('PDF load failure message text (SRS-218.1)', () => {
  it('is the exact SRS text', () => {
    expect(PDF_LOAD_FAILURE_MESSAGE).toBe("This document's file could not be loaded. The problem is with the file, not your connection.");
  });
});

describe('checkPdfFile (SRS-218.1)', () => {
  it('asks for the first 1 KB only, never from a cache', async () => {
    const { fetchFile, calls } = answer(206, '%PDF-1.7\n');

    await checkPdfFile(PDF_LINK, fetchFile);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(PDF_LINK);
    expect(calls[0].init?.headers).toEqual({ Range: 'bytes=0-1023' });
    expect(calls[0].init?.cache).toBe('no-store');
  });

  it('passes a file that starts like a PDF, as a range or as the whole file', async () => {
    expect(await checkPdfFile(PDF_LINK, answer(206, '%PDF-1.7\n%âãÏÓ').fetchFile)).toBe('loads');
    expect(await checkPdfFile(PDF_LINK, answer(200, '%PDF-1.4\n1 0 obj').fetchFile)).toBe('loads');
  });

  it('passes a PDF whose header comes after a few junk bytes, as PDF readers allow', async () => {
    expect(await checkPdfFile(PDF_LINK, answer(206, '\n\n  %PDF-1.5').fetchFile)).toBe('loads');
  });

  it('fails a corrupted file that is not a PDF, as in the SRS example', async () => {
    expect(await checkPdfFile(PDF_LINK, answer(206, 'PK\u0003\u0004 not a pdf').fetchFile)).toBe('failed');
    expect(await checkPdfFile(PDF_LINK, answer(206, new Uint8Array(1024)).fetchFile)).toBe('failed');
  });

  it('fails an empty file', async () => {
    expect(await checkPdfFile(PDF_LINK, answer(200, '').fetchFile)).toBe('failed');
  });

  it('fails when the stored file cannot be retrieved (404, 502) or the link is refused (403)', async () => {
    for (const status of [403, 404, 500, 502]) {
      expect(await checkPdfFile(PDF_LINK, answer(status, '{"error":"The PDF is not available."}').fetchFile)).toBe('failed');
    }
  });

  it('does not blame the file when the request itself fails, since that can be the connection', async () => {
    const offline = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;

    expect(await checkPdfFile(PDF_LINK, offline)).toBe('unknown');
  });

  it('stops reading after the first 1 KB when the server sends the whole file', async () => {
    let pulled = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(pulled === 1 ? bytes('%PDF-1.7\n') : new Uint8Array(4096));
      },
      cancel() { cancelled = true; },
    });
    const fetchFile = (async () => new Response(endless, { status: 200 })) as unknown as typeof fetch;

    expect(await checkPdfFile(PDF_LINK, fetchFile)).toBe('loads');
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(5);
  });
});

describe('usePdfFileStatus (SRS-218.1)', () => {
  function Probe({ pdfUrl }: { pdfUrl: string | null }) {
    return React.createElement('output', null, usePdfFileStatus(pdfUrl));
  }
  const statusFor = (pdfUrl: string | null) => {
    vi.stubGlobal('React', React);
    return renderToStaticMarkup(React.createElement(Probe, { pdfUrl })).replace(/<[^>]*>/g, '');
  };

  it('fails at once when there is no stored file to link to', () => {
    expect(statusFor(null)).toBe('failed');
  });

  it('is checking until the check answers', () => {
    expect(statusFor(PDF_LINK)).toBe('checking');
  });
});

describe('Document detail page: PDF load failure message (SRS-218.1)', () => {
  it('shows the message where the viewer would appear when the stored file is corrupted, as in the SRS example', () => {
    const markup = renderPage(DOCUMENT, 'failed');

    expect(markup).not.toContain('<iframe');
    expect(markup).toContain(RENDERED_MESSAGE);
    // Directly after the summary section, where the viewer goes (SRS-205.1).
    expect(markup).toMatch(/<\/section><div role="alert"[^>]*>/);
    expect(markup.indexOf('</section>')).toBeLessThan(markup.indexOf(RENDERED_MESSAGE));
  });

  it('shows the message when the document has no stored PDF to retrieve', () => {
    const markup = renderPage({ ...DOCUMENT, pdf_url: null }, null);

    expect(markup).not.toContain('<iframe');
    expect(markup).toContain(RENDERED_MESSAGE);
  });

  it('shows the viewer, not the message, while the file is checked, once it loads, and when the request did not complete', () => {
    for (const status of ['checking', 'loads', 'unknown'] as const) {
      const markup = renderPage(DOCUMENT, status);

      expect(markup).toContain(`<iframe title="Document PDF" src="${PDF_LINK.replace(/&/g, '&amp;')}#page=1"`);
      expect(markup).not.toContain(RENDERED_MESSAGE);
    }
  });

  it('shows the message once, as an alert, and keeps the title and summary', () => {
    const markup = renderPage(DOCUMENT, 'failed');

    expect(markup.split(RENDERED_MESSAGE)).toHaveLength(2);
    expect(markup).toContain('City Council Agenda Packet');
    expect(markup).toContain('The council approved the budget.');
  });
});
