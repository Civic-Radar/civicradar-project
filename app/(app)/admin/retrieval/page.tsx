'use client';

// SRS-220.3, MS, Retrieval page

import Link from 'next/link';
import { useState } from 'react';
import { ChevronRight, RefreshCw } from 'lucide-react';
import Alert from '../../../components/ui/Alert';
import { buttonClasses } from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import { inputClasses } from '../../../components/ui/TextField';
import { ALL_TOWNS, runAllTowns, townsToRun, type TownRunResult } from '../../../admin/retrieval/runAllTowns';
import { useIsAdministrator } from '../../../admin/retrieval/useIsAdministrator';
import { useRetrievalTowns } from '../../../admin/retrieval/useRetrievalTowns';
import AdminPage, { AdminHeader } from '../AdminPage';

// Only a system administrator sees the retrieval tool. Everyone else gets no
// heading and no control. The retrieval route still enforces the role itself.
export default function RetrievalPage() {
  const isAdministrator = useIsAdministrator();

  if (isAdministrator === null) {
    return (
      <AdminPage>
        <p className="text-fg-muted">Loading…</p>
      </AdminPage>
    );
  }

  if (!isAdministrator) {
    return (
      <AdminPage>
        <p className="text-fg-muted">Not available.</p>
      </AdminPage>
    );
  }

  return <RetrievalTool />;
}

// Plain retrieval tool: choose a supported town or All towns and run retrieval
// through POST /api/retrieval/meetings, one town at a time. A run can take
// minutes and is never retried.
function RetrievalTool() {
  const state = useRetrievalTowns();
  const [choice, setChoice] = useState('');
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<TownRunResult[]>([]);

  async function handleRun() {
    if (state.status !== 'loaded' || running) return;
    const towns = townsToRun(state.towns, choice);
    if (towns.length === 0) return;

    setRunning(true);
    setResults([]);
    try {
      await runAllTowns(towns, (input, init) => fetch(input, init), state.token, (result) => {
        setResults((current) => [...current, result]);
      });
    } finally {
      setRunning(false);
    }
  }

  return (
    <AdminPage>
      <AdminHeader
        title="Meeting retrieval"
        description="Pull the latest meetings and documents from CivicClerk for one town or all towns. A run can take a few minutes."
      />

      <Card as="section" aria-labelledby="retrieval-run-heading" className="mt-8 max-w-3xl p-6 md:p-8">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-accent-wash text-accent-strong" aria-hidden="true">
            <RefreshCw className="h-5 w-5" />
          </span>
          <h2 id="retrieval-run-heading" className="text-xl font-semibold tracking-tight">Run a retrieval</h2>
        </div>
        {state.status === 'loading' ? (
          <p className="text-fg-muted">Loading…</p>
        ) : state.status === 'signedOut' ? (
          <p className="text-fg-muted">You must be logged in to run retrieval.</p>
        ) : state.status === 'loadFailed' ? (
          <Alert tone="error" role="alert">The towns could not be loaded. Please try again.</Alert>
        ) : (
          <div className="space-y-5">
            <label className="flex flex-col gap-2 text-sm font-semibold text-fg-soft">
              Town
              <select
                value={choice}
                onChange={(e) => setChoice(e.target.value)}
                disabled={running}
                className={inputClasses('min-h-14 cursor-pointer rounded-lg px-4 text-base disabled:cursor-not-allowed disabled:opacity-60')}
              >
                <option value="">Choose a town</option>
                {state.towns.map((town) => (
                  <option key={town.town_id} value={String(town.town_id)}>{town.name}</option>
                ))}
                <option value={ALL_TOWNS}>All towns</option>
              </select>
            </label>

            <button
              type="button"
              onClick={handleRun}
              disabled={running || choice === ''}
              className={buttonClasses({ variant: 'primary', className: 'min-h-12 w-full px-6 sm:w-auto' })}
            >
              {running ? 'Running…' : 'Run retrieval'}
            </button>

            {results.length > 0 ? (
              <ul role="status" className="divide-y divide-line rounded-md border border-line text-sm">
                {results.map((result) => (
                  <li
                    key={result.town_id}
                    className={`px-4 py-3 ${result.failed ? 'bg-danger-wash text-danger-soft' : 'text-fg'}`}
                  >
                    {result.text}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}
      </Card>

      {/* SRS-217.1: the way to the summarization progress page. The link covers the card. */}
      <div className="relative mt-6 flex max-w-3xl items-center gap-4 rounded-xl border border-line bg-card px-6 py-5 transition-colors hover:bg-raised md:px-8">
        <div className="min-w-0 flex-1">
          <Link
            href="/admin/summaries"
            className="font-semibold text-fg after:absolute after:inset-0 hover:text-accent focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-accent"
          >
            Summarization progress
          </Link>
          <p className="mt-1 text-sm text-fg-muted">Complete, Pending and Failed summaries, and the document summary queue.</p>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-fg-muted" aria-hidden="true" />
      </div>
    </AdminPage>
  );
}
