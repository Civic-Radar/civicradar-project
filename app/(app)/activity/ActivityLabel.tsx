// SRS-105.2, KJ, Activity type label
// The label that says what kind of activity a record is: Sign-in, Settings change, or
// Permission change, each in its own color so the kinds are easy to tell apart.

import Badge, { type BadgeTone } from '../../components/ui/Badge';
import type { ActivityType } from '../../../lib/activity';

const TONES: Record<ActivityType, BadgeTone> = {
  'Sign-in': 'info',
  'Settings change': 'success',
  'Permission change': 'warning',
};

export default function ActivityLabel({ type }: { type: ActivityType }) {
  return <Badge tone={TONES[type] ?? 'neutral'}>{type}</Badge>;
}
