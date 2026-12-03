/**
 * SRS-310.4, AO, Access after sign-out: checked against the real Supabase project.
 * "The system shall deny requests for saved extractions made with a session after
 *  the user has signed out of that session."
 *
 * Nothing is mocked. A temporary user signs in twice (two devices), signs out of
 * one through POST /api/auth/logout, and then asks GET /api/extractions?saved=1
 * for their saved extractions with each session. The user is deleted at the end.
 *
 * Run only this file with:
 *   npx vitest run --config vitest.security.config.ts sign-out --reporter=verbose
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
const PASSWORD = 'Sign-Out-Test-Password-123!';
const runId = Math.random().toString(36).slice(2, 8);
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

describe('SRS-310.4 on the real Supabase project: a signed-out session is denied', () => {
  let admin: SupabaseClient;
  let userId = '';
  let laptop = ''; // the session that signs out
  let phone = ''; // another session of the same user
  let logout: (request: Request) => Promise<Response>;
  let listExtractions: (request: Request) => Promise<Response>;

  const saved = (token: string) =>
    listExtractions(new Request('http://localhost/api/extractions?saved=1', { headers: { Authorization: `Bearer ${token}` } }));

  async function signIn(email: string): Promise<string> {
    const { data, error } = await createClient(SUPABASE_URL, ANON_KEY, noSession).auth.signInWithPassword({ email, password: PASSWORD });
    if (error || !data.session) throw new Error(`Could not sign in: ${error?.message}`);
    return data.session.access_token;
  }

  beforeAll(async () => {
    if (!SUPABASE_URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
      throw new Error('Missing Supabase credentials. Set SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY in .env.local.');
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, noSession);
    const email = `signout-test-${runId}@example.com`;
    const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (error || !data.user) throw new Error(`Could not create the test user: ${error?.message}`);
    userId = data.user.id;

    laptop = await signIn(email);
    phone = await signIn(email);

    // The routes read the credentials loaded above when they run.
    ({ POST: logout } = await import('../../app/api/auth/logout/route'));
    ({ GET: listExtractions } = await import('../../app/api/extractions/route'));
  });

  afterAll(async () => {
    if (userId) {
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) console.error(`Could not delete the test user: ${error.message}`);
    }
  });

  it('before signing out, the session can read its saved extractions', async () => {
    expect((await saved(laptop)).status).toBe(200);
  });

  it('signing out succeeds', async () => {
    const res = await logout(new Request('http://localhost/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${laptop}` } }));
    expect(res.status).toBe(200);
  });

  it('after signing out, the same session is denied', async () => {
    const res = await saved(laptop);
    expect(res.status, 'STILL ACCEPTED: the signed-out session read saved extractions.').toBe(401);
  });

  it('the user\'s other session still works', async () => {
    expect((await saved(phone)).status).toBe(200);
  });
});
