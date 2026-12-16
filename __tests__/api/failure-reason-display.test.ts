import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentListEntry } from '../../app/(app)/documents/useDocuments';

// SRS-217.5 and SRS-217.6: the summarization progress page shows why each
// Failed document's last summary attempt failed, and "Reason not recorded"
// when it has no reason. Only a system administrator can read the reasons.

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type AttemptRow = { attempt_id: number; document_id: number; attempt_number: number; failure_reason: string | null };

// A stand-in for the three tables the route reads. documents and
// summary_attempts answer eq, in and range like PostgREST.
const db = vi.hoisted(() => ({
  roles: {} as Record<string, string>,
  documents: [] as { document_id: number; summary_status: string }[],
  attempts: [] as AttemptRow[],
  failRead: null as string | null,
}));

const hooks = vi.hoisted(() => ({
  documents: [] as unknown[],
  reasons: { loaded: false, reasons: {} } as { loaded: boolean; reasons: Record<string, string | null> },
}));

vi.mock('../../app/(app)/documents/useDocuments', () => ({
  useDocuments: () => ({ status: 'loaded', documents: hooks.documents }),
}));
vi.mock('../../app/admin/summaries/useFailureReasons', () => ({ useFailureReasons: () => hooks.reasons }));

vi.mock('../../lib/supabase', () => {
  function from(table: string) {
    const filters: ((row: Record<string, unknown>) => boolean)[] = [];
    let userId: unknown = null;
    let range: [number, number] = [0, 999];
    const builder: Record<string, unknown> = {
      select: () => builder,
      order: () => builder,
      eq(column: string, value: unknown) {
        if (column === 'user_id') userId = value;
        filters.push((row) => row[column] === value);
        return builder;
      },
      in(column: string, values: unknown[]) {
        filters.push((row) => values.includes(row[column]));
        return builder;
      },
      range(start: number, end: number) {
        range = [start, end];
        return builder;
      },
      maybeSingle() {
        const role = db.roles[String(userId)];
        return Promise.resolve({ data: role === undefined ? null : { account_role: role }, error: null });
      },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        if (db.failRead === table) return Promise.resolve({ data: null, error: { message: 'read failed' } }).then(resolve, reject);
        const rows = (table === 'documents' ? db.documents : db.attempts) as Record<string, unknown>[];
        const matching = rows.filter((row) => filters.every((f) => f(row))).slice(range[0], range[1] + 1);
        return Promise.resolve({ data: matching, error: null }).then(resolve, reject);
      },
    };
    return builder;
  }
  return {
    getSupabaseClient: vi.fn(() => ({
      auth: {
        getUser: vi.fn(async (token: string) => {
          if (token === 'admin-token') return { data: { user: { id: 'admin-1' } }, error: null };
          if (token === 'resident-token') return { data: { user: { id: 'resident-1' } }, error: null };
          return { data: { user: null }, error: { message: 'Invalid token' } };
        }),
      },
      from,
    })),
  };
});

import { GET } from '../../app/api/summaries/failure-reasons/route';
import SummaryQueue from '../../app/(app)/admin/summaries/SummaryQueue';

function request(token?: string) {
  return new Request('http://localhost/api/summaries/failure-reasons', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

function doc(id: number, title: string, status: DocumentListEntry['summary_status']) {
  return { document_id: id, title, summary_status: status, document_type: 'Packet', town_name: 'Salem' };
}

describe('GET /api/summaries/failure-reasons (SRS-217.5, SRS-217.6)', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    db.roles = { 'admin-1': 'System administrator', 'resident-1': 'Resident' };
    db.failRead = null;
    db.documents = [
      { document_id: 41, summary_status: 'Failed' },
      { document_id: 42, summary_status: 'Failed' },
      { document_id: 43, summary_status: 'Complete' },
    ];
    db.attempts = [
      { attempt_id: 1, document_id: 41, attempt_number: 1, failure_reason: 'AI rate limit' },
      { attempt_id: 2, document_id: 41, attempt_number: 2, failure_reason: 'AI rate limit' },
      { attempt_id: 3, document_id: 41, attempt_number: 3, failure_reason: 'File too large' },
      { attempt_id: 4, document_id: 42, attempt_number: 1, failure_reason: null },
      { attempt_id: 5, document_id: 43, attempt_number: 1, failure_reason: null },
    ];
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns the last attempt's reason for each Failed document, and null where none was recorded", async () => {
    const res = await GET(request('admin-token'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reasons: { '41': 'File too large', '42': null } });
  });

  it('never returns reasons to a resident', async () => {
    const res = await GET(request('resident-token'));
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).not.toContain('File too large');
  });

  it('answers 401 with no token', async () => {
    expect((await GET(request())).status).toBe(401);
  });

  it('answers 500, not a partial list, when the attempts cannot be read', async () => {
    db.failRead = 'summary_attempts';
    const res = await GET(request('admin-token'));
    expect(res.status).toBe(500);
    expect(await res.json()).not.toHaveProperty('reasons');
  });
});

describe('summary queue failure reasons (SRS-217.5, SRS-217.6)', () => {
  beforeEach(() => {
    hooks.documents = [
      doc(41, 'Council Packet', 'Failed'),
      doc(42, 'Planning Agenda', 'Failed'),
      doc(43, 'Board Minutes', 'Complete'),
    ];
  });

  function render() {
    return renderToStaticMarkup(React.createElement(SummaryQueue));
  }

  it('shows the reason next to a Failed document', () => {
    hooks.reasons = { loaded: true, reasons: { '41': 'File too large', '42': null } };
    const markup = render();
    expect(markup).toMatch(/Council Packet<\/a>.*File too large.*Failed/s);
  });

  it('shows Reason not recorded for a Failed document with no reason', () => {
    hooks.reasons = { loaded: true, reasons: { '41': 'File too large', '42': null } };
    expect(render()).toMatch(/Planning Agenda<\/a>.*Reason not recorded.*Failed/s);
  });

  it('shows no reason on a Complete document', () => {
    hooks.reasons = { loaded: true, reasons: { '41': 'File too large', '42': null } };
    const markup = render();
    const complete = markup.slice(markup.indexOf('Board Minutes'));
    expect(complete).not.toContain('Reason not recorded');
    expect(complete).not.toContain('File too large');
  });

  it('shows no reason text while reasons are not loaded', () => {
    hooks.reasons = { loaded: false, reasons: {} };
    const markup = render();
    expect(markup).not.toContain('Reason not recorded');
    expect(markup).not.toContain('File too large');
  });
});
