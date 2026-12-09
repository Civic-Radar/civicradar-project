'use client';

// Extraction page — SRS-301.1 to SRS-301.4 (AO).
//   301.1  user selects a document -> it is marked as selected
//   301.2  the selected document's title is displayed
//   301.3  the request control is disabled while nothing is selected
//   301.4  confirming creates one extraction request linked to the user
// Also shows SRS-301.6 (non-PDF message) and SRS-306.3 (no duplicate in-flight request).
// SRS-301.7: once the daily extraction limit is reached, the message is shown and
// the request control stays disabled.
// SRS-301.8: only documents from followed towns whose meeting has taken place
// are listed; with no followed town, the page points to Preferences.
// Each request links to its own page, which shows its status (SRS-306.1).
// SRS-306.2: a Queued or Processing request shows a spinning progress indicator.
//
// Documents are grouped by meeting, newest meeting first, with a search box.
// Only the most recent meetings are shown until the user asks for more.

import { BookOpen, ClipboardList, File, FileText, Files, Search } from 'lucide-react';
import ExtractionStatusBadge from '../../components/ExtractionStatusBadge';
import Link from 'next/link';
import ContactsTabs from '../../components/ContactsTabs';
import { useEffect, useState } from 'react';
import { alertClasses } from '../../components/ui/Alert';
import { badgeClasses } from '../../components/ui/Badge';
import { buttonClasses } from '../../components/ui/Button';
import { cardClasses } from '../../components/ui/Card';
import { DAILY_LIMIT_MESSAGE, documentTypeLabel, formatDateTime, formatFileSize, formatMeetingDate, readableDocumentName, versionLabels, withoutDates } from '../../../lib/extractions';
import type { ExtractableDocument, Extraction } from '../../../lib/extractions';
import { loadExtractionPage } from '../../../lib/extractionPageData';
import {
  INVALID_RANGE_MESSAGE, NO_DATE_RANGE, QUICK_RANGES, filterByMeetingDate, isRangeSet, isRangeValid, lastDays, noMeetingsMessage,
  type DateRange,
} from '../../../lib/meetingDateFilter';

const MEETINGS_PER_PAGE = 8;

// Fix: each document type gets its own badge colour and icon, so agendas,
// packets, and minutes are easy to tell apart in the list.
const TYPE_LOOK: Record<string, { tone: 'info' | 'warning' | 'success' | 'neutral'; icon: typeof FileText }> = {
  Agenda: { tone: 'info', icon: FileText },
  Packet: { tone: 'warning', icon: Files },
  Minutes: { tone: 'success', icon: ClipboardList },
  Other: { tone: 'neutral', icon: File },
};

type MeetingGroup = { key: string; title: string; townName: string | null; startAt: string | null; documents: ExtractableDocument[] };

// Groups the (already sorted) documents by meeting, keeping their order.
function groupByMeeting(documents: ExtractableDocument[]): MeetingGroup[] {
  const groups = new Map<string, MeetingGroup>();
  for (const doc of documents) {
    const key = doc.meeting ? String(doc.meeting.meeting_id) : 'none';
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        title: doc.meeting?.title.trim() || 'Other documents',
        townName: doc.town_name ?? null,
        startAt: doc.meeting?.start_at ?? null,
        documents: [],
      };
      groups.set(key, group);
    }
    group.documents.push(doc);
  }
  return [...groups.values()];
}

export default function ExtractPage() {
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [documents, setDocuments] = useState<ExtractableDocument[]>([]);
  // SRS-301.8: false when the user follows no town, so there is nothing to list.
  const [followsAnyTown, setFollowsAnyTown] = useState(true);
  // The followed towns, and the town tab chosen ('all' shows every followed town).
  const [towns, setTowns] = useState<{ town_id: number; name: string }[]>([]);
  const [townTab, setTownTab] = useState<number | 'all'>('all');
  const [extractions, setExtractions] = useState<Extraction[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  // SRS-301.10: only meetings within this date range ('' = no limit).
  const [dateRange, setDateRange] = useState<DateRange>(NO_DATE_RANGE);
  const [meetingsShown, setMeetingsShown] = useState(MEETINGS_PER_PAGE);

  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // SRS-301.7: today's limit is reached. Loaded with the page (bug #527), and set
  // when the server refuses a request.
  const [limitReached, setLimitReached] = useState(false);
  const [error, setError] = useState('');
  // The page's first load failed, so the empty list isn't "no documents yet".
  const [loadFailed, setLoadFailed] = useState(false);
  const [success, setSuccess] = useState('');

  useEffect(() => {
    const stored = localStorage.getItem('access_token');
    setToken(stored);
    if (!stored) { setLoading(false); return; }
    loadAll(stored);
  }, []);

  async function loadAll(accessToken: string) {
    setLoading(true);
    // Always resolves, so a failed request shows a message instead of leaving the page on "Loading…".
    const data = await loadExtractionPage(accessToken);
    setLoading(false);

    if (data.status === 'signedOut') {
      localStorage.removeItem('access_token');
      setToken(null);
      return;
    }
    if (data.status === 'error') { setError(data.message); setLoadFailed(true); return; }
    setLoadFailed(false);

    setDocuments(data.documents);
    setFollowsAnyTown(data.followsAnyTown);
    setTowns(data.towns);
    setExtractions(data.extractions);
    // SRS-301.7 (bug #527): the limit holds after a reload.
    setLimitReached(data.limitReached);
  }

  async function refreshExtractions() {
    if (!token) return;
    const res = await fetch('/api/extractions', { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return;
    const data = await res.json();
    setExtractions(data.extractions);
    // SRS-301.7 (bug #527): the request just made may have been the day's last.
    setLimitReached(data.limitReached === true);
  }

  const selected = documents.find((d) => d.document_id === selectedId) ?? null;

  // Search matches the document title or its meeting's title, ignoring case.
  // While searching, every matching meeting is shown.
  const search = query.trim().toLowerCase();
  const inTown = townTab === 'all' ? documents : documents.filter((d) => d.town_id === townTab);
  // SRS-301.10: only meetings within the selected dates.
  const inDates = filterByMeetingDate(inTown, dateRange);
  const matching = search
    ? inDates.filter(
        (d) => d.title.toLowerCase().includes(search) || (d.meeting?.title.toLowerCase().includes(search) ?? false),
      )
    : inDates;
  const groups = groupByMeeting(matching);
  // Fix: which documents are the latest (amended) version and which are earlier ones.
  const versions = versionLabels(documents);
  // While searching or filtering by date, every matching meeting is shown.
  const filtering = search !== '' || isRangeSet(dateRange);
  const shownGroups = filtering ? groups : groups.slice(0, meetingsShown);
  const rangeValid = isRangeValid(dateRange);

  function changeDateRange(range: DateRange) {
    setDateRange(range);
    setMeetingsShown(MEETINGS_PER_PAGE);
  }
  const hiddenMeetings = groups.length - shownGroups.length;

  // SRS-306.3: the selected document already has a Queued/Processing request.
  const selectedInFlight = selected
    ? extractions.some(
        (e) => e.document_id === selected.document_id && (e.status === 'Queued' || e.status === 'Processing'),
      )
    : false;

  // SRS-301.3: disabled while nothing is selected.
  const requestDisabled = !selected || selectedInFlight || submitting || limitReached;

  function selectDocument(id: number) {
    setSelectedId(id);
    setConfirming(false);
    setError('');
    setSuccess('');
  }

  async function confirmExtraction() {
    if (!token || !selected) return;
    setSubmitting(true);
    setError('');
    setSuccess('');

    const res = await fetch('/api/extractions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ document_id: selected.document_id }),
    });
    const data = await res.json();

    setSubmitting(false);
    setConfirming(false);

    if (!res.ok) {
      if (res.status === 429) setLimitReached(true);
      setError(data.error || 'The extraction request could not be created.');
      return;
    }

    setSuccess(`Extraction requested for "${data.extraction.source_document_title}".`);

    // SRS-302.1: start reading the document right away. The run takes a few
    // seconds, so don't wait for it; the list refreshes when it finishes.
    fetch(`/api/extractions/${data.extraction.extraction_id}/run`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(() => refreshExtractions())
      .catch(() => {});

    await refreshExtractions();
  }

  if (loading) {
    return (
      <main className="min-w-0 flex-1 p-4 text-fg sm:p-8">
        <p className="text-fg-subtle">Loading…</p>
      </main>
    );
  }

  if (!token) {
    return (
      <main className="min-w-0 flex-1 p-4 text-fg sm:p-8">
        <section className="space-y-4">
          <p className="text-fg-muted">You must be logged in to request an extraction.</p>
          <Link href="/login" className={buttonClasses({ variant: 'primary' })}>
            Go to login
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main className="min-w-0 flex-1 p-4 text-fg sm:p-8">
      <div className="mx-auto w-full max-w-[900px] space-y-6">
        <header>
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.17em] text-accent">Officials &amp; Contacts</p>
          <h1 className="font-display text-3xl font-normal leading-tight tracking-tight sm:text-4xl">Request contact extraction</h1>
          <p className="mt-3 text-sm leading-relaxed text-fg-muted">
            Pick a government document and Civic Radar will pull out the officials and their contact information.
          </p>
        </header>

        <ContactsTabs />

        {error ? (
          <p role="alert" className={alertClasses('error')}>{error}</p>
        ) : null}
        {success ? (
          <p role="status" className={alertClasses('success')}>{success}</p>
        ) : null}

        {/* Step 1 — choose a document (SRS-301.1) */}
        <section className={cardClasses('sm:p-7')}>
          <h2 className="text-lg font-semibold">1. Choose a document</h2>

          {documents.length === 0 ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center gap-4 px-6 py-16 text-center text-fg-muted">
              <BookOpen aria-hidden="true" className="h-[30px] w-[30px] text-accent" />
              <p className="max-w-[450px] text-sm leading-relaxed">
                {loadFailed ? (
                  'The documents could not be loaded. Reload the page to try again.'
                ) : followsAnyTown ? (
                  'No documents yet for meetings that have already taken place in the towns you follow.'
                ) : (
                  <>
                    You don&apos;t follow any towns yet. Choose towns on the{' '}
                    <Link href="/preferences" className="text-accent hover:underline">Preferences</Link> page to see their documents here.
                  </>
                )}
              </p>
            </div>
          ) : (
            <>
              {/* One tab per followed town, when there is more than one */}
              {towns.length > 1 ? (
                <div role="tablist" aria-label="Towns" className="mt-4 flex flex-wrap gap-2">
                  {[{ town_id: 'all' as const, name: 'All towns' }, ...towns].map((town) => {
                    const active = townTab === town.town_id;
                    return (
                      <button
                        key={town.town_id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => { setTownTab(town.town_id); setMeetingsShown(MEETINGS_PER_PAGE); }}
                        className={`inline-flex min-h-9 items-center rounded-md border px-3 py-1.5 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                          active ? 'border-accent bg-accent-wash text-fg' : 'border-line bg-card text-fg-muted hover:border-line-strong hover:bg-raised'
                        }`}
                      >
                        {town.name}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              <label htmlFor="document-search" className="sr-only">Search documents</label>
              <div className="mt-4 flex items-center gap-2 rounded-md border border-line bg-card pl-4 transition focus-within:border-accent focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
                <Search aria-hidden="true" className="h-[17px] w-[17px] shrink-0 text-fg-subtle" />
                <input
                  id="document-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by meeting or document title"
                  className="min-h-12 w-full min-w-0 border-0 bg-transparent py-3 pr-3 text-sm text-fg outline-none placeholder:text-fg-subtle"
                />
              </div>

              {/* SRS-301.10: meeting date filter */}
              <fieldset className="mt-3 flex flex-wrap items-end gap-x-3 gap-y-2">
                <legend className="sr-only">Meeting date</legend>
                <label className="flex flex-col gap-1 text-xs font-semibold text-fg-muted">
                  From
                  <input
                    type="date"
                    data-testid="meeting-date-from"
                    value={dateRange.from}
                    max={dateRange.to || undefined}
                    onChange={(e) => changeDateRange({ ...dateRange, from: e.target.value })}
                    className="min-h-9 rounded-md border border-line bg-card px-2 text-sm font-normal text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-fg-muted">
                  To
                  <input
                    type="date"
                    data-testid="meeting-date-to"
                    value={dateRange.to}
                    min={dateRange.from || undefined}
                    onChange={(e) => changeDateRange({ ...dateRange, to: e.target.value })}
                    className="min-h-9 rounded-md border border-line bg-card px-2 text-sm font-normal text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  {QUICK_RANGES.map((quick) => (
                    <button
                      key={quick.key}
                      type="button"
                      onClick={() => changeDateRange(lastDays(quick.days, new Date()))}
                      className="inline-flex min-h-9 items-center rounded-md border border-line bg-card px-3 py-1.5 text-xs font-semibold text-fg-muted transition hover:border-line-strong hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {quick.label}
                    </button>
                  ))}
                  {isRangeSet(dateRange) ? (
                    <button
                      type="button"
                      onClick={() => changeDateRange(NO_DATE_RANGE)}
                      className="inline-flex min-h-9 items-center rounded-md border border-line bg-card px-3 py-1.5 text-xs font-semibold text-fg-muted transition hover:border-line-strong hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      All dates
                    </button>
                  ) : null}
                </div>
              </fieldset>
              {!rangeValid ? (
                <p role="alert" className="mt-2 text-xs font-semibold text-danger">{INVALID_RANGE_MESSAGE}</p>
              ) : null}

              <p className="mt-4 text-xs leading-relaxed text-fg-muted">
                {matching.length} {matching.length === 1 ? 'document' : 'documents'} from {groups.length}{' '}
                {groups.length === 1 ? 'meeting' : 'meetings'}, newest first
              </p>

              {matching.length === 0 ? (
                <div className="flex min-h-[260px] flex-col items-center justify-center gap-4 px-6 py-16 text-center text-fg-muted">
                  <BookOpen aria-hidden="true" className="h-[30px] w-[30px] text-accent" />
                  <p className="max-w-[450px] text-sm font-semibold leading-relaxed">
                    {search ? <>No documents match &ldquo;{query.trim()}&rdquo;.</> : rangeValid ? noMeetingsMessage(dateRange) : INVALID_RANGE_MESSAGE}
                  </p>
                </div>
              ) : (
                <div className="mt-4 space-y-5" role="radiogroup" aria-label="Documents">
                  {shownGroups.map((group) => (
                    <section key={group.key} aria-label={group.title}>
                      <h3 className="text-sm font-semibold text-fg">
                        {group.townName ? <span className="text-accent">{group.townName} · </span> : null}
                        {group.startAt ? withoutDates(group.title) : group.title}
                        {group.startAt ? <span className="font-normal text-fg-muted"> · {formatMeetingDate(group.startAt)}</span> : null}
                      </h3>
                      <ul className="mt-2 space-y-1.5">
                        {group.documents.map((doc) => {
                          const isSelected = doc.document_id === selectedId;
                          const isPdf = doc.mime_type === 'application/pdf';
                          return (
                            <li key={doc.document_id}>
                              <button
                                type="button"
                                role="radio"
                                aria-checked={isSelected}
                                onClick={() => selectDocument(doc.document_id)}
                                className={`group flex w-full items-center gap-3 rounded-md border px-3 py-2.5 text-left transition duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                                  isSelected
                                    ? 'border-accent bg-accent-wash'
                                    : 'border-line bg-card hover:border-line-strong hover:bg-raised hover:shadow-sm'
                                }`}
                              >
                                <span aria-hidden="true" className="grid h-4 w-4 shrink-0 place-items-center rounded-full border border-line-strong bg-card">
                                  <span className={`h-2 w-2 rounded-full ${isSelected ? 'bg-accent' : 'bg-transparent'}`} />
                                </span>
                                {/* Compact row: title on the left, version, type and format on the right */}
                                <span
                                  className={`min-w-0 flex-1 truncate text-sm transition-transform duration-200 group-hover:translate-x-1 ${versions.get(doc.document_id) === 'earlier' ? 'text-fg-subtle' : 'text-fg-muted'}`}
                                  title={doc.title}
                                >
                                  {withoutDates(doc.title)}
                                </span>
                                {versions.get(doc.document_id) === 'latest' ? (
                                  <span className={badgeClasses('success', 'shrink-0')}>Latest</span>
                                ) : versions.get(doc.document_id) === 'earlier' ? (
                                  <span className={badgeClasses('neutral', 'shrink-0')}>Earlier version</span>
                                ) : null}
                                {isSelected ? (
                                  <span className={badgeClasses('success', 'shrink-0')}>Selected</span>
                                ) : null}
                                {/* The document type as a coloured badge with its own icon, same width on every row */}
                                {(() => {
                                  const look = TYPE_LOOK[doc.document_type] ?? TYPE_LOOK.Other;
                                  const Icon = look.icon;
                                  return (
                                    <span className={badgeClasses(look.tone, 'inline-flex w-[7.5rem] shrink-0 items-center justify-center gap-1')}>
                                      <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                                      {documentTypeLabel(doc.document_type)}
                                    </span>
                                  );
                                })()}
                                <span className="w-[5.5rem] shrink-0 whitespace-nowrap text-right text-xs text-fg-muted">
                                  {doc.file_size_bytes ? `${formatFileSize(doc.file_size_bytes)} · ` : ''}{isPdf ? 'PDF' : 'Not a PDF'}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ))}
                </div>
              )}

              {hiddenMeetings > 0 ? (
                <button
                  type="button"
                  onClick={() => setMeetingsShown((n) => n + MEETINGS_PER_PAGE)}
                  className={buttonClasses({ variant: 'secondary', className: 'mt-5' })}
                >
                  Show older meetings ({hiddenMeetings} more)
                </button>
              ) : null}
            </>
          )}
        </section>

        {/* Step 2 — confirm (SRS-301.2, 301.3, 301.4) */}
        <section className={cardClasses('sm:p-7')}>
          <h2 className="text-lg font-semibold">2. Confirm extraction</h2>

          <p className="mt-4 text-xs font-semibold uppercase tracking-[0.1em] text-fg-muted">Selected document:</p>
          <p className="mt-3 break-words text-sm font-medium" data-testid="selected-title">
            {selected ? readableDocumentName(selected) : <span className="font-normal text-fg-subtle">None selected</span>}
          </p>

          {selectedInFlight ? (
            <p className="mt-3 text-sm text-warning">An extraction for this document is already in progress.</p>
          ) : null}
          {/* SRS-301.7: also next to the button, which may be far below the message at the top. */}
          {limitReached ? (
            <p className="mt-3 text-sm text-danger">{DAILY_LIMIT_MESSAGE}</p>
          ) : null}

          {confirming && selected ? (
            <div className="mt-5 rounded-md border border-line bg-raised p-5">
              <p className="break-words text-sm leading-relaxed text-fg-muted">Extract officials and contact information from <strong className="font-semibold text-fg">{readableDocumentName(selected)}</strong>?</p>
              <div className="mt-5 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={confirmExtraction}
                  disabled={submitting}
                  className={buttonClasses()}
                >
                  {submitting ? 'Requesting…' : 'Confirm extraction'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  disabled={submitting}
                  className={buttonClasses({ variant: 'secondary', className: 'disabled:hover:border-line disabled:hover:bg-card' })}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              disabled={requestDisabled}
              className={buttonClasses({ fullWidth: true, className: 'mt-5' })}
            >
              Request extraction
            </button>
          )}
        </section>

        {/* The user's requests — shows the one just created */}
        <section className={cardClasses('sm:p-7')}>
          <h2 className="text-lg font-semibold">My extraction requests</h2>
          {extractions.length === 0 ? (
            <p className="mt-4 text-xs leading-relaxed text-fg-muted">
              {/* Bug #528: after a failed load the list is unknown, not empty. */}
              {loadFailed ? 'Your extraction requests could not be loaded. Reload the page to try again.' : 'You haven’t requested any extractions yet.'}
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-line">
              {extractions.map((e) => (
                <li key={e.extraction_id}>
                  {/* SRS-306.1: open the request to see its current status */}
                  <Link
                    href={`/extractions/${e.extraction_id}`}
                    className="-mx-3 flex flex-wrap items-center justify-between gap-3 rounded-md px-3 py-4 transition hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-medium">{e.source_document_title}</p>
                      <p className="mt-2 text-xs leading-relaxed text-fg-muted">
                        Request #{e.extraction_id} · Requested {formatDateTime(e.requested_at)}
                      </p>
                    </div>
                    {/* SRS-306.2: a progress indicator while the request is still running */}
                    <ExtractionStatusBadge status={e.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="text-sm text-fg-muted">
          Back to <Link href="/dashboard" className="text-accent hover:underline">dashboard</Link>
        </p>
      </div>
    </main>
  );
}
