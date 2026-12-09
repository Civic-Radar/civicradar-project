// SRS-108.3, KJ, Shared follows display
// Marks a town or topic shared by the member's organization. The member cannot
// deselect it; only an organization administrator can change what is shared.

import Badge from '../../components/ui/Badge';

export const SHARED_FOLLOW_LABEL = 'Shared by your organization';

export default function SharedFollowLabel({ id }: { id: string }) {
  return (
    <Badge id={id} tone="info" className="mt-1">
      {SHARED_FOLLOW_LABEL}
    </Badge>
  );
}
