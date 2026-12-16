// SRS-408.1, EG, Weekly digest delivery
// Each minute: find the residents whose Sunday 6:00 PM has come, build one
// combined digest for each (every followed town in one email), and hand it to
// the email service. The rules are pure functions in weeklyDigestDelivery.ts,
// weeklyDigest.ts and digestEmail.ts; this file only reads, sends and records.

import { setTimeout as delay } from 'node:timers/promises';
import { digestEmail } from './digestEmail';
import { submitResidentEmail } from './emailDelivery';
import { nextDigestAt } from './emailPreferences';
import { providerResult } from './individualEmail';
import { readAllRows } from './pagedRead';
import { emailConfig, sendEmail } from './resend';
import type { SupabaseClient } from './residentAuth';
import { getSupabaseClient } from './supabase';
import { buildDigest, type DigestMeetingRow } from './weeklyDigest';
import {
  digestChoices,
  digestResidents,
  digestUpdateFromRow,
  dueDigests,
  RECENT_DIGESTS_MS,
  type DigestRecord,
  type DigestUpdateSqlRow,
  type DueDigest,
} from './weeklyDigestDelivery';

async function readOrThrow<T>(what: string, read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const { data, error } = await readAllRows<T>(read);
  if (error) throw new Error(`Could not read ${what}.`);
  return data;
}

// The week's row, or null when another worker created it first.
async function createDigest(db: SupabaseClient, digest: DueDigest): Promise<number | null> {
  const { data, error } = await db
    .from('weekly_digests')
    .upsert(
      { user_id: digest.userId, period_start: digest.periodStart.toISOString(), scheduled_for: digest.scheduledFor.toISOString() },
      { onConflict: 'user_id,scheduled_for', ignoreDuplicates: true },
    )
    .select('digest_id');
  if (error) throw new Error('Could not create the weekly digest.');
  return ((data ?? []) as { digest_id: number }[])[0]?.digest_id ?? null;
}

export async function processWeeklyDigests(db: SupabaseClient, now: Date = new Date()) {
  const development = process.env.NODE_ENV === 'development';
  const recipient = development ? process.env.WEEKLY_DIGEST_TEST_RECIPIENT?.trim().toLowerCase() : undefined;
  if (development && !recipient) return;
  const config = emailConfig();
  if (!config) return;

  // The email service asked every sender to wait (SRS-406.2); try after that.
  const waiting = await db.from('email_submissions').select('submission_id').gt('retry_after', now.toISOString()).limit(1);
  if (waiting.error) throw new Error('Could not check the email service wait.');
  if ((waiting.data ?? []).length) return;

  const accounts = await readOrThrow<{ user_id: string; email: string }>('accounts', (from, to) =>
    db.from('user_accounts').select('user_id, email').order('user_id').range(from, to));
  const preferences = await readOrThrow<{ user_id: string; digest_time_zone: string | null }>('email preferences', (from, to) =>
    db.from('email_preferences').select('user_id, digest_time_zone').order('user_id').range(from, to));
  const records = await readOrThrow<DigestRecord>('weekly digests', (from, to) =>
    db.from('weekly_digests').select('digest_id, user_id, scheduled_for, handled_at')
      .gt('scheduled_for', new Date(now.getTime() - RECENT_DIGESTS_MS).toISOString()).order('digest_id').range(from, to));

  let lastRequest = 0;
  for (const digest of dueDigests(digestResidents(accounts, preferences, recipient), records, now)) {
    try {
      const digestId = digest.digestId ?? (await createDigest(db, digest));
      if (digestId === null) continue;
      const nextDigest = nextDigestAt(digest.timeZone, digest.scheduledFor);
      const period = { p_user_id: digest.userId, p_from: digest.periodStart.toISOString(), p_to: digest.scheduledFor.toISOString() };
      const [updates, meetings, unchecked] = await Promise.all([
        readOrThrow<DigestUpdateSqlRow>('digest updates', (from, to) => db.rpc('digest_updates', period).range(from, to)),
        readOrThrow<DigestMeetingRow>('digest meetings', (from, to) => db.rpc('digest_meetings', {
          p_user_id: digest.userId, p_from: digest.scheduledFor.toISOString(), p_to: nextDigest.toISOString(),
        }).range(from, to)),
        // SRS-408.6: when this can't be read the digest waits, so it is never
        // sent without the label it may need.
        readOrThrow<{ town: string }>('digest check status', (from, to) =>
          db.rpc('digest_unsuccessful_check_towns', period).range(from, to)),
      ]);

      // Space provider calls out, as the individual email job does.
      const wait = lastRequest + 550 - Date.now();
      if (wait > 0) await delay(wait);
      const outcome = await submitResidentEmail(db, digest.userId, { kind: 'digest', digestId }, async (types, address, signal) => {
        lastRequest = Date.now();
        const contents = buildDigest({
          choices: digestChoices(types),
          timeZone: digest.timeZone,
          periodStart: digest.periodStart,
          scheduledFor: digest.scheduledFor,
          updates: updates.map((row) => digestUpdateFromRow(row, config.origin)),
          meetings,
          uncheckedTowns: unchecked.map((row) => row.town),
          origin: config.origin,
        });
        const message = digestEmail(contents, { scheduledFor: digest.scheduledFor, timeZone: digest.timeZone, origin: config.origin });
        const response = await sendEmail(config, address, message, signal);
        const receipt = response.ok ? await response.json().catch(() => null) : null;
        return providerResult(response.status, receipt?.id, response.headers.get('Retry-After'), Date.now());
      }, recipient);
      if (outcome === 'rate-limited') return; // still open; the wait check above holds the next try
      if (outcome === 'outside-test') continue;
      // Sent, skipped by the resident's settings or address, or rejected: this week is done.
      const handled = await db.from('weekly_digests').update({ handled_at: new Date().toISOString() }).eq('digest_id', digestId);
      if (handled.error) throw new Error('Could not record the weekly digest.');
    } catch {
      // Left open for the next minute. The submission claim keeps a digest the
      // email service already has from being sent twice.
      console.error(`Weekly digest processing failed for a resident's ${digest.scheduledFor.toISOString()} digest.`);
    }
  }
}

type WorkerGlobal = typeof globalThis & { civicRadarWeeklyDigestTimer?: NodeJS.Timeout };

export function startWeeklyDigestScheduler() {
  const scope = globalThis as WorkerGlobal;
  if (process.env.WEEKLY_DIGEST_ENABLED !== 'true' || scope.civicRadarWeeklyDigestTimer) return;
  const db = getSupabaseClient();
  if (!db || !process.env.SUPABASE_SERVICE_ROLE_KEY || !emailConfig()) {
    console.error('Weekly digest delivery requires Supabase service credentials, Resend and an app URL.');
    return;
  }
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await processWeeklyDigests(db);
    } catch {
      console.error('Could not load weekly digests.');
    } finally {
      busy = false;
    }
  };
  scope.civicRadarWeeklyDigestTimer = setInterval(tick, 60_000);
  scope.civicRadarWeeklyDigestTimer.unref?.();
}
