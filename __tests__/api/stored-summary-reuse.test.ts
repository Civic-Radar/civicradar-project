import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DocumentIdentification, DocumentState } from '../../app/(app)/documents/[id]/useDocument';

// @types/react-dom is not installed, so react-dom/server is loaded with only the
// one function this file uses typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type Result = { data?: unknown; error: { message: string } | null };
type Call = { table: string; method: string };

// SRS-204.3: opening the detail page of a document whose summary is Complete shows the stored
// summary and generation time, and starts no new generation. The summary generator (the model
// call, the PDF reader) is replaced here by functions that fail the test if they are called.
const db = vi.hoisted(() => ({ results: {} as Record<string, Result>, calls: [] as Call[] }));
const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentState }));

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: {
      getUser: vi.fn(async (token: string) =>
        token === 'valid-token' || token === 'other-token'
          ? { data: { user: { id: token === 'valid-token' ? 'user-123' : 'user-456', email: 'resident@example.com' } }, error: null }
          : { data: { user: null }, error: { message: 'Invalid token' } },
      ),
    },
    // The chain has no write methods, so any insert, update or rpc here would throw.
    from: vi.fn((table: string) => {
      let operation = '';
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'maybeSingle']) {
        builder[method] = () => {
          db.calls.push({ table, method });
          if (!operation) operation = method;
          return builder;
        };
      }
      builder.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(db.results[`${table}.${operation}`] ?? { data: null, error: null }).then(resolve, reject);
      return builder;
    }),
  })),
}));

vi.mock('../../lib/summaries/summarize', () => ({ summarizeDocument: vi.fn(async () => { throw new Error('the summary generator must not run'); }) }));
vi.mock('../../lib/summaries/readStoredPdf', () => ({ readStoredPdf: vi.fn(async () => { throw new Error('the stored PDF must not be read'); }) }));
vi.mock('../../app/(app)/documents/[id]/useDocument', () => ({ useDocument: () => hook.state }));

import { GET } from '../../app/api/documents/[id]/route';
import DocumentDetailPage from '../../app/(app)/documents/[id]/page';
import { runSummaryJob } from '../../lib/summaries/runSummaryJob';
import { summarizeDocument } from '../../lib/summaries/summarize';
import { readStoredPdf } from '../../lib/summaries/readStoredPdf';

const SUMMARY_TEXT = 'The council approved the budget for the next fiscal year and set a hearing for March.';
const GENERATED_AT = '2026-10-02T08:30:00+00:00';
const COMPLETE_ROW = {
  document_id: 60, meeting_id: 42, town_id: 1, title: 'City Council Agenda Packet', document_type: 'Packet',
  source_url: 'https://example.org/files/60.pdf', retrieved_at: '2026-10-01T12:00:00+00:00',
  summary_status: 'Complete', summary_text: SUMMARY_TEXT, summary_generated_at: GENERATED_AT,
};

function open(token = 'valid-token') {
  return GET(new Request('http://localhost/api/documents/60', { headers: { authorization: `Bearer ${token}` } }), { params: { id: '60' } });
}

function generatorNotCalled() {
  expect(summarizeDocument).not.toHaveBeenCalled();
  expect(readStoredPdf).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  vi.stubEnv('SUMMARY_API_KEY', 'test-key');
  vi.stubEnv('SUMMARY_MODEL', 'test-model');
  db.calls.length = 0;
  db.results = { 'documents.select': { data: COMPLETE_ROW, error: null }, 'towns.select': { data: { name: 'Salem' }, error: null } };
  // Nothing may reach the network, the summary model included.
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network in this test'); }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.mocked(summarizeDocument).mockClear();
  vi.mocked(readStoredPdf).mockClear();
});

describe('GET /api/documents/[id]: a Complete summary is reused (SRS-204.3)', () => {
  it('returns the same summary text and the same generation time when the document is opened twice', async () => {
    const first = (await (await open()).json()).document;
    const second = (await (await open()).json()).document;

    expect(first.summary_text).toBe(SUMMARY_TEXT);
    expect(first.summary_generated_at).toBe(GENERATED_AT);
    expect(second.summary_text).toBe(first.summary_text);
    expect(second.summary_generated_at).toBe(first.summary_generated_at);
    expect(second).toEqual(first);
  });

  it('returns them unchanged on a later visit, an hour or a day on, and to another resident', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-02T09:00:00Z'));
    const first = (await (await open()).json()).document;

    vi.setSystemTime(new Date('2026-10-02T10:00:00Z'));
    const anHourLater = (await (await open()).json()).document;
    vi.setSystemTime(new Date('2026-10-03T10:00:00Z'));
    const aDayLater = (await (await open('other-token')).json()).document;

    for (const document of [anHourLater, aDayLater]) {
      expect(document.summary_text).toBe(first.summary_text);
      expect(document.summary_generated_at).toBe(GENERATED_AT);
    }
  });

  it('starts no generation: the generator and the PDF are never touched, and nothing reaches the network', async () => {
    await open();
    await open();

    generatorNotCalled();
  });

  it('only reads: two selects of the document and two of its town, and no write of any kind', async () => {
    await open();
    await open();

    expect(new Set(db.calls.map((call) => call.method))).toEqual(new Set(['select', 'eq', 'maybeSingle']));
    expect(db.calls.filter((call) => call.table === 'documents' && call.method === 'select')).toHaveLength(2);
    expect(new Set(db.calls.map((call) => call.table))).toEqual(new Set(['documents', 'towns']));
  });

  it('does not start a summary for a Pending or Failed document either, however often it is opened', async () => {
    for (const status of ['Pending', 'Failed']) {
      db.results['documents.select'] = { data: { ...COMPLETE_ROW, summary_status: status, summary_text: null, summary_generated_at: null }, error: null };

      const first = (await (await open()).json()).document;
      const second = (await (await open()).json()).document;

      expect(first.summary_status).toBe(status);
      expect(second).toEqual(first);
    }
    generatorNotCalled();
  });
});

function loadedDocument(): DocumentIdentification {
  return {
    document_id: 60, meeting_id: 42, town_id: 1, town_name: 'Salem', title: COMPLETE_ROW.title, document_type: 'Packet',
    source_url: COMPLETE_ROW.source_url, retrieved_at: COMPLETE_ROW.retrieved_at, summary_status: 'Complete',
    summary_text: SUMMARY_TEXT, summary_generated_at: GENERATED_AT, pdf_url: null,
  };
}

describe('Document detail page: a Complete summary is reused (SRS-204.3)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hook.state = { status: 'loading' };
  });

  it('shows the same stored summary each time the page is opened, and no pending or failed message', () => {
    hook.state = { status: 'loaded', document: loadedDocument() };

    const first = renderToStaticMarkup(React.createElement(DocumentDetailPage, { params: { id: '60' } }));
    const second = renderToStaticMarkup(React.createElement(DocumentDetailPage, { params: { id: '60' } }));

    expect(first).toContain(SUMMARY_TEXT);
    expect(second).toBe(first);
    expect(first).not.toContain('Summary pending');
    expect(first).not.toContain('could not be generated');
    generatorNotCalled();
  });
});

// ---------------------------------------------------------------------------
// The job that generates summaries leaves a Complete document alone
// ---------------------------------------------------------------------------

describe('The summary job on a document that is already Complete (SRS-204.3)', () => {
  it('skips it as not pending, writes nothing to the document, and calls no generator', async () => {
    const writes: string[] = [];
    // The attempt can be claimed; the document it belongs to is Complete.
    const supabase = {
      from: (table: string) => {
        const builder: Record<string, unknown> = {
          update: () => { writes.push(`${table}.update`); return builder; },
          insert: () => { writes.push(`${table}.insert`); return builder; },
          select: () =>
            table === 'summary_attempts'
              ? Promise.resolve({ data: [{ attempt_id: 5, document_id: 60, started_at: '2026-10-02T08:31:00+00:00', claimed_at: '2026-10-02T08:31:00+00:00' }], error: null })
              : builder,
          eq: () => builder,
          maybeSingle: async () => ({ data: { ...COMPLETE_ROW, storage_path: '1/60.pdf', mime_type: 'application/pdf' }, error: null }),
        };
        return builder;
      },
      rpc: async () => { writes.push('rpc'); return { data: null, error: null }; },
    } as unknown as SupabaseClient;

    const outcome = await runSummaryJob(supabase, { attemptId: 5, documentId: 60, startedAt: '2026-10-02T08:30:00+00:00', claimedAt: null });

    expect(outcome).toEqual({ kind: 'skipped', documentId: 60, reason: 'not_pending' });
    // Only the attempt was claimed; the document and the attempt's outcome were not written.
    expect(writes).toEqual(['summary_attempts.update']);
    generatorNotCalled();
  });
});
