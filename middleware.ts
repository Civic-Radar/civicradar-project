import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseClient } from './lib/supabase';
import { STATUS_CHECK_ERROR, SUSPENDED_ERROR, isSuspendedRequest } from './lib/accountStatus';

// SRS-106.2, KJ, Suspended account access.
// Every API request runs through here first. When the request carries a signed-in
// user's token and that account is suspended, it is denied before any route runs,
// so no authenticated function can be used and no route needs its own check.
export const config = { matcher: '/api/:path*' };

// Requests that use no authenticated function: signing in, registering, signing
// out, and the status check the signed-in pages use to show the suspended notice.
const OPEN_PATHS = new Set(['/api/auth/login', '/api/auth/register', '/api/auth/logout', '/api/account-status']);

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (OPEN_PATHS.has(pathname)) return NextResponse.next();

  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return NextResponse.next();

  const supabase = getSupabaseClient();
  if (!supabase || !process.env.SUPABASE_SERVICE_ROLE_KEY) return NextResponse.next();

  // A token that is not a signed-in user (expired, or a server secret) goes on:
  // the route itself answers it, usually with 401.
  const { data, error } = await supabase.auth.getUser(auth.slice(7));
  const user = error ? null : data?.user;
  if (!user) return NextResponse.next();

  const suspended = await isSuspendedRequest(supabase, user.id, pathname);
  if (suspended === undefined) return NextResponse.json({ error: STATUS_CHECK_ERROR }, { status: 503 });
  if (suspended) return NextResponse.json({ error: SUSPENDED_ERROR, code: 'ACCOUNT_SUSPENDED' }, { status: 403 });

  return NextResponse.next();
}
