// Tests for SRS-310.4, AO, Access after sign-out:
// "The system shall deny requests for saved extractions made with a session
//  after the user has signed out of that session."
//
// Acceptance: Given the user signed out of a session, When a request for saved
// extractions is sent with that session, Then the request is denied.
//
// These tests mock Supabase. __tests__/security/sign-out.session.test.ts checks
// the same rule against the real Supabase project.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SIGN_OUT_TIMEOUT_MS, endServerSession } from '../../lib/signOut';

// A fake Supabase Auth: a token works until its session is signed out.
const ended = new Set<string>();
const signOut = vi.fn(async (token: string, scope: string) => {
  void scope;
  if (token === 'expired-token') return { error: { status: 401, message: 'invalid JWT' } };
  if (token === 'broken') return { error: { status: 500, message: 'database down' } };
  ended.add(token);
  return { error: null };
});

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    auth: {
      admin: { signOut },
      getUser: vi.fn(async (token: string) =>
        ended.has(token)
          ? { data: { user: null }, error: { status: 403, message: 'Session from session_id claim in JWT does not exist' } }
          : { data: { user: { id: 'user-a' } }, error: null }),
    },
    from: () => {
      const query: Record<string, unknown> = {
        select: () => query, eq: () => query, in: () => query, lt: () => query, gte: () => query, order: () => query, update: () => query,
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(resolve),
      };
      return query;
    },
  })),
}));

import { POST as logout } from '../../app/api/auth/logout/route';
import { GET as listExtractions } from '../../app/api/extractions/route';

const withToken = (url: string, token: string, method = 'GET') =>
  new Request(url, { method, headers: { Authorization: `Bearer ${token}` } });

beforeEach(() => { ended.clear(); signOut.mockClear(); });

describe('SRS-310.4: a signed-out session cannot read saved extractions', () => {
  it('the saved extractions request works before signing out', async () => {
    const res = await listExtractions(withToken('http://localhost/api/extractions?saved=1', 'session-1'));
    expect(res.status).toBe(200);
  });

  it('after signing out, the same session is denied (the acceptance example)', async () => {
    expect((await logout(withToken('http://localhost/api/auth/logout', 'session-1', 'POST'))).status).toBe(200);
    const res = await listExtractions(withToken('http://localhost/api/extractions?saved=1', 'session-1'));
    expect(res.status).toBe(401);
    expect(await res.json()).not.toHaveProperty('extractions');
  });

  it('ends only the session that signed out, not the user\'s other devices', async () => {
    await logout(withToken('http://localhost/api/auth/logout', 'session-1', 'POST'));
    expect(signOut).toHaveBeenCalledWith('session-1', 'local');
    expect((await listExtractions(withToken('http://localhost/api/extractions?saved=1', 'session-2'))).status).toBe(200);
  });

  it('a request with no token is refused with 401 and ends nothing', async () => {
    const res = await logout(new Request('http://localhost/api/auth/logout', { method: 'POST' }));
    expect(res.status).toBe(401);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('a request with a malformed Authorization header is refused with 401', async () => {
    const res = await logout(new Request('http://localhost/api/auth/logout', { method: 'POST', headers: { Authorization: 'session-1' } }));
    expect(res.status).toBe(401);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('an expired or already ended session is refused with 401', async () => {
    expect((await logout(withToken('http://localhost/api/auth/logout', 'expired-token', 'POST'))).status).toBe(401);
  });

  it('the page still forgets the token when the server refuses it', async () => {
    const ok = await endServerSession('expired-token', async () => new Response('{}', { status: 401 }));
    expect(ok).toBe(false);
  });

  it('reports a server error without its details', async () => {
    const res = await logout(withToken('http://localhost/api/auth/logout', 'broken', 'POST'));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('database down');
  });
});

describe('SRS-310.4: the Log out button ends the session on the server first', () => {
  it('sends the token to /api/auth/logout', async () => {
    const calls: [string, RequestInit][] = [];
    const ok = await endServerSession('session-1', async (url, init) => { calls.push([url, init]); return new Response('{}'); });
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('/api/auth/logout');
    expect(calls[0][1].method).toBe('POST');
    expect((calls[0][1].headers as Record<string, string>).Authorization).toBe('Bearer session-1');
  });

  it('sends nothing when there is no saved session', async () => {
    const fetchFn = vi.fn();
    expect(await endServerSession(null, fetchFn)).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('does not get stuck when there is no connection', async () => {
    expect(await endServerSession('session-1', async () => { throw new TypeError('Failed to fetch'); })).toBe(false);
  });

  it('gives up after a few seconds if the server does not answer', async () => {
    vi.useFakeTimers();
    const hang = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    const result = endServerSession('session-1', hang);
    await vi.advanceTimersByTimeAsync(SIGN_OUT_TIMEOUT_MS);
    expect(await result).toBe(false);
    vi.useRealTimers();
  });

  it('the sidebar ends the session before forgetting the token and leaving', () => {
    const sidebar = readFileSync(join(process.cwd(), 'app/components/Sidebar.tsx'), 'utf8').replace(/\r\n/g, '\n');
    const body = sidebar.slice(sidebar.indexOf('async function logOut()'), sidebar.indexOf('window.location.replace("/");'));
    const endAt = body.indexOf('await endServerSession(token);');
    expect(endAt).toBeGreaterThan(-1);
    expect(endAt).toBeLessThan(body.indexOf('localStorage.removeItem("access_token")'));
    expect(sidebar).toContain('disabled={loggingOut}');
  });
});
