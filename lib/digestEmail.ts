// SRS-408.1, EG, Weekly digest delivery
// SRS-408.13, EG, Digest meeting cards
// SRS-408.5, SRS-408.6 and SRS-408.12 decide what it says about the week's
// checks (buildDigest); this file only shows it.
// The one combined digest email for a resident's week, from buildDigest's
// result. Pure: it only turns the digest into a subject, HTML and plain text.
// It sits in emailShell, so the digest looks like the other Civic Radar emails.

import { emailShell, escapeHtml } from './emailTemplate';
import type { Digest, DigestMeetingCard, DigestUpcomingMeeting } from './weeklyDigest';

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

const SERIF = "'DM Serif Display',Georgia,serif";

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? '' : 's'}`;

// "2 upcoming meetings · 9 updates from 5 meetings", or null for an empty digest.
function overview({ upcoming, groups }: Digest): string | null {
  const meetings = groups.flatMap((group) => group.meetings);
  const updates = meetings.reduce((total, meeting) => total + meeting.updates.length, 0);
  const parts = [
    ...(upcoming.length ? [count(upcoming.length, 'upcoming meeting')] : []),
    ...(updates ? [`${count(updates, 'update')} from ${count(meetings.length, 'meeting')}`] : []),
  ];
  return parts.join(' · ') || null;
}

const link = (href: string, text: string) =>
  `<a class="link" style="color:#2e533b;white-space:nowrap" href="${escapeHtml(href)}">${text}</a>`;

// The time, "6:00 PM ET", stays on one line on a phone.
const whenHtml = (meeting: { town: string; start: string }) =>
  `${escapeHtml(meeting.town)} · ${escapeHtml(meeting.start).replace(/ (\S+) (\S+)$/, '&nbsp;$1&nbsp;$2')}`;

function upcomingHtml(meeting: DigestUpcomingMeeting): string {
  const tile = meeting.day
    ? `<div class="tile" style="width:52px;padding:7px 0;border-radius:8px;background:#e8edda;color:#2e533b;text-align:center;font-weight:bold"><div style="font-size:12px;line-height:1.3">${meeting.day.weekday}</div><div style="font-size:21px;line-height:1.2">${meeting.day.date}</div></div>`
    : '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr>
    <td width="52" valign="top">${tile}</td>
    <td valign="top" style="padding-left:14px">
      <div style="font-weight:bold">${escapeHtml(meeting.meetingTitle)}</div>
      <div class="muted" style="${MUTED}">${whenHtml(meeting)}<br>Location: ${escapeHtml(meeting.location)}</div>
      <div style="font-size:14px;margin-top:2px">${link(meeting.meetingLink, 'View meeting')}</div>
    </td></tr></table>`;
}

function cardHtml(meeting: DigestMeetingCard): string {
  const updates = meeting.updates.map((update) => {
    const material = update.materialLink ? ` ${link(update.materialLink, 'Open material')}` : '';
    return `<div style="margin-top:10px;font-size:15px"><b>${escapeHtml(update.updateType)}</b> · ${escapeHtml(update.description)}${material}</div>`;
  });
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;border-collapse:separate"><tr>
    <td class="meeting" style="padding:16px 18px;border:1px solid #dfe4d9;border-radius:10px">
      <div style="font-weight:bold;font-size:17px">${escapeHtml(meeting.meetingTitle)}</div>
      <div class="muted" style="${MUTED}">${whenHtml(meeting)}</div>
      ${updates.join('\n      ')}
      <div style="font-size:14px;margin-top:12px">${link(meeting.meetingLink, 'View meeting')}</div>
    </td></tr></table>`;
}

const sectionHeading = (text: string) => `<h2 style="margin:32px 0 14px;font:normal 23px/1.2 ${SERIF}">${text}</h2>`;
const topicHeading = (text: string) =>
  `<h3 class="topic" style="margin:20px 0 10px;font-size:16px;color:#2e533b">${escapeHtml(text)}</h3>`;

const upcomingText = (meeting: DigestUpcomingMeeting) =>
  [
    `${meeting.meetingTitle} (${meeting.town}, ${meeting.start})`,
    `Location: ${meeting.location}`,
    `View meeting: ${meeting.meetingLink}`,
  ].join('\n');

const cardText = (meeting: DigestMeetingCard) =>
  [
    `${meeting.meetingTitle} (${meeting.town}, ${meeting.start})`,
    ...meeting.updates.flatMap((update) => [
      `* ${update.updateType}: ${update.description}`,
      ...(update.materialLink ? [`  Open material: ${update.materialLink}`] : []),
    ]),
    `View meeting: ${meeting.meetingLink}`,
  ].join('\n');

export function digestEmail(digest: Digest, context: DigestEmailContext) {
  const date = digestDate(context);
  const summary = overview(digest);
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
        digest.upcoming.length ? sectionHeading('Upcoming meetings') + digest.upcoming.map(upcomingHtml).join('') : '',
        digest.groups.length
          ? sectionHeading('Updates') +
            digest.groups
              .map((group) => topicHeading(group.topic) + group.meetings.map(cardHtml).join(''))
              .join('')
          : '',
      ].join('');

  const html = emailShell({
    maxWidth: 600,
    lineHeight: 1.5,
    darkStyles: `  .link, .topic { color:#d9e9af !important }
  .muted { color:#aab8ad !important }
  .tile { background:#2d3e34 !important; color:#d9e9af !important }
  .meeting { border-color:#2d3e34 !important }
  .notice { background:#2b2716 !important; border-color:#5b4f2c !important }
`,
    body: `  <h1 style="margin:28px 0 4px;font:normal 30px/1.15 ${SERIF};letter-spacing:-1px">${DIGEST_TITLE}</h1>
  <div class="muted" style="${MUTED}">${escapeHtml(date)}${summary ? `<br>${summary}` : ''}</div>
  ${notice}
  ${sections}`,
    footer: `${escapeHtml(note)}<br>
  <a style="color:inherit" href="${escapeHtml(preferences)}">Change email preferences</a>`,
  });

  const textSections = [
    ...(digest.incomplete ? [`${digest.incomplete.label}\n${towns}`] : []),
    ...(digest.emptyMessage
      ? [`${digest.emptyMessage}.`]
      : [
        ...(digest.upcoming.length ? ['UPCOMING MEETINGS', ...digest.upcoming.map(upcomingText)] : []),
        ...(digest.groups.length
          ? ['UPDATES', ...digest.groups.flatMap((group) => [`-- ${group.topic} --`, ...group.meetings.map(cardText)])]
          : []),
      ]),
  ];

  return {
    subject: `${DIGEST_TITLE} — ${date}`,
    html,
    text: [[`${DIGEST_TITLE} — ${date}`, ...(summary ? [summary] : [])].join('\n'), ...textSections, `${note}\nChange email preferences: ${preferences}`].join('\n\n'),
  };
}
