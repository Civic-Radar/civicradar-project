import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SummaryProgressState } from '../../app/admin/summaries/useSummaryProgress';
import type { RetrievalTownsState } from '../../app/admin/retrieval/useRetrievalTowns';

// @types/react-dom is not installed, so react-dom/server is loaded with only the
// one function this file uses typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type Call = { table: string; method: string; args: unknown[] };

// A small stand-in for the two tables the route reads. user_accounts answers the role
// check; documents answers an exact head count of the rows that match its eq filters.
const db = vi.hoisted(() => ({
  roles: {} as Record<string, string | null>,
  documents: [] as { summary_status: string }[],
  calls: [] as Call[],
  failures: {} as Record<string, { message: string }>,
}));

// The pages get their data only through these hooks, so each is replaced by whatever
// state a test sets. No fetch, no localStorage, no effects.
const hooks = vi.hoisted(() => ({
  isAdministrator: null as boolean | null,
  progress: { status: 'loading' } as SummaryProgressState,
  towns: { status: 'loading' } as RetrievalTownsState,
}));

vi.mock('../../app/admin/retrieval/useIsAdministrator', () => ({ useIsAdministrator: () => hooks.isAdministrator }));
vi.mock('../../app/admin/summaries/useSummaryProgress', () => ({ useSummaryProgress: () => hooks.progress }));
vi.mock('../../app/admin/retrieval/useRetrievalTowns', () => ({ useRetrievalTowns: () => hooks.towns }));

vi.mock('../../lib/supabase', () => {
  function from(table: string) {
    const filters: { column: string; value: unknown }[] = [];
    let userId: unknown = null;
    const record = (method: string, args: unknown[]) => db.calls.push({ table, method, args });

    const builder: Record<string, unknown> = {
      select(...args: unknown[]) {
        record('select', args);
        return builder;
      },
      eq(column: string, value: unknown) {
        record('eq', [column, value]);
        filters.push({ column, value });
        if (column === 'user_id') userId = value;
        return builder;
      },
      maybeSingle() {
        record('maybeSingle', []);
        const failure = db.failures[table];
        if (failure) return Promise.resolve({ data: null, error: failure });
        const role = db.roles[String(userId)];
        return Promise.resolve({ data: role === undefined ? null : { account_role: role }, error: null });
      },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        return Promise.resolve()
          .then(() => {
            const failure = db.failures[table];
            if (failure) return { count: null, error: failure };
            const matching = db.documents.filter((row) =>
              filters.every((filter) => (row as Record<string, unknown>)[filter.column] === filter.value),
            );
            return { count: matching.length, error: null };
          })
          .then(resolve, reject);
      },
    };
    return builder;
  }

  return {
    getSupabaseClient: vi.fn(() => ({
      auth: {
        getUser: vi.fn(async (token: string) => {
          if (token === 'admin-token') return { data: { user: { id: 'admin-1', email: 'admin@example.com' } }, error: null };
          if (token === 'resident-token') return { data: { user: { id: 'resident-1', email: 'resident@example.com' } }, error: null };
          return { data: { user: null }, error: { message: 'Invalid token' } };
        }),
      },
      from,
    })),
  };
});

import { GET } from '../../app/api/summaries/progress/route';
import SummaryProgressPage from '../../app/(app)/admin/summaries/page';
import RetrievalPage from '../../app/(app)/admin/retrieval/page';

const LOAD_ERROR = 'Summary progress could not be loaded. Please try again.';
const dbError = { message: 'relation "documents" does not exist (42P01)' };

function documents(complete: number, pending = 0, failed = 0) {
  const rows: { summary_status: string }[] = [];
  for (const [status, n] of [['Complete', complete], ['Pending', pending], ['Failed', failed]] as const) {
    for (let i = 0; i < n; i++) rows.push({ summary_status: status });
  }
  return rows;
}

function progress(token: string | null = 'admin-token') {
  return GET(new Request('http://localhost/api/summaries/progress', { headers: token ? { authorization: `Bearer ${token}` } : {} }));
}

function callsTo(table: string) {
  return db.calls.filter((call) => call.table === table);
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.calls.length = 0;
  db.failures = {};
  db.roles = { 'admin-1': 'System administrator', 'resident-1': 'Resident' };
  db.documents = documents(40, 7, 3);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/summaries/progress (SRS-217.1)', () => {
  it('returns the number of documents per summary status to a system administrator', async () => {
    const response = await progress();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ complete: 40, pending: 7, failed: 3 });
  });

  it('returns 0, not null, for a status no document has', async () => {
    db.documents = documents(0, 2, 0);

    expect(await (await progress()).json()).toEqual({ complete: 0, pending: 2, failed: 0 });
  });

  it('counts the stored summary_status with an exact head count, one count per status, and writes nothing', async () => {
    await progress();

    const reads = callsTo('documents');
    expect(reads.filter((call) => call.method === 'select')).toEqual([
      { table: 'documents', method: 'select', args: ['document_id', { count: 'exact', head: true }] },
      { table: 'documents', method: 'select', args: ['document_id', { count: 'exact', head: true }] },
      { table: 'documents', method: 'select', args: ['document_id', { count: 'exact', head: true }] },
    ]);
    expect(reads.filter((call) => call.method === 'eq').map((call) => call.args)).toEqual([
      ['summary_status', 'Complete'],
      ['summary_status', 'Pending'],
      ['summary_status', 'Failed'],
    ]);
    expect(new Set(db.calls.map((call) => call.method))).toEqual(new Set(['select', 'eq', 'maybeSingle']));
  });

  it('returns 401 with no token, and reads nothing', async () => {
    const response = await progress(null);

    expect(response.status).toBe(401);
    expect(db.calls).toEqual([]);
  });

  it('returns 401 for an invalid token, and reads nothing', async () => {
    const response = await progress('bad-token');

    expect(response.status).toBe(401);
    expect(db.calls).toEqual([]);
  });

  it('returns 403 for a resident, with no counts and no documents read', async () => {
    const response = await progress('resident-token');
    const text = await response.text();

    expect(response.status).toBe(403);
    expect(JSON.parse(text)).toEqual({ error: 'Only a system administrator can view summary progress.' });
    expect(callsTo('documents')).toEqual([]);
  });

  it('returns 403 for an account with no role row', async () => {
    db.roles = {};

    expect((await progress()).status).toBe(403);
    expect(callsTo('documents')).toEqual([]);
  });

  it('returns 500, with no counts, when the role cannot be read', async () => {
    db.failures.user_accounts = { message: 'role read failed' };

    const response = await progress();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Your access could not be checked.' });
    expect(callsTo('documents')).toEqual([]);
  });

  it('returns 500 with the fixed message, not the database error, when a count fails', async () => {
    db.failures.documents = dbError;

    const response = await progress();
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: LOAD_ERROR });
    expect(text).not.toContain(dbError.message);
    expect(text).not.toContain('42P01');
  });
});

// Vitest compiles this project's JSX to React.createElement, and the pages do
// not import React, so React is stubbed as a global for the render.
function renderPage(component: () => React.ReactNode): string {
  return renderToStaticMarkup(React.createElement(component as React.FC));
}

function paragraphs(markup: string): string[] {
  return Array.from(markup.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g), ([, text]) => text.replace(/<[^>]+>/g, ''));
}

describe('Summary progress page (SRS-217.1)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
    hooks.isAdministrator = true;
  });

  afterEach(() => {
    hooks.isAdministrator = null;
    hooks.progress = { status: 'loading' };
    hooks.towns = { status: 'loading' };
  });

  it('shows "Summarized: 40" on its own line when 40 documents have Complete summaries', () => {
    hooks.progress = { status: 'loaded', progress: { complete: 40, pending: 7, failed: 3 } };

    const markup = renderPage(SummaryProgressPage);

    expect(paragraphs(markup)).toContain('Summarized: 40');
    expect(markup).toContain('>Summarized: 40</p>');
  });

  it('shows 0, not blank, when no document has a Complete summary', () => {
    hooks.progress = { status: 'loaded', progress: { complete: 0, pending: 5, failed: 1 } };

    const markup = renderPage(SummaryProgressPage);

    expect(paragraphs(markup)).toContain('Summarized: 0');
  });

  it('shows the completed, pending and failed counts, each on its own line (SRS-217.2, SRS-217.3)', () => {
    hooks.progress = { status: 'loaded', progress: { complete: 40, pending: 7, failed: 3 } };

    expect(paragraphs(renderPage(SummaryProgressPage)).filter((line) => /^(Summarized|Pending|Failed):/.test(line))).toEqual([
      'Summarized: 40',
      'Pending: 7',
      'Failed: 3',
    ]);
  });

  it('shows no count while loading, and the fixed messages when signed out or the load fails', () => {
    hooks.progress = { status: 'loading' };
    expect(renderPage(SummaryProgressPage)).not.toContain('Summarized');

    hooks.progress = { status: 'signedOut' };
    expect(paragraphs(renderPage(SummaryProgressPage))).toContain('You must be logged in to view summarization progress.');

    hooks.progress = { status: 'loadFailed' };
    const failed = renderPage(SummaryProgressPage);
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('Summarization progress could not be loaded. Please try again.');
    expect(failed).not.toContain('Summarized');
  });

  it('shows a resident the access-denied message with no heading and no count', () => {
    hooks.isAdministrator = false;
    hooks.progress = { status: 'loaded', progress: { complete: 40, pending: 7, failed: 3 } };

    const markup = renderPage(SummaryProgressPage);

    expect(markup).toContain('Access denied. Only a system administrator can view summarization progress.');
    expect(markup).not.toContain('<h1');
    expect(markup).not.toContain('Summarized');
  });

  it('shows nothing but Loading while the role is not known yet', () => {
    hooks.isAdministrator = null;
    hooks.progress = { status: 'loaded', progress: { complete: 40, pending: 7, failed: 3 } };

    const markup = renderPage(SummaryProgressPage);

    expect(markup).not.toContain('Summarized');
    expect(paragraphs(markup)).toContain('Loading…');
  });
});

describe('Retrieval page: link to the summary progress page (SRS-217.1)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
    hooks.isAdministrator = true;
    hooks.towns = { status: 'loaded', token: 'admin-token', towns: [] };
  });

  afterEach(() => {
    hooks.isAdministrator = null;
    hooks.towns = { status: 'loading' };
  });

  it('links to /admin/summaries for an administrator', () => {
    const markup = renderPage(RetrievalPage);

    expect(markup).toMatch(/<a\b[^>]*href="\/admin\/summaries"[^>]*>\s*Summarization progress\s*<\/a>/);
  });

  it('shows no link to a resident', () => {
    hooks.isAdministrator = false;

    expect(renderPage(RetrievalPage)).not.toContain('/admin/summaries');
  });
});
