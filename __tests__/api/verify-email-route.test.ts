import { beforeEach, describe, expect, it, vi } from 'vitest';

// SRS-407.6: the verification route that the email link and the resend buttons call.
const links = vi.hoisted(() => ({ confirmVerification: vi.fn(), requestVerification: vi.fn(), startSession: vi.fn() }));
const auth = vi.hoisted(() => ({ getAuthenticatedUser: vi.fn() }));
const account = vi.hoisted(() => ({ getUserAccountStatus: vi.fn(), recordActivity: vi.fn() }));
vi.mock('../../lib/verificationLinks', () => links);
vi.mock('../../lib/accountStatus', () => ({ getUserAccountStatus: account.getUserAccountStatus }));
vi.mock('../../lib/activity', () => ({ recordActivity: account.recordActivity }));
vi.mock('../../lib/supabase', () => ({ getSupabaseClient: () => ({}) }));
vi.mock('../../lib/residentAuth', () => ({
  getToken: (r: Request) => r.headers.get('Authorization')?.replace('Bearer ', '') || null,
  getAuthenticatedUser: auth.getAuthenticatedUser,
}));

import { POST, PUT } from '../../app/api/auth/verify-email/route';

const TOKEN = 'b'.repeat(64);
const post = (body: unknown) => POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify(body) }));
const put = (body?: unknown, token?: string) => PUT(new Request('http://localhost', {
  method: 'PUT',
  headers: token ? { Authorization: `Bearer ${token}` } : {},
  body: body === undefined ? undefined : JSON.stringify(body),
}));

describe('Verify email route (SRS-407.6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-only');
  });

  const resident = { userId: 'u1', email: 'new@example.com' };

  it('confirms a valid link once, signs the resident in, and reports a used link as 410', async () => {
    links.confirmVerification.mockResolvedValueOnce(resident).mockResolvedValueOnce(null);
    account.getUserAccountStatus.mockResolvedValue('Active');
    links.startSession.mockResolvedValue('session-token');
    const first = await post({ token: TOKEN });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ verified: true, accessToken: 'session-token' });
    expect(links.startSession).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'new@example.com');
    expect(account.recordActivity).toHaveBeenCalledWith(expect.anything(), 'u1', 'Sign-in');
    expect((await post({ token: TOKEN })).status).toBe(410);
  });

  it('verifies a suspended account but does not sign it in', async () => {
    links.confirmVerification.mockResolvedValue(resident);
    account.getUserAccountStatus.mockResolvedValue('Suspended');
    const response = await post({ token: TOKEN });
    expect(await response.json()).toEqual({ verified: true, accessToken: null });
    expect(links.startSession).not.toHaveBeenCalled();
    expect(account.recordActivity).not.toHaveBeenCalled();
  });

  it('still reports the email as verified when the sign-in step fails', async () => {
    links.confirmVerification.mockResolvedValue(resident);
    account.getUserAccountStatus.mockResolvedValue('Active');
    links.startSession.mockRejectedValue(new Error('auth down'));
    const response = await post({ token: TOKEN });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ verified: true, accessToken: null });
  });

  it('rejects a malformed token without looking it up', async () => {
    expect((await post({ token: 'not-a-token' })).status).toBe(400);
    expect((await post({})).status).toBe(400);
    expect(links.confirmVerification).not.toHaveBeenCalled();
  });

  it('lets anyone ask for a link by address, with no hint whether the account exists', async () => {
    links.requestVerification.mockResolvedValue(true);
    const response = await put({ email: ' new@example.com ' });
    expect(response.status).toBe(202);
    expect(links.requestVerification).toHaveBeenCalledWith(expect.anything(), 'new@example.com', null);
  });

  it('rejects a public request with no email address', async () => {
    expect((await put({ email: 'nope' })).status).toBe(400);
    expect(links.requestVerification).not.toHaveBeenCalled();
  });

  it('uses the signed-in account address, never one from the body', async () => {
    auth.getAuthenticatedUser.mockResolvedValue({ user: { id: 'u1', email: 'me@example.com' }, supabase: {} });
    links.requestVerification.mockResolvedValue(true);
    expect((await put({ email: 'other@example.com' }, 'valid')).status).toBe(202);
    expect(links.requestVerification).toHaveBeenCalledWith(expect.anything(), 'me@example.com', 'u1');
  });

  it('returns 401 for a bad token and 503 when sending fails', async () => {
    auth.getAuthenticatedUser.mockResolvedValue({ user: null });
    expect((await put(undefined, 'bad')).status).toBe(401);
    links.requestVerification.mockResolvedValue(false);
    expect((await put({ email: 'new@example.com' })).status).toBe(503);
  });
});
