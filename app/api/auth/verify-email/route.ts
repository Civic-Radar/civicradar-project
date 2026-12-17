import { getUserAccountStatus } from '../../../../lib/accountStatus';
import { recordActivity } from '../../../../lib/activity';
import { getAuthenticatedUser, getToken, type SupabaseClient } from '../../../../lib/residentAuth';
import { getSupabaseClient } from '../../../../lib/supabase';
import {
  confirmVerification, requestVerification, startSession, type VerifiedResident,
} from '../../../../lib/verificationLinks';

const unavailable = () => Response.json({ error: 'Verification is unavailable. Please try again later.' }, { status: 503 });

// SRS-407.6: opening the link signs the resident in, with the same suspension
// check and activity record as /api/auth/login. Any failure here still leaves
// the email verified; the page then sends the resident to sign in.
async function signIn(db: SupabaseClient, resident: VerifiedResident): Promise<string | null> {
  try {
    const status = await getUserAccountStatus(db, resident.userId);
    if (status === 'Suspended') return null;
    const fresh = getSupabaseClient();
    const accessToken = fresh ? await startSession(db, fresh, resident.email) : null;
    if (accessToken) await recordActivity(db, resident.userId, 'Sign-in');
    return accessToken;
  } catch {
    return null;
  }
}

// The page posts the token from the link's #fragment, which never reaches
// server logs. Link scanners that only fetch the page cannot use it up.
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (typeof body?.token !== 'string' || !/^[a-f0-9]{64}$/.test(body.token)) {
    return Response.json({ error: 'Invalid verification link.' }, { status: 400 });
  }
  const db = getSupabaseClient();
  if (!db || !process.env.SUPABASE_SERVICE_ROLE_KEY) return unavailable();
  let resident: VerifiedResident | null;
  try {
    resident = await confirmVerification(db, body.token);
  } catch {
    return unavailable();
  }
  if (!resident) return Response.json({ error: 'This link is invalid or expired.' }, { status: 410 });
  return Response.json({ verified: true, accessToken: await signIn(db, resident) });
}

// Signed-in residents always use their account address. Public requests can
// only reissue a link for a pending registration, as enforced by the SQL function.
export async function PUT(request: Request) {
  try {
    const token = getToken(request);
    if (request.headers.has('Authorization')) {
      const auth = token ? await getAuthenticatedUser(token) : null;
      if (auth?.configError) return unavailable();
      if (!auth?.user?.email || !auth.supabase) return Response.json({ error: 'Unauthorized' }, { status: 401 });
      if (!await requestVerification(auth.supabase, auth.user.email, auth.user.id)) return unavailable();
    } else {
      const body = await request.json().catch(() => null);
      if (typeof body?.email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(body.email.trim())) {
        return Response.json({ error: 'Enter your email address.' }, { status: 400 });
      }
      const db = getSupabaseClient();
      if (!db || !process.env.SUPABASE_SERVICE_ROLE_KEY) return unavailable();
      if (!await requestVerification(db, body.email.trim(), null)) return unavailable();
    }
    return Response.json({ requested: true }, { status: 202 });
  } catch {
    return unavailable();
  }
}
