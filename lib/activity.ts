import type { SupabaseClient } from './residentAuth';

// SRS-105.1, KJ, Activity history display
// One account_activity record is kept for each sign-in, settings change, or permission
// change on a user account.

export const ACTIVITY_TYPES = ['Sign-in', 'Settings change', 'Permission change'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export type ActivityRecord = { activity_id: number; activity_type: ActivityType; occurred_at: string };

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
