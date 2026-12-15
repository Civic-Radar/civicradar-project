'use client';

// SRS-406.1, EG, Email choice per type
// SRS-408.7, EG, Save digest time zone
// The resident picks Individual, Weekly digest, or Both for each of the three
// email types and saves them. lib/emailPreferences.ts holds the types, the
// choices, and the defaults; this component only loads, draws, and saves.

import { Mail } from 'lucide-react';
import { alertClasses } from '../../components/ui/Alert';
import { buttonClasses } from '../../components/ui/Button';
import { cardClasses } from '../../components/ui/Card';
import { inputClasses } from '../../components/ui/TextField';
import {
  DEFAULT_TIME_ZONE,
  DELIVERY_CHOICES,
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

// What the card edits and saves.
type EmailForm = { choices: DeliveryChoices; timeZone: string };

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
    read: (data) =>
      data.choices
        ? { choices: data.choices as DeliveryChoices, timeZone: typeof data.timeZone === 'string' ? data.timeZone : DEFAULT_TIME_ZONE }
        : null,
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
    if (values) form.save({ ...values.choices, timeZone: values.timeZone });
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
        <p className="mb-5 text-sm text-fg-muted">Choose how each kind of update reaches your inbox.</p>

        <EmailChoiceFields choices={values.choices} onChange={choose} />
        <TimeZoneField value={values.timeZone} onChange={setTimeZone} />

        <button type="submit" className={buttonClasses()}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </fieldset>

      {saved ? <p role="status" className={alertClasses('success', 'mt-4')}>Email preferences saved.</p> : null}
      {saveError ? <p role="alert" className={alertClasses('error', 'mt-4')}>{saveError}</p> : null}
    </form>
  );
}
