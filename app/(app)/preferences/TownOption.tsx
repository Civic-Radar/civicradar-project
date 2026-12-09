// SRS-108.3, KJ, Shared follows display
// One town in the town selection section. A town shared by the member's
// organization is checked, marked "Shared by your organization", and cannot be
// deselected.

import SharedFollowLabel from './SharedFollowLabel';

export type TownChoice = { town_id: number; name: string; followed: boolean; shared?: boolean };

export default function TownOption({ town, onToggle }: { town: TownChoice; onToggle: (townId: number) => void }) {
  const sharedId = town.shared ? `town-shared-${town.town_id}` : undefined;

  return (
    <label
      className={`flex min-h-12 items-center gap-3 rounded-md border border-line p-3 text-sm text-fg has-[:checked]:border-line-strong has-[:checked]:bg-accent-wash/50 ${
        town.shared ? 'cursor-default' : 'cursor-pointer'
      }`}
    >
      <input
        type="checkbox"
        checked={town.followed || Boolean(town.shared)}
        disabled={town.shared}
        onChange={() => onToggle(town.town_id)}
        aria-describedby={sharedId}
        className="h-4 w-4 shrink-0 accent-accent-strong"
      />
      <span className="min-w-0 break-words">
        <span className="block">{town.name}</span>
        {sharedId ? <SharedFollowLabel id={sharedId} /> : null}
      </span>
    </label>
  );
}
