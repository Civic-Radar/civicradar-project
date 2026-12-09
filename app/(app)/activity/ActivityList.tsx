// SRS-105.1, KJ, Activity history display
// SRS-105.2, KJ, Activity type label
// SRS-105.3, KJ, Activity timestamp
// The account's activity records, newest first, one row per record, each labeled with
// its kind of activity and showing the date and time it happened.

import { formatActivityTime, type ActivityRecord } from '../../../lib/activity';
import ActivityLabel from './ActivityLabel';

// timeZone is only given by the tests; on the page each viewer sees their own local time.
export default function ActivityList({ activities, timeZone }: { activities: ActivityRecord[]; timeZone?: string }) {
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
            {formatActivityTime(activity.occurred_at, timeZone)}
          </time>
        </li>
      ))}
    </ol>
  );
}
