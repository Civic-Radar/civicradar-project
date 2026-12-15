// Team add-on, YA: holiday reminders. Massachusetts state holidays worked out
// from the calendar; a dashboard banner before one, a badge on meetings that
// fall on one, a note on that meeting's page, and a switch in Preferences.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { daysBetween, formatHolidayDate, holidayOn, holidaysInYear, upcomingHoliday, whenFromToday } from '../../lib/holidays';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};
import { HOLIDAY_CHECK, HolidayPreference, meetingHoliday } from '../../app/components/Holidays';

beforeEach(() => vi.stubGlobal('React', React));
afterEach(() => vi.unstubAllGlobals());

describe('Massachusetts holidays', () => {
  it('lists the 12 state holidays of 2026 on the right days', () => {
    expect(holidaysInYear(2026).map((h) => `${h.date} ${h.name}`)).toEqual([
      "2026-01-01 New Year's Day",
      '2026-01-19 Martin Luther King Jr. Day',
      "2026-02-16 Washington's Birthday",
      "2026-04-20 Patriots' Day",
      '2026-05-25 Memorial Day',
      '2026-06-19 Juneteenth',
      '2026-07-03 Independence Day (observed)', // July 4, 2026 is a Saturday
      '2026-09-07 Labor Day',
      "2026-10-12 Indigenous Peoples' Day",
      '2026-11-11 Veterans Day',
      '2026-11-26 Thanksgiving Day',
      '2026-12-25 Christmas Day',
    ]);
  });

  it('moves a Sunday holiday to Monday and a Saturday one to Friday', () => {
    expect(holidayOn('2027-12-24')?.name).toBe('Christmas Day (observed)'); // Dec 25, 2027 is a Saturday
    expect(holidayOn('2027-06-18')?.name).toBe('Juneteenth (observed)'); // Jun 19, 2027 is a Saturday
    expect(holidayOn('2028-12-25')?.name).toBe('Christmas Day'); // a Monday
    expect(holidayOn('2022-12-26')?.name).toBe('Christmas Day (observed)'); // Dec 25, 2022 was a Sunday
  });

  it("observes New Year's Day on Dec 31 when Jan 1 is a Saturday", () => {
    expect(holidayOn('2027-12-31')?.name).toBe("New Year's Day (observed)"); // Jan 1, 2028 is a Saturday
  });

  it('knows ordinary days are not holidays', () => {
    expect(holidayOn('2026-12-14')).toBeNull();
    expect(holidayOn('not a date')).toBeNull();
  });
});

describe('the dashboard reminder', () => {
  it('finds the next holiday within two weeks, across the new year', () => {
    expect(upcomingHoliday('2026-12-13')?.name).toBe('Christmas Day');
    expect(upcomingHoliday('2026-12-26')?.name).toBe("New Year's Day");
    expect(upcomingHoliday('2026-12-01')).toBeNull(); // Christmas is 24 days away
  });

  it('says when it is, in words', () => {
    expect(formatHolidayDate('2026-12-25')).toBe('Friday, Dec 25');
    expect(whenFromToday('2026-12-13', '2026-12-25')).toBe('in 12 days');
    expect(whenFromToday('2026-12-24', '2026-12-25')).toBe('tomorrow');
    expect(whenFromToday('2026-12-25', '2026-12-25')).toBe('today');
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
  });

  it('is on the dashboard', () => {
    expect(readFileSync('app/(app)/dashboard/page.tsx', 'utf8')).toContain('<HolidayBanner />');
    expect(readFileSync('app/components/Holidays.tsx', 'utf8')).toContain('Meetings that may fall on that day are marked with a holiday badge.');
  });
});

describe('closing the reminder', () => {
  it('turns it into a button by the Upcoming Meetings heading that opens it again', () => {
    const source = readFileSync('app/components/Holidays.tsx', 'utf8');
    expect(source).toContain('aria-label={`Close the ${holiday.name} reminder`}');
    expect(source).toContain('aria-label={`Show the ${holiday.name} reminder`}');
    expect(source).toContain('onClick={() => setClosed(false)}');

    const dashboard = readFileSync('app/(app)/dashboard/page.tsx', 'utf8');
    const heading = dashboard.indexOf('Upcoming Meetings');
    expect(dashboard.indexOf('<HolidayChip />')).toBeGreaterThan(heading);
  });
});

describe('meetings on a holiday', () => {
  it("uses the town's calendar day: 7 PM Christmas Eve in Salem is not Christmas", () => {
    expect(meetingHoliday('2026-12-25T00:00:00Z', 'America/New_York')).toBeNull(); // Dec 24, 7 PM ET
    expect(meetingHoliday('2026-12-25T23:00:00Z', 'America/New_York')?.name).toBe('Christmas Day');
    expect(meetingHoliday(null, 'America/New_York')).toBeNull();
  });

  it('get a badge on the dashboard and the meetings list, and a note on their page', () => {
    expect(readFileSync('app/(app)/dashboard/DashboardMeetings.tsx', 'utf8')).toContain('<HolidayBadge');
    expect(readFileSync('app/(app)/meetings/page.tsx', 'utf8')).toContain('<HolidayBadge');
    expect(readFileSync('app/(app)/meetings/[id]/page.tsx', 'utf8')).toContain('<HolidayNote');
    expect(HOLIDAY_CHECK).toContain('Check with the town');
  });
});

describe('Preferences', () => {
  it('has a labeled on/off switch, on by default', () => {
    const html = renderToStaticMarkup(React.createElement(HolidayPreference));
    expect(html).toContain('Holiday reminders');
    expect(html).toMatch(/role="switch"[^>]*aria-checked="true"[^>]*aria-labelledby="holiday-pref-heading"/);
    expect(readFileSync('app/(app)/preferences/page.tsx', 'utf8')).toContain('<HolidayPreference />');
  });
});

describe('the dashboard calendar', () => {
  const calendar = readFileSync('app/(app)/dashboard/MeetingCalendar.tsx', 'utf8');

  it('flags holidays on the month grid and names them in the day label', () => {
    expect(calendar).toContain('const holiday = holidayOf(cell.key);');
    expect(calendar).toMatch(/\$\{holiday \? `, \$\{holiday\.name\}` : ''\}/);
    expect(calendar).toMatch(/\{holiday \? \(\s*<Flag/);
  });

  it("names the chosen day's holiday under the grid", () => {
    expect(calendar).toContain('data-testid="calendar-holiday"');
    expect(calendar).toContain('Town offices are usually closed.');
  });

  it('follows the holiday reminders switch in Preferences', () => {
    expect(calendar).toContain('const [holidaysOn] = useHolidayReminders();');
    expect(calendar).toContain('holidaysOn ? holidayOn(day) : null');
  });

  it('marks Christmas 2026 and not the day before', () => {
    expect(holidayOn('2026-12-25')?.name).toBe('Christmas Day');
    expect(holidayOn('2026-12-24')).toBeNull();
  });
});
