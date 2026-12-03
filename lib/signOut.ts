// SRS-310.4, AO, Access after sign-out.
// Logging out asks the server to end the session (POST /api/auth/logout) before
// the page forgets the token, so a copy of the token stops working too.
//
// Logging out must never get stuck: if the request fails or takes too long (for
// example with no connection), the page still forgets the token and moves on.
// The token then stops working when it expires, as before.
export const SIGN_OUT_TIMEOUT_MS = 3000;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Ends the session on the server. Resolves true if the server confirmed it. */
export async function endServerSession(
  token: string | null,
  fetchFn: Fetch = fetch,
  timeoutMs: number = SIGN_OUT_TIMEOUT_MS,
): Promise<boolean> {
  if (!token) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
      keepalive: true,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
