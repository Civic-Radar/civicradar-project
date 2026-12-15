'use client';

import Link from 'next/link';
import { ArrowRight, CalendarDays, Clock, FileText, Landmark, Search } from 'lucide-react';
import { countLabel } from '../../../lib/searchStart';

// Search page before a search (team add-on, YA): recent searches (saved only
// in this browser), suggested searches from the topics the resident follows,
// and cards to browse meetings, documents and officials.

export type BrowseCounts = { meetings: number | null; documents: number | null; officials: number | null };

const CHIP =
  'inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-card px-3.5 text-sm font-medium text-fg hover:border-accent hover:text-accent-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
const HEADING = 'text-sm font-semibold text-fg';

export default function SearchStart({
  recent,
  suggestions,
  fromTopics,
  counts,
  onPick,
  onClearRecent,
}: {
  recent: string[];
  suggestions: string[];
  fromTopics: boolean;
  counts: BrowseCounts;
  onPick: (query: string) => void;
  onClearRecent: () => void;
}) {
  const browse = [
    { href: '/meetings', icon: CalendarDays, title: 'Meetings', text: 'Agendas, times and places', count: countLabel(counts.meetings, 'meeting', 'meetings') },
    { href: '/documents', icon: FileText, title: 'Documents', text: 'Agendas, minutes and packets', count: countLabel(counts.documents, 'document', 'documents') },
    { href: '/directory', icon: Landmark, title: 'Officials', text: 'Who serves on each board, and how they voted', count: countLabel(counts.officials, 'official', 'officials') },
  ];

  return (
    <div data-testid="search-start" className="mt-8 flex max-w-3xl flex-col gap-8">
      {recent.length > 0 ? (
        <section aria-labelledby="recent-heading">
          <div className="flex items-center justify-between gap-3">
            <h2 id="recent-heading" className={HEADING}>Recent searches</h2>
            <button type="button" onClick={onClearRecent} className="text-sm font-semibold text-accent hover:underline">
              Clear
            </button>
          </div>
          <ul className="m-0 mt-3 flex list-none flex-wrap gap-2 p-0">
            {recent.map((q) => (
              <li key={q}>
                <button type="button" onClick={() => onPick(q)} className={CHIP}>
                  <Clock className="h-3.5 w-3.5 text-fg-subtle" aria-hidden="true" />
                  {q}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="suggested-heading">
        <h2 id="suggested-heading" className={HEADING}>Try searching for</h2>
        <p className="mt-1 text-sm text-fg-muted">{fromTopics ? 'Starting with the topics you follow.' : 'A few things residents often look up.'}</p>
        <ul className="m-0 mt-3 flex list-none flex-wrap gap-2 p-0">
          {suggestions.map((q) => (
            <li key={q}>
              <button type="button" onClick={() => onPick(q)} className={CHIP}>
                <Search className="h-3.5 w-3.5 text-fg-subtle" aria-hidden="true" />
                {q}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="browse-heading">
        <h2 id="browse-heading" className={HEADING}>Or browse</h2>
        <ul className="m-0 mt-3 grid list-none gap-3 p-0 sm:grid-cols-3">
          {browse.map(({ href, icon: Icon, title, text, count }) => (
            <li key={href}>
              <Link
                href={href}
                className="group flex h-full flex-col rounded-xl border border-line bg-card p-4 hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="flex items-center justify-between">
                  <span className="grid h-9 w-9 place-items-center rounded-lg bg-accent-wash text-accent-strong">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <ArrowRight className="h-4 w-4 text-fg-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-accent" aria-hidden="true" />
                </span>
                <span className="mt-3 font-semibold text-fg">{title}</span>
                <span className="mt-0.5 text-sm text-fg-muted">{text}</span>
                {count ? <span className="mt-2 text-xs font-semibold text-accent-strong">{count}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
