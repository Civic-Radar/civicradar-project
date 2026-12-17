// SRS-406.2, SRS-408.1. What the individual email job and the weekly digest
// job share: how they start, who they may send to, and how far apart their
// calls to the email service are.

import { setTimeout as delay } from 'node:timers/promises';
import { emailConfig } from './resend';
import type { SupabaseClient } from './residentAuth';
import { getSupabaseClient } from './supabase';

type EmailJob = {
  name: string; // starts the "requires ..." message, e.g. 'Weekly digest delivery'
  enabledVar: string; // the switch, e.g. 'WEEKLY_DIGEST_ENABLED'
  timerKey: string; // where the timer is kept on globalThis
  everyMs: number;
  failure: string; // logged when a run throws
  run: (db: SupabaseClient) => Promise<void>;
};

// Runs a job on a timer in the Node server (started from instrumentation.ts):
// only when its switch is "true" and Supabase service credentials, Resend and an
// app URL are set, once per server (the timer lives on globalThis, which
// survives hot reloads), and never twice at the same time.
export function startEmailScheduler(job: EmailJob) {
  const scope = globalThis as typeof globalThis & Record<string, NodeJS.Timeout | undefined>;
  if (process.env[job.enabledVar] !== 'true' || scope[job.timerKey]) return;
  const db = getSupabaseClient();
  if (!db || !process.env.SUPABASE_SERVICE_ROLE_KEY || !emailConfig()) {
    console.error(`${job.name} requires Supabase service credentials, Resend and an app URL.`);
    return;
  }
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await job.run(db);
    } catch {
      console.error(job.failure);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, job.everyMs);
  timer.unref?.();
  scope[job.timerKey] = timer;
}

// Whether a job may send, and to whom. In development it sends only to its test
// recipient (testRecipientVar), and not at all without one, so a dev server
// never emails real residents. Elsewhere recipient is undefined: everyone.
// Null when the job should not run.
export function emailJobSetup(testRecipientVar: string) {
  const development = process.env.NODE_ENV === 'development';
  const recipient = development ? process.env[testRecipientVar]?.trim().toLowerCase() : undefined;
  if (development && !recipient) return null;
  const config = emailConfig();
  return config ? { config, recipient } : null;
}

// Keeps a job's calls to the email service at least gapMs apart. wait() goes
// before claiming a submission, so no claim is held during the wait; sent()
// goes right before the call.
export function requestSpacing(gapMs = 550) {
  let last = 0;
  return {
    wait: async () => {
      const wait = last + gapMs - Date.now();
      if (wait > 0) await delay(wait);
    },
    sent: () => {
      last = Date.now();
    },
  };
}
