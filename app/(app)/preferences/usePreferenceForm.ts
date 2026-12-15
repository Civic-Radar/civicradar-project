'use client';

// The load-and-save state every Preferences card shares (Towns, Topics, Email):
// the saved sign-in token, loading, the current value, saving, and the saved and
// error messages. lib/preferenceForm.ts decides what each response means; each
// card keeps its own layout and wording.

import { useEffect, useRef, useState } from 'react';
import { readResponse } from '../../../lib/preferenceForm';

type Options<T> = {
  url: string; // GET loads the value, PUT saves it
  read: (data: Record<string, unknown>) => T | null; // the value in a response body, or null if it has none
  loadError: string;
  saveError: string;
  signOutOn401?: boolean; // a 401 means "signed out" instead of an error (default true)
  onSaved?: () => void;
};

export function usePreferenceForm<T>({ url, read, loadError, saveError, signOutOn401 = true, onSaved }: Options<T>) {
  const [token, setToken] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadErrorMessage, setLoadErrorMessage] = useState('');
  const [value, setValue] = useState<T | null>(null);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveErrorMessage, setSaveErrorMessage] = useState('');
  // Blocks a second save before the disabled button has re-rendered.
  const saveInFlight = useRef(false);

  useEffect(() => {
    const stored = localStorage.getItem('access_token');
    setToken(stored);
    if (!stored) { setSignedOut(true); setLoading(false); return; }
    load(stored);
    // Loads once, when the card first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load(accessToken: string) {
    setLoading(true);
    setLoadErrorMessage('');
    try {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
      const outcome = readResponse(res, await res.json(), read, loadError, signOutOn401);
      if (outcome.kind === 'signedOut') setSignedOut(true);
      else if (outcome.kind === 'error') setLoadErrorMessage(outcome.message);
      else setValue(outcome.value);
    } catch {
      setLoadErrorMessage(loadError);
    }
    setLoading(false);
  }

  /** Changes the value on screen; the saved and error messages no longer apply. */
  function edit(update: (current: T) => T) {
    setSaved(false);
    setSaveErrorMessage('');
    setValue((current) => (current === null ? current : update(current)));
  }

  async function save(body: unknown) {
    if (!token || saveInFlight.current) return;
    saveInFlight.current = true;
    setSaving(true);
    setSaved(false);
    setSaveErrorMessage('');
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const outcome = readResponse(res, await res.json(), read, saveError, signOutOn401);
      if (outcome.kind === 'signedOut') setSignedOut(true);
      else if (outcome.kind === 'error') setSaveErrorMessage(outcome.message);
      else { setValue(outcome.value); setSaved(true); onSaved?.(); }
    } catch {
      setSaveErrorMessage(saveError);
    }
    saveInFlight.current = false;
    setSaving(false);
  }

  return {
    token,
    signedOut,
    loading,
    loadError: loadErrorMessage,
    value,
    saving,
    saved,
    saveError: saveErrorMessage,
    reload: () => { if (token) load(token); },
    edit,
    save,
  };
}
