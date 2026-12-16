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

// SRS-106.2: a suspended account gets no email of any kind, individual or digest.
// Undefined when the status could not be read.
async function isSuspendedAccount(supabase: SupabaseClient, userId: string): Promise<boolean | undefined> {
  const { data, error } = await supabase.from('user_accounts').select('account_status').eq('user_id', userId);
  if (error) return undefined;
  return ((data ?? []) as { account_status?: string }[])[0]?.account_status === 'Suspended';
}

type EmailTarget = { kind: EmailTypeKey; alertId: number } | { kind: 'digest'; digestId: number };
type ProviderResponse = 'Accepted' | 'Rejected' | { retryAfter: string } | undefined;
type Submit = (types: EmailTypeKey[], address: string, signal: AbortSignal) => Promise<ProviderResponse>;

// Only an explicit response counts. A timeout cannot tell us whether the
// provider received the request, so it must never open up an automatic retry.
function submissionResult(response: ProviderResponse, now: Date) {
  if (response && typeof response === 'object') {
    return { status: 'Rejected', responded_at: now.toISOString(), retry_after: response.retryAfter };
  }
  if (response === 'Accepted' || response === 'Rejected') {
    return { status: response, responded_at: now.toISOString() };
  }
  return { status: 'Unresolved', responded_at: null };
}

async function contactProvider(submit: Submit, types: EmailTypeKey[], address: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const expired = new Promise<undefined>(resolve => {
      controller.signal.addEventListener('abort', () => resolve(undefined), { once: true });
    });
    return await Promise.race([submit(types, address, controller.signal), expired]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

// Both delivery paths must re-read the resident's account status and settings
// immediately before handing mail to the provider. The digest receives only the
// permitted types.
export async function submitResidentEmail(
  supabase: SupabaseClient,
  userId: string,
  target: EmailTarget,
  submit: Submit,
  testRecipient?: string,
): Promise<'rate-limited' | 'outside-test' | void> {
  const suspended = await isSuspendedAccount(supabase, userId);
  if (suspended === undefined) throw new Error('Could not check the account status.');
  if (suspended) return;
  const row = await getPreferencesRow(supabase, userId);
  if (row === undefined) throw new Error('Could not check email preferences.');
  const types = allowedEmailTypes(row, target.kind, new Date());
  if (!types.length && !testRecipient) return;
  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (error || !data.user) throw new Error('Could not check the email address.');
  const address = verifiedAddress(data.user);
  // A local test must leave every other alert untouched, even after a preference change.
  if (testRecipient && address?.toLowerCase() !== testRecipient) return 'outside-test';
  if (!address || !types.length) return;

  const claim = await supabase.rpc('claim_email_submission', {
    p_user_id: userId,
    p_alert_id: target.kind === 'digest' ? null : target.alertId,
    p_digest_id: target.kind === 'digest' ? target.digestId : null,
  });
  if (claim.error) throw new Error('Could not reserve email submission.');
  if (claim.data == null) return;

  const response = await contactProvider(submit, types, address);
  const saved = await supabase.from('email_submissions')
    .update(submissionResult(response, new Date()))
    .eq('submission_id', claim.data).eq('status', 'Submitted')
    .select('submission_id').single();
  if (saved.error) throw new Error('Could not record email submission result.');
  if (response && typeof response === 'object') return 'rate-limited';
}
