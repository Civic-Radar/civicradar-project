import { setTimeout as delay } from 'node:timers/promises';
import { submitResidentEmail } from './emailDelivery';
import { individualEmail, providerResult, type PendingEmail } from './individualEmail';
import { emailConfig, sendEmail } from './resend';
import type { SupabaseClient } from './residentAuth';
import { getSupabaseClient } from './supabase';

// SRS-406.2. Recheck delivery choices and inbox proof just before submission.
// A skipped alert is finished too, so a later preference change cannot replay it.
export async function processIndividualEmails(db: SupabaseClient) {
  const development = process.env.NODE_ENV === 'development';
  const recipient = development ? process.env.INDIVIDUAL_EMAIL_TEST_RECIPIENT?.trim().toLowerCase() : undefined;
  if (development && !recipient) return;
  const config = emailConfig();
  if (!config) return;
  const { data, error } = await db.rpc('pending_individual_emails');
  if (error) throw new Error('Could not read pending individual emails.');

  let lastRequest = 0;
  for (const row of (data ?? []) as PendingEmail[]) {
    try {
      // Space provider calls out without holding a reservation during the wait.
      const wait = lastRequest + 550 - Date.now();
      if (wait > 0) await delay(wait);
      const message = individualEmail(row, config.origin);
      const outcome = await submitResidentEmail(db, row.user_id, { kind: row.email_type, alertId: row.alert_id },
        async (_, address, signal) => {
          lastRequest = Date.now();
          const response = await sendEmail(config, address, message, signal);
          const receipt = response.ok ? await response.json().catch(() => null) : null;
          return providerResult(response.status, receipt?.id, response.headers.get('Retry-After'), Date.now());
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

type WorkerGlobal = typeof globalThis & { civicRadarIndividualEmailTimer?: NodeJS.Timeout };

export function startIndividualEmailScheduler() {
  const scope = globalThis as WorkerGlobal;
  if (process.env.INDIVIDUAL_EMAIL_ENABLED !== 'true' || scope.civicRadarIndividualEmailTimer) return;
  const db = getSupabaseClient();
  if (!db || !process.env.SUPABASE_SERVICE_ROLE_KEY || !emailConfig()) {
    console.error('Individual email delivery requires Supabase service credentials, Resend and an app URL.');
    return;
  }
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await processIndividualEmails(db);
    } catch {
      console.error('Could not load individual emails.');
    } finally {
      busy = false;
    }
  };
  scope.civicRadarIndividualEmailTimer = setInterval(tick, 30_000);
  scope.civicRadarIndividualEmailTimer.unref?.();
}
