import { describe, expect, it } from 'vitest';
import {
  alertHeadline,
  describeAlert,
  describeAlerts,
  formatChangedValue,
  describeMeetingRecord,
  describeUpcomingMeeting,
  meetingRecordHeadline,
  upcomingMeetingRows,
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
  summary_status: 'Complete',
  source_account_id: 'salemma',
  source_file_id: '901',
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
      topics: [],
      followed: false,
      detectedAt: row.detected_at,
      source: { governingBody: null, location: null, onlineLink: null, sourceUrl: null, canceled: false },
      kind: 'material',
      seen: false,
      headline: 'New document',
      detail: 'Budget Attachment',
      change: null,
      record: null,
      upcoming: null,
      meetingId: 42,
      meetingTitle: 'City Council',
      meetingHref: '/meetings/42',
      town: 'Salem',
      meetingStart: '11/24/2026 7:00 PM ET',
      startAt: '2026-11-25T00:00:00Z',
      timeZone: 'America/New_York',
      foundAt: '11/19/2026 10:05 AM ET',
    });
  });

  it('shows times in the town time zone', () => {
    const chicago = describeAlert({ ...row, meeting_time_zone: 'America/Chicago' });
    expect(chicago.meetingStart).toBe('11/24/2026 6:00 PM CT');
  });

  it('copes with a missing title, start time, or material name', () => {
    const view = describeAlert({ ...row, meeting_title: '  ', start_at: null, new_value: null });
    expect(view.meetingTitle).toBe('Not provided by the source'); // SRS-402.6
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

// SRS-403.2: a meeting-record alert carries everything listed in the requirement.
describe('meeting-record alert contents (SRS-403.2)', () => {
  const pending: AlertRow = { ...minutes, summary_status: 'Pending', source_account_id: 'salemma', source_file_id: '1234' };

  it('has the meeting date, material title, type Minutes, summary Pending, and the PDF link', () => {
    expect(describeMeetingRecord(pending)).toEqual({
      meetingDate: 'Tue, 11/24/2026',
      materialTitle: 'Minutes 2026-11-24',
      materialType: 'Minutes',
      summaryStatus: 'Pending',
      materialUrl: 'https://salemma.api.civicclerk.com/v1/Meetings/GetMeetingFileStream(fileId=1234,plainText=false)',
    });
  });

  it('keeps the meeting title and meeting details link beside it', () => {
    const view = describeAlert(pending);
    expect(view.meetingTitle).toBe('City Council');
    expect(view.meetingHref).toBe('/meetings/42');
    expect(view.record?.summaryStatus).toBe('Pending');
  });

  it('dates the meeting in the town time zone', () => {
    // 2026-11-25 00:00 UTC is Tuesday evening in Salem but already Wednesday morning in Auckland
    expect(describeMeetingRecord({ ...pending, meeting_time_zone: 'Pacific/Auckland' })?.meetingDate).toBe('Wed, 11/25/2026');
  });

  it('links a recording to itself and says it has no summary', () => {
    const recording = describeMeetingRecord({
      ...pending,
      update_type: 'Recording published',
      material_type: 'Recording',
      new_value: 'https://example.org/video',
      summary_status: null,
      source_file_id: null,
    });
    expect(recording).toMatchObject({
      materialTitle: 'Meeting recording',
      materialType: 'Recording',
      summaryStatus: 'Recordings are not summarized',
      materialUrl: 'https://example.org/video',
    });
  });

  it('leaves the link out when it cannot be built, and fills in what is missing', () => {
    const view = describeMeetingRecord({ ...pending, source_file_id: null, summary_status: null, new_value: '  ' });
    expect(view).toMatchObject({ materialUrl: null, summaryStatus: 'Not provided by the source', materialTitle: 'Not provided by the source' });
    expect(describeMeetingRecord({ ...pending, update_type: 'Recording published', material_type: 'Recording', new_value: 'not a link' })?.materialUrl).toBeNull();
  });

  it('is only set for meeting-record alerts', () => {
    expect(describeMeetingRecord({ ...pending, material_type: 'Packet' })).toBeNull();
    expect(describeMeetingRecord({ ...pending, detected_at: '2026-11-24T12:00:00Z' })).toBeNull();
    expect(describeAlert(row).record).toBeNull();
  });
});

// SRS-402.1: an upcoming-meeting alert has no update, so list_user_alerts
// returns it with update_type null and the update's values null.
const upcoming: AlertRow = {
  ...row,
  update_type: null,
  new_value: null,
  material_type: null,
  summary_status: null,
  source_file_id: null,
  start_at: '2026-12-04T00:00:00Z', // Thursday 7:00 PM in Salem
  detected_at: '2026-11-30T15:00:00Z', // found relevant on Monday
};

describe('upcoming-meeting alerts (SRS-402.1)', () => {
  it('names an alert with no update an upcoming meeting', () => {
    expect(alertHeadline(null)).toBe('New meeting for you');
  });

  it('shows the meeting and its start time, with no material or change', () => {
    expect(describeAlert(upcoming)).toMatchObject({
      headline: 'New meeting for you',
      detail: null,
      change: null,
      record: null,
      meetingTitle: 'City Council',
      meetingHref: '/meetings/42',
      meetingStart: '12/03/2026 7:00 PM ET',
      foundAt: '11/30/2026 10:00 AM ET',
    });
  });
});

describe('upcoming-meeting alert contents (SRS-402.2)', () => {
  const upcoming: AlertRow = {
    ...row,
    update_type: null,
    new_value: null,
    material_type: null,
    summary_status: null,
    source_file_id: null,
    meeting_title: 'City Council Regular Meeting',
    start_at: '2026-12-04T00:00:00Z', // Thu, Dec 3, 7:00 PM in Salem
    governing_body: 'City Council',
    location: 'City Hall, 93 Washington St, Salem',
    online_link: 'https://us02web.zoom.us/j/81234567890',
    source_url: 'https://salemma.portal.civicclerk.com/event/1201/overview',
  };

  it('has the governing body, location, online link, and source link', () => {
    expect(describeUpcomingMeeting(upcoming)).toEqual({
      governingBody: 'City Council',
      location: 'City Hall, 93 Washington St, Salem',
      onlineLink: 'https://us02web.zoom.us/j/81234567890',
      sourceUrl: 'https://salemma.portal.civicclerk.com/event/1201/overview',
      canceled: false,
    });
  });

  it('keeps the title, town, start time with time zone, and meeting details link beside them', () => {
    const view = describeAlert(upcoming);
    expect(view.meetingTitle).toBe('City Council Regular Meeting');
    expect(view.town).toBe('Salem');
    expect(view.meetingStart).toBe('12/03/2026 7:00 PM ET');
    expect(view.meetingHref).toBe('/meetings/42');
    expect(view.upcoming).not.toBeNull();
  });

  it('drops the online link once the meeting is canceled, and keeps the rest', () => {
    expect(describeUpcomingMeeting({ ...upcoming, is_canceled: true })).toEqual({
      governingBody: 'City Council',
      location: 'City Hall, 93 Washington St, Salem',
      onlineLink: null,
      sourceUrl: 'https://salemma.portal.civicclerk.com/event/1201/overview',
      canceled: true,
    });
  });

  it('marks details the source did not provide as missing', () => {
    expect(
      describeUpcomingMeeting({ ...upcoming, governing_body: '  ', location: null, online_link: undefined, source_url: null }),
    ).toEqual({ governingBody: null, location: null, onlineLink: null, sourceUrl: null, canceled: false });
  });

  it('only links to http and https addresses', () => {
    const view = describeUpcomingMeeting({ ...upcoming, online_link: 'javascript:alert(1)', source_url: 'ftp://example.org' });
    expect(view?.onlineLink).toBeNull();
    expect(view?.sourceUrl).toBeNull();
  });

  it('is only set for upcoming-meeting alerts', () => {
    expect(describeUpcomingMeeting({ ...upcoming, update_type: 'Agenda item added' })).toBeNull();
    expect(describeAlert({ ...upcoming, update_type: 'Start time changed' }).upcoming).toBeNull();
  });
});

describe('missing upcoming-meeting alert details (SRS-402.6)', () => {
  const full = {
    governingBody: 'City Council',
    location: 'City Hall, 93 Washington St, Salem',
    onlineLink: 'https://us02web.zoom.us/j/81234567890',
    sourceUrl: 'https://salemma.portal.civicclerk.com/event/1201/overview',
    canceled: false,
  };

  it('shows "Not provided by the source" for an online link the source did not publish, next to the location it did', () => {
    expect(upcomingMeetingRows({ ...full, onlineLink: null })).toEqual([
      { label: 'Governing body', text: 'City Council', href: null },
      { label: 'Location', text: 'City Hall, 93 Washington St, Salem', href: null },
      { label: 'Online participation', text: 'Not provided by the source', href: null },
      { label: 'Official source', text: 'Open on CivicClerk', href: full.sourceUrl },
    ]);
  });

  it('names every other missing detail the same way', () => {
    expect(upcomingMeetingRows({ governingBody: null, location: null, onlineLink: null, sourceUrl: null, canceled: false })
      .map((r) => r.text)).toEqual(Array(4).fill('Not provided by the source'));
  });

  it('links each detail the source did publish', () => {
    expect(upcomingMeetingRows(full).map((r) => [r.label, r.text, r.href])).toEqual([
      ['Governing body', 'City Council', null],
      ['Location', 'City Hall, 93 Washington St, Salem', null],
      ['Online participation', 'Join online', full.onlineLink],
      ['Official source', 'Open on CivicClerk', full.sourceUrl],
    ]);
  });

  it('leaves the online link line out for a canceled meeting instead of calling it missing', () => {
    expect(upcomingMeetingRows({ ...full, onlineLink: null, canceled: true }).map((r) => r.label)).toEqual([
      'Governing body', 'Location', 'Official source',
    ]);
  });

  it('counts a link that is not http or https as not provided', () => {
    const view = describeUpcomingMeeting({ ...row, update_type: null, online_link: 'zoom meeting 812 345', source_url: null })!;
    expect(upcomingMeetingRows(view).find((r) => r.label === 'Online participation')?.text).toBe('Not provided by the source');
  });
});
