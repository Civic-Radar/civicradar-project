import { alertHeadline, formatChangedValue, type AlertRow } from './alerts';
import { formatDashboardStart } from './dashboardMeetings';
import { emailCard } from './emailTemplate';
import type { EmailTypeKey } from './emailPreferences';

export type PendingEmail = Pick<AlertRow,
  'alert_id' | 'meeting_id' | 'meeting_title' | 'town' | 'start_at' | 'meeting_time_zone' |
  'update_type' | 'new_value' | 'previous_value' | 'material_type'
> & { user_id: string; email_type: EmailTypeKey };

export function individualEmail(row: PendingEmail, origin: string) {
  const title = row.material_type === 'Minutes' ? 'Minutes available'
    : row.material_type === 'Recording' ? 'Recording available' : alertHeadline(row.update_type);
  const meeting = row.meeting_title?.trim() || 'Meeting';
  const start = row.start_at && formatDashboardStart(row.start_at, row.meeting_time_zone);
  const link = `${origin}/meetings/${row.meeting_id}`;
  const preferences = `${origin}/preferences`;
  const lines = [meeting, [row.town, start].filter(Boolean).join(' · ')];
  if (row.update_type?.endsWith(' changed')) {
    const previous = formatChangedValue(row.update_type, row.previous_value, row.meeting_time_zone);
    const current = formatChangedValue(row.update_type, row.new_value, row.meeting_time_zone);
    lines.push('', `Before: ${previous}`, `Now: ${current}`);
  } else if (row.new_value && row.material_type !== 'Recording') {
    lines.push('', row.new_value);
  }
  const description = lines.join('\n');
  const hint = 'You can switch to a weekly digest in your email preferences.';
  return {
    subject: `${title} — ${row.town} · ${meeting}`.replace(/[\r\n]+/g, ' ').slice(0, 180),
    html: emailCard({ title, description, link, action: 'View meeting', hint, preferences }),
    text: `${title}\n\n${description}\n\nView meeting: ${link}\n\n${hint}\n${preferences}`,
  };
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
