// Tests for SRS-501.6, YA, Alert list display, and SRS-502.1, YA, Meeting
// details access (from an alert).
//
// SRS-501.6 acceptance: Given in-app alerts were created on Monday, Tuesday, and
// Wednesday, When the resident opens the dashboard, Then the alerts are listed in
// the order Wednesday, Tuesday, Monday.
// SRS-502.1 acceptance: Given an alert links to meeting 1192, When the user
// selects the alert, Then meeting 1192's details page opens.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeAlerts, type AlertRow } from '../../lib/alerts';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href, ...rest }, children),
}));

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};
import DashboardAlerts, { AlertItems, DASHBOARD_ALERT_LIMIT, newestFirst } from '../../app/(app)/dashboard/DashboardAlerts';

const row = (alert_id: number, created_at: string, meeting_id: number, title: string, extra: Partial<AlertRow> = {}): AlertRow => ({
  alert_id,
  created_at,
  update_type: 'Document published',
  previous_value: null,
  new_value: 'Agenda',
  material_type: 'Agenda',
  summary_status: null,
  source_account_id: null,
  source_file_id: null,
  detected_at: created_at,
  meeting_id,
  meeting_title: title,
  start_at: '2026-12-17T23:00:00Z',
  town: 'Salem',
  meeting_time_zone: 'America/New_York',
  read_at: null,
  ...extra,
});

// Monday Dec 14, Tuesday Dec 15, Wednesday Dec 16, 2026, given out of order.
const MONDAY = row(1, '2026-12-14T15:00:00Z', 1190, 'Monday meeting');
const TUESDAY = row(2, '2026-12-15T15:00:00Z', 1191, 'Tuesday meeting');
const WEDNESDAY = row(3, '2026-12-16T15:00:00Z', 1192, 'Wednesday meeting');

beforeEach(() => vi.stubGlobal('React', React));
afterEach(() => vi.unstubAllGlobals());

describe('SRS-501.6: Alert list display', () => {
  it('lists alerts created Monday, Tuesday and Wednesday as Wednesday, Tuesday, Monday', () => {
    const ordered = newestFirst([TUESDAY, MONDAY, WEDNESDAY]);
    expect(ordered.map((r) => r.alert_id)).toEqual([3, 2, 1]);

    const html = renderToStaticMarkup(React.createElement(AlertItems, { alerts: describeAlerts(ordered) }));
    const wed = html.indexOf('Wednesday meeting');
    const tue = html.indexOf('Tuesday meeting');
    const mon = html.indexOf('Monday meeting');
    expect(wed).toBeGreaterThan(-1);
    expect(wed).toBeLessThan(tue);
    expect(tue).toBeLessThan(mon);
  });

  it('breaks a tie in time by the newer alert', () => {
    const a = row(10, '2026-12-16T15:00:00Z', 1, 'A');
    const b = row(11, '2026-12-16T15:00:00Z', 2, 'B');
    expect(newestFirst([a, b]).map((r) => r.alert_id)).toEqual([11, 10]);
  });

  it('marks unseen alerts as new for screen readers', () => {
    const seen = row(4, '2026-12-16T15:00:00Z', 5, 'Seen meeting', { read_at: '2026-12-16T16:00:00Z' });
    const html = renderToStaticMarkup(React.createElement(AlertItems, { alerts: describeAlerts([WEDNESDAY, seen]) }));
    expect(html.match(/\(new\)/g)).toHaveLength(1);
  });

  it('shows on the dashboard, below the meetings, and keeps the list short', () => {
    const page = readFileSync('app/(app)/dashboard/page.tsx', 'utf8');
    expect(page).toContain('<DashboardAlerts />');
    expect(page.indexOf('<DashboardAlerts />')).toBeGreaterThan(page.indexOf('<DashboardMeetings />'));
    expect(DASHBOARD_ALERT_LIMIT).toBe(5);
    expect(renderToStaticMarkup(React.createElement(DashboardAlerts))).toContain('Recent alerts');
  });
});

describe('SRS-502.1: Meeting details access from an alert', () => {
  it("an alert for meeting 1192 opens meeting 1192's details page", () => {
    const html = renderToStaticMarkup(React.createElement(AlertItems, { alerts: describeAlerts([WEDNESDAY]) }));
    expect(html).toMatch(/<a[^>]*href="\/meetings\/1192"/);
  });
});
