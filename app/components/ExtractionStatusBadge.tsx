// SRS-306.1 / SRS-306.2, AO: an extraction's status, with a progress indicator.
// "The system shall display a progress indicator while an extraction's status is
//  Queued or Processing."
//
// While the extraction is Queued or Processing, the badge shows a spinning icon
// next to the status, so the user can see it is still working. A Completed or
// Failed extraction shows the status alone. The spin stops for users who ask
// for reduced motion; the icon and the status text stay.
import { Loader2 } from 'lucide-react';
import { STATUS_STYLES, isInProgress, type ExtractionStatus } from '../../lib/extractions';

export default function ExtractionStatusBadge({ status, testId }: { status: ExtractionStatus; testId?: string }) {
  const working = isInProgress(status);
  return (
    <span
      data-testid={testId}
      className={`inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-1 text-xs font-medium leading-tight ${STATUS_STYLES[status] ?? ''}`}
    >
      {working ? (
        <Loader2
          data-testid="progress-indicator"
          role="img"
          aria-label="In progress"
          className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin"
        />
      ) : null}
      {status}
    </span>
  );
}
