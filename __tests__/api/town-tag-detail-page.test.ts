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
type Call = { table: string; method: string; args: unknown[] };

// API half: each from(table) call returns a chain that records its calls and resolves
// with the result registered for "<table>.<first method>". No write methods exist.
const db = vi.hoisted(() => ({
  results: {} as Record<string, Result>,
  calls: [] as Call[],
}));

// Page half: the page gets its data only through useDocument, so the hook is replaced by
// whatever state a test sets. No fetch, no localStorage, no effects.
const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentState }));

vi.mock('../../app/(app)/documents/[id]/useDocument', () => ({
  useDocument: () => hook.state,
}));

vi.mock('../../lib/supabase', () => {
  function chain(table: string) {
    let operation = '';
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'maybeSingle']) {
      builder[method] = (...args: unknown[]) => {
        if (!operation) operation = method;
        db.calls.push({ table, method, args });
        return builder;
      };
    }
    builder.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(db.results[`${table}.${operation}`] ?? { data: null, error: null }).then(resolve, reject);
    return builder;
  }

  return {
    getSupabaseClient: vi.fn(() => ({
      auth: {
        getUser: vi.fn(async (token: string) =>
          token === 'valid-token'
            ? { data: { user: { id: 'user-123', email: 'resident@example.com' } }, error: null }
            : { data: { user: null }, error: { message: 'Invalid token' } },
        ),
      },
      from: vi.fn((table: string) => chain(table)),
    })),
  };
});

import { GET } from '../../app/api/documents/[id]/route';
import DocumentDetailPage from '../../app/(app)/documents/[id]/page';

const LOAD_ERROR = 'This document could not be loaded. Please try again.';
const dbError = { message: 'relation "towns" does not exist (42P01)' };

const ROW = {
  document_id: 7,
  meeting_id: 42,
  town_id: 3,
  title: 'City Council Agenda Packet',
  document_type: 'Agenda',
  source_url: 'https://salem.civicclerk.com/event/42/files/7',
  retrieved_at: '2026-10-01T12:00:00+00:00',
  summary_status: 'Pending',
  summary_text: null,
  summary_generated_at: null,
};

function open() {
  return GET(new Request('http://localhost/api/documents/7', { headers: { authorization: 'Bearer valid-token' } }), { params: { id: '7' } });
}

function callsTo(table: string) {
  return db.calls.filter((call) => call.table === table);
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  // No PDF_LINK_SECRET is set, so the route logs that no PDF link is shown; not under test here.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db.calls.length = 0;
  db.results = {
    'documents.select': { data: ROW, error: null },
    'towns.select': { data: { name: 'Salem' }, error: null },
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('GET /api/documents/[id]: town name (SRS-212.2)', () => {
  it('returns the town name of a document retrieved from Salem, next to the existing fields', async () => {
    const response = await open();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.document.town_name).toBe('Salem');
    expect(body.document).toMatchObject({ document_id: 7, town_id: 3, title: 'City Council Agenda Packet', summary_status: 'Pending', pdf_url: null });
  });

  it('reads the name of the document\'s own town, one row, by town_id', async () => {
    await open();

    expect(callsTo('towns')).toEqual([
      { table: 'towns', method: 'select', args: ['name'] },
      { table: 'towns', method: 'eq', args: ['town_id', 3] },
      { table: 'towns', method: 'maybeSingle', args: [] },
    ]);
  });

  it('returns town_name null, and still 200, when the town row has no name', async () => {
    db.results['towns.select'] = { data: { name: null }, error: null };
    const noName = await open();
    db.results['towns.select'] = { data: null, error: null };
    const noRow = await open();

    expect(noName.status).toBe(200);
    expect((await noName.json()).document.town_name).toBeNull();
    expect(noRow.status).toBe(200);
    expect((await noRow.json()).document.town_name).toBeNull();
  });

  it('returns 500 with the fixed message, not the database error, when the towns read fails', async () => {
    db.results['towns.select'] = { data: null, error: dbError };

    const response = await open();
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: LOAD_ERROR });
    expect(text).not.toContain(dbError.message);
    expect(text).not.toContain('42P01');
  });

  it('does not read towns for a document that does not exist, and keeps the 404', async () => {
    db.results['documents.select'] = { data: null, error: null };

    const response = await open();

    expect(response.status).toBe(404);
    expect(callsTo('towns')).toEqual([]);
  });
});

function loadedDocument(town_name: string | null): DocumentIdentification {
  return {
    document_id: 7, meeting_id: 42, town_id: 3, town_name, title: 'City Council Agenda Packet', document_type: 'Agenda',
    source_url: ROW.source_url, retrieved_at: ROW.retrieved_at, summary_status: 'Complete',
    summary_text: 'First paragraph.', summary_generated_at: '2026-10-02T08:30:00+00:00', pdf_url: null,
  };
}

// Vitest compiles this project's JSX to React.createElement, and the page does
// not import React, so React is stubbed as a global for the render.
function render(town_name: string | null): string {
  hook.state = { status: 'loaded', document: loadedDocument(town_name) };
  return renderToStaticMarkup(React.createElement(DocumentDetailPage, { params: { id: '7' } }));
}

// The chip is the span just before the retrieval time, in the row above the title.
function chipText(markup: string): string | null {
  const match = markup.match(/<span\b[^>]*>(?:<svg\b[\s\S]*?<\/svg>)?([^<]*)<\/span><p\b[^>]*>Retrieved /);
  return match ? match[1] : null;
}

describe('Document detail page: town tag (SRS-212.2)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hook.state = { status: 'loading' };
  });

  it('shows "Salem" on the detail page of a document retrieved from Salem\'s CivicClerk portal', () => {
    const markup = render('Salem');

    expect(chipText(markup)).toBe('Salem');
    expect(markup.indexOf('>Salem<')).toBeLessThan(markup.indexOf('</h1>'));
  });

  it('shows the town as readable text, with the icon hidden from assistive technology and no color needed', () => {
    const markup = render('Salem');
    const chip = markup.match(/<span\b[^>]*>(?:<svg\b[\s\S]*?<\/svg>)?Salem<\/span>/)?.[0] ?? '';

    expect(chip).toContain('aria-hidden="true"');
    expect(chip.replace(/<svg\b[\s\S]*?<\/svg>/, '').replace(/<[^>]+>/g, '')).toBe('Salem');
  });

  it('keeps the summary directly after the title (SRS-205.1)', () => {
    const markup = render('Salem');
    const afterTitle = markup.slice(markup.indexOf('</h1>') + 5);

    expect(afterTitle).toMatch(/^(<p>[\s\S]*?<\/p>)?<section\b[^>]*aria-labelledby="summary-heading"/);
    expect(markup.indexOf('Salem')).toBeLessThan(markup.indexOf('</h1>'));
  });

  it('shows no town chip, and no empty one, when the town has no name', () => {
    const markup = render(null);

    expect(chipText(markup)).toBeNull();
    expect(markup).not.toContain('null');
    expect(markup).not.toMatch(/<span\b[^>]*><\/span>/);
  });
});
