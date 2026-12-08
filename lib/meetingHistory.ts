// SRS-503.2, YA, Recorded updates display / SRS-503.4, YA, Empty history message.
// Helpers for a meeting's update history: the update records (SRS-404.6) in
// order, and how each one's time and values read on the page.
import { formatDashboardStart } from './dashboardMeetings';

// One row of meeting_updates, as GET /api/meetings/[id]/history returns it.
export type MeetingUpdate = {
  update_id: number;
  update_type: string;
  detected_at: string;
  previous_value: string | null;
  new_value: string | null;
};

// SRS-503.4: shown when the meeting has zero update records.
export const NO_CHANGES = 'No changes have been recorded for this meeting.';

// What each update type is called on the page (meeting_updates.update_type).
export const UPDATE_TYPE_LABELS: Record<string, string> = {
  'New meeting': 'Meeting added',
  'Start time changed': 'Start time changed',
  'Location changed': 'Location changed',
  'Online link changed': 'Online link changed',
  'Cancellation changed': 'Cancellation changed',
  'Agenda item added': 'Agenda item added',
  'Agenda item removed': 'Agenda item removed',
  'Document published': 'Document published',
  'Recording published': 'Recording published',
};

export function updateTypeLabel(type: string): string {
  return UPDATE_TYPE_LABELS[type] ?? type;
}

// SRS-503.2: earliest detection first. Records detected at the same moment keep
// the order they were stored in (update_id).
export function sortUpdates(updates: MeetingUpdate[]): MeetingUpdate[] {
  return [...updates].sort(
    (a, b) => new Date(a.detected_at).getTime() - new Date(b.detected_at).getTime() || a.update_id - b.update_id,
  );
}

// A detection time as "09/24/2026 7:00 PM ET" in the town's time zone, like the dashboard.
export function formatDetectedAt(iso: string, timeZone: string): string {
  return formatDashboardStart(iso, timeZone) ?? iso;
}

// A value as the page shows it. Start times are stored as timestamps, so they
// read like the detection time; a cancellation flag reads as words; a missing
// value (an addition has no previous value, a removal no new one) reads "None".
export function formatUpdateValue(type: string, value: string | null, timeZone: string): string {
  if (value === null || value.trim() === '') return 'None';
  if (type === 'Start time changed' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return formatDashboardStart(value, timeZone) ?? value;
  }
  if (type === 'Cancellation changed') {
    if (value === 'true') return 'Canceled';
    if (value === 'false') return 'Not canceled';
  }
  return value;
}
