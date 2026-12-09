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
