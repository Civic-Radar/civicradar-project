// The weekly digest's contents: which of a resident's updates and upcoming
// meetings go in it, in what order, and what each item says. Pure: the caller
// reads the rows and sends the email (SRS-408.1).
//
// SRS-406.3, EG, Digest content by choice
// SRS-408.2, EG, Digest update selection
// SRS-408.3, EG, Upcoming meetings first
// SRS-408.4, EG, Digest item details
// SRS-408.10, EG, Digest upcoming meeting selection
// SRS-408.11, EG, Update grouping by topic
// SRS-408.5, EG, Empty week message
// SRS-408.6, EG, Incomplete week label
// SRS-408.12, EG, Incomplete town list
// SRS-408.13, EG, Digest meeting cards

import { describeAlert, NOT_PROVIDED, RECORDING_SUMMARY, type AlertRow } from './alerts';
import { nextDigestAt, type DeliveryChoices, type EmailTypeKey } from './emailPreferences';
import { shortSummary } from './shortSummary';

/** One of the resident's alerts for a meeting update (update_type is set). */
export type DigestUpdateRow = AlertRow & {
  summary_text?: string | null; // the document's summary when summary_status is Complete
  topics: string[]; // the resident's followed topics this meeting is tagged with
  material_url: string | null; // where the document or recording opens
};

/** A meeting relevant to the resident (followed directly, or by town and topic). */
export type DigestMeetingRow = {
  meeting_id: number;
  meeting_title: string | null;
  town: string;
  start_at: string | null;
  meeting_time_zone: string;
  is_canceled: boolean | null;
  location?: string | null;
};

export type DigestInput = {
  choices: DeliveryChoices;
  timeZone: string; // the resident's digest time zone
  periodStart: Date; // the previous scheduled digest (inclusive)
  scheduledFor: Date; // this digest, Sunday 6:00 PM (exclusive end of the period)
  updates: DigestUpdateRow[];
  meetings: DigestMeetingRow[];
  // SRS-408.6: the towns of the resident's required checks whose most recent
  // check this period was not successful (digest_unsuccessful_check_towns).
  uncheckedTowns: string[];
  origin: string; // e.g. https://civicradar.onrender.com
};

// SRS-408.4: what the digest shows for every meeting.
type DigestMeeting = {
  meetingId: number;
  meetingTitle: string;
  town: string;
  start: string; // "Tue, Dec 22, 6:00 PM ET"
  meetingLink: string;
};
export type DigestUpcomingMeeting = DigestMeeting & {
  location: string;
  day: { weekday: string; date: string } | null; // the date tile: "Tue", "22"
};
export type DigestUpdate = { updateType: string; description: string; materialLink: string | null };
// SRS-408.13: a meeting's details once, with all its updates below them.
export type DigestMeetingCard = DigestMeeting & { updates: DigestUpdate[] };

export type DigestTopicGroup = { topic: string; meetings: DigestMeetingCard[] };
export type Digest = {
  upcoming: DigestUpcomingMeeting[];
  groups: DigestTopicGroup[];
  incomplete: { label: string; towns: string[] } | null; // SRS-408.6, SRS-408.12
  emptyMessage: string | null; // SRS-408.5
};

export const EMPTY_WEEK = 'No matching meeting updates were found for your weekly digest this week';
export const INCOMPLETE_WEEK = 'Weekly check incomplete; updates may be missing';

// SRS-408.11: updates from meetings matched by no followed topic (followed directly).
export const FOLLOWED_MEETINGS_GROUP = 'Meetings you follow';
export const SUMMARY_PENDING = 'Summary pending';
export const SUMMARY_FAILED = 'Summary failed';

/**
 * The email type an update belongs to, the same rule queue_individual_email
 * uses in supabase/schema.sql: minutes and recordings are records, other
 * materials and agenda items are materials, and schedule changes are upcoming.
 */
export function emailTypeOfUpdate(row: Pick<AlertRow, 'update_type' | 'material_type'>): EmailTypeKey {
  if (row.update_type === 'Recording published' || row.material_type === 'Minutes') return 'records';
  if (['Agenda item added', 'Agenda item removed', 'Document published'].includes(row.update_type ?? '')) return 'materials';
  return 'upcoming';
}

// SRS-406.3: Weekly digest and Both put a type in the digest; Individual keeps it out.
function inDigest(choices: DeliveryChoices, type: EmailTypeKey): boolean {
  return choices[type] !== 'Individual';
}

const time = (value: string | null) => (value ? Date.parse(value) : NaN);

// SRS-408.2: first detected in [periodStart, scheduledFor).
function detectedInPeriod(row: DigestUpdateRow, input: DigestInput): boolean {
  const found = time(row.detected_at);
  return found >= input.periodStart.getTime() && found < input.scheduledFor.getTime();
}

// SRS-408.10: not canceled, and starting after this digest and before the next one.
function startsBeforeNextDigest(meeting: DigestMeetingRow, scheduledFor: number, nextDigest: number): boolean {
  const start = time(meeting.start_at);
  return !meeting.is_canceled && start >= scheduledFor && start < nextDigest;
}

// SRS-408.4 and SRS-408.13: a document's shortened summary, or the label that stands in for it.
function summaryText(row: DigestUpdateRow): string | null {
  if (row.material_type === 'Recording') return RECORDING_SUMMARY;
  if (row.summary_status === 'Complete' && row.summary_text?.trim()) return shortSummary(row.summary_text);
  if (row.summary_status === 'Pending') return SUMMARY_PENDING;
  if (row.summary_status === 'Failed') return SUMMARY_FAILED;
  return null;
}

// "New packet" says more than "New document" when a meeting has several updates.
function updateTypeOf(row: DigestUpdateRow, headline: string): string {
  const named = row.update_type === 'Document published' && ['Agenda', 'Packet'].includes(row.material_type ?? '');
  return named ? `New ${row.material_type!.toLowerCase()}` : headline;
}

function describeDigestUpdate(row: DigestUpdateRow): DigestUpdate {
  const view = describeAlert(row);
  return {
    updateType: updateTypeOf(row, view.headline),
    description: view.change
      ? `Before: ${view.change.previous} · Now: ${view.change.current}`
      : summaryText(row) ?? view.detail ?? NOT_PROVIDED,
    materialLink: row.material_url,
  };
}

// A meeting's start in its town's time zone, with the year only when it isn't
// the digest's own. null when the time can't be read or the zone is unknown.
function meetingStart(startAt: string | null, timeZone: string, scheduledFor: Date) {
  if (Number.isNaN(time(startAt))) return null;
  try {
    const format = new Intl.DateTimeFormat('en-US', {
      timeZone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit', timeZoneName: 'shortGeneric',
    });
    const partsOf = (date: Date) => Object.fromEntries(format.formatToParts(date).map((part) => [part.type, part.value]));
    const at = partsOf(new Date(startAt!));
    const year = at.year === partsOf(scheduledFor).year ? '' : `, ${at.year}`;
    return {
      start: `${at.weekday}, ${at.month} ${at.day}${year}, ${at.hour}:${at.minute} ${at.dayPeriod} ${at.timeZoneName}`,
      day: { weekday: at.weekday, date: at.day },
    };
  } catch {
    return null;
  }
}

type MeetingFields = Pick<DigestMeetingRow, 'meeting_id' | 'meeting_title' | 'town' | 'start_at' | 'meeting_time_zone'>;

function describeDigestMeeting(row: MeetingFields, input: DigestInput): DigestMeeting {
  return {
    meetingId: row.meeting_id,
    meetingTitle: row.meeting_title?.trim() || NOT_PROVIDED,
    town: row.town,
    start: meetingStart(row.start_at, row.meeting_time_zone, input.scheduledFor)?.start ?? NOT_PROVIDED,
    meetingLink: `${input.origin}/meetings/${row.meeting_id}`,
  };
}

function describeUpcomingMeeting(row: DigestMeetingRow, input: DigestInput): DigestUpcomingMeeting {
  return {
    ...describeDigestMeeting(row, input),
    location: row.location?.trim() || NOT_PROVIDED,
    day: meetingStart(row.start_at, row.meeting_time_zone, input.scheduledFor)?.day ?? null,
  };
}

const byName = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' });

// SRS-408.11 (decided by EG on 2026-12-16): an update is listed once, under the
// first of its followed topics alphabetically; no topic puts it in the last group.
export function digestTopicOf(row: Pick<DigestUpdateRow, 'topics'>): string {
  return [...row.topics].sort(byName)[0] ?? FOLLOWED_MEETINGS_GROUP;
}

export function buildDigest(input: DigestInput): Digest {
  // SRS-408.10 and SRS-408.3: upcoming meetings, nearest first (406.3: the upcoming choice).
  const scheduledFor = input.scheduledFor.getTime();
  const nextDigest = nextDigestAt(input.timeZone, input.scheduledFor).getTime();
  const upcoming = inDigest(input.choices, 'upcoming')
    ? input.meetings
        .filter((meeting) => startsBeforeNextDigest(meeting, scheduledFor, nextDigest))
        .sort((a, b) => time(a.start_at) - time(b.start_at) || a.meeting_id - b.meeting_id)
        .map((meeting) => describeUpcomingMeeting(meeting, input))
    : [];

  // SRS-406.3 and SRS-408.2: this period's updates of the types the resident wants in the digest.
  const updates = input.updates.filter(
    (row) => row.update_type !== null && detectedInPeriod(row, input) && inDigest(input.choices, emailTypeOfUpdate(row)),
  );

  // SRS-408.13: one card per meeting. The updates go in newest first and a Map
  // keeps that order, so a topic's meetings are ordered by their newest update
  // (SRS-408.11). Topics belong to the meeting, so its updates share one.
  const byTopic = new Map<string, Map<number, DigestMeetingCard>>();
  const newestFirst = updates.sort((a, b) => time(b.detected_at) - time(a.detected_at) || b.alert_id - a.alert_id);
  for (const row of newestFirst) {
    const topic = digestTopicOf(row);
    const cards = byTopic.get(topic) ?? new Map<number, DigestMeetingCard>();
    const card = cards.get(row.meeting_id) ?? { ...describeDigestMeeting(row, input), updates: [] };
    card.updates.push(describeDigestUpdate(row));
    byTopic.set(topic, cards.set(row.meeting_id, card));
  }
  // SRS-408.11: topics A to Z, the followed-meetings group last.
  const groups = [...byTopic]
    .sort(([a], [b]) => Number(a === FOLLOWED_MEETINGS_GROUP) - Number(b === FOLLOWED_MEETINGS_GROUP) || byName(a, b))
    .map(([topic, cards]) => ({ topic, meetings: [...cards.values()] }));

  // SRS-408.6 and SRS-408.12: a required check that was not successful labels
  // the digest and names each such town once, A to Z. SRS-408.5: only with
  // every check successful can an empty digest say nothing was found.
  const towns = [...new Set(input.uncheckedTowns)].sort(byName);
  const incomplete = towns.length ? { label: INCOMPLETE_WEEK, towns } : null;
  const emptyMessage = !incomplete && upcoming.length === 0 && groups.length === 0 ? EMPTY_WEEK : null;

  return { upcoming, groups, incomplete, emptyMessage };
}
