// Team add-on, YA: the dashboard calendar of the resident's meetings.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dayOf, longDay, meetingsByDay, monthGrid, monthName, shiftMonth } from '../../lib/meetingCalendar';

describe('the month grid', () => {
  it('lays out December 2026 in 5 weeks, Sunday first, padded with Nov 29-30 and Jan 1-2', () => {
    const grid = monthGrid(2026, 12);
    expect(grid).toHaveLength(5);
    expect(grid[0].map((c) => c.day)).toEqual([29, 30, 1, 2, 3, 4, 5]);
    expect(grid[0][0]).toEqual({ key: '2026-11-29', day: 29, inMonth: false });
    expect(grid[0][2]).toEqual({ key: '2026-12-01', day: 1, inMonth: true });
    expect(grid[4].map((c) => c.key).slice(-2)).toEqual(['2027-01-01', '2027-01-02']);
  });

  it('handles a month that needs 6 weeks, and February in a leap year', () => {
    expect(monthGrid(2026, 8)).toHaveLength(6); // Aug 1, 2026 is a Saturday
    expect(monthGrid(2028, 2).flat().filter((c) => c.inMonth)).toHaveLength(29);
  });

  it('moves between months across the year', () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2027, 1, -1)).toEqual({ year: 2026, month: 12 });
    expect(monthName(2026, 12)).toBe('December 2026');
    expect(longDay('2026-12-17')).toBe('Thursday, December 17');
  });
});

describe('meetings on days', () => {
  it("puts each meeting on its town's calendar day: 7 PM ET on Dec 17 is Dec 17, not Dec 18 UTC", () => {
    expect(dayOf('2026-12-18T00:00:00Z', 'America/New_York')).toBe('2026-12-17');
    const days = meetingsByDay([
      { meeting_id: 2, title: 'B', start_at: '2026-12-18T00:00:00Z', timeZone: 'America/New_York', is_canceled: false },
      { meeting_id: 1, title: 'A', start_at: '2026-12-17T14:00:00Z', timeZone: 'America/New_York', is_canceled: false },
      { meeting_id: 3, title: 'C', start_at: '2026-12-21T23:00:00Z', timeZone: 'America/New_York', is_canceled: true },
    ]);
    expect(days.get('2026-12-17')!.map((m) => m.meeting_id)).toEqual([1, 2]);
    expect(days.get('2026-12-21')!.map((m) => m.meeting_id)).toEqual([3]);
  });

  it('sits on the dashboard, with labeled day buttons and month controls', () => {
    expect(readFileSync('app/(app)/dashboard/page.tsx', 'utf8')).toContain('<MeetingCalendar />');
    const source = readFileSync('app/(app)/dashboard/MeetingCalendar.tsx', 'utf8');
    expect(source).toContain("aria-label={by < 0 ? 'Previous month' : 'Next month'}");
    expect(source).toContain('aria-pressed={isSelected}');
    expect(source).toContain("'no meetings'");
  });
});
