'use client';

import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import EmptyArt from '../../components/art/EmptyArt';
import LeafLoader from '../../components/art/LeafLoader';
import Alert from '../../components/ui/Alert';
import PageShell from '../../components/ui/PageShell';
import SignedOutNotice from '../../components/ui/SignedOutNotice';
import { inputClasses } from '../../components/ui/TextField';
import { filterOfficials, filterOptions, noOfficialsMessage, type DirectoryOfficial } from '../../../lib/officialsDirectory';
import DirectoryList from './DirectoryList';

type State =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'error' }
  | { status: 'loaded'; officials: DirectoryOfficial[]; towns: string[] };

// SRS-504.1, YA, Officials list: the officials directory lists the name of every
// official. SRS-504.2: selecting one opens their information page. Opened from
// the Officials control in the navigation (SRS-510.1, SRS-510.2).
export default function OfficialsDirectoryPage() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [filter, setFilter] = useState('');
  const [town, setTown] = useState('');
  const [body, setBody] = useState('');

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (!token) {
      setState({ status: 'signedOut' });
      return;
    }
    let cancelled = false;
    fetch('/api/directory', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) return setState({ status: 'signedOut' });
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.officials)) return setState({ status: 'error' });
        setState({ status: 'loaded', officials: data.officials, towns: Array.isArray(data.towns) ? data.towns : [] });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const all = state.status === 'loaded' ? state.officials : [];
  const options = filterOptions(all, town, state.status === 'loaded' ? state.towns : []);
  const shown = filterOfficials(all, { text: filter, town, body });
  const filtering = Boolean(filter.trim() || town || body);
  const selectClasses = inputClasses('cursor-pointer font-normal normal-case tracking-normal sm:w-56');

  return (
    <PageShell title="Officials">
      <p className="mt-3 max-w-2xl text-sm leading-relaxed text-fg-muted">
        The local government officials Civic Radar knows about, by town. Select a name to see their role and voting record.
      </p>

      {state.status === 'loading' ? (
        <LeafLoader label="Loading officials…" />
      ) : state.status === 'signedOut' ? (
        <SignedOutNotice className="mt-8" message="You must be logged in to view the officials directory." />
      ) : state.status === 'error' ? (
        <Alert tone="error" role="alert" className="mt-8">The officials directory could not be loaded. Please try again.</Alert>
      ) : state.officials.length === 0 ? (
        <div className="mt-8 flex flex-col items-center gap-3 rounded-xl border border-line bg-card px-6 py-12 text-center text-fg-muted">
          <EmptyArt scene="board" />
          <p className="text-base font-semibold text-fg">No officials yet.</p>
          <p className="max-w-sm text-sm">Officials appear here once they are found in a town&apos;s meeting documents.</p>
        </div>
      ) : (
        <>
          <div className="mt-6 flex flex-col gap-2">
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
              <span className="relative block min-w-0 flex-1 sm:max-w-md">
                <label htmlFor="directory-filter" className="sr-only">Filter officials</label>
                <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                <input
                  id="directory-filter"
                  type="search"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  placeholder="Filter by name, title, or role"
                  autoComplete="off"
                  className={inputClasses('pl-9')}
                />
              </span>
              <label className="flex flex-col gap-1 text-xs font-semibold uppercase tracking-[0.14em] text-fg-muted">
                Town
                <select
                  value={town}
                  onChange={(event) => {
                    setTown(event.target.value);
                    setBody('');
                  }}
                  className={selectClasses}
                >
                  <option value="">All towns</option>
                  {options.towns.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold uppercase tracking-[0.14em] text-fg-muted">
                Board
                <select
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  disabled={options.bodies.length === 0}
                  className={`${selectClasses} disabled:cursor-not-allowed disabled:opacity-60`}
                >
                  <option value="">All boards</option>
                  {options.bodies.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </label>
              {filtering ? (
                <button
                  type="button"
                  onClick={() => {
                    setFilter('');
                    setTown('');
                    setBody('');
                  }}
                  className="min-h-11 self-start rounded-lg px-3 text-sm font-semibold text-accent hover:underline sm:self-end"
                >
                  Clear filters
                </button>
              ) : null}
            </div>
            <p role="status" className="text-sm text-fg-muted">
              {filtering
                ? `${shown.length} of ${all.length} officials`
                : `${all.length} ${all.length === 1 ? 'official' : 'officials'}`}
            </p>
          </div>
          <div className="mt-6">
            {shown.length > 0 ? (
              <DirectoryList officials={shown} />
            ) : (
              <NoOfficials filter={{ text: filter, town, body }} townHasOfficials={!town || all.some((o) => o.town_name === town)} />
            )}
          </div>
        </>
      )}
    </PageShell>
  );
}

// The leaf empty state shown when the filters leave no officials, for example a
// town whose documents haven't been processed yet.
function NoOfficials({ filter, townHasOfficials }: { filter: { text: string; town: string; body: string }; townHasOfficials: boolean }) {
  const { title, detail } = noOfficialsMessage(filter, townHasOfficials);
  return (
    <div role="status" className="flex flex-col items-center gap-3 rounded-xl border border-line bg-card px-6 py-12 text-center text-fg-muted">
      <EmptyArt scene="tree" />
      <p className="text-base font-semibold text-fg">{title}</p>
      <p className="max-w-sm text-sm">{detail}</p>
    </div>
  );
}
