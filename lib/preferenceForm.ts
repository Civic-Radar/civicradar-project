// How a Preferences card reads a response from its route (towns, topics, email).
// Pure: the card's hook (app/(app)/preferences/usePreferenceForm.ts) does the
// fetching, and this decides what the response means.

export type ResponseOutcome<T> =
  | { kind: 'signedOut' }
  | { kind: 'error'; message: string }
  | { kind: 'ok'; value: T };

type ResponseShape = { status: number; ok: boolean };

/**
 * A 401 means the sign-in is gone, when the card handles that (signOutOn401).
 * Otherwise a failed response, or one whose body `read` can't use, shows the
 * route's error message, or the card's own when the route gave none.
 */
export function readResponse<T>(
  res: ResponseShape,
  data: unknown,
  read: (data: Record<string, unknown>) => T | null,
  fallbackError: string,
  signOutOn401: boolean,
): ResponseOutcome<T> {
  if (signOutOn401 && res.status === 401) return { kind: 'signedOut' };
  const body = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  const value = res.ok ? read(body) : null;
  if (value !== null) return { kind: 'ok', value };
  const message = typeof body.error === 'string' && body.error ? body.error : fallbackError;
  return { kind: 'error', message };
}
