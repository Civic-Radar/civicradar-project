// SRS-408.1, EG, Weekly digest delivery
// When each resident's digest is due, which period it covers, and the rows
// buildDigest is given. Pure: lib/weeklyDigestJob.ts reads the database and
// sends the email.

import { EMAIL_TYPES, nextDigestAt, timeZoneFromRow, type DeliveryChoices, type EmailTypeKey } from './emailPreferences';
import type { DigestUpdateRow } from './weeklyDigest';

const DAY = 24 * 60 * 60 * 1000;

// A digest the site could not send at 6:00 PM (it was asleep, or the email
// service asked us to wait) still goes out for up to a day; after that the
// week is skipped rather than sent days late.
export const DIGEST_GRACE_MS = DAY;

/**
 * The Sunday 6:00 PM digest at or before `now` in the zone, and the one before
 * it, which starts its period. Both follow the zone's daylight-saving rules.
 */
export function digestOccurrence(timeZone: string, now: Date): { periodStart: Date; scheduledFor: Date } {
  const upcoming = nextDigestAt(timeZone, now); // strictly after now
  const scheduledFor = nextDigestAt(timeZone, new Date(upcoming.getTime() - 8 * DAY));
  const periodStart = nextDigestAt(timeZone, new Date(scheduledFor.getTime() - 8 * DAY));
  return { periodStart, scheduledFor };
}

export type DigestResident = { userId: string; timeZone: string };

/**
 * Every account with its digest time zone (America/New_York when it has saved
 * none, SRS-408.8). In development only the test recipient's account, so a
 * local server never uses up another resident's digest in the shared database.
 */
export function digestResidents(
  accounts: { user_id: string; email: string }[],
  preferences: { user_id: string; digest_time_zone: string | null }[],
  testRecipient?: string,
): DigestResident[] {
  const zones = new Map(preferences.map((row) => [row.user_id, row]));
  return accounts
    .filter((account) => testRecipient === undefined || account.email.trim().toLowerCase() === testRecipient)
    .map((account) => ({ userId: account.user_id, timeZone: timeZoneFromRow(zones.get(account.user_id) ?? null) }));
}

// A weekly_digests row.
export type DigestRecord = { digest_id: number; user_id: string; scheduled_for: string; handled_at: string | null };

export type DueDigest = DigestResident & { periodStart: Date; scheduledFor: Date; digestId: number | null };

// Sunday 6:00 PM falls within 26 hours across every zone (UTC-12 to UTC+14),
// so two digests less than 3 days apart are the same week's, and the previous
// week's is 7 days earlier, give or take those 26 hours.
const SAME_WEEK_MS = 3 * DAY;
const PREVIOUS_WEEK_MS = 9 * DAY;

// How far back dueDigests looks: a digest is due for at most DIGEST_GRACE_MS,
// and its period starts at a digest up to PREVIOUS_WEEK_MS before that.
export const RECENT_DIGESTS_MS = DIGEST_GRACE_MS + PREVIOUS_WEEK_MS;

/**
 * The digests to work on now: each resident's latest Sunday 6:00 PM that is at
 * most DIGEST_GRACE_MS old and not handled yet. digestId is null when its row
 * does not exist yet. One digest per resident per week: this week's row counts
 * whichever zone it was scheduled in, so a resident who changed time zone gets
 * no second digest, and an open one is continued at its own time. The period
 * starts where the previous digest ended, so nothing is skipped or repeated.
 */
export function dueDigests(residents: DigestResident[], records: DigestRecord[], now: Date): DueDigest[] {
  const byResident = new Map<string, { id: number; at: number; handled: boolean }[]>();
  for (const record of records) {
    const list = byResident.get(record.user_id) ?? [];
    list.push({ id: record.digest_id, at: Date.parse(record.scheduled_for), handled: record.handled_at !== null });
    byResident.set(record.user_id, list);
  }
  return residents.flatMap((resident) => {
    const occurrence = digestOccurrence(resident.timeZone, now);
    const at = occurrence.scheduledFor.getTime();
    if (now.getTime() - at >= DIGEST_GRACE_MS) return [];
    const mine = byResident.get(resident.userId) ?? [];
    const same = mine.find((record) => Math.abs(record.at - at) < SAME_WEEK_MS);
    if (same?.handled) return [];
    const scheduledFor = same?.at ?? at;
    const earlier = mine.filter((r) => r.at <= scheduledFor - SAME_WEEK_MS && r.at > scheduledFor - PREVIOUS_WEEK_MS);
    const previous = Math.max(...earlier.map((r) => r.at), -Infinity);
    const periodStart = Number.isFinite(previous) ? new Date(previous) : occurrence.periodStart;
    return [{ ...resident, periodStart, scheduledFor: new Date(scheduledFor), digestId: same?.id ?? null }];
  });
}

/**
 * The resident's choices as buildDigest reads them, from the email types the
 * delivery check allowed in this digest (Weekly digest or Both, email active).
 */
export function digestChoices(allowed: EmailTypeKey[]): DeliveryChoices {
  return Object.fromEntries(
    EMAIL_TYPES.map(({ key }) => [key, allowed.includes(key) ? 'Weekly digest' : 'Individual']),
  ) as DeliveryChoices;
}

// A row from digest_updates (supabase/schema.sql).
export type DigestUpdateSqlRow = Omit<DigestUpdateRow, 'material_url'> & {
  document_id: number | null;
  recording_url: string | null;
};

/**
 * SRS-408.4: the material link is the document's page on our own site (never
 * a storage URL or an expiring ticket) or the recording's own address.
 */
export function digestUpdateFromRow(row: DigestUpdateSqlRow, origin: string): DigestUpdateRow {
  const { document_id: documentId, recording_url: recordingUrl, ...update } = row;
  const materialUrl = recordingUrl ?? (documentId === null ? null : `${origin}/documents/${documentId}`);
  return { ...update, material_url: materialUrl };
}
