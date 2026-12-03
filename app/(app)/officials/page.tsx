'use client';

// Officials page — SRS-311.1, AO, View officials list.
// "The system shall display the officials found by the signed-in user's saved
//  extractions who have an email address or telephone number, each listed once
//  with the documents they were found in."
//
// Each official appears once, with name, title, role, email, and phone, each next
// to its field name. A detail no extraction found shows "Not found" (as in
// SRS-308.1). Each entry links to every document it was found in.
//
// SRS-309.1, AO, Contact search: a search box lists only the officials whose
// name, title, or role contains the search text, ignoring letter case. The list
// changes when the search is submitted (the Search button or Enter).
//
// SRS-309.2, AO, Contact search no results: a submitted search that matches
// nobody shows "No contacts match your search."
//
// SRS-309.5, AO, Clear contact search: clearing the search field lists all of
// the user's officials again.
//
// SRS-309.3, AO, Search result source: while a search is shown, each result
// lists the title of every document the official was found in.
//
// SRS-309.4, AO, Open search result: in the results, the contact's name opens
// the most recent extraction that found them, and each source title opens the
// extraction for that document.

import Link from 'next/link';
import { BookUser, ChevronRight, FileText, Search } from 'lucide-react';
import ContactsTabs from '../../components/ContactsTabs';
import LeafLoader from '../../components/art/LeafLoader';
import { useCallback, useEffect, useRef, useState } from 'react';
import DocumentPanel from '../../components/DocumentPanel';
import { alertClasses } from '../../components/ui/Alert';
import { cardClasses } from '../../components/ui/Card';
import SignedOutNotice from '../../components/ui/SignedOutNotice';
import { NOT_FOUND_LABEL, OFFICIAL_FIELDS } from '../../../lib/extractions';
import { buttonClasses } from '../../components/ui/Button';
import { NO_CONTACTS_MATCH_MESSAGE, contactExtractionHref, extractionHref, groupByTown, searchContacts, type MyOfficial, type OfficialSource } from '../../../lib/officialsList';
import { matchRanges, searchTerms } from '../../../lib/search';

// SRS-309.1: the searched words in a name, title, or role, marked the same way
// as on the Search page (SRS-507.1).
function Highlighted({ text, terms }: { text: string; terms: string[] }) {
  const ranges = matchRanges(text, terms);
  if (ranges.length === 0) return <>{text}</>;
  const pieces: React.ReactNode[] = [];
  let at = 0;
  ranges.forEach(([start, end], index) => {
    if (start > at) pieces.push(text.slice(at, start));
    pieces.push(<mark key={index} className="rounded-sm bg-lime px-0.5 text-fg">{text.slice(start, end)}</mark>);
    at = end;
  });
  if (at < text.length) pieces.push(text.slice(at));
  return <>{pieces}</>;
}

// The fields the contact search looks in.
const SEARCHED_FIELDS = new Set(['full_name', 'title', 'role']);

// "Found in" opens a small menu of the documents the official was found in, to
// the left of the button (below it on small screens). Picking one opens its card.
function FoundInMenu({ sources, onPick }: { sources: OfficialSource[]; onPick: (source: OfficialSource) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div ref={ref} className="relative w-fit">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 -mx-2 text-xs font-semibold uppercase tracking-[0.1em] text-fg-muted transition-colors hover:bg-raised hover:text-accent"
      >
        Found in
        <span className="font-normal normal-case tracking-normal">
          · {sources.length} {sources.length === 1 ? 'document' : 'documents'}
        </span>
        <ChevronRight aria-hidden="true" className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open ? (
        <div className="absolute left-0 top-full z-20 mt-2 w-72 max-w-[80vw] rounded-md border border-line bg-card shadow-lg sm:left-auto sm:right-full sm:top-1/2 sm:mr-3 sm:mt-0 sm:-translate-y-1/2">
          <p className="border-b border-line px-3 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-fg-muted">Found in</p>
          <ul aria-label="Documents this official was found in" className="divide-y divide-line">
            {sources.map((source) => (
              <li key={source.extraction_id}>
                <button
                  type="button"
                  onClick={() => { setOpen(false); onPick(source); }}
                  className="group flex w-full items-start gap-2.5 px-3 py-2.5 text-left text-sm text-fg transition-colors hover:bg-raised hover:text-accent"
                >
                  <FileText aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-fg-subtle group-hover:text-accent" />
                  <span className="min-w-0 flex-1 break-words leading-snug">{source.title}</span>
                  <ChevronRight aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-fg-subtle opacity-0 transition-opacity group-hover:opacity-100" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export default function OfficialsPage() {
  const [token, setToken] = useState<string | null>(null);
  const [officials, setOfficials] = useState<MyOfficial[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // The "Found in" document shown in the side panel, if one is open.
  const [openSource, setOpenSource] = useState<{ source: OfficialSource; townName?: string } | null>(null);
  const closePanel = useCallback(() => setOpenSource(null), []);
  // SRS-309.1: the text in the search box, and the search last submitted.
  const [searchText, setSearchText] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const shown = searchContacts(officials, submittedSearch);
  const searching = submittedSearch.trim() !== '';
  const terms = searchTerms(submittedSearch) ?? [];

  // SRS-309.5: clearing the field (deleting the text, or the field's clear
  // button) lists every official again, without pressing Search.
  function changeSearch(value: string) {
    setSearchText(value);
    if (value.trim() === '') setSubmittedSearch('');
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmittedSearch(searchText);
  }

  useEffect(() => {
    const stored = localStorage.getItem('access_token');
    setToken(stored);
    if (!stored) { setLoading(false); return; }

    fetch('/api/officials', { headers: { Authorization: `Bearer ${stored}` }, cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json();
        if (res.status === 401) {
          localStorage.removeItem('access_token');
          setToken(null);
        } else if (!res.ok) {
          setError(data.error || 'Could not load the officials.');
        } else {
          setOfficials(data.officials);
        }
      })
      .catch(() => setError('Could not load the officials.'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <main className="min-w-0 flex-1 p-4 text-fg sm:p-8">
        <LeafLoader />
      </main>
    );
  }

  if (!token) {
    return (
      <main className="min-w-0 flex-1 p-4 text-fg sm:p-8">
        <SignedOutNotice message="You must be logged in to view the officials list." />
      </main>
    );
  }

  return (
    <main className="min-w-0 flex-1 p-4 text-fg sm:p-8">
      <div className="mx-auto w-full max-w-[900px] space-y-6">
        <header>
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.17em] text-accent">Officials &amp; Contacts</p>
          <h1 className="font-display text-3xl font-normal leading-tight tracking-tight sm:text-4xl">Officials</h1>
          <p className="mt-3 text-sm leading-relaxed text-fg-muted">
            The officials your saved extractions found who have an email or phone number, each listed once, with the most recent details and the documents they came from.
          </p>
        </header>

        <ContactsTabs />

        {error ? <p role="alert" className={alertClasses('error')}>{error}</p> : null}

        <section className={cardClasses('sm:p-7')}>
          {!error && officials.length === 0 ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center gap-4 px-6 py-16 text-center text-fg-muted">
              <BookUser aria-hidden="true" className="h-[30px] w-[30px] text-accent" />
              <p className="max-w-[450px] text-sm leading-relaxed">
                No officials with contact details yet. They appear here when one of your extractions finds someone with an email or phone number. Request one on the{' '}
                <Link href="/extract" className="text-accent hover:underline">Request</Link> tab.
              </p>
            </div>
          ) : null}

          {officials.length > 0 ? (
            <>
              {/* SRS-309.1: search by name, title, or role */}
              <form role="search" onSubmit={submitSearch} className="mb-6 flex flex-wrap gap-3">
                <label htmlFor="contact-search" className="sr-only">Search contacts by name, title, or role</label>
                <div className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-line bg-card pl-4 transition focus-within:border-accent focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
                  <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-fg-muted" />
                  <input
                    id="contact-search"
                    data-testid="contact-search"
                    type="search"
                    value={searchText}
                    onChange={(event) => changeSearch(event.target.value)}
                    placeholder="Search by name, title, or role"
                    className="min-h-12 w-full min-w-0 border-0 bg-transparent py-3 pr-3 text-sm text-fg outline-none placeholder:text-fg-subtle"
                  />
                </div>
                <button type="submit" data-testid="contact-search-submit" className={buttonClasses({ variant: 'primary' })}>
                  Search
                </button>
              </form>

              <h2 className="text-lg font-semibold" aria-live="polite">
                {searching
                  ? `${shown.length} of ${officials.length} ${officials.length === 1 ? 'official' : 'officials'}`
                  : `${officials.length} ${officials.length === 1 ? 'official' : 'officials'}`}
              </h2>

              {/* SRS-309.2: the search matched nobody */}
              {searching && shown.length === 0 ? (
                <p role="status" data-testid="no-contacts-match" className="mt-4 rounded-md border border-line px-6 py-10 text-center text-sm font-semibold text-fg-muted">
                  {NO_CONTACTS_MATCH_MESSAGE}
                </p>
              ) : null}

              {/* Task 311.1-8: one section per city */}
              <div className="mt-4 space-y-8">
                {groupByTown(shown).map((group) => (
                  <section key={group.town_id ?? 'none'} aria-label={group.town_name}>
                    <h3 className="text-xs font-semibold uppercase tracking-[0.17em] text-accent">
                      {group.town_name} <span className="text-fg-muted">· {group.officials.length}</span>
                    </h3>
                    <ul className="mt-3 space-y-3" aria-label={`Officials in ${group.town_name}`}>
                      {group.officials.map((official) => (
                        <li key={official.key} data-testid="official" className="rounded-md border border-line p-4 sm:p-5">
                          <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
                            {OFFICIAL_FIELDS.map(({ key, label }) => {
                              const value = official[key];
                              const href = value && key === 'email' ? `mailto:${value}` : value && key === 'phone' ? `tel:${value.replace(/[^\d+]/g, '')}` : null;
                              return (
                                <div key={key} className={key === 'role' ? 'sm:col-span-2' : undefined}>
                                  <dt className="text-xs font-semibold uppercase tracking-[0.1em] text-fg-muted">{label}</dt>
                                  <dd className={`mt-1 break-words leading-relaxed ${!value ? 'text-fg-subtle italic' : key === 'full_name' ? 'text-base font-medium' : ''}`}>
                                    {href ? (
                                      <a href={href} className="text-accent hover:underline">{value}</a>
                                    ) : value && key === 'full_name' && searching && contactExtractionHref(official) ? (
                                      // SRS-309.4: selecting a contact in the results opens the extraction that found them.
                                      <Link href={contactExtractionHref(official)!} data-testid="result-contact-link" className="text-accent hover:underline">
                                        <Highlighted text={value} terms={terms} />
                                      </Link>
                                    ) : value && SEARCHED_FIELDS.has(key) ? (
                                      <Highlighted text={value} terms={terms} />
                                    ) : (
                                      value ?? NOT_FOUND_LABEL
                                    )}
                                  </dd>
                                </div>
                              );
                            })}
                          </dl>

                          {/* SRS-309.3: a search result shows the title of each document it was found in. */}
                          {searching ? (
                            <div data-testid="result-source" className="mt-4 border-t border-line pt-3 text-sm">
                              <p className="text-xs font-semibold uppercase tracking-[0.1em] text-fg-muted">
                                Source {official.sources.length === 1 ? 'document' : 'documents'}
                              </p>
                              <ul className="mt-2 space-y-1.5" aria-label={`Source documents for ${official.full_name}`}>
                                {official.sources.map((source) => (
                                  <li key={source.extraction_id} className="flex items-start gap-2 leading-snug">
                                    <FileText aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-fg-subtle" />
                                    {/* SRS-309.4: each source opens the extraction that found the contact there. */}
                                    <Link href={extractionHref(source)} data-testid="result-extraction-link" className="min-w-0 break-words text-accent hover:underline">
                                      {source.title}
                                    </Link>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}

                          {/* The documents this official was found in; each opens its card in a side panel. */}
                          <div className="mt-4 border-t border-line pt-3 text-sm">
                            <FoundInMenu
                              sources={official.sources}
                              onPick={(source) => setOpenSource({ source, townName: official.town_name })}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            </>
          ) : null}
        </section>
      </div>

      {openSource ? (
        <DocumentPanel source={openSource.source} townName={openSource.townName} token={token} onClose={closePanel} />
      ) : null}
    </main>
  );
}
