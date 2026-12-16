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
