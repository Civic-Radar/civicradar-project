// SRS-105.1, KJ, Activity history display
// SRS-105.2, KJ, Activity type label
// The account's activity records, newest first, one row per record, each labeled with
// its kind of activity.

import type { ActivityRecord } from '../../../lib/activity';
import ActivityLabel from './ActivityLabel';

export default function ActivityList({ activities }: { activities: ActivityRecord[] }) {
  if (activities.length === 0) {
    return <p className="text-sm text-fg-muted">No activity yet.</p>;
  }

  return (
    <ol className="flex flex-col gap-2" aria-label="Activity records">
      {activities.map((activity) => (
        <li
          key={activity.activity_id}
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line p-3 text-sm"
        >
          <ActivityLabel type={activity.activity_type} />
          <time dateTime={activity.occurred_at} className="text-fg-muted">
            {new Date(activity.occurred_at).toLocaleString()}
          </time>
        </li>
      ))}
    </ol>
  );
}
