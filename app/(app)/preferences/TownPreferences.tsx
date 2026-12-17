'use client';

import { MapPin } from 'lucide-react';
import { alertClasses } from '../../components/ui/Alert';
import { buttonClasses } from '../../components/ui/Button';
import { cardClasses } from '../../components/ui/Card';
import SignedOutNotice from '../../components/ui/SignedOutNotice';
import TownOption, { type TownChoice } from './TownOption';
import { usePreferenceForm } from './usePreferenceForm';

// SRS-108.3: towns shared by the member's organization are marked and cannot be deselected.
type Town = TownChoice;

const LOAD_ERROR = 'Your followed towns could not be loaded. Please try again.';
const SAVE_ERROR = 'Your followed towns could not be saved. Please try again.';

export default function TownPreferences({ onSaved }: { onSaved?: () => void } = {}) {
  const form = usePreferenceForm<Town[]>({
    url: '/api/followed-towns',
    read: (data) => (data.towns as Town[] | undefined) ?? [],
    loadError: LOAD_ERROR,
    saveError: SAVE_ERROR,
    onSaved,
  });
  const { signedOut, loading, loadError, saving, saved, saveError } = form;
  const towns = form.value ?? [];

  function toggleTown(townId: number) {
    form.edit((current) =>
      current.map((town) => (town.town_id === townId && !town.shared ? { ...town, followed: !town.followed } : town)),
    );
  }

  function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Shared towns stay shared; only the member's own choices are sent.
    form.save({ town_ids: towns.filter((town) => town.followed && !town.shared).map((town) => town.town_id) });
  }

  if (loading) {
    return <p className="text-fg-subtle">Loading…</p>;
  }

  if (signedOut) {
    return <SignedOutNotice className="md:col-span-2" message="You must be logged in to manage your preferences." />;
  }

  if (loadError) {
    return (
      <div className="space-y-4">
        <p role="alert" className={alertClasses('error')}>{loadError}</p>
        <button
          type="button"
          onClick={form.reload}
          className={buttonClasses({ variant: 'secondary' })}
        >
          Try again
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className={cardClasses('min-w-0')}>
      <fieldset disabled={saving} className="min-w-0">
        <legend className="mb-4 flex w-full items-center gap-3 text-lg font-semibold tracking-tight text-fg">
          Towns
          <MapPin aria-hidden="true" className="ml-auto h-5 w-5" />
        </legend>

        {towns.length === 0 ? (
          <p className="text-sm text-fg-muted">No towns are available yet.</p>
        ) : (
          <>
            <ul className="mb-7 flex flex-col gap-2">
              {towns.map((town) => (
                <li key={town.town_id}>
                  <TownOption town={town} onToggle={toggleTown} />
                </li>
              ))}
            </ul>
            <button
              type="submit"
              className={buttonClasses()}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </>
        )}
      </fieldset>

      {saved ? (
        <p role="status" className={alertClasses('success', 'mt-4')}>
          Town preferences saved.
        </p>
      ) : null}
      {saveError ? (
        <p role="alert" className={alertClasses('error', 'mt-4')}>{saveError}</p>
      ) : null}
    </form>
  );
}
