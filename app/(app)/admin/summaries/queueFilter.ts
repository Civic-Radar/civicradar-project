import { documentsMatchingTitle } from '../../documents/documentsMatchingTitle';
import type { DocumentListEntry } from '../../documents/useDocuments';
import type { FailureReasons } from '../../../admin/summaries/useFailureReasons';
import { REASON_NOT_RECORDED } from '../../../../lib/summaries/failureReasons';

export type QueueStatus = '' | DocumentListEntry['summary_status'];

// The statuses the queue's filter lists, after All statuses ('').
export const QUEUE_STATUSES: DocumentListEntry['summary_status'][] = ['Complete', 'Pending', 'Failed'];

// The documents in the summary queue: those whose title contains the search term
// (ignoring case, the Documents page's rule) and, unless the filter is All
// statuses, whose summary status is the chosen one. The given order is kept.
export function summaryQueueEntries(documents: DocumentListEntry[], term: string, status: QueueStatus): DocumentListEntry[] {
  const byStatus = status === '' ? documents : documents.filter((doc) => doc.summary_status === status);
  return documentsMatchingTitle(byStatus, term);
}

// The text shown for a Failed document: its last attempt's reason, or
// "Reason not recorded" when there is none. null when reasons are not loaded.
export function failureReasonText(documentId: number, reasons: FailureReasons | null): string | null {
  if (!reasons) return null;
  return reasons[String(documentId)] ?? REASON_NOT_RECORDED;
}
