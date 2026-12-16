import type { User } from '@supabase/supabase-js';

// Only server-managed app metadata counts. Legacy accounts were auto-confirmed.
export function verifiedAddress(user: User): string | null {
  return user.email && user.app_metadata?.verified_email === user.email ? user.email : null;
}

export function needsSignupVerification(user: User): boolean {
  return user.app_metadata?.requires_email_verification === true && !verifiedAddress(user);
}

export function verificationEmail(link: string) {
  return {
    subject: 'Verify your Civic Radar email',
    // Email clients cannot use the app's Tailwind classes. Mirror AuthCard's
    // light and dark palettes with inline defaults for clients that strip CSS.
    html: `<!doctype html>
<html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<style>
@media (prefers-color-scheme: dark) {
  body, .surface { background:#101814 !important }
  .card { background:#18231d !important; border-color:#2d3e34 !important; color:#e8efe6 !important }
  .brand { color:#d9e9af !important }
  .action { background:#3d6b47 !important }
  .note { color:#aab8ad !important; border-color:#2d3e34 !important }
}
</style></head>
<body style="margin:0;background:#f7f8f4">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="surface" style="background:#f7f8f4">
<tr><td align="center" style="padding:32px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="card"
 style="max-width:520px;background:#fff;border:1px solid #e3e7de;border-radius:16px;color:#253c30;font:16px/1.6 'DM Sans',Arial,sans-serif">
<tr><td style="padding:32px 7%">
  <div class="brand" style="font:25px 'DM Serif Display',Georgia,serif;letter-spacing:-1px;color:#2e533b">Civic Radar</div>
  <h1 style="margin:32px 0 12px;font:normal 32px/1.15 'DM Serif Display',Georgia,serif;letter-spacing:-1px">Verify your email</h1>
  <p style="margin:0 0 24px">Tap the button below to confirm this is your email. You’ll be signed in to Civic Radar right away.</p>
  <a class="action" href="${link}" style="display:block;text-align:center;background:#2e533b;color:#f4f6ea;border-radius:6px;padding:16px 12px;font-size:18px;font-weight:bold;text-decoration:none">Verify my email</a>
  <p style="font-size:15px;margin:16px 0 0">This link works once, for 30 minutes.</p>
  <p class="note" style="margin:24px 0 0;border-top:1px solid #cdd5c9;padding-top:20px;color:#697269;font-size:14px">Didn’t sign up for Civic Radar? You can ignore this email.</p>
</td></tr></table></td></tr></table></body></html>`,
    text: `Open this link to confirm your email and sign in to Civic Radar. It works once, for 30 minutes:\n\n${link}\n\nDidn't sign up for Civic Radar? You can ignore this email.`,
  };
}
