// Holiday reminders (team add-on, YA). Every supported town is in
// Massachusetts, so these are the Massachusetts state holidays, worked out from
// the calendar (no table, no outside service). Town offices are usually closed
// on them, so a meeting that falls on one is worth double-checking.
//
// A holiday on a Saturday is observed on the Friday before, and one on a Sunday
// on the Monday after, the way state and federal offices close.

export type Holiday = {
  date: string; // YYYY-MM-DD, the day offices close
  name: string;
  observed: boolean; // true when moved off a weekend
};

const pad = (n: number) => String(n).padStart(2, '0');
const key = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;

// Day of the week (0 = Sunday) of a calendar date, independent of time zones.
function weekday(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

// The nth given weekday of a month (n = -1 for the last one).
function nthWeekday(year: number, month: number, dayOfWeek: number, n: number): number {
  if (n > 0) {
    const first = weekday(year, month, 1);
    return 1 + ((dayOfWeek - first + 7) % 7) + (n - 1) * 7;
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = weekday(year, month, lastDay);
  return lastDay - ((last - dayOfWeek + 7) % 7);
}

// A fixed-date holiday, moved off a weekend.
function fixed(year: number, month: number, day: number, name: string): Holiday {
  const dow = weekday(year, month, day);
  if (dow !== 0 && dow !== 6) return { date: key(year, month, day), name, observed: false };
  const moved = new Date(Date.UTC(year, month - 1, day + (dow === 6 ? -1 : 1)));
  return {
    date: key(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate()),
    name: `${name} (observed)`,
    observed: true,
  };
}

const MON = 1;
const THU = 4;

/** The Massachusetts state holidays of a year, in date order. */
export function holidaysInYear(year: number): Holiday[] {
  const floating = (month: number, dayOfWeek: number, n: number, name: string): Holiday => ({
    date: key(year, month, nthWeekday(year, month, dayOfWeek, n)),
    name,
    observed: false,
  });
  return [
    fixed(year, 1, 1, "New Year's Day"),
    floating(1, MON, 3, 'Martin Luther King Jr. Day'),
    floating(2, MON, 3, "Washington's Birthday"),
    floating(4, MON, 3, "Patriots' Day"),
    floating(5, MON, -1, 'Memorial Day'),
    fixed(year, 6, 19, 'Juneteenth'),
    fixed(year, 7, 4, 'Independence Day'),
    floating(9, MON, 1, 'Labor Day'),
    floating(10, MON, 2, "Indigenous Peoples' Day"),
    fixed(year, 11, 11, 'Veterans Day'),
    floating(11, THU, 4, 'Thanksgiving Day'),
    fixed(year, 12, 25, 'Christmas Day'),
  ].sort((a, b) => a.date.localeCompare(b.date));
}

const byYear = new Map<number, Map<string, Holiday>>();

/** The holiday on a calendar date (YYYY-MM-DD), or null. */
export function holidayOn(date: string): Holiday | null {
  const year = Number(date.slice(0, 4));
  if (!Number.isInteger(year)) return null;
  let days = byYear.get(year);
  if (!days) {
    days = new Map(holidaysInYear(year).map((holiday) => [holiday.date, holiday]));
    // New Year's Day on a Saturday is observed on Dec 31 of the year before.
    const nextNewYear = fixed(year + 1, 1, 1, "New Year's Day");
    if (nextNewYear.date.startsWith(`${year}-`)) days.set(nextNewYear.date, nextNewYear);
    byYear.set(year, days);
  }
  return days.get(date) ?? null;
}

/** Whole days from one calendar date to another (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  const ms = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return Math.round((ms(to) - ms(from)) / 86_400_000);
}

/** The next holiday from today (today counts) within `withinDays`, or null. */
export function upcomingHoliday(today: string, withinDays = 14): Holiday | null {
  const year = Number(today.slice(0, 4));
  for (const holiday of [...holidaysInYear(year), ...holidaysInYear(year + 1)]) {
    const days = daysBetween(today, holiday.date);
    if (days >= 0 && days <= withinDays) return holiday;
    if (days > withinDays) break;
  }
  return null;
}

/** "Friday, Dec 25" for a calendar date. */
export function formatHolidayDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

/** "today", "tomorrow", or "in 5 days". */
export function whenFromToday(today: string, date: string): string {
  const days = daysBetween(today, date);
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
}
