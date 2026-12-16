'use client';

import { FileText, MapPin } from 'lucide-react';
import LeafLoader from '../../../components/art/LeafLoader';
import Alert from '../../../components/ui/Alert';
import { badgeClasses } from '../../../components/ui/Badge';
import SignedOutNotice from '../../../components/ui/SignedOutNotice';
import BackControl from './BackControl';
import DocumentSummary from './DocumentSummary';
import DownloadPdfButton from './DownloadPdfButton';
import PdfViewer from './PdfViewer';
import { useDocument } from './useDocument';
import { retrievedAtEastern } from '../../../../lib/retrievalTime';
import { documentTypeLabel } from '../../../../lib/extractions';

// Document detail page. Identification, the stored PDF shown in the page or the
// PDF load failure message, and the summary or the Failed message (SRS-203.1,
// SRS-203.2, SRS-204.2, SRS-210.2, SRS-218.1).
// The Back control (SRS-203.4) shows above every state of the page.
export default function DocumentDetailPage({ params }: { params: { id: string } }) {
  const state = useDocument(params.id);

  return (
    <main className="min-w-0 flex-1 p-4 text-fg sm:p-8">
      <div className="mx-auto max-w-[1000px]">
        <div className="mb-6">
          <BackControl />
        </div>
        {state.status === 'loading' ? (
          <LeafLoader />
        ) : state.status === 'signedOut' ? (
          <SignedOutNotice message="You must be logged in to view this document." />
        ) : state.status === 'notFound' ? (
          <>
            <h1 className="font-display text-3xl font-normal leading-tight tracking-tight sm:text-4xl">Document not found</h1>
            <p className="mt-3 text-fg-muted">No document exists at this address. Check the link and try again.</p>
          </>
        ) : state.status === 'loadFailed' ? (
          <Alert tone="error" role="alert">This document could not be loaded. Please try again.</Alert>
        ) : (
          // The children keep the order the SRS checks rely on (summary right after the title,
          // the PDF right after the summary). The PDF toolbar comes first in the markup;
          // CSS order shows it above the PDF.
          <div className="flex flex-col">

            {/* SRS-214.1: Download PDF on every document's page, enabled when there is a stored PDF.
                It stays first in the markup, so it keeps its place in the keyboard order. */}
            <div className="order-1 mt-6 flex flex-wrap items-center gap-3 rounded-t-xl border border-line bg-card px-5 py-4 text-sm sm:px-6">
              <FileText className="h-[18px] w-[18px] text-fg" aria-hidden="true" />
              <span className="text-base text-fg">Original document</span>
              <div className="w-full sm:ml-auto sm:w-auto">
                <DownloadPdfButton documentId={state.document.document_id} available={Boolean(state.document.pdf_url)} />
              </div>
            </div>

            {/* SRS-212.2: the town's name as text with a pin, so the tag never relies on color (SRS-NFR-10).
                SRS-215.2: the exact retrieval time, in Eastern time, just above the title. */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <p className={badgeClasses('success', 'px-3 py-1.5 text-sm')}>{documentTypeLabel(state.document.document_type)}</p>
              {state.document.town_name ? (
                <span className="inline-flex items-center gap-1.5 text-sm text-fg-muted">
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  {state.document.town_name}
                </span>
              ) : null}
              <p className="text-sm text-fg-muted">{retrievedAtEastern(state.document.retrieved_at)}</p>
            </div>
            <h1 className="mb-4 mt-6 break-words font-display text-3xl font-normal leading-tight tracking-tight sm:text-[2.75rem]">
              {state.document.title}
            </h1>

            {/* SRS-207.4: the label is the exact SRS wording; towns that use another source would need that platform's name. */}
            {typeof state.document.source_url === 'string' && /^https?:\/\//.test(state.document.source_url) ? (
              <p>
                <a href={state.document.source_url} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">Open on CivicClerk</a>
              </p>
            ) : null}

            <DocumentSummary
              text={state.document.summary_text}
              sourcePdfUrl={state.document.pdf_url}
              summaryStatus={state.document.summary_status}
            />

            {/* SRS-203.2 / SRS-205.1: the PDF stays inside the page, directly after the summary.
                SRS-218.1: the failure message takes its place when the stored PDF cannot be loaded,
                with an Open on CivicClerk link (SRS-218.2). */}
            <PdfViewer pdfUrl={state.document.pdf_url} sourceUrl={state.document.source_url} />
          </div>
        )}
      </div>
    </main>
  );
}
