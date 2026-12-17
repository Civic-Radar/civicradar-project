// SRS-406.1, EG, Email choice per type
// The resident's delivery choice for each of the three email types. Pure: the
// route reads and writes email_preferences, and this file decides what a choice
// is, what a request may contain, and what a resident with no saved row sees.

import { offsetAt, wallClock } from './timeZone';

export const DELIVERY_CHOICES = ['Individual', 'Weekly digest', 'Both'] as const;
export type DeliveryChoice = (typeof DELIVERY_CHOICES)[number];

// The three email types, in the order the Preferences page lists them, with the
// email_preferences column that stores each one's choice.
export const EMAIL_TYPES = [
  { key: 'upcoming', column: 'upcoming_delivery', label: 'Upcoming meetings and schedule changes' },
  { key: 'materials', column: 'materials_delivery', label: 'New agenda items and other meeting materials' },
  { key: 'records', column: 'records_delivery', label: 'Available minutes and recordings' },
] as const;

export type EmailTypeKey = (typeof EMAIL_TYPES)[number]['key'];
export type DeliveryChoices = Record<EmailTypeKey, DeliveryChoice>;

// The email_preferences columns this SRS reads and writes.
export type DeliveryRow = {
  upcoming_delivery: string;
  materials_delivery: string;
  records_delivery: string;
};

// Decided by EG on 2026-12-15: a resident starts with one quiet Sunday digest
// and no individual emails until they choose otherwise.
export const DEFAULT_DELIVERY: DeliveryChoice = 'Weekly digest';

export function isDeliveryChoice(value: unknown): value is DeliveryChoice {
  return typeof value === 'string' && (DELIVERY_CHOICES as readonly string[]).includes(value);
}

/**
 * What the Preferences page shows: the saved choices, or the default for a
 * resident who has not saved any yet. A stored value that isn't a known choice
 * (the table's check constraint should prevent it) also shows the default.
 */
export function choicesFromRow(row: DeliveryRow | null): DeliveryChoices {
  const choices = {} as DeliveryChoices;
  for (const type of EMAIL_TYPES) {
    const stored = row?.[type.column];
    choices[type.key] = isDeliveryChoice(stored) ? stored : DEFAULT_DELIVERY;
  }
  return choices;
}

/**
 * Reads a save request, { upcoming, materials, records }, each Individual,
 * Weekly digest, or Both. All three are required, so a save never leaves one
 * type unset. Returns null for anything else.
 */
export function parseDeliveryChoices(body: unknown): DeliveryChoices | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const choices = {} as DeliveryChoices;
  for (const type of EMAIL_TYPES) {
    const value = (body as Record<string, unknown>)[type.key];
    if (!isDeliveryChoice(value)) return null;
    choices[type.key] = value;
  }
  return choices;
}

/** The columns to save for these choices. */
export function rowFromChoices(choices: DeliveryChoices): DeliveryRow {
  return {
    upcoming_delivery: choices.upcoming,
    materials_delivery: choices.materials,
    records_delivery: choices.records,
  };
}

// ---------------------------------------------------------------------------
// SRS-408.7, EG, Save digest time zone
// The weekly digest goes out Sunday at 6:00 PM in the resident's digest time
// zone. A resident may save any IANA Region/City name ("America/Chicago"), old
// or new spelling ("Asia/Calcutta", "Asia/Kolkata"), or "UTC". Abbreviations
// ("EST") are refused because they name no place. This matches the database's
// own check (is_valid_time_zone), which reads Postgres's full zone list.
// ---------------------------------------------------------------------------

// The table's default (email_preferences.digest_time_zone, SRS-408.8).
export const DEFAULT_TIME_ZONE = 'America/New_York';

// The time zones the picker suggests. Each runtime lists its own spellings, so
// this is only a list of suggestions; isNamedTimeZone decides what can be saved.
export const TIME_ZONES: readonly string[] =
  typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [DEFAULT_TIME_ZONE];

// Region/City with capitals where the database expects them ("America/Chicago").
const ZONE_NAME = /^[A-Z][A-Za-z]*(?:\/[A-Z0-9][A-Za-z0-9_+-]*)+$/;

export function isNamedTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || (value !== 'UTC' && !ZONE_NAME.test(value))) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The zone to show: the saved one, or the default when there is none or it can't be used. */
export function timeZoneFromRow(row: { digest_time_zone?: string | null } | null): string {
  const stored = row?.digest_time_zone;
  return isNamedTimeZone(stored) ? stored : DEFAULT_TIME_ZONE;
}

/**
 * Reads the time zone in a save request. A request without one leaves the saved
 * zone as it is (change: null). A name that isn't a canonical zone is invalid,
 * and the route then saves nothing, so the previous zone is kept.
 */
export function readTimeZone(body: unknown): { ok: true; change: string | null } | { ok: false; entered: string } {
  const value = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).timeZone : undefined;
  if (value === undefined) return { ok: true, change: null };
  const name = typeof value === 'string' ? value.trim() : '';
  return isNamedTimeZone(name) ? { ok: true, change: name } : { ok: false, entered: typeof value === 'string' ? value : String(value) };
}

/** The message for a time zone that can't be saved. */
export function invalidTimeZoneMessage(entered: string): string {
  const shown = entered.trim() ? `"${entered.trim()}"` : 'That';
  return `${shown} is not a time zone we recognize. Choose one from the list, like America/Chicago. Your saved time zone was kept.`;
}

// ---------------------------------------------------------------------------
// SRS-408.8, EG, Default digest time zone
// A resident's email preferences start with the digest time zone
// America/New_York (the table default, and DEFAULT_TIME_ZONE above when there is
// no row yet). The weekly digest goes out Sunday at 6:00 PM in that zone.
// ---------------------------------------------------------------------------

const DIGEST_WEEKDAY = 0; // Sunday
const DIGEST_HOUR = 18; // 6:00 PM

/**
 * When the next weekly digest goes out: the first Sunday 6:00 PM in `timeZone`
 * after `now`. A digest due exactly now counts as sent, so the answer is always
 * in the future. Daylight saving is followed (6:00 PM EDT or EST, as it falls).
 */
export function nextDigestAt(timeZone: string, now: Date): Date {
  const local = wallClock(timeZone, now.getTime());
  let days = (DIGEST_WEEKDAY - local.weekday + 7) % 7;
  const pastSixToday = local.hour * 3600 + local.minute * 60 + local.second >= DIGEST_HOUR * 3600;
  if (days === 0 && pastSixToday) days = 7;

  // 6:00 PM on that date as if it were UTC, shifted by the zone's offset on that
  // date. Clocks change around 2:00 AM local, never between 6:00 PM UTC and
  // 6:00 PM local on a Sunday, so the offset read at the first instant is the
  // offset at the answer.
  const wall = Date.UTC(local.year, local.month - 1, local.day + days, DIGEST_HOUR);
  return new Date(wall - offsetAt(timeZone, wall));
}

// ---------------------------------------------------------------------------
// SRS-408.9, EG, Digest schedule display
// The Email card shows the saved digest time zone, when the next digest goes
// out with that date's UTC offset, and whether email is Active, Paused, or Off.
// ---------------------------------------------------------------------------

export const DELIVERY_STATES = ['Active', 'Paused', 'Off'] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

/** The saved delivery state; Active (the table default) when there is no row. */
export function deliveryStateFromRow(row: { delivery_state?: string | null } | null): DeliveryState {
  const stored = row?.delivery_state;
  return (DELIVERY_STATES as readonly string[]).includes(stored ?? '') ? (stored as DeliveryState) : 'Active';
}

export type DigestSchedule = { timeZone: string; nextDigestAt: string; deliveryState: DeliveryState };

/**
 * The next digest as the resident reads it, in their digest time zone:
 * "Sunday, December 20, 2026, 6:00 PM" and "UTC-05:00". The offset is the one
 * on that date, so a digest after the clocks change shows the new offset.
 */
export function describeNextDigest(timeZone: string, nextDigestAt: string): { when: string; offset: string } {
  const instant = new Date(nextDigestAt);
  const date = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(instant);
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(instant);
  const zoneName =
    new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
      .formatToParts(instant)
      .find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
  // "GMT-05:00" -> "UTC-05:00"; UTC itself comes back as plain "GMT".
  const offset = zoneName === 'GMT' ? 'UTC+00:00' : zoneName.replace('GMT', 'UTC').replace('−', '-');
  return { when: `${date}, ${time}`, offset };
}

// SRS-407.1–3: an expired pause resumes automatically, even if nobody opens
// Preferences to update the stored row. A missing or invalid deadline stays paused.
export type DeliverySettings = { delivery_state: string; paused_until?: string | null };

export function effectiveDeliveryState(row: DeliverySettings | null, now: Date): DeliveryState {
  const state = deliveryStateFromRow(row);
  if (state === 'Paused' && row?.paused_until && Date.parse(row.paused_until) <= now.getTime()) return 'Active';
  return state;
}

// A client saving only choices or a time zone must leave suppression untouched.
export function readDeliveryChange(body: unknown, now: Date) {
  if (!body || typeof body !== 'object') return null;
  const { deliveryState, pausedUntil } = body as Record<string, unknown>;
  if (deliveryState === undefined && pausedUntil === undefined) return {};
  if (deliveryState === 'Active' || deliveryState === 'Off') {
    return pausedUntil == null ? { delivery_state: deliveryState, paused_until: null } : null;
  }
  if (deliveryState !== 'Paused' || typeof pausedUntil !== 'string') return null;
  // Require an unambiguous UTC timestamp and reject rolled-over calendar dates.
  const deadline = new Date(pausedUntil);
  if (!(deadline > now) || deadline.toISOString() !== pausedUntil.replace(/:([0-9]{2})Z$/, ':$1.000Z')) return null;
  return { delivery_state: deliveryState, paused_until: deadline.toISOString() };
}

// SRS-407.1–3: suppression applies to email only. Reuse the resident's saved
// choices as soon as the pause expires or they turn email back on.
export function allowedEmailTypes(
  row: (DeliveryRow & DeliverySettings) | null,
  kind: EmailTypeKey | 'digest',
  now: Date,
): EmailTypeKey[] {
  if (effectiveDeliveryState(row, now) !== 'Active') return [];
  const choices = choicesFromRow(row);
  if (kind !== 'digest') return choices[kind] === 'Weekly digest' ? [] : [kind];
  return EMAIL_TYPES.map(({ key }) => key).filter((key) => choices[key] !== 'Individual');
}
