// SRS-301.10, AO, Meeting date filter.
// "The system shall list only the documents whose meeting date falls within the
//  date range the user selects on the extraction request page."
//
// Dates are calendar days (YYYY-MM-DD, as a date input gives them) in the user's
// time zone, the same day the list shows for each meeting. Both ends are
// included, and either end may be left empty.

export type DateRange = { from: string; to: string }; // '' = no limit on that end

export const NO_DATE_RANGE: DateRange = { from: '', to: '' };

export const INVALID_RANGE_MESSAGE = 'The From date must be on or before the To date.';

// The calendar day of a time, in the user's time zone, as YYYY-MM-DD.
export function localDay(time: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}`;
}

export function isRangeSet(range: DateRange): boolean {
  return range.from !== '' || range.to !== '';
}

export function isRangeValid(range: DateRange): boolean {
  return range.from === '' || range.to === '' || range.from <= range.to;
}

// Whether a meeting that started at startAt falls within the range.
export function meetingInRange(startAt: string | null | undefined, range: DateRange): boolean {
  if (!isRangeSet(range)) return true;
  if (!startAt || !isRangeValid(range)) return false;
  const time = new Date(startAt);
  if (Number.isNaN(time.getTime())) return false;
  const day = localDay(time);
  return (range.from === '' || day >= range.from) && (range.to === '' || day <= range.to);
}

export function filterByMeetingDate<T extends { meeting: { start_at: string } | null }>(documents: T[], range: DateRange): T[] {
  return isRangeSet(range) ? documents.filter((d) => meetingInRange(d.meeting?.start_at, range)) : documents;
}

// Quick choices: the last 7 or 30 days, today included.
export const QUICK_RANGES = [
  { key: 'week', label: 'Last 7 days', days: 7 },
  { key: 'month', label: 'Last 30 days', days: 30 },
] as const;

export function lastDays(days: number, today: Date): DateRange {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1));
  return { from: localDay(start), to: localDay(today) };
}

// "Oct 15, 2026" for a YYYY-MM-DD day, for the empty-list message.
export function formatDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function noMeetingsMessage(range: DateRange): string {
  if (range.from && range.to) return `No meetings between ${formatDay(range.from)} and ${formatDay(range.to)}.`;
  if (range.from) return `No meetings on or after ${formatDay(range.from)}.`;
  return `No meetings on or before ${formatDay(range.to)}.`;
}
