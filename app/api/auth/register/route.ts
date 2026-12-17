import { requestVerification } from '../../../../lib/verificationLinks';
import { getSupabaseClient } from '../../../../lib/supabase';
import { registerErrorMessage, unexpectedErrorMessage } from '../../../../lib/authErrors';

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

    const { data, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: false, app_metadata: { requires_email_verification: true } });

    if (error) {
      return Response.json({ error: registerErrorMessage(error) }, { status: 400 });
    }

    const user = data.user;
    const verificationSent = user?.email && user.id
      ? await requestVerification(supabase, user.email, user.id)
      : false;
    return Response.json({ user, verificationSent }, { status: 201 });
  } catch (error: unknown) {
    return Response.json({ error: unexpectedErrorMessage('Sign-up', error) }, { status: 500 });
  }
}
