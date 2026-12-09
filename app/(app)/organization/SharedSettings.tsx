'use client';

// SRS-103.4, KJ, Shared settings restriction
// SRS-108.1, KJ, Shared follows setup
// The organization's shared settings: the towns and topics it shares with all of its
// members. Every member sees them and can try to save; the server denies a member
// without the settings permission, and the list is reloaded so it shows what is
// really saved (unchanged after a denied request).

import { useCallback, useEffect, useState } from 'react';
import { alertClasses } from '../../components/ui/Alert';
import { buttonClasses } from '../../components/ui/Button';
import { cardClasses } from '../../components/ui/Card';

type Choice = { id: number; name: string; shared: boolean };

const LOAD_ERROR = 'The shared towns and topics could not be loaded. Please try again.';
const SAVE_ERROR = 'The shared towns and topics could not be saved. Please try again.';

function ChoiceList({ label, choices, disabled, onToggle }: {
  label: string;
  choices: Choice[];
  disabled: boolean;
  onToggle: (id: number) => void;
}) {
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-2 text-sm font-semibold text-fg">{label}</legend>
      {choices.length === 0 ? (
        <p className="text-sm text-fg-muted">None available.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {choices.map((choice) => (
            <li key={choice.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-line p-3 text-sm text-fg has-[:checked]:border-line-strong has-[:checked]:bg-accent-wash/50">
                <input
                  type="checkbox"
                  checked={choice.shared}
                  onChange={() => onToggle(choice.id)}
                  className="h-4 w-4 shrink-0 accent-accent-strong"
                />
                <span className="min-w-0 break-words">{choice.name}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

export default function SharedSettings({ token }: { token: string }) {
  const [loading, setLoading] = useState(true);
  const [towns, setTowns] = useState<Choice[]>([]);
  const [topics, setTopics] = useState<Choice[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/organization/shared-follows', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || LOAD_ERROR); return; }
      setTowns(data.towns ?? []);
      setTopics(data.topics ?? []);
    } catch {
      setError(LOAD_ERROR);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { load(); }, [load]);

  function toggle(list: 'towns' | 'topics', id: number) {
    setSuccess('');
    const flip = (current: Choice[]) => current.map((choice) => (choice.id === id ? { ...choice, shared: !choice.shared } : choice));
    if (list === 'towns') setTowns(flip);
    else setTopics(flip);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const res = await fetch('/api/organization/shared-follows', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          town_ids: towns.filter((town) => town.shared).map((town) => town.id),
          topic_ids: topics.filter((topic) => topic.shared).map((topic) => topic.id),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setSuccess('Shared towns and topics saved.');
      else setError(data.error || SAVE_ERROR);
    } catch {
      setError(SAVE_ERROR);
    } finally {
      await load();
      setSaving(false);
    }
  }

  return (
    <section className={cardClasses('mt-4 min-w-0')} aria-labelledby="shared-settings-heading">
      <h2 id="shared-settings-heading" className="mb-2 text-lg font-semibold tracking-tight text-fg">
        Shared towns and topics
      </h2>
      <p className="mb-4 text-sm text-fg-muted">
        The towns and topics your organization shares with all of its members. Only an organization administrator can change them.
      </p>

      {loading ? (
        <p className="text-fg-subtle">Loading…</p>
      ) : (
        <form onSubmit={save} className="flex flex-col gap-5">
          <ChoiceList label="Towns" choices={towns} disabled={saving} onToggle={(id) => toggle('towns', id)} />
          <ChoiceList label="Topics" choices={topics} disabled={saving} onToggle={(id) => toggle('topics', id)} />
          <div>
            <button type="submit" disabled={saving} className={buttonClasses()}>
              {saving ? 'Saving…' : 'Save shared settings'}
            </button>
          </div>
        </form>
      )}

      {error ? <p role="alert" className={alertClasses('error', 'mt-4')}>{error}</p> : null}
      {success ? <p role="status" className={alertClasses('success', 'mt-4')}>{success}</p> : null}
    </section>
  );
}
