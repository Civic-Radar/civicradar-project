import { readFileSync } from 'fs';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// #859: the meetings routes read with the service role key, so they must
// refuse a request without a valid sign-in before reading anything.

const db = vi.hoisted(() => ({
  tablesRead: [] as string[],
  validToken: 'valid-token',
}));

vi.mock('../../lib/supabase', () => {
  // Answers every read with one row (or a list of one), and records the table.
  function chain(table: string) {
    db.tablesRead.push(table);
    const row =
      table === 'meetings'
        ? { meeting_id: 42, town_id: 1, body_id: null, title: 'City Council Regular Meeting', unlisted_at: null }
        : table === 'towns'
          ? { town_id: 1, name: 'Salem', meeting_time_zone: 'America/New_York', provides_agenda_items: false }
          : { meeting_id: 42 };
    const builder: Record<string, unknown> = {};
    for (const op of ['select', 'eq', 'is', 'in', 'order', 'range']) builder[op] = () => builder;
    builder.maybeSingle = async () => ({ data: row, error: null });
    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [row], error: null }).then(resolve);
    return builder;
  }

  return {
    getSupabaseClient: vi.fn(() => ({
      auth: {
        getUser: vi.fn(async (token: string) =>
          token === db.validToken
            ? { data: { user: { id: 'user-1' } }, error: null }
            : { data: { user: null }, error: { message: 'invalid JWT' } },
        ),
      },
      from: vi.fn((table: string) => chain(table)),
    })),
  };
});

vi.mock('../../lib/summaries/processPendingSummaries', () => ({
  processPendingSummaries: vi.fn(),
}));

import { GET as listMeetings } from '../../app/api/meetings/route';
import { GET as getMeeting } from '../../app/api/meetings/[id]/route';
import { POST as processSummaries } from '../../app/api/summaries/process/route';
import { processPendingSummaries } from '../../lib/summaries/processPendingSummaries';

function request(path: string, token?: string) {
  return new Request(`http://localhost${path}`, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
}

beforeEach(() => {
  db.tablesRead = [];
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('GET /api/meetings needs a sign-in (#859)', () => {
  it('returns 401 and reads nothing when no token is sent', async () => {
    const response = await listMeetings(request('/api/meetings'));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
    expect(db.tablesRead).toEqual([]);
  });

  it('returns 401 and reads nothing for an invalid or expired token', async () => {
    const response = await listMeetings(request('/api/meetings', 'expired-token'));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Invalid or expired token.' });
    expect(db.tablesRead).toEqual([]);
  });

  it('returns 401 for a header that is not a Bearer token', async () => {
    const response = await listMeetings(
      new Request('http://localhost/api/meetings', { headers: { Authorization: 'valid-token' } }),
    );

    expect(response.status).toBe(401);
    expect(db.tablesRead).toEqual([]);
  });

  it('still returns the towns and meetings to a signed-in user', async () => {
    const response = await listMeetings(request('/api/meetings', 'valid-token'));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.towns).toHaveLength(1);
    expect(body.meetings).toEqual([expect.objectContaining({ meeting_id: 42, document_count: 1 })]);
  });
});

describe('GET /api/meetings/[id] needs a sign-in (#859)', () => {
  it('returns 401 and reads nothing when no token is sent', async () => {
    const response = await getMeeting(request('/api/meetings/42'), { params: { id: '42' } });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
    expect(db.tablesRead).toEqual([]);
  });

  it('returns 401 and reads nothing for an invalid or expired token', async () => {
    const response = await getMeeting(request('/api/meetings/42', 'expired-token'), { params: { id: '42' } });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Invalid or expired token.' });
    expect(db.tablesRead).toEqual([]);
  });

  it('checks the sign-in before the meeting id, so an unknown caller learns nothing', async () => {
    const response = await getMeeting(request('/api/meetings/abc'), { params: { id: 'abc' } });

    expect(response.status).toBe(401);
  });

  it('still returns the meeting to a signed-in user', async () => {
    const response = await getMeeting(request('/api/meetings/42', 'valid-token'), { params: { id: '42' } });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.meeting).toEqual(expect.objectContaining({ meeting_id: 42, town_name: 'Salem' }));
  });
});

describe('The meetings pages send the sign-in (#859)', () => {
  const source = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');

  it.each([
    ['app/(app)/meetings/useMeetingsList.ts', "fetch('/api/meetings', {"],
    ['app/(app)/meetings/[id]/useMeetingDetails.ts', 'fetch(`/api/meetings/${encodeURIComponent(id)}`, {'],
  ])('%s sends Authorization: Bearer with the meetings request', (file, call) => {
    const code = source(file);
    const start = code.indexOf(call);
    expect(start).toBeGreaterThan(-1);
    // The options object of that fetch call.
    const options = code.slice(start, code.indexOf('}),', start) + 3);
    expect(options).toContain('Authorization: `Bearer ${token}`');
  });
});

describe('POST /api/summaries/process read error (#859)', () => {
  it('logs the database error and returns a fixed message', async () => {
    const TELLING = 'relation "public.document_summary_attempts" does not exist';
    vi.stubEnv('SUMMARY_PROCESS_SECRET', 'test-process-secret');
    vi.mocked(processPendingSummaries).mockResolvedValueOnce({ kind: 'read_failed', message: TELLING });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await processSummaries(
      new Request('http://localhost/api/summaries/process', {
        method: 'POST',
        headers: { 'x-summary-process-secret': 'test-process-secret' },
      }),
    );

    expect(response.status).toBe(500);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ error: 'Pending documents could not be read. Please try again.' });
    expect(text).not.toContain('document_summary_attempts');
    expect(logged.mock.calls.flat().join(' ')).toContain(TELLING);
  });
});
