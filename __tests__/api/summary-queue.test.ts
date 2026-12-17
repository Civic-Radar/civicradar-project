import { describe, expect, it } from 'vitest';
import { summaryQueueEntries } from '../../app/(app)/admin/summaries/queueFilter';
import type { DocumentListEntry } from '../../app/(app)/documents/useDocuments';

function entry(document_id: number, title: string, summary_status: DocumentListEntry['summary_status']): DocumentListEntry {
  return {
    document_id, title, summary_status, town_id: 1, meeting_id: 1, retrieved_at: '2026-12-01T12:00:00Z',
    document_type: 'Agenda', town_name: 'Salem', meeting_start_at: null, meeting_time_zone: null, body_name: null,
  };
}

const DOCUMENTS = [
  entry(1, 'City Council Agenda', 'Complete'),
  entry(2, 'Planning Board Minutes', 'Pending'),
  entry(3, 'City Council Packet', 'Failed'),
  entry(4, 'School Committee Agenda', 'Pending'),
];

const ids = (docs: DocumentListEntry[]) => docs.map((doc) => doc.document_id);

describe('Summarization progress: document summary queue filter', () => {
  it('keeps every document, in order, with no term and All statuses', () => {
    expect(ids(summaryQueueEntries(DOCUMENTS, '', ''))).toEqual([1, 2, 3, 4]);
  });

  it('keeps only the chosen status', () => {
    expect(ids(summaryQueueEntries(DOCUMENTS, '', 'Pending'))).toEqual([2, 4]);
    expect(ids(summaryQueueEntries(DOCUMENTS, '', 'Failed'))).toEqual([3]);
  });

  it('matches titles ignoring case and surrounding spaces', () => {
    expect(ids(summaryQueueEntries(DOCUMENTS, '  city COUNCIL ', ''))).toEqual([1, 3]);
  });

  it('applies the term and the status together', () => {
    expect(ids(summaryQueueEntries(DOCUMENTS, 'agenda', 'Pending'))).toEqual([4]);
    expect(ids(summaryQueueEntries(DOCUMENTS, 'minutes', 'Complete'))).toEqual([]);
  });
});
