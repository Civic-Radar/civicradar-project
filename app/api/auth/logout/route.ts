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
// Always answers 200 when there is nothing left to end, so logging out never
// gets stuck: the page forgets the token either way.
import { getSupabaseClient } from '../../../../lib/supabase';

function getToken(request: Request): string | null {
  const auth = request.headers.get('Authorization');
  return auth?.startsWith('Bearer ') ? auth.slice(7) : null;
}

export async function POST(request: Request) {
  const token = getToken(request);
  // No token: the browser had no session, so there is nothing to end.
  if (!token) return Response.json({ signedOut: true }, { status: 200 });

  const supabase = getSupabaseClient();
  if (!supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });

  const { error } = await supabase.auth.admin.signOut(token, 'local');
  if (error) {
    // An expired or already ended session cannot be used anyway.
    if (error.status === 401 || error.status === 403 || error.status === 404) {
      return Response.json({ signedOut: true }, { status: 200 });
    }
    return Response.json({ error: 'The session could not be ended.' }, { status: 500 });
  }
  return Response.json({ signedOut: true }, { status: 200 });
}
