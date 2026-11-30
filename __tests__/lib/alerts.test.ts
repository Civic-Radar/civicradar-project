import { describe, expect, it } from 'vitest';
import {
  alertHeadline,
  describeAlert,
  describeAlerts,
  formatChangedValue,
  meetingRecordHeadline,
  type AlertRow,
} from '../../lib/alerts';

// Pure functions: plain inputs in, plain values out. No database, fetch, or clock.
const row: AlertRow = {
  alert_id: 7,
  created_at: '2026-11-19T15:05:00Z',
  update_type: 'Document published',
  previous_value: null,
  new_value: 'Budget Attachment',
  material_type: 'Packet',
  detected_at: '2026-11-19T15:05:00Z',
  meeting_id: 42,
  meeting_title: 'City Council',
  start_at: '2026-11-25T00:00:00Z',
  town: 'Salem',
  meeting_time_zone: 'America/New_York',
};

describe('alertHeadline (SRS-404.3)', () => {
  it('names each kind of new meeting material', () => {
    expect(alertHeadline('Agenda item added')).toBe('New agenda item');
    expect(alertHeadline('Document published')).toBe('New document');
    expect(alertHeadline('Recording published')).toBe('New recording');
  });

  it('falls back to a general headline for other updates', () => {
    expect(alertHeadline('Agenda item removed')).toBe('Meeting updated');
  });
});

describe('describeAlert (SRS-404.3)', () => {
  it('identifies the new material and its meeting', () => {
    expect(describeAlert(row)).toEqual({
      id: 7,
      headline: 'New document',
      detail: 'Budget Attachment',
      change: null,
      meetingId: 42,
      meetingTitle: 'City Council',
      meetingHref: '/meetings/42',
      town: 'Salem',
      meetingStart: '11/24/2026 7:00 PM ET',
      foundAt: '11/19/2026 10:05 AM ET',
    });
  });

  it('shows times in the town time zone', () => {
    const chicago = describeAlert({ ...row, meeting_time_zone: 'America/Chicago' });
    expect(chicago.meetingStart).toBe('11/24/2026 6:00 PM CT');
  });

  it('copes with a missing title, start time, or material name', () => {
    const view = describeAlert({ ...row, meeting_title: '  ', start_at: null, new_value: null });
    expect(view.meetingTitle).toBe('Untitled meeting');
    expect(view.meetingStart).toBeNull();
    expect(view.detail).toBeNull();
  });

  it('keeps the newest-first order it is given', () => {
    const older = { ...row, alert_id: 3, update_type: 'Agenda item added', new_value: 'New housing item' };
    expect(describeAlerts([row, older]).map((a) => [a.id, a.headline])).toEqual([
      [7, 'New document'],
      [3, 'New agenda item'],
    ]);
  });
});

// SRS-402.7: a change alert carries the previous value and the new value.
const moved: AlertRow = {
  ...row,
  update_type: 'Start time changed',
  previous_value: '2026-12-02T00:00:00Z', // Tuesday 7:00 PM in Salem
  new_value: '2026-12-04T00:00:00Z', // Thursday 7:00 PM in Salem
};

describe('change alerts (SRS-402.7)', () => {
  it('shows Tuesday as the previous value and Thursday as the new value', () => {
    const view = describeAlert(moved);
    expect(view.headline).toBe('Start time changed');
    expect(view.change).toEqual({
      previous: 'Tue, 12/01/2026 7:00 PM ET',
      current: 'Thu, 12/03/2026 7:00 PM ET',
    });
    expect(view.detail).toBeNull();
  });

  it('names each kind of schedule change', () => {
    expect(alertHeadline('Location changed')).toBe('Location changed');
    expect(alertHeadline('Online link changed')).toBe('Online link changed');
    expect(alertHeadline('Cancellation changed')).toBe('Cancellation status changed');
  });

  it('takes the weekday from the town time zone, not from UTC', () => {
    // 2026-12-02T00:00Z is already Wednesday in UTC, still Tuesday in Chicago.
    expect(formatChangedValue('Start time changed', '2026-12-02T00:00:00Z', 'America/Chicago')).toBe(
      'Tue, 12/01/2026 6:00 PM CT',
    );
  });

  it('puts the cancellation status into words', () => {
    expect(formatChangedValue('Cancellation changed', 'false', 'America/New_York')).toBe('Not canceled');
    expect(formatChangedValue('Cancellation changed', 'true', 'America/New_York')).toBe('Canceled');
  });

  it('keeps a location or link as the source sent it', () => {
    expect(formatChangedValue('Location changed', 'Town Hall', 'America/New_York')).toBe('Town Hall');
  });

  it('says when the source provided no value', () => {
    const view = describeAlert({ ...row, update_type: 'Location changed', previous_value: 'Town Hall', new_value: null });
    expect(view.change).toEqual({ previous: 'Town Hall', current: 'Not provided by the source' });
  });
});

// SRS-403.1: minutes or a recording found after the meeting started is a meeting-record alert.
const minutes: AlertRow = {
  ...row,
  new_value: 'Minutes 2026-11-24',
  material_type: 'Minutes',
  start_at: '2026-11-25T00:00:00Z', // Tuesday 7:00 PM in Salem
  detected_at: '2026-11-26T15:00:00Z', // two days later
};

describe('meeting-record alerts (SRS-403.1)', () => {
  it('identifies new minutes for a meeting that already happened', () => {
    const view = describeAlert(minutes);
    expect(view.headline).toBe('Minutes available');
    expect(view.detail).toBe('Minutes 2026-11-24');
  });

  it('names a recording found after the start', () => {
    const recording = { ...minutes, update_type: 'Recording published', material_type: 'Recording', new_value: 'https://example.org/video' };
    expect(describeAlert(recording).headline).toBe('Recording available');
  });

  it('keeps the usual headline for other documents found after the start', () => {
    expect(describeAlert({ ...minutes, material_type: 'Packet' }).headline).toBe('New document');
    expect(describeAlert({ ...minutes, material_type: 'Agenda' }).headline).toBe('New document');
  });

  it('keeps the usual headline when the minutes or recording show up before the start', () => {
    expect(meetingRecordHeadline({ ...minutes, detected_at: '2026-11-24T12:00:00Z' })).toBeNull();
    expect(describeAlert({ ...minutes, detected_at: '2026-11-24T12:00:00Z' }).headline).toBe('New document');
  });

  it('counts minutes found at the exact start time as after it', () => {
    expect(meetingRecordHeadline({ ...minutes, detected_at: minutes.start_at! })).toBe('Minutes available');
  });

  it('keeps the usual headline when the meeting has no start time or a time cannot be read', () => {
    expect(meetingRecordHeadline({ ...minutes, start_at: null })).toBeNull();
    expect(meetingRecordHeadline({ ...minutes, start_at: 'not a time' })).toBeNull();
    expect(meetingRecordHeadline({ ...minutes, detected_at: 'not a time' })).toBeNull();
  });

  it('leaves alerts without material alone', () => {
    expect(meetingRecordHeadline({ ...minutes, material_type: null })).toBeNull();
  });
});
