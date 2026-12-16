import { afterEach, describe, expect, it, vi } from 'vitest';
import { submitResidentEmail } from '../../lib/emailDelivery';
import type { SupabaseClient } from '../../lib/residentAuth';

function database() {
  const address = 'resident@example.invalid';
  const finish = vi.fn().mockResolvedValue({ data: { submission_id: 42 }, error: null });
  const query = {
    select: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(), single: finish,
    data: [{ upcoming_delivery: 'Both', delivery_state: 'Active' }],
  };
  const db = {
    from: vi.fn(() => query),
    rpc: vi.fn().mockResolvedValue({ data: 42, error: null }),
    auth: { admin: { getUserById: async () => ({ data: { user: { email: address, app_metadata: { verified_email: address } } } }) } },
  };
  return { client: db as unknown as SupabaseClient, claim: db.rpc, query, finish };
}

const alert = { kind: 'upcoming', alertId: 7 } as const;
const digest = { kind: 'digest', digestId: 9 } as const;

describe('Email submissions (SRS-405.2, 405.4, 405.5, 407.5)', () => {
  afterEach(() => vi.useRealTimers());

  it.each([alert, digest])('never contacts the provider without a claim for $kind', async target => {
    const { client, claim } = database();
    claim.mockResolvedValue({ data: null });
    const send = vi.fn();
    await submitResidentEmail(client, 'resident', target, send);
    expect(claim).toHaveBeenCalledWith('claim_email_submission', {
      p_user_id: 'resident', p_alert_id: target.kind === 'digest' ? null : 7, p_digest_id: target.kind === 'digest' ? 9 : null,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([alert, digest])('sends no $kind email to a suspended account (SRS-106.2)', async target => {
    const { client, claim, query } = database();
    query.data = [{ upcoming_delivery: 'Both', delivery_state: 'Active', account_status: 'Suspended' } as (typeof query.data)[number]];
    const send = vi.fn();
    await submitResidentEmail(client, 'resident', target, send);
    expect(claim).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends nothing when the account status cannot be read', async () => {
    const { client, claim } = database();
    vi.mocked(client.from).mockImplementationOnce(() => ({
      select: () => ({ eq: async () => ({ data: null, error: { message: 'offline' } }) }),
    }) as never);
    const send = vi.fn();
    await expect(submitResidentEmail(client, 'resident', digest, send)).rejects.toThrow('account status');
    expect(claim).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['Accepted', 'Rejected'] as const)('records an explicit %s response with its time', async status => {
    const { client, query } = database();
    await submitResidentEmail(client, 'resident', alert, async () => status);
    expect(query.update).toHaveBeenCalledWith({ status, responded_at: expect.any(String) });
    expect(query.eq).toHaveBeenCalledWith('submission_id', 42);
  });

  it('marks a timeout Unresolved and skips the next run', async () => {
    vi.useFakeTimers();
    const { client, claim, query } = database();
    const send = vi.fn(() => new Promise<never>(() => {}));
    const job = submitResidentEmail(client, 'resident', digest, send);
    await vi.advanceTimersByTimeAsync(30000);
    await job;
    expect(query.update).toHaveBeenCalledWith({ status: 'Unresolved', responded_at: null });
    claim.mockResolvedValue({ data: null });
    await submitResidentEmail(client, 'resident', digest, send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('records a lost connection as Unresolved', async () => {
    const { client, query } = database();
    await submitResidentEmail(client, 'resident', alert, async () => { throw new Error('connection lost'); });
    expect(query.update).toHaveBeenCalledWith({ status: 'Unresolved', responded_at: null });
  });

  it('surfaces storage failures without contacting the provider twice', async () => {
    const { client, claim, finish } = database();
    const send = vi.fn(async () => 'Accepted' as const);
    claim.mockResolvedValueOnce({ error: { message: 'offline' } });
    await expect(submitResidentEmail(client, 'resident', alert, send)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    finish.mockResolvedValueOnce({ error: { message: 'offline' } });
    await expect(submitResidentEmail(client, 'resident', alert, send)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
