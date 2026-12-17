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
