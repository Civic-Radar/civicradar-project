// SRS-405.6: POST /api/alerts/seen marks the signed-in resident's alerts as seen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Result = { data?: unknown; error: { message: string } | null };

const db = vi.hoisted(() => ({
  results: {} as Record<string, Result>,
  rpcCalls: [] as { name: string; args: unknown }[],
}));

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: {
      getUser: vi.fn(async (token: string) => {
        if (token === 'valid-token') {
          return { data: { user: { id: 'user-123', email: 'resident@example.com' } }, error: null };
        }
        return { data: { user: null }, error: { message: 'Invalid token' } };
      }),
    },
    rpc: vi.fn(async (name: string, args: unknown) => {
      db.rpcCalls.push({ name, args });
      return db.results[name] ?? { data: null, error: null };
    }),
  })),
}));

import { POST } from '../../app/api/alerts/seen/route';

function req(body: unknown, token: string | null = 'valid-token') {
  return new Request('http://localhost/api/alerts/seen', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.rpcCalls.length = 0;
  db.results = {};
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('POST /api/alerts/seen (SRS-405.6)', () => {
  it('returns 401 without a token or with an invalid one', async () => {
    expect((await POST(req({ alertIds: [1] }, null))).status).toBe(401);
    expect((await POST(req({ alertIds: [1] }, 'bad-token'))).status).toBe(401);
    expect(db.rpcCalls).toEqual([]);
  });

  it('marks the alerts for the resident in the token and says how many were new', async () => {
    db.results.mark_alerts_seen = { data: 2, error: null };
    const response = await POST(req({ alertIds: [7, 8, 7], userId: 'someone-else' }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ marked: 2 });
    expect(db.rpcCalls).toEqual([{ name: 'mark_alerts_seen', args: { p_user_id: 'user-123', p_alert_ids: [7, 8] } }]);
  });

  it('returns 400 for a body without valid alert ids', async () => {
    for (const body of ['not json', {}, { alertIds: [] }, { alertIds: ['7'] }]) {
      const response = await POST(req(body));
      expect(response.status).toBe(400);
    }
    expect(db.rpcCalls).toEqual([]);
  });

  it('returns 500 with a plain message when the alerts cannot be saved', async () => {
    db.results.mark_alerts_seen = { data: null, error: { message: 'function mark_alerts_seen does not exist' } };
    const response = await POST(req({ alertIds: [7] }));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Your alerts could not be marked as seen. Please try again.' });
  });
});
