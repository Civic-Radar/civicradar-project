// SRS-408.1, EG, Weekly digest delivery
// SRS-408.5, SRS-408.6 and SRS-408.12 decide what it says about the week's
// checks (buildDigest); this file only shows it.
// The one combined digest email for a resident's week, from buildDigest's
// result. Pure: it only turns the digest into a subject, HTML and plain text.
// The card matches lib/emailTemplate.ts, so the digest looks like the other
// Civic Radar emails.

import { escapeHtml } from './emailTemplate';
import type { Digest, DigestItem } from './weeklyDigest';

export type DigestEmailContext = { scheduledFor: Date; timeZone: string; origin: string };

// The email's own title. The setting keeps the SRS name, Weekly digest, and the
// footer names it, so residents can tell which choice sends this email.
export const DIGEST_TITLE = 'Your weekly roundup';

// SRS-408.12: introduces the towns whose check was not successful. Town names
// hold a comma ("Brookline, MA"), so semicolons separate them.
export const UNCHECKED_TOWNS = 'Towns that could not be checked';

function digestDate(context: DigestEmailContext): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: context.timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(context.scheduledFor);
}

// The inline colors are the light theme, for clients that strip <style>. Each
// colored element also has a class the dark-mode block recolors: dark green
// links and headings would be unreadable on the dark card.
const MUTED = 'color:#697269;font-size:14px';

function itemHtml(item: DigestItem): string {
  const material = item.materialLink
    ? ` · <a class="link" style="color:#2e533b" href="${escapeHtml(item.materialLink)}">Open material</a>`
    : '';
  return `<div style="margin:0 0 18px">
    <div style="font-weight:bold">${escapeHtml(item.meetingTitle)}</div>
    <div class="muted" style="${MUTED}">${escapeHtml(item.town)} · ${escapeHtml(item.start)}</div>
    <div style="margin-top:4px"><b>${escapeHtml(item.updateType)}</b> · ${escapeHtml(item.description)}</div>
    <div style="font-size:14px;margin-top:4px"><a class="link" style="color:#2e533b" href="${escapeHtml(item.meetingLink)}">View meeting</a>${material}</div>
  </div>`;
}

const sectionHeading = (text: string) =>
  `<h2 style="margin:28px 0 12px;font:normal 22px/1.2 'DM Serif Display',Georgia,serif">${escapeHtml(text)}</h2>`;

function itemText(item: DigestItem): string {
  return [
    `${item.meetingTitle} (${item.town}, ${item.start})`,
    `${item.updateType}: ${item.description}`,
    `View meeting: ${item.meetingLink}`,
    ...(item.materialLink ? [`Open material: ${item.materialLink}`] : []),
  ].join('\n');
}

export function digestEmail(digest: Digest, context: DigestEmailContext) {
  const date = digestDate(context);
  const preferences = `${context.origin}/preferences`;
  const towns = digest.incomplete ? `${UNCHECKED_TOWNS}: ${digest.incomplete.towns.join('; ')}.` : '';
  const note = `Your weekly digest arrives every Sunday at 6:00 PM (${context.timeZone}).`;

  const notice = digest.incomplete
    ? `<div class="notice" style="margin:24px 0 0;padding:14px 16px;border:1px solid #e6d3a3;border-radius:12px;background:#fbf5e6">
    <div style="font-weight:bold">${escapeHtml(digest.incomplete.label)}</div>
    <div class="muted" style="${MUTED};margin-top:4px">${escapeHtml(towns)}</div>
  </div>`
    : '';
  const sections = digest.emptyMessage
    ? `<p style="margin:24px 0 0">${escapeHtml(digest.emptyMessage)}.</p>`
    : [
        digest.upcoming.length ? sectionHeading('Upcoming meetings') + digest.upcoming.map(itemHtml).join('') : '',
        digest.groups.length
          ? sectionHeading('Updates') +
            digest.groups
              .map((group) => `<h3 class="topic" style="margin:16px 0 8px;font-size:16px;color:#2e533b">${escapeHtml(group.topic)}</h3>${group.items.map(itemHtml).join('')}`)
              .join('')
          : '',
      ].join('');

  const html = `<!doctype html>
<html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<style>
@media (prefers-color-scheme: dark) {
  body, .surface { background:#101814 !important }
  .card { background:#18231d !important; border-color:#2d3e34 !important; color:#e8efe6 !important }
  .brand { color:#d9e9af !important }
  .note { color:#aab8ad !important; border-color:#2d3e34 !important }
  .link, .topic { color:#d9e9af !important }
  .muted { color:#aab8ad !important }
  .notice { background:#2b2716 !important; border-color:#5b4f2c !important }
}
</style></head>
<body style="margin:0;background:#f7f8f4">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="surface" style="background:#f7f8f4">
<tr><td align="center" style="padding:32px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="card"
 style="max-width:560px;background:#fff;border:1px solid #e3e7de;border-radius:16px;color:#253c30;font:16px/1.55 'DM Sans',Arial,sans-serif">
<tr><td style="padding:32px 7%">
  <div class="brand" style="font:25px 'DM Serif Display',Georgia,serif;letter-spacing:-1px;color:#2e533b">Civic Radar</div>
  <h1 style="margin:28px 0 4px;font:normal 30px/1.15 'DM Serif Display',Georgia,serif;letter-spacing:-1px">${DIGEST_TITLE}</h1>
  <div class="muted" style="${MUTED}">${escapeHtml(date)}</div>
  ${notice}
  ${sections}
  <p class="note" style="margin:24px 0 0;border-top:1px solid #cdd5c9;padding-top:20px;${MUTED}">${escapeHtml(note)}<br>
  <a style="color:inherit" href="${escapeHtml(preferences)}">Change email preferences</a></p>
</td></tr></table></td></tr></table></body></html>`;

  const textSections = [
    ...(digest.incomplete ? [`${digest.incomplete.label}\n${towns}`] : []),
    ...(digest.emptyMessage
      ? [`${digest.emptyMessage}.`]
      : [
        ...(digest.upcoming.length ? ['UPCOMING MEETINGS', ...digest.upcoming.map(itemText)] : []),
        ...(digest.groups.length
          ? ['UPDATES', ...digest.groups.flatMap((group) => [`-- ${group.topic} --`, ...group.items.map(itemText)])]
          : []),
      ]),
  ];

  return {
    subject: `${DIGEST_TITLE} — ${date}`,
    html,
    text: [`${DIGEST_TITLE} — ${date}`, ...textSections, `${note}\nChange email preferences: ${preferences}`].join('\n\n'),
  };
}
