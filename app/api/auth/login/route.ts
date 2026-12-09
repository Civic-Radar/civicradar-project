import { getSupabaseClient } from '../../../../lib/supabase';
import { loginErrorMessage, unexpectedErrorMessage } from '../../../../lib/authErrors';
import { SUSPENDED_ERROR, getUserAccountStatus } from '../../../../lib/accountStatus';
import { recordActivity } from '../../../../lib/activity';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { email, password } = body as { email?: string; password?: string };

    if (!email || !password) {
      return Response.json({ error: 'Email and password are required.' }, { status: 400 });
    }

    const supabase = getSupabaseClient();

    if (!supabase) {
      return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
    }

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      return Response.json({ error: loginErrorMessage(error) }, { status: 401 });
    }

    // SRS-106.2: a suspended account is denied at sign-in, and its new session is not handed out.
    const userId = data?.user?.id;
    if (userId && (await getUserAccountStatus(supabase, userId)) === 'Suspended') {
      return Response.json({ error: SUSPENDED_ERROR }, { status: 403 });
    }

    // SRS-105.1: the sign-in is added to the account's activity history.
    if (userId) await recordActivity(supabase, userId, 'Sign-in');

    return Response.json({ session: data }, { status: 200 });
  } catch (error: unknown) {
    return Response.json({ error: unexpectedErrorMessage('Sign-in', error) }, { status: 500 });
  }
}
