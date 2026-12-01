// #828: the Alerts page groups news by meeting, upcoming meetings by day, with
// schedule changes first. SRS-405.6: seen alerts fold away.
import { describe, expect, it } from 'vitest';
import {
  dayHeading,
  describeAlerts,
  layoutAlerts,
  parseSeenAlertIds,
  sectionAlertIds,
  type AlertRow,
} from '../../lib/alerts';

// Pure functions: the current time is passed in. Monday, Nov 30, 2026, 10:00 AM in Salem.
const now = new Date('2026-11-30T15:00:00Z');
const ET = 'America/New_York';

const base: AlertRow = {
  alert_id: 1,
  created_at: '2026-11-29T15:00:00Z',
  update_type: 'Agenda item added',
  previous_value: null,
  new_value: 'Zoning amendment',
  material_type: null,
  summary_status: null,
  source_account_id: 'salemma',
  source_file_id: null,
  detected_at: '2026-11-29T15:00:00Z',
  meeting_id: 10,
  meeting_title: 'Planning Board',
  start_at: '2026-12-02T00:00:00Z', // Tue, Dec 1, 7:00 PM ET
  town: 'Salem',
  meeting_time_zone: ET,
  read_at: null,
};

const planningItem = base;
const planningMoved: AlertRow = {
  ...base,
  alert_id: 2,
  update_type: 'Start time changed',
  previous_value: '2026-12-01T23:30:00Z',
  new_value: '2026-12-02T00:00:00Z',
  detected_at: '2026-11-28T15:00:00Z',
};
const councilUpcoming: AlertRow = {
  ...base,
  alert_id: 3,
  update_type: null,
  new_value: null,
  meeting_id: 20,
  meeting_title: 'City Council',
  start_at: '2026-12-04T00:00:00Z', // Thu, Dec 3
};
const licensingCanceled: AlertRow = {
  ...base,
  alert_id: 4,
  update_type: 'Cancellation changed',
  previous_value: 'false',
  new_value: 'true',
  meeting_id: 30,
  meeting_title: 'Licensing Board',
  start_at: '2026-12-10T23:00:00Z', // Thu, Dec 10
};
const conservationMinutes: AlertRow = {
  ...base,
  alert_id: 5,
  update_type: 'Document published',
  new_value: 'Minutes',
  material_type: 'Minutes',
  summary_status: 'Complete',
  source_file_id: '99',
  meeting_id: 40,
  meeting_title: 'Conservation Commission',
  start_at: '2026-11-19T23:00:00Z',
  detected_at: '2026-11-27T15:00:00Z',
};
const zoningRecording: AlertRow = {
  ...base,
  alert_id: 6,
  update_type: 'Recording published',
  new_value: 'https://example.org/rec',
  material_type: 'Recording',
  meeting_id: 50,
  meeting_title: 'Zoning Board of Appeals',
  start_at: '2026-11-18T23:00:00Z',
  detected_at: '2026-11-26T15:00:00Z',
};

// Newest first, the way GET /api/alerts returns them.
const rows = [licensingCanceled, councilUpcoming, planningItem, planningMoved, conservationMinutes, zoningRecording];

describe('layoutAlerts (#828)', () => {
  const page = layoutAlerts(describeAlerts(rows), now);

  it('groups upcoming meetings by day, soonest first', () => {
    expect(page.unseen.upcoming.map((day) => [day.label, day.date])).toEqual([
      ['Tomorrow', 'Tue, Dec 1'],
      ['Thursday', 'Thu, Dec 3'],
      ['Thu, Dec 10', null],
    ]);
    expect(page.unseen.upcoming.map((day) => day.meetings.map((m) => m.meetingTitle))).toEqual([
      ['Planning Board'],
      ['City Council'],
      ['Licensing Board'],
    ]);
  });

  it('puts every alert about one meeting on one card, schedule changes first', () => {
    const planning = page.unseen.upcoming[0].meetings[0];
    expect(planning.alerts.map((a) => a.headline)).toEqual(['Start time changed', 'New agenda item']);
  });

  it('lists past meetings separately, most recent meeting first', () => {
    expect(page.unseen.past.map((m) => m.meetingTitle)).toEqual(['Conservation Commission', 'Zoning Board of Appeals']);
  });

  it('sums up the schedule changes to upcoming meetings in the order their cards appear', () => {
    expect(page.changes).toEqual([
      { alertId: 2, meetingId: 10, text: 'Planning Board has a new start time' },
      { alertId: 4, meetingId: 30, text: 'Licensing Board is canceled' },
    ]);
  });

  it('counts every alert once', () => {
    expect(page.unseen.count).toBe(rows.length);
    expect(sectionAlertIds(page.unseen).sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(page.seen.count).toBe(0);
  });

  it('puts a meeting with no start time last among past meetings', () => {
    const noStart = { ...conservationMinutes, alert_id: 9, meeting_id: 90, meeting_title: 'Unscheduled', start_at: null };
    const layout = layoutAlerts(describeAlerts([noStart, conservationMinutes]), now);
    expect(layout.unseen.past.map((m) => m.meetingTitle)).toEqual(['Conservation Commission', 'Unscheduled']);
  });
});

describe('seen alerts (SRS-405.6)', () => {
  const seenRows = rows.map((r) => (r.meeting_id === 10 ? { ...r, read_at: '2026-11-30T14:00:00Z' } : r));
  const page = layoutAlerts(describeAlerts(seenRows), now);

  it('moves seen alerts out of the main sections into their own', () => {
    expect(page.unseen.upcoming.flatMap((d) => d.meetings.map((m) => m.meetingTitle))).not.toContain('Planning Board');
    expect(page.seen.upcoming[0].meetings[0].meetingTitle).toBe('Planning Board');
    expect(page.seen.count).toBe(2);
    expect(page.unseen.count).toBe(rows.length - 2);
  });

  it('leaves seen changes out of the summary', () => {
    expect(page.changes.map((c) => c.meetingId)).toEqual([30]);
  });

  it('treats a row from before the read_at column as unseen', () => {
    const { read_at: _omit, ...old } = planningItem;
    expect(describeAlerts([old])[0].seen).toBe(false);
  });
});

describe('dayHeading', () => {
  it('counts days in the town time zone, not UTC', () => {
    // 11:30 PM ET on Mon, Nov 30 is already Dec 1 in UTC.
    expect(dayHeading('2026-12-01T04:30:00Z', ET, now)).toEqual({ key: '2026-11-30', label: 'Today', date: 'Mon, Nov 30' });
  });

  it('names the weekday within the next week and the date after that', () => {
    expect(dayHeading('2026-12-06T15:00:00Z', ET, now)?.label).toBe('Sunday');
    expect(dayHeading('2026-12-07T15:00:00Z', ET, now)).toEqual({ key: '2026-12-07', label: 'Mon, Dec 7', date: null });
  });
});

describe('parseSeenAlertIds (SRS-405.6)', () => {
  it('returns the distinct alert ids', () => {
    expect(parseSeenAlertIds({ alertIds: [3, 1, 3] })).toEqual([3, 1]);
  });

  it.each([
    ['no body', null],
    ['no list', {}],
    ['an empty list', { alertIds: [] }],
    ['a text id', { alertIds: ['1'] }],
    ['a zero', { alertIds: [0] }],
    ['a fraction', { alertIds: [1.5] }],
    ['more than 100 ids', { alertIds: Array.from({ length: 101 }, (_, i) => i + 1) }],
  ])('rejects %s', (_name, body) => {
    expect(parseSeenAlertIds(body)).toBeNull();
  });
});
