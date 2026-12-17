import { describe, it, expect } from 'vitest';
import { weekAhead, initialFilters } from '../../lib/alertsWeek';
import { describeAlerts, type AlertRow } from '../../lib/alerts';

const now = new Date('2026-12-01T02:00:00Z');
const base: AlertRow = {
  alert_id: 1,
  meeting_id: 1,
  meeting_title: 'Board',
  town: 'Salem',
  meeting_time_zone: 'America/New_York',
  start_at: now.toISOString(),
  created_at: now.toISOString(),
  detected_at: now.toISOString(),
  update_type: 'Location changed',
  previous_value: 'A',
  new_value: 'B',
  material_type: null,
  summary_status: null,
  source_account_id: null,
  source_file_id: null,
};
describe('Week Ahead filters', () => {
  it('limits bulk actions to matching unread alerts including when seen rows are included', () => {
    const rows = describeAlerts([
      base,
      { ...base, alert_id: 2, read_at: 'seen' },
      { ...base, alert_id: 3, town: 'Other', meeting_id: 2 },
      { ...base, alert_id: 4, update_type: 'Agenda item added' },
      { ...base, alert_id: 5, meeting_id: 3, start_at: '2026-12-01T20:00:00Z' },
    ]);
    const page = weekAhead(rows, now, { town: 'Salem', day: 'today', kind: 'change', includeSeen: true });
    expect(page.ids).toEqual([1]);
    expect(page.cards[0].alerts.map((a) => a.id)).toEqual([2, 1]);
    expect(page.tiles.map((t) => t.count)).toEqual([3, 2, 1, 0, 0, 0]);
  });
  it('uses town-local days, keeps undated news and drops expired upcoming alerts', () => {
    const rows = describeAlerts([
      base,
      ...['2026-12-02', '2026-12-06', '2026-12-07', null].map((d, i) => ({
        ...base,
        alert_id: i + 2,
        meeting_id: i + 2,
        start_at: d && d + 'T16:00:00Z',
      })),
      { ...base, alert_id: 6, meeting_id: 6, update_type: null, start_at: '2026-11-29T20:00:00Z' },
    ]);
    expect(weekAhead(rows, now, initialFilters).tiles.map((t) => t.count)).toEqual([5, 1, 0, 2, 1, 1]);
  });
});
