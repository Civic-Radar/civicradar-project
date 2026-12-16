export function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

interface EmailShell {
  body: string; // the HTML under the Civic Radar name, each line indented two spaces
  footer: string; // the HTML of the note at the bottom of the card
  darkStyles?: string; // dark-mode rules for the email's own classes, one per line
  maxWidth?: number;
  lineHeight?: number;
}

// The page, card, Civic Radar name, footer note and dark-mode colors that every
// Civic Radar email shares. Email clients cannot use the app's Tailwind classes,
// so this mirrors AuthCard's light and dark palettes with inline defaults for
// clients that strip CSS.
export function emailShell({ body, footer, darkStyles = '', maxWidth = 520, lineHeight = 1.6 }: EmailShell) {
  return `<!doctype html>
<html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<style>
@media (prefers-color-scheme: dark) {
  body, .surface { background:#101814 !important }
  .card { background:#18231d !important; border-color:#2d3e34 !important; color:#e8efe6 !important }
  .brand { color:#d9e9af !important }
  .note { color:#aab8ad !important; border-color:#2d3e34 !important }
${darkStyles}}
</style></head>
<body style="margin:0;background:#f7f8f4">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="surface" style="background:#f7f8f4">
<tr><td align="center" style="padding:32px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="card"
 style="max-width:${maxWidth}px;background:#fff;border:1px solid #e3e7de;border-radius:16px;color:#253c30;font:16px/${lineHeight} 'DM Sans',Arial,sans-serif">
<tr><td style="padding:32px 7%">
  <div class="brand" style="font:25px 'DM Serif Display',Georgia,serif;letter-spacing:-1px;color:#2e533b">Civic Radar</div>
${body}
  <p class="note" style="margin:24px 0 0;border-top:1px solid #cdd5c9;padding-top:20px;color:#697269;font-size:14px">${footer}</p>
</td></tr></table></td></tr></table></body></html>`;
}

interface EmailCard {
  title: string;
  description: string;
  link: string;
  action: string;
  hint: string;
  preferences?: string;
}

// One message with one button: verification and individual alert emails.
export function emailCard({ title, description, link, action, hint, preferences }: EmailCard) {
  return emailShell({
    darkStyles: '  .action { background:#3d6b47 !important }\n',
    body: `  <h1 style="margin:32px 0 12px;font:normal 32px/1.15 'DM Serif Display',Georgia,serif;letter-spacing:-1px">${escapeHtml(title)}</h1>
  <p style="margin:0 0 24px">${escapeHtml(description).replaceAll('\n', '<br>')}</p>
  <a class="action" href="${escapeHtml(link)}" style="display:block;text-align:center;background:#2e533b;color:#f4f6ea;border-radius:6px;padding:16px 12px;font-size:18px;font-weight:bold;text-decoration:none">${escapeHtml(action)}</a>
  <p style="font-size:15px;margin:16px 0 0">${escapeHtml(hint)}</p>`,
    footer: preferences
      ? `<a style="color:inherit" href="${escapeHtml(preferences)}">Change email preferences</a>`
      : 'Didn’t sign up for Civic Radar? You can ignore this email.',
  });
}
