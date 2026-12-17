import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { processIndividualEmails, startIndividualEmailScheduler } from '../../lib/individualEmailJob';
import { individualEmail } from '../../lib/individualEmail';
import { getSupabaseClient } from '../../lib/supabase';
import type { SupabaseClient } from '../../lib/residentAuth';

vi.mock('../../lib/supabase', () => ({ getSupabaseClient: vi.fn() }));

const minutes = {
  user_id: 'resident', alert_id: 21, email_type: 'records' as const, meeting_id: 12,
  town: 'Salem', meeting_title: 'Council <Budget> & Planning', start_at: '2026-12-01T16:00:00Z',
  meeting_time_zone: 'America/New_York', update_type: 'Document published', material_type: 'Minutes',
  previous_value: null, new_value: 'December minutes', detected_at: '2026-12-02T16:00:00Z',
};

function database(choice = 'Both', state = 'Active', verified = true, status = 'Active') {
  const getUserById = async (id: string) => {
    const email = id === 'resident' ? 'resident@example.invalid' : 'other@example.invalid';
    return { data: { user: { email, app_metadata: verified ? { verified_email: email } : {} } } };
  };
  const preferences = { records_delivery: choice, materials_delivery: 'Weekly digest', delivery_state: state };
  const results = {
    select: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ error: null }),
  };
  const pending = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockResolvedValue({ error: null }) };
  const rpc = vi.fn(async (name: string) => ({ data: name === 'pending_individual_emails' ? [minutes] : 99 }));
  const client = {
    rpc,
    auth: { admin: { getUserById } },
    from: (table: string) => table === 'user_alerts' ? pending : table === 'email_submissions' ? results
      : table === 'user_accounts' ? { select: () => ({ eq: () => ({ data: [{ account_status: status }] }) }) }
      : { select: () => ({ eq: () => ({ data: [preferences] }) }) },
  } as unknown as SupabaseClient;
  return { client, results, pending, rpc };
}

describe('SRS-406.2 individual email submission', () => {
  const send = vi.fn();
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY','test-only');
    vi.stubEnv('EMAIL_FROM','Civic Radar <alerts@example.invalid>');
    vi.stubEnv('APP_URL','https://example.invalid');
    vi.stubGlobal('fetch', send.mockReset().mockResolvedValue(Response.json({ id: 'receipt' })));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  it.each([undefined, '  '])('disables development delivery without a recipient (%s)', async recipient => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('INDIVIDUAL_EMAIL_TEST_RECIPIENT', recipient);
    const { client, rpc } = database();
    await processIndividualEmails(client);
    expect(rpc).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['Both', 'Weekly digest'])('leaves other accounts queued in development (%s)', async choice => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('INDIVIDUAL_EMAIL_TEST_RECIPIENT', 'other@example.invalid');
    const { client, rpc, pending } = database(choice);
    await processIndividualEmails(client);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(pending.update).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends only the verified local recipient their own alert in a mixed batch', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('INDIVIDUAL_EMAIL_TEST_RECIPIENT', ' Resident@example.invalid ');
    const { client, pending, rpc } = database();
    rpc.mockResolvedValueOnce({ data: [{ ...minutes, user_id: 'other', alert_id: 22 }, minutes] });
    await processIndividualEmails(client);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(send.mock.calls[0][1].body).to).toBe('resident@example.invalid');
    expect(pending.eq.mock.calls).toEqual([['alert_id', 21]]);
  });

  it.each(['Both','Individual'])('submits one minutes email for %s', async choice => {
    const { client, results, pending, rpc } = database(choice);
    await processIndividualEmails(client);
    expect(send).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('claim_email_submission', { p_user_id: 'resident', p_alert_id: 21, p_digest_id: null });
    const [url, options] = send.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    const mail = JSON.parse(options.body);
    expect(mail.to).toBe('resident@example.invalid');
    expect(mail.subject).toContain('Minutes available');
    expect(mail.html).toContain('Council &lt;Budget&gt; &amp; Planning');
    expect(mail.html).toContain('https://example.invalid/preferences');
    expect(mail.text).toContain('https://example.invalid/meetings/12');
    expect(results.update).toHaveBeenCalledWith({ status: 'Accepted', responded_at: expect.any(String) });
    expect(pending.update).toHaveBeenCalledWith({ pending_email_type: null });
  });

  it('sends a suspended account no individual email and finishes the alert', async () => {
    const { client, pending, rpc } = database('Both', 'Active', true, 'Suspended');
    await processIndividualEmails(client);
    expect(send).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith('claim_email_submission', expect.anything());
    expect(pending.eq).toHaveBeenCalledWith('alert_id', 21);
  });

  it.each([['Weekly digest','Active',true],['Both','Off',true],['Both','Active',false]] as const)(
    'skips minutes after preferences or verification change (%s, %s, verified %s)', async (choice,state,verified) => {
      const { client, pending } = database(choice,state,verified);
      await processIndividualEmails(client);
      expect(send).not.toHaveBeenCalled();
      expect(pending.eq).toHaveBeenCalledWith('alert_id',21);
    });

  it.each([[422,'Rejected'],[503,'Unresolved'],[200,'Unresolved']] as const)(
    'records HTTP %s without a receipt as %s', async (status,expected) => {
      send.mockResolvedValueOnce(Response.json({}, { status }));
      const { client, results } = database();
      await processIndividualEmails(client);
      expect(results.update).toHaveBeenCalledWith(expect.objectContaining({ status: expected }));
    });

  it.each([
    ['90', 90], ['Wed, 16 Dec 2026 12:02:00 GMT', 120], [null, 60], ['bad', 60],
  ] as const)('keeps a rate-limited alert pending and stops the batch (Retry-After %s)', async (header, seconds) => {
    vi.useFakeTimers();
    const now = Date.parse('2026-12-16T12:00:00Z');
    vi.setSystemTime(now);
    const { client, results, pending, rpc } = database();
    rpc.mockResolvedValueOnce({ data: [minutes, { ...minutes, alert_id: 22 }] });
    send.mockResolvedValueOnce(new Response(null, { status: 429, headers: header ? { 'Retry-After': header } : {} }));
    const run = processIndividualEmails(client);
    await vi.advanceTimersByTimeAsync(1000);
    await run;
    expect(send).toHaveBeenCalledTimes(1);
    expect(results.update).toHaveBeenCalledWith({
      status: 'Rejected', responded_at: new Date(now).toISOString(),
      retry_after: new Date(now + seconds * 1000).toISOString(),
    });
    expect(pending.update).not.toHaveBeenCalled();
  });

  it('finishes an ambiguous request without scheduling a retry', async () => {
    send.mockRejectedValueOnce(new Error('network timeout'));
    const { client, results, pending } = database();
    await processIndividualEmails(client);
    expect(results.update).toHaveBeenCalledWith({ status: 'Unresolved', responded_at: null });
    expect(pending.update).toHaveBeenCalledWith({ pending_email_type: null });
  });

  it('does not reserve a message without sender configuration', async () => {
    vi.stubEnv('RESEND_API_KEY','');
    const { client, rpc } = database();
    await processIndividualEmails(client);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('explains what changed without treating source text as HTML', () => {
    const message = individualEmail({
      ...minutes, email_type: 'upcoming', update_type: 'Location changed', material_type: null,
      previous_value: 'Library', new_value: '<Main Hall>',
    }, 'https://example.invalid');
    expect(message.text).toContain('Before: Library\nNow: <Main Hall>');
    expect(message.html).toContain('Now: &lt;Main Hall&gt;');
  });

  it('starts only one worker and processes a queued alert on the first tick', async () => {
    vi.useFakeTimers();
    vi.stubEnv('INDIVIDUAL_EMAIL_ENABLED', 'true');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-only');
    const { client } = database();
    vi.mocked(getSupabaseClient).mockReturnValue(client);
    try {
      startIndividualEmailScheduler();
      startIndividualEmailScheduler();
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      vi.clearAllTimers();
      Reflect.deleteProperty(globalThis, 'civicRadarIndividualEmailTimer');
    }
  });

  it('leaves the scheduler off unless enabled', () => {
    vi.useFakeTimers();
    vi.stubEnv('INDIVIDUAL_EMAIL_ENABLED','false');
    startIndividualEmailScheduler();
    expect(vi.getTimerCount()).toBe(0);
  });
});
