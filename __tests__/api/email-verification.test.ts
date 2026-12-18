import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { POST as register } from '../../app/api/auth/register/route';
import { POST as login } from '../../app/api/auth/login/route';
import { submitResidentEmail } from '../../lib/emailDelivery';
import { confirmVerification, requestVerification, startSession } from '../../lib/verificationLinks';
import { getSupabaseClient } from '../../lib/supabase';

const email = 'resident@example.com';
const user = { id: 'resident', email, email_confirmed_at: '2026-01-01', app_metadata: {} };
const client = {
  auth: {
    admin: { createUser: vi.fn(), getUserById: vi.fn(), updateUserById: vi.fn() },
    signInWithPassword: vi.fn(), getUser: vi.fn(),
  },
  rpc: vi.fn(),
  from: () => ({ select: () => ({ eq: () => ({ data: [{ upcoming_delivery: 'Both', delivery_state: 'Active' }], error: null }) }) }),
};
vi.mock('../../lib/supabase', () => ({ getSupabaseClient: () => client }));
const request = (body: unknown = { email, password: 'test-only' }) =>
  new Request('http://localhost', { method: 'POST', body: JSON.stringify(body) });

describe('SRS-407.6', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client.auth.admin.getUserById.mockResolvedValue({ data: { user } });
    client.auth.admin.createUser.mockResolvedValue({ data: { user } });
  });

  it('creates an unconfirmed account and asks for verification', async () => {
    const response = await register(request());
    expect(client.auth.admin.createUser).toHaveBeenCalledWith(expect.objectContaining({
      email_confirm: false, app_metadata: { requires_email_verification: true },
    }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ verificationSent: false });
  });

  it('withholds a session for a pending new account even with an auto-confirmed timestamp', async () => {
    client.auth.signInWithPassword.mockResolvedValue({ data: { user: { ...user, app_metadata: { requires_email_verification: true } } } });
    expect((await login(request())).status).toBe(401);
  });

  it.each(['upcoming', 'digest'] as const)('blocks %s for legacy and changed addresses', async kind => {
    const submit = vi.fn();
    for (const verified_email of [undefined, 'old@example.com']) {
      client.auth.admin.getUserById.mockResolvedValue({ data: { user: { ...user, app_metadata: { verified_email } } } });
      const target = kind === 'digest' ? { kind, digestId: 1 } : { kind, alertId: 1 };
      await submitResidentEmail(getSupabaseClient()!, user.id, target, submit);
    }
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('verification links', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('uses a trusted app URL, a single random token and both email formats', async () => {
    vi.stubEnv('RESEND_API_KEY', 'fake');
    vi.stubEnv('EMAIL_FROM', 'Civic Radar <test@example.com>');
    vi.stubEnv('APP_URL', 'https://example.com');
    const send = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', send);
    client.rpc.mockResolvedValueOnce({ data: email });
    expect(await requestVerification(getSupabaseClient()!, email, user.id)).toBe(true);
    const mail = JSON.parse(send.mock.calls[0][1].body);
    const token = mail.text.match(/https:\/\/example.com\/verify-email#([a-f0-9]{64})/)[1];
    expect(mail.to).toBe(email);
    expect(mail.html).toContain(`href="https://example.com/verify-email#${token}"`);
    expect(client.rpc).toHaveBeenLastCalledWith('issue_email_verification', {
      address: email, digest_hex: createHash('sha256').update(token).digest('hex'), resident_id: user.id,
    });
    client.rpc.mockResolvedValueOnce({ data: null });
    await requestVerification(getSupabaseClient()!, email, null);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('issues no link and contacts no provider when EMAIL_FROM is malformed (bug #1215)', async () => {
    vi.stubEnv('RESEND_API_KEY', 'fake');
    vi.stubEnv('EMAIL_FROM', 'Civic Radar test@example.com');
    vi.stubEnv('APP_URL', 'https://example.com');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    client.rpc.mockClear();
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    expect(await requestVerification(getSupabaseClient()!, email, user.id)).toBe(false);
    expect(client.rpc).not.toHaveBeenCalledWith('issue_email_verification', expect.anything());
    expect(send).not.toHaveBeenCalled();
  });

  it('consumes an unexpired link only once and checks the current address', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T12:30:00Z'));
    const result = vi.fn()
      .mockResolvedValueOnce({ data: { user_id: user.id, email: 'old@example.com' } })
      .mockResolvedValueOnce({ data: { user_id: user.id, email } })
      .mockResolvedValueOnce({ data: null });
    const query = {
      delete: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), gt: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(), maybeSingle: result,
    };
    vi.spyOn(client, 'from').mockReturnValue(query);
    client.auth.admin.getUserById.mockResolvedValue({ data: { user } });
    client.auth.admin.updateUserById.mockResolvedValue({ error: null });
    const confirm = () => confirmVerification(getSupabaseClient()!, 'a'.repeat(64));
    expect(await confirm()).toBeNull();
    expect(await confirm()).toEqual({ userId: user.id, email });
    expect(await confirm()).toBeNull();
    expect(query.delete).toHaveBeenCalledTimes(3);
    expect(query.gt).toHaveBeenCalledWith('issued_at', '2026-12-16T12:00:00.000Z');
    expect(client.auth.admin.updateUserById).toHaveBeenCalledTimes(1);
    expect(client.auth.admin.updateUserById).toHaveBeenCalledWith(user.id, {
      email_confirm: true, app_metadata: { verified_email: email, requires_email_verification: false },
    });
  });

  it('opens a session for the verified address through a separate client', async () => {
    const admin = { auth: { admin: { generateLink: vi.fn().mockResolvedValue({ data: { properties: { hashed_token: 'hashed' } }, error: null }) } } };
    const fresh = { auth: { verifyOtp: vi.fn().mockResolvedValue({ data: { session: { access_token: 'session-token' } }, error: null }) } };
    expect(await startSession(admin as never, fresh as never, email)).toBe('session-token');
    expect(admin.auth.admin.generateLink).toHaveBeenCalledWith({ type: 'magiclink', email });
    expect(fresh.auth.verifyOtp).toHaveBeenCalledWith({ type: 'email', token_hash: 'hashed' });

    fresh.auth.verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: { message: 'expired' } });
    expect(await startSession(admin as never, fresh as never, email)).toBeNull();
    admin.auth.admin.generateLink.mockResolvedValueOnce({ data: { properties: null }, error: { message: 'no' } });
    expect(await startSession(admin as never, fresh as never, email)).toBeNull();
  });
});
