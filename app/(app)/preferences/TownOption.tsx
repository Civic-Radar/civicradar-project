// SRS-108.3, KJ, Shared follows display
// One town in the town selection section. A town shared by the member's
// organization is checked, marked "Shared by your organization", and cannot be
// deselected.

import OptionBox from './OptionBox';
import SharedFollowLabel from './SharedFollowLabel';

export type TownChoice = { town_id: number; name: string; followed: boolean; shared?: boolean };

export default function TownOption({ town, onToggle }: { town: TownChoice; onToggle: (townId: number) => void }) {
  const sharedId = town.shared ? `town-shared-${town.town_id}` : undefined;

  return (
    <OptionBox locked={town.shared}>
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
    </OptionBox>
  );
}
