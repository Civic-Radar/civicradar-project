import { formatDashboardStart } from './dashboardMeetings';
import { civicClerkFileUrl } from './sources/civicclerk';

// One in-app alert as GET /api/alerts returns it (a list_user_alerts row).
export type AlertRow = {
  alert_id: number;
  created_at: string;
  update_type: string | null; // null for an upcoming-meeting alert (SRS-402.1), which has no update
  previous_value: string | null; // the value before a schedule change
  new_value: string | null;
  material_type: string | null; // 'Minutes', 'Agenda', 'Packet', 'Other', or 'Recording'; null for other updates
  summary_status: string | null; // a document's 'Pending', 'Complete', or 'Failed'; null for anything else
  source_account_id: string | null; // the town's CivicClerk account, e.g. 'salemma'
  source_file_id: string | null; // the document's CivicClerk file id; null for anything else
  detected_at: string; // when the update was found; for an upcoming-meeting alert, when the alert was created
  meeting_id: number;
  meeting_title: string | null;
  start_at: string | null;
  town: string;
  meeting_time_zone: string;
};

// SRS-402.7: the two sides of a schedule change, ready to show.
export type AlertChange = { previous: string; current: string };

// SRS-403.2: what a meeting-record alert shows besides the meeting's title.
export type MeetingRecord = {
  meetingDate: string; // "Tue, 10/06/2026", in the town's time zone
  materialTitle: string;
  materialType: string; // "Minutes" or "Recording"
  summaryStatus: string; // "Pending", "Complete", or "Failed"; recordings have no summary
  materialUrl: string | null; // the official PDF on CivicClerk, or the recording
};

// What the Alerts page shows for one alert.
export type AlertView = {
  id: number;
  headline: string; // "New agenda item"
  detail: string | null; // the new material's title, or the recording link
  change: AlertChange | null; // set for schedule changes only
  record: MeetingRecord | null; // set for meeting-record alerts only (SRS-403.2)
  meetingId: number;
  meetingTitle: string;
  meetingHref: string;
  town: string;
  meetingStart: string | null; // "11/24/2026 7:00 PM ET"
  foundAt: string | null; // when the change was found, in the town's time zone
};

// SRS-402.7: the schedule changes, which show a previous and a new value.
const CHANGE_HEADLINES: Record<string, string> = {
  'Start time changed': 'Start time changed',
  'Location changed': 'Location changed',
  'Online link changed': 'Online link changed',
  'Cancellation changed': 'Cancellation status changed',
};

// SRS-404.3: the kinds of new meeting material, named for a resident.
const HEADLINES: Record<string, string> = {
  ...CHANGE_HEADLINES,
  'Agenda item added': 'New agenda item',
  'Document published': 'New document',
  'Recording published': 'New recording',
};

const NOT_PROVIDED = 'Not provided by the source';

/**
 * SRS-403.1: minutes or a recording found once the meeting's start time has
 * passed is a meeting-record alert, named "Minutes available" or "Recording
 * available". Anything else, anything found before the start, and a meeting
 * with no start time return null and keep their usual headline.
 *
 * start_at is the meeting's start as it is now. If the source later moves the
 * meeting past the day the file was found, the alert goes back to its usual
 * headline. That is accepted: a meeting that already has minutes or a recording
 * is very unlikely to be moved, and the meeting's start at detection time is
 * not stored anywhere.
 */
export function meetingRecordHeadline(row: Pick<AlertRow, 'material_type' | 'start_at' | 'detected_at'>): string | null {
  const headline =
    row.material_type === 'Minutes' ? 'Minutes available' : row.material_type === 'Recording' ? 'Recording available' : null;
  if (!headline || !row.start_at) return null;
  const start = Date.parse(row.start_at);
  const found = Date.parse(row.detected_at);
  if (Number.isNaN(start) || Number.isNaN(found) || found < start) return null;
  return headline;
}

// "Tue, 10/06/2026" in the town's time zone, or null when it can't be read.
function formatMeetingDate(startAt: string, timeZone: string): string | null {
  const date = new Date(startAt);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      month: '2-digit',
      day: '2-digit',
      year: 'numeric',
    }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
    return `${part('weekday')}, ${part('month')}/${part('day')}/${part('year')}`;
  } catch {
    return null;
  }
}

const RECORDING_SUMMARY = 'Recordings are not summarized';

/**
 * SRS-403.2: the details of a meeting-record alert, or null for any other
 * alert. Minutes link to their official PDF on CivicClerk, built from the
 * town's account and the file id the same way retrieval downloads it. A
 * recording links to itself and has no summary.
 */
export function describeMeetingRecord(row: AlertRow): MeetingRecord | null {
  if (!meetingRecordHeadline(row) || !row.start_at) return null;
  const isRecording = row.material_type === 'Recording';
  const value = row.new_value?.trim() || null;
  const materialUrl = isRecording
    ? value && /^https?:\/\//i.test(value) ? value : null
    : row.source_account_id?.trim() && row.source_file_id?.trim()
      ? civicClerkFileUrl(row.source_account_id.trim(), row.source_file_id.trim())
      : null;
  return {
    meetingDate: formatMeetingDate(row.start_at, row.meeting_time_zone) ?? NOT_PROVIDED,
    materialTitle: isRecording ? 'Meeting recording' : value ?? NOT_PROVIDED,
    materialType: isRecording ? 'Recording' : 'Minutes',
    summaryStatus: isRecording ? RECORDING_SUMMARY : row.summary_status?.trim() || NOT_PROVIDED,
    materialUrl,
  };
}

/**
 * The headline for an update type, e.g. 'Document published' -> 'New document'.
 * An alert with no update is an upcoming-meeting alert (SRS-402.1).
 */
export function alertHeadline(updateType: string | null): string {
  if (updateType === null) return 'Upcoming meeting';
  return HEADLINES[updateType] ?? 'Meeting updated';
}

// "Tue", in the town's time zone. Only called once the time is known to be readable.
function weekday(time: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(new Date(time));
}

/**
 * One side of a schedule change, in words. Start times become the weekday, date,
 * and time in the town's time zone; cancellation becomes Canceled or Not
 * canceled; a location or link stays as the source sent it.
 */
export function formatChangedValue(updateType: string, value: string | null, timeZone: string): string {
  const text = value?.trim();
  if (!text) return NOT_PROVIDED;
  if (updateType === 'Cancellation changed') return text === 'true' ? 'Canceled' : 'Not canceled';
  if (updateType === 'Start time changed') {
    const formatted = formatDashboardStart(text, timeZone);
    return formatted ? `${weekday(text, timeZone)}, ${formatted}` : text;
  }
  return text;
}

/**
 * Turns one alert row into what the page shows. Pure: the same row always gives
 * the same view, and times are shown in the meeting's town time zone.
 */
export function describeAlert(row: AlertRow): AlertView {
  const changeType = row.update_type !== null && row.update_type in CHANGE_HEADLINES ? row.update_type : null;
  const detail = !changeType && row.new_value?.trim() ? row.new_value.trim() : null;
  const change = changeType
    ? {
        previous: formatChangedValue(changeType, row.previous_value, row.meeting_time_zone),
        current: formatChangedValue(changeType, row.new_value, row.meeting_time_zone),
      }
    : null;
  return {
    id: row.alert_id,
    headline: meetingRecordHeadline(row) ?? alertHeadline(row.update_type),
    detail,
    change,
    record: describeMeetingRecord(row),
    meetingId: row.meeting_id,
    meetingTitle: row.meeting_title?.trim() ? row.meeting_title.trim() : 'Untitled meeting',
    meetingHref: `/meetings/${row.meeting_id}`,
    town: row.town,
    meetingStart: row.start_at ? formatDashboardStart(row.start_at, row.meeting_time_zone) : null,
    foundAt: formatDashboardStart(row.detected_at, row.meeting_time_zone),
  };
}

/** Every alert row the API returned, as page views, in the order given (newest first). */
export function describeAlerts(rows: AlertRow[]): AlertView[] {
  return rows.map(describeAlert);
}
