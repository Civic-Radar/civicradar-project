'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Search } from 'lucide-react';
import Alert from '../../../components/ui/Alert';
import Badge, { type BadgeTone } from '../../../components/ui/Badge';
import { inputClasses } from '../../../components/ui/TextField';
import type { DocumentListEntry } from '../../documents/useDocuments';
import { useDocuments } from '../../documents/useDocuments';
import { QUEUE_STATUSES, failureReasonText, summaryQueueEntries, type QueueStatus } from './queueFilter';
import { useFailureReasons, type FailureReasons } from '../../../admin/summaries/useFailureReasons';

const STATUS_TONE: Record<DocumentListEntry['summary_status'], BadgeTone> = {
  Complete: 'success',
  Pending: 'warning',
  Failed: 'danger',
};

// Every document from every supported town with its summary status, read from
// GET /api/documents?scope=all. The title search and status filter run in the
// browser and narrow the list as the administrator types or chooses. A Failed
// document also shows why its last attempt failed (SRS-217.5, SRS-217.6).
export default function SummaryQueue() {
  const state = useDocuments('all');
  const failure = useFailureReasons();
  const [term, setTerm] = useState('');
  const [status, setStatus] = useState<QueueStatus>('');

  return (
    <section aria-labelledby="summary-queue-heading" className="mt-6 rounded-xl border border-line bg-card p-5 md:p-8">
      <h2 id="summary-queue-heading" className="text-xl font-semibold tracking-tight md:text-2xl">Document summary queue</h2>

      {state.status === 'loading' ? (
        <p className="mt-6 text-fg-muted">Loading…</p>
      ) : state.status === 'signedOut' ? (
        <p className="mt-6 text-fg-muted">You must be logged in to view the summary queue.</p>
      ) : state.status === 'loadFailed' ? (
        <Alert tone="error" role="alert" className="mt-6">The summary queue could not be loaded. Please try again.</Alert>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap gap-4">
            <label className="min-w-0 flex-1 basis-64">
              <span className="sr-only">Search document titles</span>
              <span className="relative block">
                <Search aria-hidden="true" className="pointer-events-none absolute left-5 top-1/2 h-5 w-5 -translate-y-1/2 text-fg-muted" />
                <input
                  type="search"
                  value={term}
                  onChange={(event) => setTerm(event.target.value)}
                  placeholder="Search document titles"
                  autoComplete="off"
                  className={inputClasses('min-h-14 rounded-lg pl-14 text-base')}
                />
              </span>
            </label>
            <label className="w-full sm:w-48">
              <span className="sr-only">Summary status</span>
              <select
                value={status}
                onChange={(event) => setStatus(event.target.value as QueueStatus)}
                className="min-h-14 w-full cursor-pointer rounded-lg border border-line bg-card px-4 text-base text-fg"
              >
                <option value="">All statuses</option>
                {QUEUE_STATUSES.map((value) => (
                  <option key={value} value={value}>{value}</option>
                ))}
              </select>
            </label>
          </div>

          <QueueList
            documents={summaryQueueEntries(state.documents, term, status)}
            empty={state.documents.length === 0}
            reasons={failure.loaded ? failure.reasons : null}
          />
        </>
      )}
    </section>
  );
}

function QueueList({
  documents,
  empty,
  reasons,
}: {
  documents: DocumentListEntry[];
  empty: boolean;
  reasons: FailureReasons | null;
}) {
  if (documents.length === 0) {
    return (
      <p role="status" className="mt-6 py-10 text-center font-semibold text-fg">
        {empty ? 'No documents have been retrieved yet.' : 'No documents match your search.'}
      </p>
    );
  }
  return (
    <ul className="mt-4 divide-y divide-line">
      {documents.map((doc) => (
        <li key={doc.document_id} className="relative flex items-center gap-4 py-5">
          <div className="min-w-0 flex-1 break-words">
            {/* The link covers the row and opens the document's page. */}
            <Link
              href={`/documents/${doc.document_id}`}
              className="font-semibold leading-relaxed text-fg after:absolute after:inset-0 hover:text-accent focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-accent"
            >
              {doc.title}
            </Link>
            <p className="mt-1 text-sm text-fg-muted">
              {[doc.document_type, doc.town_name].filter(Boolean).join(' · ')}
            </p>
            {doc.summary_status === 'Failed' && failureReasonText(doc.document_id, reasons) ? (
              <p className="mt-1 text-sm font-medium text-danger-soft">{failureReasonText(doc.document_id, reasons)}</p>
            ) : null}
          </div>
          <Badge tone={STATUS_TONE[doc.summary_status]} className="px-3 py-1.5 text-sm">{doc.summary_status}</Badge>
        </li>
      ))}
    </ul>
  );
}
