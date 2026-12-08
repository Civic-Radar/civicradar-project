// Tests for SRS-301.10, AO, Meeting date filter:
// "The system shall list only the documents whose meeting date falls within the
//  date range the user selects on the extraction request page."
//
// Acceptance: Given meetings on Oct 8, Oct 19 and Oct 29, When the user selects
// the range Oct 15 to Oct 25, Then only the Oct 19 meeting's documents are listed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  INVALID_RANGE_MESSAGE, NO_DATE_RANGE, filterByMeetingDate, isRangeValid, lastDays, localDay, meetingInRange, noMeetingsMessage,
} from '../../lib/meetingDateFilter';

// Meeting times at 7 PM local time, as the list shows them.
const at = (day: string) => new Date(`${day}T19:00:00`).toISOString();
const doc = (id: number, day: string | null) => ({ document_id: id, meeting: day ? { start_at: at(day) } : null });

const OCT_8 = doc(1, '2026-10-08');
const OCT_19 = doc(2, '2026-10-19');
const OCT_19_PACKET = doc(3, '2026-10-19');
const OCT_29 = doc(4, '2026-10-29');
const DOCUMENTS = [OCT_29, OCT_19, OCT_19_PACKET, OCT_8];

describe('SRS-301.10: only meetings within the selected dates are listed', () => {
  it('Oct 15 to Oct 25 lists only the Oct 19 meeting\'s documents (the acceptance example)', () => {
    expect(filterByMeetingDate(DOCUMENTS, { from: '2026-10-15', to: '2026-10-25' })).toEqual([OCT_19, OCT_19_PACKET]);
  });

  it('with no dates selected, every document is listed', () => {
    expect(filterByMeetingDate(DOCUMENTS, NO_DATE_RANGE)).toEqual(DOCUMENTS);
  });

  it('both ends of the range are included', () => {
    expect(filterByMeetingDate(DOCUMENTS, { from: '2026-10-08', to: '2026-10-19' })).toEqual([OCT_19, OCT_19_PACKET, OCT_8]);
  });

  it('only a From date lists that day and later', () => {
    expect(filterByMeetingDate(DOCUMENTS, { from: '2026-10-19', to: '' })).toEqual([OCT_29, OCT_19, OCT_19_PACKET]);
  });

  it('only a To date lists that day and earlier', () => {
    expect(filterByMeetingDate(DOCUMENTS, { from: '', to: '2026-10-18' })).toEqual([OCT_8]);
  });

  it('a single day lists that day\'s meetings', () => {
    expect(filterByMeetingDate(DOCUMENTS, { from: '2026-10-29', to: '2026-10-29' })).toEqual([OCT_29]);
  });

  it('a late evening meeting counts on its own day, in the user\'s time zone', () => {
    const late = new Date(2026, 9, 19, 23, 30).toISOString();
    expect(meetingInRange(late, { from: '2026-10-19', to: '2026-10-19' })).toBe(true);
    expect(meetingInRange(late, { from: '2026-10-20', to: '2026-10-20' })).toBe(false);
  });

  it('a document with no meeting date is not listed while a range is set', () => {
    expect(filterByMeetingDate([doc(9, null)], { from: '2026-10-01', to: '' })).toEqual([]);
  });

  it('a From date after the To date lists nothing, and says why', () => {
    const range = { from: '2026-10-25', to: '2026-10-15' };
    expect(isRangeValid(range)).toBe(false);
    expect(filterByMeetingDate(DOCUMENTS, range)).toEqual([]);
    expect(INVALID_RANGE_MESSAGE).toBe('The From date must be on or before the To date.');
  });

  it('an empty range says which dates had no meetings', () => {
    expect(noMeetingsMessage({ from: '2026-10-20', to: '2026-10-28' })).toBe('No meetings between Oct 20, 2026 and Oct 28, 2026.');
    expect(noMeetingsMessage({ from: '2026-11-01', to: '' })).toBe('No meetings on or after Nov 1, 2026.');
    expect(noMeetingsMessage({ from: '', to: '2026-09-30' })).toBe('No meetings on or before Sep 30, 2026.');
  });
});

describe('SRS-301.10: quick choices', () => {
  const today = new Date(2026, 11, 7, 15, 0);

  it('Last 7 days is today and the 6 days before', () => {
    expect(lastDays(7, today)).toEqual({ from: '2026-12-01', to: '2026-12-07' });
  });

  it('Last 30 days crosses into the month before', () => {
    expect(lastDays(30, today)).toEqual({ from: '2026-11-08', to: '2026-12-07' });
  });

  it('days are written as the date input gives them', () => {
    expect(localDay(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});

describe('SRS-301.10: the Request page', () => {
  const page = readFileSync(join(process.cwd(), 'app/(app)/extract/page.tsx'), 'utf8');

  it('has From and To date fields', () => {
    expect(page).toContain('data-testid="meeting-date-from"');
    expect(page).toContain('data-testid="meeting-date-to"');
    expect(page).toContain('type="date"');
  });

  it('filters the list by the selected dates, together with the town tab and the search', () => {
    expect(page).toContain('const inDates = filterByMeetingDate(inTown, dateRange);');
    expect(page).toMatch(/const matching = search\s*\?\s*inDates\.filter/);
  });

  it('shows every matching meeting while a range is set', () => {
    expect(page).toContain("const filtering = search !== '' || isRangeSet(dateRange);");
  });

  it('offers Last 7 days, Last 30 days and All dates', () => {
    expect(page).toContain('QUICK_RANGES.map');
    expect(page).toContain('All dates');
  });
});
