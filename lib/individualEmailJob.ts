import { submitResidentEmail } from './emailDelivery';
import { emailJobSetup, requestSpacing, startEmailScheduler } from './emailJob';
import { individualEmail, type PendingEmail } from './individualEmail';
import { sendThroughResend } from './resend';
import type { SupabaseClient } from './residentAuth';

// SRS-406.2. Recheck delivery choices and inbox proof just before submission.
// A skipped alert is finished too, so a later preference change cannot replay it.
export async function processIndividualEmails(db: SupabaseClient) {
  const setup = emailJobSetup('INDIVIDUAL_EMAIL_TEST_RECIPIENT');
  if (!setup) return;
  const { config, recipient } = setup;
  const { data, error } = await db.rpc('pending_individual_emails');
  if (error) throw new Error('Could not read pending individual emails.');

  const spacing = requestSpacing();
  for (const row of (data ?? []) as PendingEmail[]) {
    try {
      await spacing.wait();
      const message = individualEmail(row, config.origin);
      const outcome = await submitResidentEmail(db, row.user_id, { kind: row.email_type, alertId: row.alert_id },
        async (_, address, signal) => {
          spacing.sent();
          return sendThroughResend(config, address, message, signal);
        }, recipient);
      if (outcome === 'outside-test') continue;
      if (outcome === 'rate-limited') return;
      const cleared = await db.from('user_alerts').update({ pending_email_type: null }).eq('alert_id', row.alert_id);
      if (cleared.error) throw new Error('Could not clear pending alert.');
    } catch {
      // Keep a failed database operation pending. The submission claim protects
      // against a second send if the provider had already been contacted.
      console.error(`Individual email processing failed for alert ${row.alert_id}.`);
    }
  }
}

export function startIndividualEmailScheduler() {
  startEmailScheduler({
    name: 'Individual email delivery',
    enabledVar: 'INDIVIDUAL_EMAIL_ENABLED',
    timerKey: 'civicRadarIndividualEmailTimer',
    everyMs: 30_000,
    failure: 'Could not load individual emails.',
    run: processIndividualEmails,
  });
}
