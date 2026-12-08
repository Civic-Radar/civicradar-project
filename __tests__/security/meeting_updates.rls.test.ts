/**
 * Row Level Security tests for meeting_updates (RLS card, YA).
 *
 * Adapted from rls-suite.ts in github.com/brockenbrough/security-starter-rls-v1.
 * One row is one change detected on a meeting. The table has no owner column:
 * an update belongs to its meeting, so the rules are "signed-in residents may
 * read, nobody may write" (writes come only from the server's source check,
 * which uses the service role key).
 *
 * Nothing is mocked. The tests talk to the real Supabase project in .env.local
 * the way a browser would: with the public anon key, signed in as nobody or as
 * a resident. The admin client (service role key) skips RLS; it only sets up
 * the test user and the test row, and checks what is really in the table.
 *
 * Two groups:
 *  - Attacks: someone tries to read the history without signing in, or to
 *    fake, change or erase a meeting's history. These must stay blocked before
 *    and after the fix.
 *  - The resident: a signed-in resident reads a meeting's update history
 *    (SRS-503.2). Our tables have RLS on with no policies, which blocks
 *    everyone, so this fails until supabase/rls-meeting-updates.sql is run.
 *
 * Run with:  npm run test:security -- meeting_updates
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// --- Load credentials from .env.local / .env (real values, not mocks) -------
for (const file of ['.env.local', '.env']) {
  const path = resolve(process.cwd(), file);
  if (!existsSync(path)) continue;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match || process.env[match[1]]) continue;
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
}

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const TABLE = 'meeting_updates';
const PASSWORD = 'Rls-Test-Password-123!';
const runId = Math.random().toString(36).slice(2, 8);
// Every row this test creates carries this marker, so cleanup finds them all.
const MARKER = `rls-test-${runId}`;
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

type TestUser = { id: string; email: string };

/** Client with only the public anon key, signed in as nobody. */
function anonClient() {
  return createClient(SUPABASE_URL, ANON_KEY, noSession);
}

/** Client with the public anon key, signed in as `user` (what their browser has). */
async function clientSignedInAs(user: TestUser) {
  const { data, error } = await anonClient().auth.signInWithPassword({
    email: user.email,
    password: PASSWORD,
  });
  if (error || !data.session) throw new Error(`Could not sign in ${user.email}: ${error?.message}`);
  return createClient(SUPABASE_URL, ANON_KEY, {
    ...noSession,
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
}

describe(`RLS on "${TABLE}"`, () => {
  let admin: SupabaseClient;
  let resident: TestUser; // a signed-in resident (also the attacker in the write attacks)
  let asResident: SupabaseClient;
  let meetingId: number; // an existing meeting the test update is recorded on
  let updateId: number; // the test update, recorded by the "server" (admin)

  /** The test update as it really is, read with the admin client (skips RLS). */
  async function testUpdateAsAdmin() {
    const { data, error } = await admin
      .from(TABLE)
      .select('update_id, update_type, previous_value, new_value')
      .eq('update_id', updateId)
      .maybeSingle();
    if (error) throw new Error(`Admin could not read ${TABLE}: ${error.message}`);
    return data;
  }

  /** How many rows carry this run's marker, read with the admin client. */
  async function markedRowCountAsAdmin() {
    const { count, error } = await admin
      .from(TABLE)
      .select('update_id', { count: 'exact', head: true })
      .like('new_value', `${MARKER}%`);
    if (error) throw new Error(`Admin could not count ${TABLE}: ${error.message}`);
    return count ?? 0;
  }

  beforeAll(async () => {
    if (!SUPABASE_URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
      throw new Error(
        'Missing Supabase credentials. Set SUPABASE_URL, SUPABASE_ANON_KEY and ' +
          'SUPABASE_SERVICE_ROLE_KEY in .env.local (see .env.example).',
      );
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, noSession);

    const email = `rls-test-resident-${runId}@example.com`;
    const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (created.error || !created.data.user) throw new Error(`Could not create the resident: ${created.error?.message}`);
    resident = { id: created.data.user.id, email };

    const meetings = await admin.from('meetings').select('meeting_id').order('meeting_id').limit(1);
    if (meetings.error || (meetings.data ?? []).length === 0) {
      throw new Error(`Need one meeting: ${meetings.error?.message ?? 'none found'}`);
    }
    meetingId = meetings.data![0].meeting_id as number;

    // The "server" records one change, the way the source check does.
    const recorded = await admin
      .from(TABLE)
      .insert({
        meeting_id: meetingId,
        update_type: 'Location changed',
        previous_value: `${MARKER} Room 1`,
        new_value: `${MARKER} Room 2`,
      })
      .select('update_id')
      .single();
    if (recorded.error || !recorded.data) throw new Error(`Could not seed ${TABLE}: ${recorded.error?.message}`);
    updateId = recorded.data.update_id as number;

    asResident = await clientSignedInAs(resident);
  });

  afterAll(async () => {
    // Remove every row this run created (including any an attack slipped in).
    if (admin) {
      await admin.from(TABLE).delete().like('new_value', `${MARKER}%`);
      await admin.from(TABLE).delete().like('previous_value', `${MARKER}%`);
      if (resident) await admin.auth.admin.deleteUser(resident.id);
    }
  });

  describe('attacks: must stay blocked', () => {
    it('a visitor who is not signed in cannot read meeting updates', async () => {
      const { data } = await anonClient().from(TABLE).select('*').eq('update_id', updateId);

      expect(
        data ?? [],
        `LEAK: someone who isn't signed in, holding only the public anon key, read ` +
          `${data?.length} meeting update row(s).`,
      ).toHaveLength(0);
    });

    it("a resident cannot record a fake update on a meeting's history", async () => {
      await asResident.from(TABLE).insert({
        meeting_id: meetingId,
        update_type: 'Cancellation changed',
        previous_value: 'false',
        new_value: `${MARKER} fake cancellation`,
      });

      expect(
        await markedRowCountAsAdmin(),
        'FORGERY: a resident added a fake "meeting canceled" update to the history.',
      ).toBe(1);
    });

    it('a resident cannot change a recorded update', async () => {
      await asResident.from(TABLE).update({ new_value: `${MARKER} Somewhere else` }).eq('update_id', updateId);

      expect(
        (await testUpdateAsAdmin())?.new_value,
        "TAMPERING: a resident rewrote a meeting's recorded update.",
      ).toBe(`${MARKER} Room 2`);
    });

    it("a resident cannot erase a meeting's history", async () => {
      await asResident.from(TABLE).delete().eq('update_id', updateId);

      expect(
        await testUpdateAsAdmin(),
        "DESTRUCTION: a resident deleted a recorded update from a meeting's history.",
      ).not.toBeNull();
    });

    it('a visitor who is not signed in cannot record, change or erase updates', async () => {
      const anon = anonClient();
      await anon.from(TABLE).insert({ meeting_id: meetingId, update_type: 'New meeting', new_value: `${MARKER} anon` });
      await anon.from(TABLE).update({ new_value: `${MARKER} anon edit` }).eq('update_id', updateId);
      await anon.from(TABLE).delete().eq('update_id', updateId);

      expect(await markedRowCountAsAdmin(), 'FORGERY: an anonymous visitor added an update.').toBe(1);
      expect((await testUpdateAsAdmin())?.new_value, 'TAMPERING or DESTRUCTION by an anonymous visitor.').toBe(
        `${MARKER} Room 2`,
      );
    });
  });

  describe('the resident: must work after the fix', () => {
    it("a signed-in resident can read a meeting's update history (SRS-503.2)", async () => {
      const { data, error } = await asResident
        .from(TABLE)
        .select('update_id, update_type, previous_value, new_value')
        .eq('meeting_id', meetingId)
        .eq('update_id', updateId);

      expect(
        data ?? [],
        `RESIDENT BLOCKED: a signed-in resident could not read the meeting's update history ` +
          `(${error?.message ?? 'no rows came back'}).`,
      ).toEqual([
        { update_id: updateId, update_type: 'Location changed', previous_value: `${MARKER} Room 1`, new_value: `${MARKER} Room 2` },
      ]);
    });
  });
});
