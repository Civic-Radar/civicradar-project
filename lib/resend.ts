export function emailConfig() {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const origin = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL ||
    (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : undefined);
  if (!key || !from || !origin) return null;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) return null;
    return { key, from, origin: url.origin };
  } catch {
    return null;
  }
}

export function sendEmail(
  config: NonNullable<ReturnType<typeof emailConfig>>,
  to: string,
  message: { subject: string; html: string; text: string },
  signal: AbortSignal,
) {
  return fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: config.from, to, ...message }),
    signal,
  });
}

// A server failure or missing receipt does not prove rejection.
export function providerResult(status: number, id: unknown, retryAfter: string | null, now: number) {
  if (status === 429) {
    // Retry-After permits seconds or an HTTP date. Back off a minute when absent.
    const value = retryAfter?.trim() ?? '';
    const deadline = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
    const valid = deadline > now && Number.isFinite(new Date(deadline).getTime());
    return { retryAfter: new Date(valid ? deadline : now + 60_000).toISOString() };
  }
  if (status >= 200 && status < 300 && typeof id === 'string' && id.trim()) return 'Accepted';
  if (status >= 400 && status < 500 && status !== 408) return 'Rejected';
  return undefined;
}

// Sends one email and reads Resend's answer: Accepted, Rejected, when to retry
// after a rate limit, or undefined when it can't be told (SRS-405.4). Both email
// jobs submit through this.
export async function sendThroughResend(
  config: NonNullable<ReturnType<typeof emailConfig>>,
  to: string,
  message: { subject: string; html: string; text: string },
  signal: AbortSignal,
) {
  const response = await sendEmail(config, to, message, signal);
  const receipt = response.ok ? await response.json().catch(() => null) : null;
  return providerResult(response.status, receipt?.id, response.headers.get('Retry-After'), Date.now());
}
