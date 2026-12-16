'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ChevronRight, FileText, ListFilter, MapPin, Sparkles } from 'lucide-react';
import LeafLoader from '../../components/art/LeafLoader';
import Alert from '../../components/ui/Alert';
import Badge from '../../components/ui/Badge';
import SignedOutNotice from '../../components/ui/SignedOutNotice';
import { meetingDateLabel } from '../../../lib/documentDates';
import { retrievedAgo } from '../../../lib/retrievalTime';
import { ALL_TOWNS_EMPTY_MESSAGE, EMPTY_LIST_MESSAGE, NO_RESULTS_MESSAGE, SETUP_LINK_HREF, SETUP_LINK_TEXT, SETUP_MESSAGE } from './documentsMessages';
import { documentCountText } from './documentCount';
import { documentsMatchingTitle } from './documentsMatchingTitle';
import { documentsOfType } from './documentsOfType';
import ScopeControl from './ScopeControl';
import TitleSearch from './TitleSearch';
import { useDocumentScope } from './useDocumentScope';
import { useDocuments, type DocumentListEntry } from './useDocuments';
import { useTitleSearch } from './useTitleSearch';

type DocumentType = DocumentListEntry['document_type'];

// The schema's document types, in the order the type filter lists them.
const DOCUMENT_TYPES: DocumentType[] = ['Agenda', 'Packet', 'Minutes', 'Other'];

// Icon tile tint per type, the same tokens as the type badges on the meeting details page.
const TILE_CLASS: Record<DocumentType, string> = {
  Agenda: 'bg-accent-wash text-accent-strong',
  Packet: 'bg-info-soft/10 text-info-soft',
  Minutes: 'bg-warning/10 text-warning',
  Other: 'bg-raised text-fg-muted',
};


// Summary status pill: Pending (SRS-206.2), Failed (SRS-210.3), Complete.
function StatusPill({ status }: { status: DocumentListEntry['summary_status'] }) {
  if (status === 'Pending') return <Badge tone="warning">Summary pending</Badge>;
  if (status === 'Failed') return <Badge tone="danger">Summary failed</Badge>;
  return (
    <Badge tone="success">
      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
      Summary ready
    </Badge>
  );
}

// Documents page (SRS-201.1). Lists the documents from the user's followed towns, or from
// every supported town with All towns (SRS-213.2), in one list in the API's order.
export default function DocumentsPage() {
  // SRS-213.1: which towns the list covers. The list loads again when it changes (SRS-213.2).
  const { scope, setScope } = useDocumentScope();
  const state = useDocuments(scope);
  // Empty means All documents.
  const [selectedType, setSelectedType] = useState('');
  // The title search (SRS-216.1, SRS-216.2, clearing it SRS-216.4).
  const titleSearch = useTitleSearch();

  // The loaded documents are exactly the current scope (the followed towns, or every
  // supported town with All towns, SRS-213.2), so the title search never lists a
  // document from outside it (SRS-216.2). The type filter applies together with it.
  const documents =
    state.status === 'loaded'
      ? documentsMatchingTitle(documentsOfType(state.documents, selectedType), titleSearch.submittedTerm)
      : [];

  // The type filter and title search show with a document list, never with the setup message (SRS-201.3).
  const showFilters = state.status === 'loaded' && !(scope === 'followed' && !state.followsTowns);

  return (
    <main className="min-w-0 flex-1 p-4 text-fg sm:p-8">
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.17em] text-accent">The public record</p>
      <h1 className="font-display text-4xl font-normal leading-tight tracking-tight sm:text-5xl">Documents</h1>
      <p className="mt-3 text-sm text-fg-muted">A little more context for the decisions happening around you.</p>

      {/* The same layout as the Meetings page: the dropdown first, the two scope buttons
          under it, then the count line. The filters show once there are documents to filter. */}
      {showFilters ? (
        <div className="mt-8 flex flex-wrap gap-3">
          <label className="w-full sm:w-64">
            <span className="sr-only">Document type</span>
            <select
              value={selectedType}
              onChange={(event) => setSelectedType(event.target.value)}
              className="min-h-11 w-full rounded-md border border-line bg-card px-3 text-fg"
            >
              <option value="">All documents</option>
              {DOCUMENT_TYPES.map((type) => (
                <option key={type} value={type}>{type}</option>
              ))}
            </select>
          </label>
          {/* SRS-216.1: the Search by title field, above the count and the list. */}
          <TitleSearch
            query={titleSearch.query}
            onQueryChange={titleSearch.type}
            onSubmit={titleSearch.submit}
            searchActive={titleSearch.submittedTerm !== ''}
            onClear={titleSearch.clear}
          />
        </div>
      ) : state.status === 'loading' ? (
        // Holds the filter row's place while a scope loads, so the scope buttons never move when one is chosen.
        <div className="mt-8 h-12" aria-hidden="true" />
      ) : null}

      {/* SRS-213.1: the scope control shows for every signed-in user, including one who
          follows zero towns, so it sits above the setup message and the list. */}
      {state.status !== 'signedOut' ? (
        <div className={showFilters || state.status === 'loading' ? 'mt-4' : 'mt-8'}>
          <ScopeControl scope={scope} onScopeChange={setScope} />
        </div>
      ) : null}

      {state.status === 'loading' ? (
        <LeafLoader className="mt-8" />
      ) : state.status === 'signedOut' ? (
        <SignedOutNotice className="mt-8" message="You must be logged in to view your documents." />
      ) : state.status === 'loadFailed' ? (
        <Alert tone="error" role="alert" className="mt-8">Your documents could not be loaded. Please try again.</Alert>
      ) : scope === 'followed' && !state.followsTowns ? (
        // No type filter, count or list entries with the setup message (SRS-201.3).
        // It belongs to the Towns I follow scope; All towns lists every town (SRS-213.2).
        <section
          aria-labelledby="documents-setup-message"
          className="mt-8 flex flex-col items-center gap-3 rounded-xl border border-line bg-card px-6 py-12 text-center"
        >
          <MapPin className="h-8 w-8 text-accent" strokeWidth={1.5} aria-hidden="true" />
          <p id="documents-setup-message" className="font-semibold text-fg">{SETUP_MESSAGE}</p>
          {/* SRS-201.4: a link to the town selection whenever the setup message shows. */}
          <Link href={SETUP_LINK_HREF} className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline">
            {SETUP_LINK_TEXT}
          </Link>
        </section>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-2 pt-2 text-sm text-fg-muted">
            {/* SRS-219.1 and SRS-219.2: "Showing M of N documents" while a title search is active. */}
            <p>{documentCountText(documents.length, state.documents.length, titleSearch.submittedTerm !== '')}</p>
            {/* GET /api/documents lists the documents by meeting date, newest first (SRS-209.1), and the page keeps that order.
                With All towns the order runs across every town, with no grouping or headings by town (SRS-213.3). */}
            <p className="flex items-center gap-2">
              <ListFilter className="h-4 w-4" aria-hidden="true" />
              Newest first
            </p>
          </div>

          {/* SRS-201.2: the followed towns have no documents at all, so the message replaces the list.
              A type filter that matches nothing is not this case: the scope still has documents.
              With All towns, the message names every town instead. */}
          {state.documents.length === 0 ? (
            <p className="mt-3 rounded-xl border border-line bg-card px-6 py-12 text-center font-semibold text-fg">
              {scope === 'all' ? ALL_TOWNS_EMPTY_MESSAGE : EMPTY_LIST_MESSAGE}
            </p>
          ) : null}

          {/* SRS-216.3: a submitted search found nothing in a scope that has documents. */}
          {state.documents.length > 0 && titleSearch.submittedTerm !== '' && documents.length === 0 ? (
            <p role="status" className="mt-3 rounded-xl border border-line bg-card px-6 py-12 text-center font-semibold text-fg">
              {NO_RESULTS_MESSAGE}
            </p>
          ) : null}

          <ul className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line bg-card empty:border-0">
            {documents.map((doc) => (
              <li
                key={doc.document_id}
                className="relative flex min-h-[124px] items-center gap-4 break-words p-4 transition-colors hover:bg-raised md:gap-5 md:px-7 md:py-6"
              >
                <div
                  className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-lg ${TILE_CLASS[doc.document_type] ?? TILE_CLASS.Other}`}
                  aria-hidden="true"
                >
                  <FileText className="h-6 w-6" strokeWidth={1.75} />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
                  <div className="min-w-0 sm:flex-1">
                    {/* The link covers the whole row, so the row opens the document (SRS-203.1). */}
                    <Link
                      href={`/documents/${doc.document_id}`}
                      className="text-base font-semibold leading-relaxed text-fg after:absolute after:inset-0 hover:text-accent focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent"
                    >
                      {doc.title}
                    </Link>
                    <p className="mt-1 text-sm text-fg-muted">
                      {/* SRS-202.4: the governing body, with no placeholder when the meeting has none.
                          SRS-202.2: MM/DD/YYYY in the town's time zone, so every viewer sees the same date. */}
                      {[doc.document_type, doc.body_name, doc.town_name, meetingDateLabel(doc.meeting_start_at, doc.meeting_time_zone)].filter(Boolean).join(' · ')}
                    </p>
                    {/* SRS-215.1: time since retrieval, in minutes, hours or days. */}
                    <p className="mt-0.5 text-xs text-fg-subtle">{retrievedAgo(doc.retrieved_at)}</p>
                  </div>
                  <StatusPill status={doc.summary_status} />
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-fg-muted" aria-hidden="true" />
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
