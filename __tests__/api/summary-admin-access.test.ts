import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SummaryProgressState } from '../../app/admin/summaries/useSummaryProgress';

// @types/react-dom is not installed, so react-dom/server is loaded with only the
// one function this file uses typed here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

// A small stand-in for the two tables the route reads: user_accounts answers the role
// check, documents answers an exact head count of the rows that match its eq filters.
const db = vi.hoisted(() => ({
  roles: {} as Record<string, string>,
  documents: [] as { summary_status: string }[],
  tablesRead: [] as string[],
}));

// The page gets its data only through these hooks, so each is replaced by whatever
// state a test sets. No fetch, no localStorage, no effects. progressCalls counts how
// often the page asked for the counts.
const hooks = vi.hoisted(() => ({
  isAdministrator: null as boolean | null,
  progress: { status: 'loading' } as SummaryProgressState,
  progressCalls: 0,
}));

vi.mock('../../app/admin/retrieval/useIsAdministrator', () => ({ useIsAdministrator: () => hooks.isAdministrator }));
vi.mock('../../app/admin/summaries/useSummaryProgress', () => ({
  useSummaryProgress: () => {
    hooks.progressCalls += 1;
    return hooks.progress;
  },
}));

vi.mock('../../lib/supabase', () => {
  function from(table: string) {
    db.tablesRead.push(table);
    const filters: { column: string; value: unknown }[] = [];
    let userId: unknown = null;
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq(column: string, value: unknown) {
        filters.push({ column, value });
        if (column === 'user_id') userId = value;
        return builder;
      },
      maybeSingle() {
        const role = db.roles[String(userId)];
        return Promise.resolve({ data: role === undefined ? null : { account_role: role }, error: null });
      },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        const matching = db.documents.filter((row) =>
          filters.every((filter) => (row as Record<string, unknown>)[filter.column] === filter.value),
        );
        return Promise.resolve({ count: matching.length, error: null }).then(resolve, reject);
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
          if (token === 'org-token') return { data: { user: { id: 'org-1', email: 'org@example.com' } }, error: null };
          return { data: { user: null }, error: { message: 'Invalid token' } };
        }),
      },
      from,
    })),
  };
});

import { GET } from '../../app/api/summaries/progress/route';
import SummaryProgressPage from '../../app/(app)/admin/summaries/page';
import { ACCESS_DENIED_MESSAGE } from '../../app/admin/summaries/accessMessages';

const DENIED = 'Only a system administrator can view summary progress.';

function rows(complete: number, pending: number, failed: number) {
  const out: { summary_status: string }[] = [];
  for (const [status, n] of [['Complete', complete], ['Pending', pending], ['Failed', failed]] as const) {
    for (let i = 0; i < n; i++) out.push({ summary_status: status });
  }
  return out;
}

function request(token: string | null) {
  return GET(new Request('http://localhost/api/summaries/progress', { headers: token ? { authorization: `Bearer ${token}` } : {} }));
}

describe('GET /api/summaries/progress: admin-only access (SRS-217.4)', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    db.tablesRead.length = 0;
    db.roles = { 'admin-1': 'System administrator', 'resident-1': 'Resident', 'org-1': 'Organization' };
    db.documents = rows(40, 6, 2);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns the counts to a system administrator', async () => {
    const response = await request('admin-token');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ complete: 40, pending: 6, failed: 2 });
  });

  it.each([['resident-token'], ['org-token']])('returns 403 with a fixed message and no counts to %s', async (token) => {
    const response = await request(token);
    const text = await response.text();

    expect(response.status).toBe(403);
    expect(JSON.parse(text)).toEqual({ error: DENIED });
    for (const count of ['40', '"complete"', '"pending"', '"failed"']) expect(text).not.toContain(count);
  });

  it('never reads a document count for a resident', async () => {
    await request('resident-token');

    expect(db.tablesRead).not.toContain('documents');
  });

  it('returns 401, with no counts, when signed out or when the token is invalid', async () => {
    for (const token of [null, 'bad-token']) {
      const response = await request(token);

      expect(response.status).toBe(401);
      expect(Object.keys(await response.json())).toEqual(['error']);
    }
    expect(db.tablesRead).not.toContain('documents');
  });

  it('gives a resident the same answer however the counts look', async () => {
    db.documents = [];
    const empty = await request('resident-token');
    db.documents = rows(500, 500, 500);
    const full = await request('resident-token');

    expect(empty.status).toBe(403);
    expect(full.status).toBe(403);
    expect(await empty.text()).toBe(await full.text());
  });
});

// Vitest compiles this project's JSX to React.createElement, and the page does
// not import React, so React is stubbed as a global for the render.
function render(): string {
  return renderToStaticMarkup(React.createElement(SummaryProgressPage));
}

const COUNT_LINES = /Summarized:|Pending:|Failed:/;

describe('Summary progress page: admin-only access (SRS-217.4)', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
    hooks.progressCalls = 0;
    hooks.progress = { status: 'loaded', progress: { complete: 40, pending: 6, failed: 2 } };
  });

  afterEach(() => {
    hooks.isAdministrator = null;
    hooks.progress = { status: 'loading' };
  });

  it('shows a resident the access-denied message and no counts', () => {
    hooks.isAdministrator = false;

    const markup = render();

    expect(markup).toContain(ACCESS_DENIED_MESSAGE);
    expect(markup).toMatch(/role="alert"[^>]*>Access denied\./);
    expect(markup).not.toMatch(COUNT_LINES);
    expect(markup).not.toContain('<h1');
  });

  it('never asks for the counts on a resident\'s page, so none can appear even for a moment', () => {
    hooks.isAdministrator = false;
    render();

    expect(hooks.progressCalls).toBe(0);
  });

  it('shows neither the counts nor the denial while the role is still unknown', () => {
    hooks.isAdministrator = null;

    const markup = render();

    expect(markup).not.toMatch(COUNT_LINES);
    expect(markup).not.toContain('Access denied');
    expect(hooks.progressCalls).toBe(0);
  });

  it('shows an administrator the counts and no access-denied message', () => {
    hooks.isAdministrator = true;

    const markup = render();

    expect(markup).toContain('>Summarized: 40</p>');
    expect(markup).toContain('>Pending: 6</p>');
    expect(markup).toContain('>Failed: 2</p>');
    expect(markup).not.toContain('Access denied');
    expect(hooks.progressCalls).toBe(1);
  });
});
