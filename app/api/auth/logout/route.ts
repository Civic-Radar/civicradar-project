// SRS-310.4, AO, Access after sign-out.
// "The system shall deny requests for saved extractions made with a session after
//  the user has signed out of that session."
//
// POST /api/auth/logout with "Authorization: Bearer <access token>" ends that
// session in Supabase Auth. Every API route checks the token with
// supabase.auth.getUser, which refuses a token whose session has ended, so the
// token stops working at once instead of at its expiry time (about an hour).
//
// Only this session ends ('local'): the user stays signed in on other devices.
//
// Like every route, it needs a valid token: none, or one that is expired or
// already ended, answers 401. Logging out still never gets stuck, because the
// page forgets the token whatever this answers (lib/signOut.ts).
import { getSupabaseClient } from '../../../../lib/supabase';

function getToken(request: Request): string | null {
  const auth = request.headers.get('Authorization');
  return auth?.startsWith('Bearer ') ? auth.slice(7) : null;
}

export async function POST(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const supabase = getSupabaseClient();
  if (!supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });

  const { error } = await supabase.auth.admin.signOut(token, 'local');
  if (error) {
    // An expired, invalid or already ended session.
    if (error.status === 401 || error.status === 403 || error.status === 404) {
      return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });
    }
    return Response.json({ error: 'The session could not be ended.' }, { status: 500 });
  }
  return Response.json({ signedOut: true }, { status: 200 });
}
