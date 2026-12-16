import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_WEEK, INCOMPLETE_WEEK } from '../../lib/weeklyDigest';
import { processWeeklyDigests, startWeeklyDigestScheduler } from '../../lib/weeklyDigestJob';
import { getSupabaseClient } from '../../lib/supabase';
import type { SupabaseClient } from '../../lib/residentAuth';

vi.mock('../../lib/supabase', () => ({ getSupabaseClient: vi.fn() }));

// Sunday, Dec 20, 2026 at 6:00 PM Eastern, and the Sunday before.
const SIX_PM = '2026-12-20T23:00:00.000Z';
const PREVIOUS = '2026-12-13T23:00:00.000Z';
const at = (minutes: number) => new Date(Date.parse(SIX_PM) + minutes * 60_000);

type Op = { method: string; args: unknown[] };

// A Supabase query: every method returns the query, and awaiting it answers from `reply`.
function query(reply: (ops: Op[]) => unknown, log: Op[][]) {
  const ops: Op[] = [];
  log.push(ops);
  const self: unknown = new Proxy({}, {
    get(_, name) {
      if (name === 'then') return (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve(reply(ops)).then(ok, fail);
      return (...args: unknown[]) => { ops.push({ method: String(name), args }); return self; };
    },
  });
  return self;
}

const has = (ops: Op[], method: string) => ops.some((op) => op.method === method);

function update(alertId: number, town: string, title: string) {
  return {
    alert_id: alertId, created_at: '2026-12-15T14:00:00.000Z', update_type: 'Document published',
    previous_value: null, new_value: 'Agenda', material_type: 'Agenda', summary_status: 'Complete',
    summary_text: `${title} agenda summary.`, source_account_id: 'acct', source_file_id: `f${alertId}`,
    detected_at: '2026-12-15T14:00:00.000Z', meeting_id: alertId, meeting_title: title,
    start_at: '2026-12-17T23:00:00.000Z', town, meeting_time_zone: 'America/New_York',
    topics: [], document_id: 40 + alertId, recording_url: null,
  };
}

type DatabaseOptions = {
  choices?: Record<string, string>; records?: object[]; waiting?: boolean; status?: string;
  updates?: object[]; unchecked?: string[] | 'unreadable';
};

function database(options: DatabaseOptions = {}) {
  const tables: Record<string, Op[][]> = {};
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const preferences = {
    user_id: 'resident', upcoming_delivery: 'Individual', materials_delivery: 'Weekly digest', records_delivery: 'Individual',
    digest_time_zone: 'America/New_York', delivery_state: 'Active', paused_until: null, ...options.choices,
  };
  const replies: Record<string, (ops: Op[]) => unknown> = {
    email_submissions: (ops) => has(ops, 'update')
      ? { data: { submission_id: 99 }, error: null }
      : { data: options.waiting ? [{ submission_id: 1 }] : [], error: null },
    user_accounts: () => ({ data: [{ user_id: 'resident', email: 'resident@example.invalid', account_status: options.status ?? 'Active' }], error: null }),
    email_preferences: () => ({ data: [preferences], error: null }),
    weekly_digests: (ops) => has(ops, 'upsert') ? { data: [{ digest_id: 7 }], error: null }
      : has(ops, 'update') ? { error: null } : { data: options.records ?? [], error: null },
  };
  const client = {
    from: (table: string) => query(replies[table], (tables[table] ??= [])),
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      return query(() => ({
        digest_updates: { data: options.updates ?? [update(1, 'Salem, MA', 'City Council'), update(2, 'Beverly, MA', 'Planning Board')], error: null },
        digest_meetings: { data: [], error: null },
        digest_unsuccessful_check_towns: options.unchecked === 'unreadable'
          ? { data: null, error: { message: 'down' } }
          : { data: (options.unchecked ?? []).map((town, index) => ({ town_id: index + 1, town })), error: null },
        claim_email_submission: { data: 99, error: null },
      })[name], []);
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'resident@example.invalid', app_metadata: { verified_email: 'resident@example.invalid' } } }, error: null }) } },
  } as unknown as SupabaseClient;
  const handled = () => (tables.weekly_digests ?? []).filter((ops) => has(ops, 'update'));
  const created = () => (tables.weekly_digests ?? []).filter((ops) => has(ops, 'upsert'));
  const touched = () => Object.keys(tables);
  return { client, rpcs, handled, created, touched };
}

describe('SRS-408.1 weekly digest delivery', () => {
  const send = vi.fn();
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', 'test-only');
    vi.stubEnv('EMAIL_FROM', 'Civic Radar <digest@example.invalid>');
    vi.stubEnv('APP_URL', 'https://example.invalid');
    vi.stubGlobal('fetch', send.mockReset().mockImplementation(async () => Response.json({ id: 'receipt' })));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('submits one combined digest for meetings in two towns at Sunday 6:00 PM', async () => {
    const db = database();
    await processWeeklyDigests(db.client, at(1));

    expect(send).toHaveBeenCalledTimes(1);
    const message = JSON.parse(send.mock.calls[0][1].body);
    expect(message.to).toBe('resident@example.invalid');
    for (const text of ['Salem, MA', 'City Council', 'Beverly, MA', 'Planning Board']) expect(message.html).toContain(text);
    expect(db.created()).toHaveLength(1);
    expect(db.created()[0].find((op) => op.method === 'upsert')?.args[0]).toEqual({
      user_id: 'resident', period_start: PREVIOUS, scheduled_for: SIX_PM,
    });
    const updates = db.rpcs.find((call) => call.name === 'digest_updates');
    expect(updates?.args).toEqual({ p_user_id: 'resident', p_from: PREVIOUS, p_to: SIX_PM });
    expect(db.rpcs.find((call) => call.name === 'claim_email_submission')?.args).toMatchObject({ p_digest_id: 7, p_alert_id: null });
    expect(db.handled()).toHaveLength(1);
  });

  it("labels the digest and names the town whose check failed this week (SRS-408.6, SRS-408.12)", async () => {
    const db = database({ unchecked: ['Brookline, MA'] });
    await processWeeklyDigests(db.client, at(1));

    expect(db.rpcs.find((call) => call.name === 'digest_unsuccessful_check_towns')?.args)
      .toEqual({ p_user_id: 'resident', p_from: PREVIOUS, p_to: SIX_PM });
    const message = JSON.parse(send.mock.calls[0][1].body);
    for (const body of [message.html, message.text]) {
      expect(body).toContain(INCOMPLETE_WEEK);
      expect(body).toContain('Brookline, MA');
      expect(body).toContain('City Council'); // what was found still goes out
    }
  });

  it('says no matching updates were found when every check succeeded and nothing qualifies (SRS-408.5)', async () => {
    const db = database({ updates: [] });
    await processWeeklyDigests(db.client, at(1));
    const message = JSON.parse(send.mock.calls[0][1].body);
    expect(message.text).toContain(EMPTY_WEEK);
    expect(message.text).not.toContain(INCOMPLETE_WEEK);
    expect(db.handled()).toHaveLength(1);
  });

  it("keeps the digest open when the week's checks can't be read (SRS-408.6)", async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = database({ unchecked: 'unreadable' });
    await processWeeklyDigests(db.client, at(1));
    expect(send).not.toHaveBeenCalled();
    expect(db.handled()).toHaveLength(0);
    quiet.mockRestore();
  });

  it('sends nothing before 6:00 PM', async () => {
    const db = database();
    await processWeeklyDigests(db.client, at(-1));
    expect(send).not.toHaveBeenCalled();
    expect(db.created()).toHaveLength(0);
  });

  it('sends nothing more once this week is handled', async () => {
    const db = database({ records: [{ digest_id: 7, user_id: 'resident', scheduled_for: SIX_PM, handled_at: SIX_PM }] });
    await processWeeklyDigests(db.client, at(5));
    expect(send).not.toHaveBeenCalled();
  });

  it('sends no digest when every type is set to Individual, and closes the week', async () => {
    const db = database({ choices: { materials_delivery: 'Individual' } });
    await processWeeklyDigests(db.client, at(1));
    expect(send).not.toHaveBeenCalled();
    expect(db.handled()).toHaveLength(1);
  });

  it('sends a suspended account no digest, and closes the week', async () => {
    const db = database({ status: 'Suspended' });
    await processWeeklyDigests(db.client, at(1));
    expect(send).not.toHaveBeenCalled();
    expect(db.rpcs.map((call) => call.name)).not.toContain('claim_email_submission');
    expect(db.handled()).toHaveLength(1);
  });

  it('sends no digest while email is off', async () => {
    const db = database({ choices: { delivery_state: 'Off' } });
    await processWeeklyDigests(db.client, at(1));
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps a rate-limited digest open to try again', async () => {
    send.mockImplementation(async () => new Response(null, { status: 429, headers: { 'Retry-After': '30' } }));
    const db = database();
    await processWeeklyDigests(db.client, at(1));
    expect(send).toHaveBeenCalledTimes(1);
    expect(db.handled()).toHaveLength(0);
  });

  it('waits while the email service asked every sender to wait', async () => {
    const db = database({ waiting: true });
    await processWeeklyDigests(db.client, at(1));
    expect(send).not.toHaveBeenCalled();
    expect(db.created()).toHaveLength(0);
  });

  it('disables development delivery without a test recipient', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('WEEKLY_DIGEST_TEST_RECIPIENT', '');
    const db = database();
    await processWeeklyDigests(db.client, at(1));
    expect(send).not.toHaveBeenCalled();
    expect(db.touched()).toEqual([]);
  });

  it('starts only when WEEKLY_DIGEST_ENABLED is true', () => {
    vi.stubEnv('WEEKLY_DIGEST_ENABLED', 'false');
    startWeeklyDigestScheduler();
    expect(getSupabaseClient).not.toHaveBeenCalled();
  });
});
