// Dashboard calendar (team add-on, YA): a month grid of the resident's
// matching meetings. Pure helpers, so the grid can be tested without a browser.

export type CalendarMeeting = {
  meeting_id: number;
  title: string;
  start_at: string;
  timeZone: string;
  is_canceled: boolean;
};

const pad = (n: number) => String(n).padStart(2, '0');
export const dateKey = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;

/** The calendar date (YYYY-MM-DD) of an instant in a time zone. */
export function dayOf(instant: string | Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(
    typeof instant === 'string' ? new Date(instant) : instant,
  );
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export type CalendarCell = { key: string; day: number; inMonth: boolean };

/** The weeks of a month (month is 1-12), Sunday first, padded with the days around it. */
export function monthGrid(year: number, month: number): CalendarCell[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const start = new Date(first);
  start.setUTCDate(1 - first.getUTCDay());
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const weeks = Math.ceil((first.getUTCDay() + daysInMonth) / 7);
  const grid: CalendarCell[][] = [];
  for (let w = 0; w < weeks; w++) {
    const week: CalendarCell[] = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(start);
      date.setUTCDate(start.getUTCDate() + w * 7 + d);
      week.push({
        key: dateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()),
        day: date.getUTCDate(),
        inMonth: date.getUTCMonth() === month - 1,
      });
    }
    grid.push(week);
  }
  return grid;
}

/** Meetings grouped by their town's calendar day, each day in start order. */
export function meetingsByDay(meetings: CalendarMeeting[]): Map<string, CalendarMeeting[]> {
  const days = new Map<string, CalendarMeeting[]>();
  for (const m of [...meetings].sort((a, b) => a.start_at.localeCompare(b.start_at))) {
    const key = dayOf(m.start_at, m.timeZone);
    days.set(key, [...(days.get(key) ?? []), m]);
  }
  return days;
}

/** The month after (+1) or before (-1). */
export function shiftMonth(year: number, month: number, by: 1 | -1): { year: number; month: number } {
  const total = year * 12 + (month - 1) + by;
  return { year: Math.floor(total / 12), month: (total % 12) + 1 };
}

export const monthName = (year: number, month: number) =>
  new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)));

/** "Thursday, December 17" for a YYYY-MM-DD key. */
export function longDay(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}
