import { verifiedAddress } from './emailVerification';
import { allowedEmailTypes, type DeliveryRow, type DeliverySettings, type EmailTypeKey } from './emailPreferences';
import type { SupabaseClient } from './residentAuth';

const COLUMNS = 'upcoming_delivery, materials_delivery, records_delivery, digest_time_zone, delivery_state, paused_until';

export type PreferencesRow = DeliveryRow & DeliverySettings & { digest_time_zone: string };

// The resident's saved row, null when they have none yet, or undefined on a database error.
export async function getPreferencesRow(supabase: SupabaseClient, userId: string): Promise<PreferencesRow | null | undefined> {
  const { data, error } = await supabase.from('email_preferences').select(COLUMNS).eq('user_id', userId);
  if (error) return undefined;
  return ((data ?? []) as PreferencesRow[])[0] ?? null;
}

// Both delivery paths must re-read the resident's settings immediately before
// handing mail to the provider. The digest receives only the permitted types.
export async function submitResidentEmail(
  supabase: SupabaseClient,
  userId: string,
  kind: EmailTypeKey | 'digest',
  submit: (types: EmailTypeKey[], address: string) => Promise<void>,
): Promise<void> {
  const row = await getPreferencesRow(supabase, userId);
  if (row === undefined) throw new Error('Could not check email preferences.');
  const types = allowedEmailTypes(row, kind, new Date());
  if (!types.length) return;
  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (error || !data.user) throw new Error('Could not check the email address.');
  const address = verifiedAddress(data.user);
  if (address) await submit(types, address);
}
