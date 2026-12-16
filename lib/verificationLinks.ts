import { createHash, randomBytes } from 'node:crypto';
import { verificationEmail } from './emailVerification';
import type { SupabaseClient } from './residentAuth';

function hash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export async function requestVerification(db: SupabaseClient, address: string, residentId: string | null) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const origin = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL ||
    (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : undefined);
  if (!key || !from || !origin) return false;

  try {
    const link = new URL('/verify-email', origin);
    if (link.protocol !== 'https:' && link.hostname !== 'localhost') return false;
    const token = randomBytes(32).toString('hex');
    const { data: to, error } = await db.rpc('issue_email_verification', {
      address, digest_hex: hash(token), resident_id: residentId,
    });
    if (error) return false;
    if (!to) return true; // Unknown, already verified, or within the resend cooldown.
    link.hash = token; // Keep the token out of server access logs.
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, ...verificationEmail(link.href) }),
      signal: AbortSignal.timeout(8000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export type VerifiedResident = { userId: string; email: string };

// Returns who was verified, or null for an unknown, used, or expired link.
export async function confirmVerification(db: SupabaseClient, token: string): Promise<VerifiedResident | null> {
  // DELETE RETURNING ensures two simultaneous requests cannot use the same link.
  const cutoff = new Date(Date.now() - 30 * 60_000).toISOString();
  const { data: link, error } = await db.from('email_verification_links')
    .delete().eq('token_hash', hash(token)).gt('issued_at', cutoff).select('user_id,email').maybeSingle();
  if (error) throw new Error('Verification lookup failed');
  if (!link) return null;
  const { data, error: lookupError } = await db.auth.admin.getUserById(link.user_id);
  if (lookupError) throw new Error('Account lookup failed');
  if (!data.user || data.user.email !== link.email) return null;
  const result = await db.auth.admin.updateUserById(link.user_id, {
    email_confirm: true,
    app_metadata: { verified_email: link.email, requires_email_verification: false },
  });
  if (result.error) throw new Error('Confirmation failed');
  return { userId: link.user_id, email: link.email };
}

// The link proved the resident owns the inbox, so it signs them in the way a
// magic link would. `admin` keeps the service role; `fresh` is a separate client
// because verifyOtp switches the client it runs on to the resident's session.
// Returns the access token, or null if Supabase would not open a session.
export async function startSession(admin: SupabaseClient, fresh: SupabaseClient, email: string): Promise<string | null> {
  const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  const tokenHash = data?.properties?.hashed_token;
  if (error || !tokenHash) return null;
  const { data: signedIn, error: otpError } = await fresh.auth.verifyOtp({ type: 'email', token_hash: tokenHash });
  return otpError ? null : signedIn.session?.access_token ?? null;
}
