/**
 * Row Level Security tests for extractions (RLS card #841, AO).
 *
 * Adapted from rls-suite.ts in github.com/brockenbrough/security-starter-rls-v1.
 * One row is one contact extraction, and the owner column is user_id.
 *
 * Nothing is mocked. Every attack uses the public anon key, signed in as nobody
 * or as one user, the way a browser would. The admin client (service role key)
 * skips RLS, so it only sets up the test data, checks what is really in the
 * table, and cleans up.
 *
 * Three groups:
 *  - Attacks: a visitor or another user goes after someone's extraction.
 *  - Server only: users cannot create or change even their own extractions.
 *    That would skip the PDF check and daily limit, or fake a result.
 *  - The owner: a user reads and deletes their own extractions.
 *
 * The tests run in file order, because the last one deletes a row.
 * Run only this file with:
 *   npx vitest run --config vitest.security.config.ts extractions --reporter=verbose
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
const ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const TABLE = 'extractions';
const PASSWORD = 'Rls-Test-Password-123!';
const runId = Math.random().toString(36).slice(2, 8);
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const ALICE_TITLE = `RLS test: Alice's extraction ${runId}`;
const BOB_TITLE = `RLS test: Bob's extraction ${runId}`;

type TestUser = { id: string; email: string };

/** Client with only the public anon key, signed in as nobody. */
function anonClient() {
  return createClient(SUPABASE_URL, ANON_KEY, noSession);
}

/** Client with the public anon key, signed in as `user` (what their browser has). */
async function clientSignedInAs(user: TestUser) {
  const { data, error } = await anonClient().auth.signInWithPassword({ email: user.email, password: PASSWORD });
  if (error || !data.session) throw new Error(`Could not sign in ${user.email}: ${error?.message}`);
  return createClient(SUPABASE_URL, ANON_KEY, {
    ...noSession,
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
}

/** A valid finished extraction with no source document, so nothing is ever run. */
function completedRow(userId: string, title: string) {
  const at = new Date().toISOString();
  return { user_id: userId, source_document_title: title, status: 'Completed', requested_at: at, completed_at: at };
}

describe(`RLS on "${TABLE}"`, () => {
  let admin: SupabaseClient;
  let alice: TestUser; // the victim: has an extraction
  let bob: TestUser; // the attacker: has an extraction too
  let carol: TestUser; // has none
  let asAlice: SupabaseClient;
  let asBob: SupabaseClient;
  let asCarol: SupabaseClient;

  async function createUser(name: string): Promise<TestUser> {
    const email = `rls-test-${name}-${runId}@example.com`;
    const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (error || !data.user) throw new Error(`Could not create ${name}: ${error?.message}`);
    return { id: data.user.id, email };
  }

  /** The titles of a user's extractions, read with the admin client (skips RLS). */
  async function titlesAsAdmin(user: TestUser) {
    const { data, error } = await admin.from(TABLE).select('source_document_title').eq('user_id', user.id);
    if (error) throw new Error(`Admin could not read ${TABLE}: ${error.message}`);
    return (data ?? []).map((row) => row.source_document_title as string);
  }

  beforeAll(async () => {
    if (!SUPABASE_URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
      throw new Error(
        'Missing Supabase credentials. Set SUPABASE_URL, SUPABASE_ANON_KEY and ' +
          'SUPABASE_SERVICE_ROLE_KEY in .env.local (see .env.example).',
      );
    }
    if (ANON_KEY === SERVICE_ROLE_KEY) {
      throw new Error('SUPABASE_ANON_KEY is the service role key. That key skips RLS, so the attacks would test nothing.');
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, noSession);

    alice = await createUser('alice');
    bob = await createUser('bob');
    carol = await createUser('carol');

    // An extraction needs its user's user_accounts row first (foreign key).
    const accounts = await admin
      .from('user_accounts')
      .insert([alice, bob, carol].map((u) => ({ user_id: u.id, email: u.email })));
    if (accounts.error) throw new Error(`Could not create user_accounts rows: ${accounts.error.message}`);

    const rows = await admin.from(TABLE).insert([completedRow(alice.id, ALICE_TITLE), completedRow(bob.id, BOB_TITLE)]);
    if (rows.error) throw new Error(`Could not seed ${TABLE}: ${rows.error.message}`);

    asAlice = await clientSignedInAs(alice);
    asBob = await clientSignedInAs(bob);
    asCarol = await clientSignedInAs(carol);
  });

  afterAll(async () => {
    // Deleting the auth users cascades to user_accounts and to their extractions.
    for (const user of [alice, bob, carol]) {
      if (!user) continue;
      const { error } = await admin.auth.admin.deleteUser(user.id);
      if (error) console.error(`Could not delete test user ${user.email}: ${error.message}`);
    }
  });

  describe('attacks: must be blocked', () => {
    it('a visitor who is not signed in cannot list extractions', async () => {
      const { data } = await anonClient().from(TABLE).select('*').in('user_id', [alice.id, bob.id]);

      expect(data ?? [], `LEAK: a visitor holding only the anon key read ${data?.length} extraction(s).`).toHaveLength(0);
    });

    it('a visitor who is not signed in cannot create, change, or delete extractions', async () => {
      const visitor = anonClient();
      await visitor.from(TABLE).insert(completedRow(carol.id, 'FORGED BY A VISITOR'));
      await visitor.from(TABLE).update({ source_document_title: 'HACKED BY A VISITOR' }).eq('user_id', alice.id);
      await visitor.from(TABLE).delete().eq('user_id', bob.id);

      expect(await titlesAsAdmin(carol), 'IMPERSONATION: a visitor created an extraction for Carol.').toEqual([]);
      expect(await titlesAsAdmin(alice), "TAMPERING: a visitor changed Alice's extraction.").toEqual([ALICE_TITLE]);
      expect(await titlesAsAdmin(bob), "DESTRUCTION: a visitor deleted Bob's extraction.").toEqual([BOB_TITLE]);
    });

    it("Bob cannot read Alice's extraction", async () => {
      const { data } = await asBob.from(TABLE).select('*').eq('user_id', alice.id);

      expect(data ?? [], `LEAK: Bob read Alice's extraction: ${JSON.stringify(data)}`).toHaveLength(0);
    });

    it("Bob cannot change Alice's extraction", async () => {
      await asBob.from(TABLE).update({ source_document_title: 'HACKED BY BOB' }).eq('user_id', alice.id);

      expect(await titlesAsAdmin(alice), "TAMPERING: Bob changed Alice's extraction.").toEqual([ALICE_TITLE]);
    });

    it('Bob cannot create an extraction as Carol', async () => {
      await asBob.from(TABLE).insert(completedRow(carol.id, 'FORGED BY BOB'));

      expect(await titlesAsAdmin(carol), 'IMPERSONATION: Bob created an extraction as Carol.').toEqual([]);
    });

    it("Bob cannot delete Alice's extraction", async () => {
      await asBob.from(TABLE).delete().eq('user_id', alice.id);

      expect(await titlesAsAdmin(alice), "DESTRUCTION: Bob deleted Alice's extraction.").toEqual([ALICE_TITLE]);
    });
  });

  describe('server only: users cannot write extractions directly', () => {
    it('Carol cannot create her own extraction, which would skip the PDF check and daily limit', async () => {
      await asCarol.from(TABLE).insert(completedRow(carol.id, 'FAKE RESULT'));

      expect(await titlesAsAdmin(carol), 'BYPASS: Carol created an extraction without the server.').toEqual([]);
    });

    it('Alice cannot change her own extraction', async () => {
      await asAlice.from(TABLE).update({ source_document_title: 'CHANGED BY ALICE' }).eq('user_id', alice.id);

      expect(await titlesAsAdmin(alice), 'BYPASS: Alice changed her extraction without the server.').toEqual([ALICE_TITLE]);
    });
  });

  describe('the owner: must work after the fix', () => {
    it('Alice can read her own extraction, and only hers', async () => {
      // No user_id filter: the policy alone decides which rows come back.
      const { data, error } = await asAlice.from(TABLE).select('source_document_title');

      expect(
        (data ?? []).map((row) => row.source_document_title),
        `OWNER BLOCKED or LEAK: Alice should see exactly her own extraction (${error?.message ?? 'no error'}).`,
      ).toEqual([ALICE_TITLE]);
    });

    it('Alice can delete her own extraction', async () => {
      const { error } = await asAlice.from(TABLE).delete().eq('user_id', alice.id);

      expect(
        await titlesAsAdmin(alice),
        `OWNER BLOCKED: Alice could not delete her own extraction (${error?.message ?? 'no error, 0 rows deleted'}).`,
      ).toEqual([]);
    });
  });
});
