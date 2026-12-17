// SRS-405.7: the bell shows how many alerts are unseen, lists the newest ones,
// and opening one goes to it on the Alerts page.
import { createRequire } from 'node:module';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// @types/react-dom is not installed, so react-dom/server is loaded with only the one function used here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

import { NotificationPanel } from '../../app/components/AlertNotifications';
import { AlertCards } from '../../app/(app)/alerts/AlertsList';
import { alertHref, badgeText, describeAlerts, notificationSummary, type AlertRow } from '../../lib/alerts';

beforeEach(() => {
  vi.stubGlobal('React', React);
});

// Mon, Nov 30, 2026, 10:00 AM ET.
const NOW = new Date('2026-11-30T15:00:00Z');

const base: AlertRow = {
  alert_id: 1,
  created_at: '2026-11-29T15:00:00Z',
  update_type: 'Agenda item added',
  previous_value: null,
  new_value: 'Zoning amendment for Canal Street',
  material_type: null,
  summary_status: null,
  source_account_id: 'salemma',
  source_file_id: null,
  detected_at: '2026-11-29T15:00:00Z',
  meeting_id: 10,
  meeting_title: 'Planning Board',
  start_at: '2026-12-02T00:00:00Z', // Tue, Dec 1, 7:00 PM ET
  town: 'Salem',
  meeting_time_zone: 'America/New_York',
  read_at: null,
};

const startChange: AlertRow = {
  ...base,
  alert_id: 2,
  update_type: 'Start time changed',
  previous_value: '2026-12-01T23:30:00Z',
  new_value: '2026-12-02T00:00:00Z',
};
const seen: AlertRow = { ...base, alert_id: 3, read_at: '2026-11-30T14:00:00Z' };
// An upcoming-meeting alert for a meeting whose day is over: the Alerts page leaves it out.
const pastUpcoming: AlertRow = { ...base, alert_id: 4, update_type: null, new_value: null, start_at: '2026-11-20T00:00:00Z' };
const upcoming: AlertRow = { ...base, alert_id: 5, update_type: null, new_value: null, meeting_id: 11, meeting_title: 'City Council' };

const summarize = (rows: AlertRow[], limit?: number) => notificationSummary(describeAlerts(rows), NOW, limit);

describe('notificationSummary (SRS-405.7)', () => {
  it('counts only unseen alerts the Alerts page still lists', () => {
    const summary = summarize([base, startChange, seen, pastUpcoming, upcoming]);
    expect(summary.count).toBe(3);
    expect(summary.ids).toEqual([1, 2, 5]);
  });

  it('matches the number of unseen alerts on the Alerts page', () => {
    const rows = [base, startChange, seen, pastUpcoming, upcoming];
    const html = renderToStaticMarkup(React.createElement(AlertCards, { alerts: describeAlerts(rows), now: NOW }));
    const onPage = (html.match(/id="alert-/g) ?? []).length; // seen alerts are excluded by default
    expect(summarize(rows).count).toBe(onPage);
  });

  it('lists the newest unseen alerts first, at most the limit, but counts them all', () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ ...base, alert_id: 100 + i }));
    const summary = summarize(rows, 5);
    expect(summary.count).toBe(7);
    expect(summary.ids).toHaveLength(7);
    expect(summary.items.map((item) => item.id)).toEqual([100, 101, 102, 103, 104]);
  });

  it('names the meeting first, then what happened, and links to the alert', () => {
    const [material, change, meeting] = summarize([base, startChange, upcoming]).items;
    expect(material).toMatchObject({
      meeting: 'Planning Board',
      headline: 'New agenda item',
      detail: 'Zoning amendment for Canal Street',
      href: '/alerts#alert-1',
    });
    expect(change).toMatchObject({ kind: 'change', headline: 'Start time changed' });
    expect(change.detail).toMatch(/^Now .*7:00 PM.*, was .*6:30 PM/);
    expect(meeting.meeting).toBe('City Council');
    expect(meeting.detail).toMatch(/^Salem · /);
  });

  it('is empty when every alert has been seen', () => {
    expect(summarize([seen])).toEqual({ count: 0, ids: [], items: [] });
  });
});

describe('badgeText (SRS-405.7)', () => {
  it('shows nothing at zero, the number up to 99, then 99+', () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(3)).toBe('3');
    expect(badgeText(99)).toBe('99');
    expect(badgeText(100)).toBe('99+');
  });
});

describe('Alerts page anchors (SRS-405.7)', () => {
  it('gives every alert, seen or not, its own anchor that the bell links to', () => {
    const html = renderToStaticMarkup(React.createElement(AlertCards, { alerts: describeAlerts([base, seen]), now: NOW, initialTarget: seen.alert_id }));
    expect(html).toContain(`id="${alertHref(1).split('#')[1]}"`);
    expect(html).toContain('id="alert-3"'); // the bell opens seen updates too
  });
});

describe('NotificationPanel (SRS-405.7)', () => {
  const panel = (rows: AlertRow[], failed = false) =>
    renderToStaticMarkup(
      React.createElement(NotificationPanel, {
        id: 'panel',
        summary: notificationSummary(describeAlerts(rows), NOW, 2),
        busy: false,
        failed,
        onOpen: () => {},
        onMarkAll: () => {},
        onSeeAll: () => {},
      }),
    );

  it('lists the newest alerts with Mark all as seen and a link to all of them', () => {
    const html = panel([base, startChange, upcoming]);
    expect(html).toContain('3 new');
    expect(html).toContain('Mark all as seen');
    expect(html).toContain('href="/alerts#alert-1"');
    expect(html).toContain('href="/alerts#alert-2"');
    expect(html).not.toContain('alert-5'); // past the limit of 2
    expect(html).toContain('See all 3 alerts');
  });

  it('says the resident is caught up when nothing is new', () => {
    const html = panel([seen]);
    expect(html).toContain('0 new');
    expect(html).toContain('all caught up');
    expect(html).not.toContain('Mark all as seen');
  });

  it('says so when marking as seen failed', () => {
    expect(panel([base], true)).toContain('Could not mark that as seen');
  });
});
