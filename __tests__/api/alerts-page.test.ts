// SRS-404.3: the Alerts page shows each in-app update, what is new, and its meeting.
import { createRequire } from 'node:module';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// @types/react-dom is not installed, so react-dom/server is loaded with only the one function used here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

import { AlertCards } from '../../app/(app)/alerts/AlertsList';
import { describeAlerts, type AlertRow } from '../../lib/alerts';

// The components don't import React; Vitest compiles their JSX to React.createElement.
beforeEach(() => {
  vi.stubGlobal('React', React);
});

const row: AlertRow = {
  alert_id: 7,
  created_at: '2026-11-19T15:05:00Z',
  update_type: 'Agenda item added',
  previous_value: null,
  new_value: 'New housing item',
  material_type: null,
  summary_status: null,
  source_account_id: 'salemma',
  source_file_id: null,
  detected_at: '2026-11-19T15:05:00Z',
  meeting_id: 42,
  meeting_title: 'City Council',
  start_at: '2026-11-25T00:00:00Z',
  town: 'Salem',
  meeting_time_zone: 'America/New_York',
};

// A fixed "now" (Mon, Nov 30, 2026, 10:00 AM ET), so which meetings count as
// upcoming doesn't change with the day the tests run.
const NOW = new Date('2026-11-30T15:00:00Z');

function render(rows: AlertRow[]) {
  return renderToStaticMarkup(React.createElement(AlertCards, { alerts: describeAlerts(rows), now: NOW }));
}

describe('Alerts page (SRS-404.3)', () => {
  it('identifies the new material and the meeting it belongs to', () => {
    const html = render([row]);
    expect(html).toContain('New agenda item');
    expect(html).toContain('New housing item');
    expect(html).toContain('City Council');
    expect(html).toContain('Salem');
    expect(html).toContain('Found 11/19/2026 10:05 AM ET');
  });

  it('links each update to its meeting', () => {
    expect(render([row])).toContain('href="/meetings/42"');
  });

  // SRS-403.1
  it('identifies new minutes for a meeting that already happened', () => {
    const html = render([
      {
        ...row,
        update_type: 'Document published',
        new_value: 'Minutes 2026-11-24',
        material_type: 'Minutes',
        detected_at: '2026-11-26T15:00:00Z',
      },
    ]);
    expect(html).toContain('Minutes available');
    expect(html).toContain('Minutes 2026-11-24');
  });

  // SRS-403.2
  it('shows every detail of a minutes alert whose summary is Pending', () => {
    const html = render([
      {
        ...row,
        update_type: 'Document published',
        new_value: 'Minutes 2026-11-24',
        material_type: 'Minutes',
        summary_status: 'Pending',
        source_file_id: '1234',
        detected_at: '2026-11-26T15:00:00Z',
      },
    ]);
    expect(html).toContain('City Council'); // meeting title
    expect(html).toContain('Tue, 11/24/2026'); // meeting date
    expect(html).toContain('Minutes 2026-11-24'); // material title
    expect(html).toMatch(/Type<\/dt><dd[^>]*>Minutes</); // material type
    expect(html).toMatch(/Summary<\/dt><dd[^>]*>Pending</); // summary status
    expect(html).toContain('href="https://salemma.api.civicclerk.com/v1/Meetings/GetMeetingFileStream(fileId=1234,plainText=false)"');
    expect(html).toContain('href="/meetings/42"'); // meeting details link
  });

  it('opens the file in a new tab without nesting it inside the meeting link', () => {
    const html = render([
      { ...row, update_type: 'Document published', new_value: 'Minutes', material_type: 'Minutes', summary_status: 'Pending', source_file_id: '1234', detected_at: '2026-11-26T15:00:00Z' },
    ]);
    expect(html).toContain('target="_blank" rel="noopener noreferrer"');
    expect(html).not.toMatch(/<a [^>]*>(?:(?!<\/a>).)*<a /s);
  });

  it('ranks recordings above agenda additions', () => {
    const html = render([row, { ...row, alert_id: 3, update_type: 'Recording published', new_value: 'https://example.org/rec' }]);
    expect(html).toContain('New recording');
    expect(html.indexOf('New recording')).toBeLessThan(html.indexOf('New agenda item'));
  });

  it('says there are no updates yet when the list is empty', () => {
    expect(render([])).toContain('No updates yet.');
  });
});

describe('Alerts page change alerts (SRS-402.7)', () => {
  it('shows Tuesday as the previous value and Thursday as the new value', () => {
    const html = render([
      { ...row, update_type: 'Start time changed', previous_value: '2026-12-02T00:00:00Z', new_value: '2026-12-04T00:00:00Z' },
    ]);
    expect(html).toContain('Start time changed');
    expect(html).toMatch(/Previous<\/dt><dd[^>]*>Tue, 12\/01\/2026 7:00 PM ET/);
    expect(html).toMatch(/New<\/dt><dd[^>]*>Thu, 12\/03\/2026 7:00 PM ET/);
    expect(html).not.toContain('2026-12-02T00:00:00Z');
  });

  it('shows no previous or new labels on new material', () => {
    expect(render([row])).not.toContain('Previous');
  });
});

describe('Alerts page upcoming-meeting alerts (SRS-402.1)', () => {
  it('says the meeting is coming up and when it starts', () => {
    const html = render([
      { ...row, update_type: null, new_value: null, start_at: '2026-12-04T00:00:00Z', detected_at: '2026-11-30T15:00:00Z' },
    ]);
    expect(html).toContain('New meeting for you');
    expect(html).toContain('City Council');
    expect(html).toContain('12/03/2026 7:00 PM ET');
    expect(html).toContain('href="/meetings/42"');
    expect(html).not.toContain('Previous');
  });
});

// #828: news grouped by meeting and day, changes first. SRS-405.6: Mark as seen.
describe('Alerts page layout (#828, SRS-405.6)', () => {
  const now = new Date('2026-11-30T15:00:00Z'); // Mon, Nov 30, 10:00 AM ET
  const upcoming: AlertRow = { ...row, start_at: '2026-12-02T00:00:00Z' }; // Tue, Dec 1, 7:00 PM ET
  const moved: AlertRow = {
    ...upcoming,
    alert_id: 8,
    update_type: 'Start time changed',
    previous_value: '2026-12-01T23:30:00Z',
    new_value: '2026-12-02T00:00:00Z',
  };

  function renderPage(rows: AlertRow[], onMarkSeen?: (ids: number[]) => void) {
    return renderToStaticMarkup(React.createElement(AlertCards, { alerts: describeAlerts(rows), now, onMarkSeen }));
  }

  it('puts urgency on the affected card and keeps the meeting link explicit', () => {
    const html = renderPage([upcoming, moved]);
    expect(html).toContain('Time changed');
    expect(html).toContain('id="meeting-42"');
    expect(html).toContain('href="/meetings/42"');
    expect(html).not.toContain('before you go');
  });

  it('shows the date tile, then the meeting name, then the change before other news', () => {
    const html = renderPage([upcoming, moved]);
    let at = 0;
    for (const text of ['Tomorrow', 'id="meeting-42"', '>Dec<', 'City Council', 'Start time changed', 'New agenda item']) {
      at = html.indexOf(text, at);
      expect(at, text).toBeGreaterThanOrEqual(0);
    }
  });

  it('links to the Dashboard for the full schedule', () => {
    expect(renderPage([upcoming])).toContain('href="/dashboard"');
  });

  it('offers Mark as seen on each meeting and for everything', () => {
    const html = renderPage([upcoming], () => {});
    expect(html).toContain('aria-label="Mark as seen: City Council"');
    expect(html).toContain('Mark 1 as seen');
  });

  it('keeps text selectable and meeting links separate from actions', () => {
    const html = renderPage([upcoming], () => {});
    const meetingLink = html.match(/<a [^>]*href="\/meetings\/42"[^>]*>/)?.[0] ?? '';
    expect(meetingLink).not.toContain('after:absolute');
    expect(html).toContain('aria-label="Details: City Council"');
  });

  it('folds seen updates away and says when everything is seen', () => {
    const html = renderPage([{ ...upcoming, read_at: '2026-11-30T14:00:00Z' }], () => {});
    expect(html).toContain('Show 1 seen update');
    expect(html).toContain('all caught up');
    expect(html).not.toContain('Mark 1 as seen');
    expect(html).not.toContain('id="meeting-42"');
  });
});

// SRS-402.2: a Salem City Council meeting with every detail published.
describe('Alerts page upcoming-meeting alert contents (SRS-402.2)', () => {
  const full: AlertRow = {
    ...row,
    alert_id: 51,
    update_type: null,
    new_value: null,
    meeting_id: 1201,
    meeting_title: 'City Council Regular Meeting',
    start_at: '2026-12-04T00:00:00Z',
    detected_at: '2026-11-30T15:00:00Z',
    governing_body: 'City Council',
    location: 'City Hall, 93 Washington St, Salem',
    online_link: 'https://us02web.zoom.us/j/81234567890',
    source_url: 'https://salemma.portal.civicclerk.com/event/1201/overview',
  };

  it('shows the title, town, governing body, start time with time zone, location, online link, source link, and details link', () => {
    const html = render([full]);
    expect(html).toContain('City Council Regular Meeting'); // title
    expect(html).toContain('Salem · 12/03/2026 7:00 PM ET'); // town, and the start time with time zone
    expect(html).toMatch(/Governing body<\/dt><dd[^>]*><span[^>]*>City Council</);
    expect(html).toMatch(/Location<\/dt><dd[^>]*><span[^>]*>City Hall, 93 Washington St, Salem</);
    expect(html).toMatch(/<a [^>]*href="https:\/\/us02web\.zoom\.us\/j\/81234567890"[^>]*>Join online<\/a>/);
    expect(html).toMatch(/<a [^>]*href="https:\/\/salemma\.portal\.civicclerk\.com\/event\/1201\/overview"[^>]*>Open on CivicClerk<\/a>/);
    expect(html).toContain('href="/meetings/1201"'); // meeting details link
  });

  it('opens both links in a new tab outside the meeting link', () => {
    const html = render([full]);
    for (const name of ['Join online', 'Open on CivicClerk']) {
      const tag = html.match(new RegExp(`<a [^>]*>${name}</a>`))?.[0] ?? '';
      expect(tag).toContain('target="_blank" rel="noopener noreferrer"');
    }
    expect(html).not.toMatch(/<a [^>]*>(?:(?!<\/a>).)*<a /s);
  });

  it('shows the start time once, in the card header', () => {
    expect(render([full]).match(/7:00 PM ET/g)).toHaveLength(1);
  });

  it('does not offer to join a meeting that has since been canceled', () => {
    const html = render([{ ...full, is_canceled: true }]);
    expect(html).not.toContain('Join online');
    expect(html).toContain('Open on CivicClerk');
  });

});

// SRS-402.6: a detail the source didn't publish is named, not left out.
describe('Alerts page missing upcoming-meeting alert details (SRS-402.6)', () => {
  const base: AlertRow = {
    ...row,
    alert_id: 61,
    update_type: null,
    new_value: null,
    meeting_id: 1201,
    meeting_title: 'City Council Regular Meeting',
    start_at: '2026-12-04T00:00:00Z',
    detected_at: '2026-11-30T15:00:00Z',
    governing_body: 'City Council',
    location: 'City Hall, 93 Washington St, Salem',
    online_link: 'https://us02web.zoom.us/j/81234567890',
    source_url: 'https://salemma.portal.civicclerk.com/event/1201/overview',
    is_canceled: false,
  };
  const NOT = 'Not provided by the source';

  it('shows the location and "Not provided by the source" for a missing online participation link (acceptance criterion)', () => {
    const html = render([{ ...base, online_link: null }]);
    expect(html).toMatch(/Location<\/dt><dd[^>]*><span[^>]*>City Hall, 93 Washington St, Salem</);
    expect(html).toMatch(new RegExp(`Online participation</dt><dd[^>]*><span[^>]*>${NOT}<`));
    expect(html).not.toContain('Join online');
  });

  it('names each other missing detail too', () => {
    const html = render([{ ...base, governing_body: null, location: null, online_link: null, source_url: null }]);
    for (const label of ['Governing body', 'Location', 'Online participation', 'Official source']) {
      expect(html).toMatch(new RegExp(`${label}</dt><dd[^>]*><span[^>]*>${NOT}<`));
    }
  });

  it('shows "Not provided by the source" as the title of a meeting with no title', () => {
    const html = render([{ ...base, meeting_title: null }]);
    expect(html).toMatch(new RegExp(`<a [^>]*href="/meetings/1201"[^>]*>${NOT}</a>`));
  });

  it('labels the untitled meeting\'s button and list by town and start time instead', () => {
    const html = renderToStaticMarkup(
      React.createElement(AlertCards, { alerts: describeAlerts([{ ...base, meeting_title: null }]), now: NOW, onMarkSeen: () => {} }),
    );
    expect(html).toContain('aria-label="Mark as seen: Salem meeting on 12/03/2026 7:00 PM ET"');
    expect(html).toContain('aria-label="Updates about Salem meeting on 12/03/2026 7:00 PM ET"');
    expect(html).not.toContain(`aria-label="Mark as seen: ${NOT}"`);
  });

  it('does not offer, or call missing, the online link of a meeting canceled since', () => {
    const html = render([{ ...base, is_canceled: true }]);
    expect(html).not.toContain('Online participation');
    expect(html).not.toContain('Join online');
  });
});

describe('Week Ahead', () => {
  const change = (id: number, type: string, value: string): AlertRow => ({
    ...row, alert_id: id, update_type: type, new_value: value, is_canceled: false,
    start_at: '2026-12-01T00:30:00Z', detected_at: '2026-11-30T' + id + ':00:00Z',
  });
  it('keeps the latest time and reinstatement after those updates have been seen', () => {
    const html = render([
      change(10, 'Cancellation changed', 'true'), change(11, 'Start time changed', '2026-12-01T00:00:00Z'),
      {...change(12, 'Start time changed', '2026-12-01T00:30:00Z'), read_at:'seen'},
      {...change(13, 'Cancellation changed', 'false'), read_at:'seen'},
    ]);
    expect(html).toContain('Meeting is back on');
    expect(html).toContain('7:30 PM ET');
    expect(html).toContain('Earlier change');
    expect(html).not.toContain('Time changed');
  });
  it('keeps every schedule change visible and ranks them inside a busy card', () => {
    const html = render([change(10,'Online link changed','B'),change(11,'Location changed','Hall'),
      change(12,'Start time changed','2026-12-01T00:30:00Z'),change(13,'Cancellation changed','false'),
      ...Array.from({length:8},(_,i)=>change(14+i,'Agenda item added','Item '+i))]);
    const positions = [13,12,11,10].map(id=>html.indexOf('id="alert-'+id+'"'));
    expect(positions.every(i=>i>=0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a,b)=>a-b));
    expect(html).toContain('Show all 12 updates');
    expect(html).not.toContain('Item 7');
  });
});

describe('Joining instructions on Zoom alerts', () => {
  const zoom = { ...row, update_type: 'Location changed', location: 'Virtual Public Meeting (Zoom)',
    new_value: 'Virtual Public Meeting (Zoom)', agenda_file_id: '34782' };
  const hint = 'Check the official agenda for joining instructions';

  it('links directly to the agenda once per meeting while retaining the missing link label', () => {
    const html = render([zoom, { ...zoom, alert_id: 42, update_type: 'Agenda item added' }]);
    expect(html.split(hint)).toHaveLength(2);
    expect(html).toContain('https://salemma.api.civicclerk.com/v1/Meetings/GetMeetingFileStream(fileId=34782,plainText=false)');
    expect(html).toMatch(/Online participation<\/dt><dd[^>]*><span[^>]*>Not provided by the source/);
    expect(html.indexOf(hint)).toBeLessThan(html.indexOf('<details'));
  });

  it('skips the hint for canceled meetings, existing links, missing agendas and in-person locations', () => {
    for (const change of [{ is_canceled: true }, { online_link: 'https://example.org/join' },
      { agenda_file_id: undefined }, { location: 'Town Hall' }]) {
      expect(render([{ ...zoom, ...change }])).not.toContain(hint);
    }
  });
});
