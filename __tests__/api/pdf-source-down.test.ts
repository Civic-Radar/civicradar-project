import { readFileSync } from 'fs';
import { join } from 'path';
import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentIdentification, DocumentState } from '../../app/(app)/documents/[id]/useDocument';

// @types/react-dom is not installed, so react-dom/server is loaded with only the
// one function this file uses typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type Result = { data?: unknown; error: { message: string } | null };

// SRS-203.3: a document that was retrieved still shows its PDF when CivicClerk cannot be
// reached. CivicClerk is made unreachable two ways here: every network request to a
// civicclerk.com host fails, and every function of the source client rejects. The stored
// file is served from Storage, so the only host any request may reach is Storage's.

// Database: each from(table) chain resolves with the result registered for "<table>.<first method>".
const db = vi.hoisted(() => ({ results: {} as Record<string, Result> }));
const storage = vi.hoisted(() => ({ files: new Set<string>(), signed: [] as string[] }));
const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentState }));
const source = vi.hoisted(() => ({ unreachable: new Error('CivicClerk could not be reached: fetch failed') }));

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: {
      getUser: vi.fn(async (token: string) =>
        token === 'valid-token'
          ? { data: { user: { id: 'user-123', email: 'resident@example.com' } }, error: null }
          : { data: { user: null }, error: { message: 'Invalid token' } },
      ),
    },
    from: vi.fn((table: string) => {
      let operation = '';
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'maybeSingle']) {
        builder[method] = () => {
          if (!operation) operation = method;
          return builder;
        };
      }
      builder.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(db.results[`${table}.${operation}`] ?? { data: null, error: null }).then(resolve, reject);
      return builder;
    }),
    storage: {
      from: vi.fn((bucket: string) => ({
        createSignedUrl: vi.fn(async (path: string) => {
          storage.signed.push(path);
          return storage.files.has(path)
            ? { data: { signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=signed-token` }, error: null }
            : { data: null, error: { message: 'Object not found' } };
        }),
      })),
    },
  })),
}));

// The source client: every call rejects, and any call is a failure of the test.
vi.mock('../../lib/sources/civicclerk', async () => {
  const actual = await vi.importActual<typeof import('../../lib/sources/civicclerk')>('../../lib/sources/civicclerk');
  const unreachable = () => vi.fn(async () => { throw source.unreachable; });
  return {
    ...actual,
    fetchMeetings: unreachable(),
    fetchMeetingFiles: unreachable(),
    fetchMeetingRecordings: unreachable(),
    fetchAgendaItems: unreachable(),
    downloadFile: unreachable(),
  };
});

vi.mock('../../app/(app)/documents/[id]/useDocument', () => ({ useDocument: () => hook.state }));

import * as civicclerk from '../../lib/sources/civicclerk';
import { GET as getPdf } from '../../app/api/documents/[id]/pdf/route';
import { GET as getDetail } from '../../app/api/documents/[id]/route';
import DocumentDetailPage from '../../app/(app)/documents/[id]/page';
import { createPdfTicket } from '../../lib/pdfLinkTicket';

const PDF_BYTES = '%PDF-1.4 stored city council agenda packet';
const ROW = {
  document_id: 60, meeting_id: 42, town_id: 1, title: 'City Council Agenda Packet', document_type: 'Packet',
  source_url: 'https://salemma.portal.civicclerk.com/event/42/overview', retrieved_at: '2026-10-01T12:00:00+00:00',
  summary_status: 'Pending', summary_text: null, summary_generated_at: null, source_file_id: '1168',
  storage_path: '1/1168.pdf', mime_type: 'application/pdf',
};

let requested: string[] = [];

function pdfRequest(ticket: string | null, headers: Record<string, string> = {}) {
  const query = ticket === null ? '' : `?ticket=${encodeURIComponent(ticket)}`;
  return getPdf(new Request(`http://localhost/api/documents/60/pdf${query}`, { headers }), { params: { id: '60' } });
}

function ticket(): string {
  const value = createPdfTicket(60);
  if (!value) throw new Error('PDF_LINK_SECRET is not stubbed');
  return value;
}

const hostOf = (url: string) => new URL(url).host;

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  vi.stubEnv('PDF_LINK_SECRET', 'test-pdf-link-secret');
  db.results = { 'documents.select': { data: ROW, error: null }, 'towns.select': { data: { name: 'Salem' }, error: null } };
  storage.files = new Set(['1/1168.pdf']);
  storage.signed = [];
  requested = [];
  // Storage answers; CivicClerk, at any address, cannot be reached.
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requested.push(url);
    if (hostOf(url).endsWith('civicclerk.com')) throw new TypeError('fetch failed');
    const range = new Headers(init?.headers).get('range');
    return range
      ? new Response(PDF_BYTES.slice(0, 16), { status: 206, headers: { 'content-range': `bytes 0-15/${PDF_BYTES.length}` } })
      : new Response(PDF_BYTES, { status: 200, headers: { 'content-length': String(PDF_BYTES.length) } });
  }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  // The source client is never used, whatever the test.
  for (const name of ['fetchMeetings', 'fetchMeetingFiles', 'fetchMeetingRecordings', 'fetchAgendaItems', 'downloadFile'] as const) {
    expect(vi.mocked(civicclerk[name])).not.toHaveBeenCalled();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('PDF route while CivicClerk is unreachable (SRS-203.3)', () => {
  it('returns the stored file, as a PDF', async () => {
    const response = await pdfRequest(ticket());

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(await response.text()).toBe(PDF_BYTES);
  });

  it('makes no request to CivicClerk, and reaches only Storage', async () => {
    await pdfRequest(ticket());

    expect(requested).toHaveLength(1);
    expect(requested.map(hostOf)).toEqual(['example.supabase.co']);
    expect(requested.some((url) => url.includes('civicclerk'))).toBe(false);
  });

  it('still serves the first bytes of the file to the viewer for a range request', async () => {
    const response = await pdfRequest(ticket(), { range: 'bytes=0-15' });

    expect(response.status).toBe(206);
    expect(await response.text()).toBe(PDF_BYTES.slice(0, 16));
    expect(requested.some((url) => url.includes('civicclerk'))).toBe(false);
  });

  it('does not turn to CivicClerk for a document whose file is missing from Storage, and says it is not available', async () => {
    storage.files = new Set();

    const response = await pdfRequest(ticket());

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'The PDF is not available.' });
    expect(requested).toEqual([]);
  });

  it('does not turn to CivicClerk when Storage fails either, and says it is not available', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      requested.push(String(input));
      return new Response('Server error', { status: 500 });
    });

    const response = await pdfRequest(ticket());

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'The PDF is not available.' });
    expect(requested.some((url) => url.includes('civicclerk'))).toBe(false);
  });
});

describe('Document detail route while CivicClerk is unreachable (SRS-203.3)', () => {
  it('answers 200 with a link to the stored PDF on our own domain, and makes no network request', async () => {
    const response = await getDetail(
      new Request('http://localhost/api/documents/60', { headers: { authorization: 'Bearer valid-token' } }),
      { params: { id: '60' } },
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.document.pdf_url).toMatch(/^\/api\/documents\/60\/pdf\?ticket=\d+\.[A-Za-z0-9_-]{43}$/);
    expect(body.document.source_url).toBe(ROW.source_url); // only a link to CivicClerk, never requested
    expect(requested).toEqual([]);
  });
});

function loadedDocument(): DocumentIdentification {
  return {
    document_id: 60, meeting_id: 42, town_id: 1, town_name: 'Salem', title: ROW.title, document_type: 'Packet', source_url: ROW.source_url,
    retrieved_at: ROW.retrieved_at, summary_status: 'Pending', summary_text: null, summary_generated_at: null,
    pdf_url: '/api/documents/60/pdf?ticket=1795000000.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  };
}

describe('Document detail page while CivicClerk is unreachable (SRS-203.3)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
    hook.state = { status: 'loaded', document: loadedDocument() };
  });

  afterEach(() => {
    hook.state = { status: 'loading' };
  });

  it('shows the PDF in the page from our own domain, not the PDF load failure message', () => {
    const markup = renderToStaticMarkup(React.createElement(DocumentDetailPage, { params: { id: '60' } }));

    expect(markup).toMatch(/<iframe[^>]*title="Document PDF"[^>]*src="\/api\/documents\/60\/pdf\?ticket=[^"#]+#page=1"/);
    expect(markup).not.toContain('role="alert"');
    expect(markup).not.toContain('could not be loaded');
  });

  it('points the viewer at nothing on CivicClerk, and requests nothing to render', () => {
    const markup = renderToStaticMarkup(React.createElement(DocumentDetailPage, { params: { id: '60' } }));

    expect(markup.match(/<iframe[^>]*>/)?.[0]).not.toContain('civicclerk');
    expect(requested).toEqual([]);
  });
});

describe('Nothing on the way to the PDF can reach the source (SRS-203.3)', () => {
  // The routes and helpers that serve a stored PDF do not import the source client or name a CivicClerk
  // address, so there is no path from opening a stored document to a request to the source.
  const FILES = [
    'app/api/documents/[id]/pdf/route.ts',
    'app/api/documents/[id]/route.ts',
    'lib/storedPdf.ts',
    'lib/pdfLinkTicket.ts',
    'lib/linkTicket.ts',
    'app/(app)/documents/[id]/PdfViewer.tsx',
    'app/(app)/documents/[id]/pdfFileCheck.ts',
    'app/(app)/documents/[id]/useDocument.ts',
  ];

  it.each(FILES)('%s does not import the source client', (file) => {
    const text = readFileSync(join(__dirname, '../..', file), 'utf8');

    expect(text).not.toMatch(/from ['"][^'"]*sources\//);
    expect(text).not.toMatch(/civicclerk\.com/);
  });
});
