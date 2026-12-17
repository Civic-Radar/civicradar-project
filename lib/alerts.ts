import { formatDashboardStart } from './dashboardMeetings';
import { civicClerkFileUrl } from './sources/civicclerk';

// One in-app alert as GET /api/alerts returns it (a list_user_alerts row).
export type AlertRow = {
  agenda_file_id?: string;
  topics?: string[];
  followed?: boolean;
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
  // SRS-405.6: when the resident marked the alert as seen; null while it is new.
  // Optional because rows from before the read_at column was added don't have it.
  read_at?: string | null;
  // SRS-402.2: the meeting's details an upcoming-meeting alert shows. Optional
  // because rows from before these columns were added don't have them.
  governing_body?: string | null; // the catalog body's name, or the name the source sent
  location?: string | null;
  online_link?: string | null;
  source_url?: string | null; // the meeting on CivicClerk
  is_canceled?: boolean | null; // whether the meeting is canceled now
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

// SRS-402.2: the details of an upcoming meeting, besides the title, town,
// start time with time zone, and details link the card's header already
// shows. A detail the source didn't provide is null; upcomingMeetingRows names
// it (SRS-402.6).
export type UpcomingMeeting = {
  governingBody: string | null;
  location: string | null;
  onlineLink: string | null; // only an http(s) link; null once the meeting is canceled
  sourceUrl: string | null; // only an http(s) link
  canceled: boolean; // canceled since the alert was created
};

// One labeled line of an upcoming-meeting alert. A link has an href and its
// own wording; a missing detail has neither and says "Not provided by the source".
export type DetailRow = { label: string; text: string; href: string | null };

// What kind of news an alert is, which decides where and how the page shows it.
export type AlertKind = 'change' | 'upcoming' | 'record' | 'material';

// What the Alerts page shows for one alert.
export type AlertView = {
  id: number;
  agendaHref?: string;
  source: UpcomingMeeting;
  topics: string[];
  followed: boolean;
  detectedAt: string;
  kind: AlertKind;
  seen: boolean; // SRS-405.6
  headline: string; // "New agenda item"
  detail: string | null; // the new material's title, or the recording link
  change: AlertChange | null; // set for schedule changes only
  record: MeetingRecord | null; // set for meeting-record alerts only (SRS-403.2)
  upcoming: UpcomingMeeting | null; // set for upcoming-meeting alerts only (SRS-402.2)
  meetingId: number;
  meetingTitle: string;
  meetingHref: string;
  town: string;
  meetingStart: string | null; // "11/24/2026 7:00 PM ET"
  startAt: string | null; // the meeting's start as stored, for grouping by day
  timeZone: string; // the town's time zone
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

export const NOT_PROVIDED = 'Not provided by the source';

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

export const RECORDING_SUMMARY = 'Recordings are not summarized';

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

const text = (value: string | null | undefined) => value?.trim() || null;
const httpLink = (value: string | null | undefined) => {
  const link = text(value);
  return link && /^https?:\/\//i.test(link) ? link : null;
};

// Only the current meeting details count. A previous Zoom location may be obsolete.
export function needsZoomAgenda(row: AlertRow): boolean {
  return !row.is_canceled && !httpLink(row.online_link) &&
    /\bzoom\b/i.test([row.location, row.meeting_title].join(' '));
}

/**
 * SRS-402.2: the meeting details an upcoming-meeting alert shows, or null for
 * any other alert. The title, town, start time with time zone, and meeting
 * details link are in the card's header for every alert. A meeting canceled
 * since the alert was created keeps its details but loses the online link, so
 * the page doesn't offer to join it; its cancellation alert says what changed.
 */
export function describeUpcomingMeeting(row: AlertRow): UpcomingMeeting | null {
  return row.update_type === null ? meetingSource(row) : null;
}

function meetingSource(row: AlertRow): UpcomingMeeting {
  return {
    governingBody: text(row.governing_body),
    location: text(row.location),
    onlineLink: row.is_canceled ? null : httpLink(row.online_link),
    sourceUrl: httpLink(row.source_url),
    canceled: Boolean(row.is_canceled),
  };
}

/**
 * SRS-402.6: the lines an upcoming-meeting alert shows, always in the same
 * order, with "Not provided by the source" for each detail the source didn't
 * give (a link that isn't http or https counts as not given). A canceled
 * meeting leaves out its online link line: the source did give one, but it
 * isn't offered for a meeting that won't happen.
 */
export function upcomingMeetingRows(meeting: UpcomingMeeting): DetailRow[] {
  const rows: DetailRow[] = [
    { label: 'Governing body', text: meeting.governingBody ?? NOT_PROVIDED, href: null },
    { label: 'Location', text: meeting.location ?? NOT_PROVIDED, href: null },
  ];
  if (!meeting.canceled) {
    rows.push({ label: 'Online participation', text: meeting.onlineLink ? 'Join online' : NOT_PROVIDED, href: meeting.onlineLink });
  }
  rows.push({ label: 'Official source', text: meeting.sourceUrl ? 'Open on CivicClerk' : NOT_PROVIDED, href: meeting.sourceUrl });
  return rows;
}

/**
 * The headline for an update type, e.g. 'Document published' -> 'New document'.
 * An alert with no update is an upcoming-meeting alert (SRS-402.1): a meeting
 * that just started matching what the resident follows.
 */
export function alertHeadline(updateType: string | null): string {
  if (updateType === null) return 'New meeting for you';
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
  const record = describeMeetingRecord(row);
  return {
    id: row.alert_id,
    agendaHref: needsZoomAgenda(row) && row.source_account_id && row.agenda_file_id
      ? civicClerkFileUrl(row.source_account_id, row.agenda_file_id)
      : undefined,
    source: meetingSource(row),
    topics: row.topics ?? [],
    followed: Boolean(row.followed),
    detectedAt: row.detected_at,
    kind: change ? 'change' : row.update_type === null ? 'upcoming' : record ? 'record' : 'material',
    seen: Boolean(row.read_at),
    headline: meetingRecordHeadline(row) ?? alertHeadline(row.update_type),
    detail,
    change,
    record,
    upcoming: describeUpcomingMeeting(row),
    meetingId: row.meeting_id,
    meetingTitle: row.meeting_title?.trim() ? row.meeting_title.trim() : NOT_PROVIDED, // SRS-402.6
    meetingHref: `/meetings/${row.meeting_id}`,
    town: row.town,
    meetingStart: row.start_at ? formatDashboardStart(row.start_at, row.meeting_time_zone) : null,
    startAt: row.start_at,
    timeZone: row.meeting_time_zone,
    foundAt: formatDashboardStart(row.detected_at, row.meeting_time_zone),
  };
}

/** Every alert row the API returned, as page views, in the order given (newest first). */
export function describeAlerts(rows: AlertRow[]): AlertView[] {
  return rows.map(describeAlert);
}

// ---------------------------------------------------------------------------
// The Alerts page layout (#828): news grouped by meeting, upcoming meetings by
// day, schedule changes first. Pure: the caller passes the current time.
// ---------------------------------------------------------------------------

// One meeting's card: its name and when it is, then its alerts.
export type MeetingCard = {
  meetingId: number;
  meetingTitle: string;
  meetingHref: string;
  town: string;
  meetingStart: string | null;
  alerts: AlertView[]; // schedule changes first, then the rest newest first
};

// The upcoming meetings that start on one day in their town's time zone.
export type DayGroup = {
  key: string; // "2026-12-01"
  label: string; // "Today", "Tomorrow", "Thursday", or "Mon, Dec 14"
  date: string | null; // "Tue, Dec 1" under the label; null when the label is already the date
  meetings: MeetingCard[];
};

// One line of the "changes to check before you go" summary.
export type ChangeSummaryItem = { alertId: number; meetingId: number; text: string };

export type AlertSections = {
  upcoming: DayGroup[]; // soonest day first
  past: MeetingCard[]; // most recent meeting first; meetings with no start time last
  count: number; // how many alerts are in these sections
};

export type AlertsPageView = {
  changes: ChangeSummaryItem[]; // unseen schedule changes to upcoming meetings
  unseen: AlertSections;
  seen: AlertSections; // SRS-405.6: folded away under "Show N updates you have already seen"
};

const DAY_MS = 24 * 60 * 60 * 1000;

// "2026-12-01" for a time in the given time zone, or null when it can't be read.
export function localDateKey(time: string | Date, timeZone: string): string | null {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  } catch {
    return null;
  }
}

/**
 * The heading for a day of upcoming meetings, counted in the town's time zone:
 * "Today", "Tomorrow", the weekday within the next week, or the date after that.
 */
export function dayHeading(startAt: string, timeZone: string, now: Date): { key: string; label: string; date: string | null } | null {
  const key = localDateKey(startAt, timeZone);
  const today = localDateKey(now, timeZone);
  if (!key || !today) return null;
  const date = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(startAt));
  const days = Math.round((Date.parse(key) - Date.parse(today)) / DAY_MS);
  if (days === 0) return { key, label: 'Today', date };
  if (days === 1) return { key, label: 'Tomorrow', date };
  if (days > 1 && days < 7) {
    return { key, label: new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }).format(new Date(startAt)), date };
  }
  return { key, label: date, date: null };
}

/**
 * A meeting counts as upcoming for its whole day in the town's time zone, so a
 * meeting that is under way keeps its changes at the top until the day ends.
 * If the time zone can't be read, the exact start time decides.
 */
export function isUpcoming(view: Pick<AlertView, 'startAt' | 'timeZone'>, now: Date): boolean {
  if (!view.startAt) return false;
  const start = Date.parse(view.startAt);
  if (Number.isNaN(start)) return false;
  const day = localDateKey(view.startAt, view.timeZone);
  const today = localDateKey(now, view.timeZone);
  return day && today ? day >= today : start >= now.getTime();
}

// Where a meeting goes when its day can't be worked out (its town's time zone
// can't be read), so its alerts still show instead of disappearing.
const UNKNOWN_DAY = { key: 'unknown', label: 'Date not available', date: null };

function startTime(card: MeetingCard): number {
  const start = card.alerts[0]?.startAt ? Date.parse(card.alerts[0].startAt) : NaN;
  return Number.isNaN(start) ? NaN : start;
}

// One card per meeting, in the order the meetings first appear. Within a card,
// schedule changes come first; everything else keeps the newest-first order given.
function toMeetingCards(views: AlertView[]): MeetingCard[] {
  const cards = new Map<number, MeetingCard>();
  for (const view of views) {
    let card = cards.get(view.meetingId);
    if (!card) {
      card = {
        meetingId: view.meetingId,
        meetingTitle: view.meetingTitle,
        meetingHref: view.meetingHref,
        town: view.town,
        meetingStart: view.meetingStart,
        alerts: [],
      };
      cards.set(view.meetingId, card);
    }
    card.alerts.push(view);
  }
  return Array.from(cards.values(), (card) => ({
    ...card,
    alerts: [...card.alerts.filter((a) => a.kind === 'change'), ...card.alerts.filter((a) => a.kind !== 'change')],
  }));
}

export function toSections(views: AlertView[], now: Date): AlertSections {
  const upcomingCards = toMeetingCards(views.filter((v) => isUpcoming(v, now))).sort((a, b) => startTime(a) - startTime(b));
  const days: DayGroup[] = [];
  for (const card of upcomingCards) {
    const first = card.alerts[0];
    const heading = dayHeading(first.startAt!, first.timeZone, now) ?? UNKNOWN_DAY;
    const group = days.find((day) => day.key === heading.key);
    if (group) group.meetings.push(card);
    else days.push({ ...heading, meetings: [card] });
  }
  days.sort((a, b) => Number(a.key === UNKNOWN_DAY.key) - Number(b.key === UNKNOWN_DAY.key)); // unknown day last

  const past = toMeetingCards(views.filter((v) => !isUpcoming(v, now))).sort((a, b) => {
    const [x, y] = [startTime(a), startTime(b)];
    if (Number.isNaN(x)) return Number.isNaN(y) ? 0 : 1;
    if (Number.isNaN(y)) return -1;
    return y - x;
  });

  return { upcoming: days, past, count: views.length };
}

/**
 * A name for a meeting card in button and list labels. A meeting with no title
 * shows "Not provided by the source" on the page (SRS-402.6), which makes a
 * poor label and is the same for every untitled meeting, so it is named by its
 * town and start time instead: "Salem meeting on 12/03/2026 7:00 PM ET".
 */
export function meetingLabel(card: Pick<MeetingCard, 'meetingTitle' | 'town' | 'meetingStart'>): string {
  if (card.meetingTitle !== NOT_PROVIDED) return card.meetingTitle;
  return card.meetingStart ? `${card.town} meeting on ${card.meetingStart}` : `${card.town} meeting`;
}

/** One summary line for a schedule change, e.g. "Licensing Board is canceled". */
export function changeSummaryText(view: AlertView): string {
  // A meeting with no title shows "Not provided by the source" as its title
  // (SRS-402.6), which doesn't read as the start of a sentence.
  const title = view.meetingTitle === NOT_PROVIDED ? 'A meeting' : view.meetingTitle;
  switch (view.headline) {
    case 'Start time changed':
      return `${title} has a new start time`;
    case 'Location changed':
      return `${title} has a new location`;
    case 'Online link changed':
      return `${title} has a new online link`;
    case 'Cancellation status changed':
      return view.change?.current === 'Canceled' ? `${title} is canceled` : `${title} is back on`;
    default:
      return `${title} changed`;
  }
}

/**
 * Lays out the Alerts page. Unseen alerts are grouped into upcoming meetings
 * (by day, soonest first) and past meetings (most recent first); seen ones get
 * the same grouping in their own sections. Upcoming-meeting alerts for a
 * meeting whose day is over are left out. The summary lists the unseen
 * schedule changes to upcoming meetings, in the order their cards appear.
 */
export function layoutAlerts(views: AlertView[], now: Date): AlertsPageView {
  // An "Upcoming meeting" alert means nothing once its meeting's day is over.
  const current = views.filter((v) => v.kind !== 'upcoming' || isUpcoming(v, now));
  const unseen = toSections(current.filter((v) => !v.seen), now);
  const changes = unseen.upcoming
    .flatMap((day) => day.meetings)
    .flatMap((card) => card.alerts.filter((a) => a.kind === 'change'))
    .map((a) => ({ alertId: a.id, meetingId: a.meetingId, text: changeSummaryText(a) }));
  return { changes, unseen, seen: toSections(current.filter((v) => v.seen), now) };
}

/** Every alert id in the given sections, for "Mark all as seen". */
export function sectionAlertIds(sections: AlertSections): number[] {
  return [...sections.upcoming.flatMap((day) => day.meetings), ...sections.past].flatMap((card) => card.alerts.map((a) => a.id));
}

export const MAX_SEEN_IDS = 100; // list_user_alerts returns at most 100 alerts

/**
 * SRS-405.6: reads a "mark as seen" request body, { alertIds: [1, 2] }. Returns
 * the distinct ids, or null unless it has 1 to MAX_SEEN_IDS positive whole numbers.
 */
export function parseSeenAlertIds(body: unknown): number[] | null {
  if (typeof body !== 'object' || body === null) return null;
  const ids = (body as { alertIds?: unknown }).alertIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_SEEN_IDS) return null;
  if (!ids.every((id) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0)) return null;
  return Array.from(new Set(ids as number[]));
}

// ---------------------------------------------------------------------------
// SRS-405.7: alert notifications. The bell in the top bar shows how many
// alerts are unseen and lists the newest ones. Pure: the caller passes the
// alerts and the current time.
// ---------------------------------------------------------------------------

// One alert in the notification panel: its meeting first, then what happened.
export type NotificationItem = {
  id: number;
  kind: AlertKind; // colours the headline the same way as the Alerts page
  meeting: string; // meetingLabel: the title, or the town and start time when untitled
  headline: string; // "Start time changed"
  detail: string | null; // one short line about it
  href: string; // where opening it goes on the Alerts page
};

export type NotificationSummary = {
  count: number; // unseen alerts, the same number the Alerts page lists as unseen
  ids: number[]; // every unseen alert, for "Mark all as seen"
  items: NotificationItem[]; // the newest unseen alerts, at most the limit given
};

export const NOTIFICATION_LIMIT = 5;

/** Where an alert is on the Alerts page. Each alert has its own anchor, seen or not. */
export function alertHref(alertId: number): string {
  return `/alerts#alert-${alertId}`;
}

// One short line under the headline: a change's new and old values, a new
// material's title, or when and where an upcoming meeting is.
function notificationDetail(view: AlertView): string | null {
  if (view.change) return `Now ${view.change.current}, was ${view.change.previous}`;
  if (view.record) return view.record.materialTitle;
  if (view.detail) return view.detail;
  return view.meetingStart ? `${view.town} · ${view.meetingStart}` : view.town;
}

/**
 * What the bell shows. An alert counts while it is unseen, except an
 * upcoming-meeting alert whose meeting's day is over, which the Alerts page
 * leaves out too. Items keep the newest-first order the API gives.
 */
export function notificationSummary(views: AlertView[], now: Date, limit = NOTIFICATION_LIMIT): NotificationSummary {
  const unseen = views.filter((v) => !v.seen && (v.kind !== 'upcoming' || isUpcoming(v, now)));
  return {
    count: unseen.length,
    ids: unseen.map((v) => v.id),
    items: unseen.slice(0, Math.max(0, limit)).map((v) => ({
      id: v.id,
      kind: v.kind,
      meeting: meetingLabel(v),
      headline: v.headline,
      detail: notificationDetail(v),
      href: alertHref(v.id),
    })),
  };
}

/** The number on the bell's badge: nothing at zero, "99+" past 99. */
export function badgeText(count: number): string | null {
  if (count <= 0) return null;
  return count > 99 ? '99+' : String(count);
}
