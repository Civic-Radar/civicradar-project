'use client';

// SRS-406.1, EG, Email choice per type
// The resident picks Individual, Weekly digest, or Both for each of the three
// email types and saves them. lib/emailPreferences.ts holds the types, the
// choices, and the defaults; this component only loads, draws, and saves.

import { Mail } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { alertClasses } from '../../components/ui/Alert';
import { buttonClasses } from '../../components/ui/Button';
import { cardClasses } from '../../components/ui/Card';
import SignedOutNotice from '../../components/ui/SignedOutNotice';
import {
  DELIVERY_CHOICES,
  EMAIL_TYPES,
  type DeliveryChoice,
  type DeliveryChoices,
  type EmailTypeKey,
} from '../../../lib/emailPreferences';

const LOAD_ERROR = 'Your email preferences could not be loaded. Please try again.';
const SAVE_ERROR = 'Your email preferences could not be saved. Please try again.';

// What each choice means, under its name.
const CHOICE_HINTS: Record<DeliveryChoice, string> = {
  Individual: 'An email for each update',
  'Weekly digest': 'In the Sunday summary',
  Both: 'Each update and the Sunday summary',
};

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
              <label
                key={choice}
                className="flex min-h-12 cursor-pointer items-start gap-3 rounded-md border border-line p-3 text-sm text-fg has-[:checked]:border-line-strong has-[:checked]:bg-accent-wash/50"
              >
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
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

export default function EmailPreferences() {
  const [token, setToken] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [choices, setChoices] = useState<DeliveryChoices | null>(null);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  // Blocks a second save before the disabled button has re-rendered.
  const saveInFlight = useRef(false);

  useEffect(() => {
    const stored = localStorage.getItem('access_token');
    setToken(stored);
    if (!stored) { setSignedOut(true); setLoading(false); return; }
    loadChoices(stored);
  }, []);

  async function loadChoices(accessToken: string) {
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetch('/api/email-preferences', { headers: { Authorization: `Bearer ${accessToken}` } });
      const data = await res.json();
      if (res.status === 401) setSignedOut(true);
      else if (!res.ok || !data.choices) setLoadError(data.error || LOAD_ERROR);
      else setChoices(data.choices as DeliveryChoices);
    } catch {
      setLoadError(LOAD_ERROR);
    }
    setLoading(false);
  }

  function choose(type: EmailTypeKey, choice: DeliveryChoice) {
    setSaved(false);
    setSaveError('');
    setChoices((current) => (current ? { ...current, [type]: choice } : current));
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !choices || saveInFlight.current) return;
    saveInFlight.current = true;
    setSaving(true);
    setSaved(false);
    setSaveError('');
    try {
      const res = await fetch('/api/email-preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(choices),
      });
      const data = await res.json();
      if (res.status === 401) setSignedOut(true);
      else if (!res.ok || !data.choices) setSaveError(data.error || SAVE_ERROR);
      else { setChoices(data.choices as DeliveryChoices); setSaved(true); }
    } catch {
      setSaveError(SAVE_ERROR);
    }
    saveInFlight.current = false;
    setSaving(false);
  }

  if (loading) return <p className="mt-6 text-fg-subtle">Loading…</p>;

  // The town and topic sections already say to sign in, so this one stays quiet.
  if (signedOut) return null;

  if (loadError || !choices) {
    return (
      <div className="mt-6 space-y-4">
        <p role="alert" className={alertClasses('error')}>{loadError || LOAD_ERROR}</p>
        <button type="button" onClick={() => token && loadChoices(token)} className={buttonClasses({ variant: 'secondary' })}>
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

        <EmailChoiceFields choices={choices} onChange={choose} />

        <button type="submit" className={buttonClasses()}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </fieldset>

      {saved ? <p role="status" className={alertClasses('success', 'mt-4')}>Email preferences saved.</p> : null}
      {saveError ? <p role="alert" className={alertClasses('error', 'mt-4')}>{saveError}</p> : null}
    </form>
  );
}
