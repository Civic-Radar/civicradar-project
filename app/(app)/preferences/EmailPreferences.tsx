'use client';

// SRS-406.1, EG, Email choice per type
// SRS-408.7, EG, Save digest time zone
// SRS-408.9, EG, Digest schedule display
// The resident picks Individual, Weekly digest, or Both for each of the three
// email types and saves them. lib/emailPreferences.ts holds the types, the
// choices, and the defaults; this component only loads, draws, and saves.

import VerificationRequest from '../../components/VerificationRequest';
import { Mail } from 'lucide-react';
import { alertClasses } from '../../components/ui/Alert';
import { buttonClasses } from '../../components/ui/Button';
import { cardClasses } from '../../components/ui/Card';
import { inputClasses } from '../../components/ui/TextField';
import {
  DEFAULT_TIME_ZONE,
  DELIVERY_CHOICES,
  DELIVERY_STATES,
  describeNextDigest,
  type DigestSchedule as Schedule,
  EMAIL_TYPES,
  TIME_ZONES,
  type DeliveryChoice,
  type DeliveryChoices,
  type EmailTypeKey,
} from '../../../lib/emailPreferences';
import OptionBox from './OptionBox';
import { usePreferenceForm } from './usePreferenceForm';

const LOAD_ERROR = 'Your email preferences could not be loaded. Please try again.';
const SAVE_ERROR = 'Your email preferences could not be saved. Please try again.';

// What each choice means, under its name.
const CHOICE_HINTS: Record<DeliveryChoice, string> = {
  Individual: 'An email for each update',
  'Weekly digest': 'In the Sunday summary',
  Both: 'Each update and the Sunday summary',
};

// What the card edits and saves, plus the saved schedule (SRS-408.9), which
// changes only when a save comes back, not while the resident types.
type EmailForm = {
  emailVerified: boolean;
  choices: DeliveryChoices;
  timeZone: string;
  schedule: Schedule;
  deliveryState: Schedule['deliveryState'];
  pauseLocal: string;
  deliveryEdited: boolean;
};

// datetime-local uses the device clock, independent of the digest time zone.
function localMinute(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

// What each delivery state means, next to its name.
const STATE_HINTS: Record<Schedule['deliveryState'], string> = {
  Active: 'Emails go out as chosen above',
  Paused: 'No emails until the pause ends',
  Off: 'No emails are sent',
};

/** SRS-408.9: the saved digest schedule. Kept free of hooks so tests can draw it. */
export function DigestScheduleSummary({ schedule, emailVerified = true }: { schedule: Schedule; emailVerified?: boolean }) {
  const next = describeNextDigest(schedule.timeZone, schedule.nextDigestAt);
  // SRS-407.6: Active sends nothing until the current address is verified.
  const hint = schedule.deliveryState === 'Active' && !emailVerified
    ? 'Emails start once your email is verified'
    : STATE_HINTS[schedule.deliveryState];
  return (
    <section aria-labelledby="digest-schedule-heading" className="mb-7 rounded-md border border-line bg-accent-wash/30 p-4">
      <h3 id="digest-schedule-heading" className="mb-3 text-sm font-semibold text-fg">
        Digest schedule
      </h3>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-fg-muted">Time zone</dt>
        <dd className="font-medium text-fg">{schedule.timeZone}</dd>
        <dt className="text-fg-muted">Next digest</dt>
        <dd className="font-medium text-fg">
          {next.when} <span className="font-normal text-fg-muted">({next.offset})</span>
        </dd>
        <dt className="text-fg-muted">Delivery</dt>
        <dd className="font-medium text-fg">
          {schedule.deliveryState} <span className="font-normal text-fg-muted">· {hint}</span>
        </dd>
      </dl>
    </section>
  );
}

/**
 * SRS-408.7: the digest time zone. A text box that suggests every named zone
 * as the resident types; the route checks the name when they save.
 */
export function TimeZoneField({ value, onChange }: { value: string; onChange: (timeZone: string) => void }) {
  return (
    <div className="mb-7 min-w-0">
      <label htmlFor="digest-time-zone" className="mb-1 block text-sm font-semibold text-fg">
        Digest time zone
      </label>
      <p id="digest-time-zone-hint" className="mb-2 text-xs text-fg-muted">
        Your weekly digest arrives Sunday at 6:00 PM in this time zone.
      </p>
      <input
        id="digest-time-zone"
        type="text"
        list="digest-time-zones"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby="digest-time-zone-hint"
        autoComplete="off"
        spellCheck={false}
        className={inputClasses('max-w-sm')}
      />
      <datalist id="digest-time-zones">
        {TIME_ZONES.map((zone) => (
          <option key={zone} value={zone} />
        ))}
      </datalist>
    </div>
  );
}

/** One radio group per email type. Kept free of hooks so tests can draw it. */
export function EmailChoiceFields({
  choices,
  onChange,
}: {
  choices: DeliveryChoices;
  onChange: (type: EmailTypeKey, choice: DeliveryChoice) => void;
}) {
  return (
    <div className="mb-7 flex flex-col gap-5">
      {EMAIL_TYPES.map((type) => (
        <fieldset key={type.key} className="min-w-0">
          <legend className="mb-2 text-sm font-semibold text-fg">{type.label}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {DELIVERY_CHOICES.map((choice) => (
              <OptionBox key={choice} align="start">
                <input
                  type="radio"
                  name={`email-${type.key}`}
                  value={choice}
                  checked={choices[type.key] === choice}
                  onChange={() => onChange(type.key, choice)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-accent-strong"
                />
                <span className="min-w-0">
                  <span className="block font-medium">{choice}</span>
                  <span className="block text-xs text-fg-muted">{CHOICE_HINTS[choice]}</span>
                </span>
              </OptionBox>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

export default function EmailPreferences() {
  const form = usePreferenceForm<EmailForm>({
    url: '/api/email-preferences',
    read: (data) => {
      if (!data.choices) return null;
      const timeZone = typeof data.timeZone === 'string' ? data.timeZone : DEFAULT_TIME_ZONE;
      const deliveryState = (DELIVERY_STATES as readonly unknown[]).includes(data.deliveryState)
        ? (data.deliveryState as Schedule['deliveryState'])
        : 'Active';
      const schedule =
        typeof data.nextDigestAt === 'string' ? { timeZone, nextDigestAt: data.nextDigestAt, deliveryState } : null;
      const pause = typeof data.pausedUntil === 'string' ? new Date(data.pausedUntil) : null;
      return schedule ? {
        emailVerified: data.emailVerified === true,
        choices: data.choices as DeliveryChoices, timeZone, schedule, deliveryState,
        pauseLocal: pause && Number.isFinite(pause.getTime()) ? localMinute(pause) : '',
        deliveryEdited: false,
      } : null;
    },
    loadError: LOAD_ERROR,
    saveError: SAVE_ERROR,
  });
  const { signedOut, loading, loadError, saving, saved, saveError } = form;
  const values = form.value;

  function choose(type: EmailTypeKey, choice: DeliveryChoice) {
    form.edit((current) => ({ ...current, choices: { ...current.choices, [type]: choice } }));
  }

  function setTimeZone(timeZone: string) {
    form.edit((current) => ({ ...current, timeZone }));
  }

  function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!values) return;
    const { deliveryState, deliveryEdited, pauseLocal } = values;
    const preferences = { ...values.choices, timeZone: values.timeZone };
    if (!deliveryEdited) return form.save(preferences);
    if (deliveryState !== 'Paused') return form.save({ ...preferences, deliveryState });

    const deadline = new Date(pauseLocal);
    if (!(deadline > new Date()) || localMinute(deadline) !== pauseLocal) {
      const input = event.currentTarget.elements.namedItem('pauseUntil') as HTMLInputElement;
      input.setCustomValidity('Choose a valid future date and time in your device time zone.');
      input.reportValidity();
      return;
    }
    form.save({ ...preferences, deliveryState, pausedUntil: deadline.toISOString() });
  }

  if (loading) return <p className="mt-6 text-fg-subtle">Loading…</p>;

  // The town and topic sections already say to sign in, so this one stays quiet.
  if (signedOut) return null;

  if (loadError || !values) {
    return (
      <div className="mt-6 space-y-4">
        <p role="alert" className={alertClasses('error')}>{loadError || LOAD_ERROR}</p>
        <button type="button" onClick={form.reload} className={buttonClasses({ variant: 'secondary' })}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className={cardClasses('mt-4 min-w-0 lg:mt-6')}>
      <fieldset disabled={saving} className="min-w-0">
        <legend className="mb-1 flex w-full items-center gap-3 text-lg font-semibold tracking-tight text-fg">
          Email
          <Mail aria-hidden="true" className="ml-auto h-5 w-5" />
        </legend>
        {!values.emailVerified && form.token && (
          <div className={alertClasses('info', 'mb-5')}>
            <p className="font-semibold">Confirm your email to get alerts and digests by email</p>
            <p className="mt-1">We’ll send you a link. Tap it and you’re done. Alerts inside Civic Radar keep working either way.</p>
            <VerificationRequest token={form.token} />
          </div>
        )}
        <p className="mb-5 text-sm text-fg-muted">Choose how each kind of update reaches your inbox.</p>

        <fieldset className="mb-7 min-w-0">
          <legend className="mb-2 text-sm font-semibold text-fg">Email delivery</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {DELIVERY_STATES.map((state) => (
              <OptionBox key={state}>
                <input
                  type="radio"
                  name="deliveryState"
                  value={state}
                  checked={values.deliveryState === state}
                  onChange={() => form.edit((current) => ({ ...current, deliveryState: state, deliveryEdited: true }))}
                  className="h-4 w-4 accent-accent-strong"
                />
                {state}
              </OptionBox>
            ))}
          </div>
          <p className="mt-2 text-xs text-fg-muted">
            In-app alerts stay on. Choose Active and save to resume with your saved choices.
          </p>
          {values.deliveryState === 'Paused' && (
            <label className="mt-3 block text-sm font-medium text-fg">
              Resume emails on ({Intl.DateTimeFormat().resolvedOptions().timeZone}, device time)
              <input
                type="datetime-local"
                name="pauseUntil"
                required
                className={inputClasses('mt-1 block max-w-sm')}
                value={values.pauseLocal}
                onChange={(event) => {
                  event.target.setCustomValidity('');
                  const pauseLocal = event.target.value;
                  form.edit((current) => ({ ...current, pauseLocal, deliveryEdited: true }));
                }}
              />
            </label>
          )}
        </fieldset>
        <EmailChoiceFields choices={values.choices} onChange={choose} />
        <TimeZoneField value={values.timeZone} onChange={setTimeZone} />
        <DigestScheduleSummary schedule={values.schedule} emailVerified={values.emailVerified} />

        <button type="submit" className={buttonClasses()}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </fieldset>

      {saved ? <p role="status" className={alertClasses('success', 'mt-4')}>Email preferences saved.</p> : null}
      {saveError ? <p role="alert" className={alertClasses('error', 'mt-4')}>{saveError}</p> : null}
    </form>
  );
}
