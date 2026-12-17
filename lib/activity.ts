import type { SupabaseClient } from './residentAuth';

// SRS-105.1, KJ, Activity history display
// One account_activity record is kept for each sign-in, settings change, or permission
// change on a user account, and the account owner sees the most recent ones.

export const ACTIVITY_TYPES = ['Sign-in', 'Settings change', 'Permission change'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export type ActivityRecord = { activity_id: number; activity_type: ActivityType; occurred_at: string };

// How many records the activity history page shows.
export const HISTORY_LIMIT = 50;

export const HISTORY_LOAD_ERROR = 'Your activity history could not be loaded. Please try again.';

// SRS-105.4, KJ, Activity history privacy
// A signed-in resident can see only their own activity history.
export const HISTORY_PRIVACY_ERROR = 'You can only view your own activity history.';

// SRS-105.3, KJ, Activity timestamp
// The date and time of an activity record as MM/DD/YYYY h:mm AM/PM, for example
// 09/20/2026 8:15 AM, in the given time zone (the viewer's own when none is given).
export function formatActivityTime(occurredAt: string, timeZone?: string): string {
  const date = new Date(occurredAt);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    month: '2-digit',
    day: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone,
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('month')}/${part('day')}/${part('year')} ${part('hour')}:${part('minute')} ${part('dayPeriod').toUpperCase()}`;
}

// Records one activity for the account. A record that cannot be saved must never stop
// the sign-in or change it belongs to, so this only reports whether it was saved.
export async function recordActivity(supabase: SupabaseClient, userId: string, activityType: ActivityType): Promise<boolean> {
  try {
    const { error } = await supabase.from('account_activity').insert({ user_id: userId, activity_type: activityType });
    return !error;
  } catch {
    return false;
  }
}

// The account's most recent activity records, newest first; null when they could not be read.
export async function getActivityHistory(supabase: SupabaseClient, userId: string): Promise<ActivityRecord[] | null> {
  const { data, error } = await supabase
    .from('account_activity')
    .select('activity_id, activity_type, occurred_at')
    .eq('user_id', userId)
    .order('occurred_at', { ascending: false })
    .order('activity_id', { ascending: false })
    .limit(HISTORY_LIMIT);
  if (error) return null;
  return (data ?? []) as ActivityRecord[];
}
