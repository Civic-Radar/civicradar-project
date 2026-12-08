import { ArrowRight } from 'lucide-react';
import {
  NO_CHANGES,
  formatDetectedAt,
  formatUpdateValue,
  sortUpdates,
  updateTypeLabel,
  type MeetingUpdate,
} from '../../../../../lib/meetingHistory';

// SRS-503.2: the meeting's update records from earliest to latest detection
// time, each with its detection time, previous value and new value, down a
// timeline like the agenda's. SRS-503.4: the empty message when there are none.
export default function HistoryList({ updates, timeZone }: { updates: MeetingUpdate[]; timeZone: string }) {
  if (updates.length === 0) {
    return <p className="rounded-xl border border-line bg-card px-6 py-10 text-center text-sm text-fg-muted">{NO_CHANGES}</p>;
  }

  const sorted = sortUpdates(updates);
  return (
    <ol aria-label="Recorded updates" className="relative m-0 list-none rounded-xl border border-line bg-card p-5 pl-4 md:p-6">
      {sorted.map((update, index) => {
        const last = index === sorted.length - 1;
        return (
          <li key={update.update_id} className={`relative pl-9 ${last ? '' : 'pb-6'}`}>
            {/* The line between records. */}
            {last ? null : <span aria-hidden="true" className="absolute bottom-0 left-[9px] top-5 w-0.5 rounded bg-line-strong" />}
            <span aria-hidden="true" className="absolute left-0.5 top-1 h-4 w-4 rounded-full border-2 border-accent-strong bg-card" />
            <p className="text-sm font-semibold text-fg">{updateTypeLabel(update.update_type)}</p>
            <p className="mt-0.5 text-xs text-fg-muted">
              Detected <time dateTime={update.detected_at}>{formatDetectedAt(update.detected_at, timeZone)}</time>
            </p>
            <dl className="mt-2 flex flex-col gap-1.5 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
              <div className="flex min-w-0 flex-wrap gap-x-1.5">
                <dt className="text-fg-muted">Previous:</dt>
                <dd className="m-0 break-words text-fg">{formatUpdateValue(update.update_type, update.previous_value, timeZone)}</dd>
              </div>
              <ArrowRight className="hidden h-4 w-4 shrink-0 text-fg-subtle sm:block" aria-hidden="true" />
              <div className="flex min-w-0 flex-wrap gap-x-1.5">
                <dt className="text-fg-muted">New:</dt>
                <dd className="m-0 break-words font-medium text-fg">{formatUpdateValue(update.update_type, update.new_value, timeZone)}</dd>
              </div>
            </dl>
          </li>
        );
      })}
    </ol>
  );
}
