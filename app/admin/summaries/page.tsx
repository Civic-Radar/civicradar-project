'use client';

// SRS-217.1, MS, Completed summary count
// SRS-217.2, MS, Pending summary count
// SRS-217.3, MS, Failed summary count
// SRS-217.4, MS, Admin-only access

import Alert from '../../components/ui/Alert';
import Card from '../../components/ui/Card';
import AdminShell from '../AdminShell';
import { useIsAdministrator } from '../retrieval/useIsAdministrator';
import { ACCESS_DENIED_MESSAGE } from './accessMessages';
import { useSummaryProgress } from './useSummaryProgress';

// Only a system administrator sees the summarization progress. Everyone else gets the
// access-denied message, no heading and no count. The progress route enforces the role itself.
export default function SummaryProgressPage() {
  const isAdministrator = useIsAdministrator();

  if (isAdministrator === null) {
    return (
      <AdminShell>
        <p className="text-fg-muted">Loading…</p>
      </AdminShell>
    );
  }

  // SRS-217.4: an access-denied message and nothing else, no heading and no count. The
  // counts are loaded only by SummaryProgress below, so a resident's page never asks for them.
  if (!isAdministrator) {
    return (
      <AdminShell>
        <Alert tone="error" role="alert">{ACCESS_DENIED_MESSAGE}</Alert>
      </AdminShell>
    );
  }

  return <SummaryProgress />;
}

function SummaryProgress() {
  const state = useSummaryProgress();

  return (
    <AdminShell>
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.17em] text-accent">Administration</p>
      <h1 className="font-display text-3xl font-normal leading-tight tracking-tight sm:text-4xl">Summarization progress</h1>
      <p className="mt-3 text-sm leading-relaxed text-fg-muted">
        How many documents have been summarized. The count is read each time this page opens.
      </p>

      <Card as="section" className="mt-8">
        {state.status === 'loading' ? (
          <p className="text-fg-muted">Loading…</p>
        ) : state.status === 'signedOut' ? (
          <p className="text-fg-muted">You must be logged in to view summarization progress.</p>
        ) : state.status === 'loadFailed' ? (
          <Alert tone="error" role="alert">Summarization progress could not be loaded. Please try again.</Alert>
        ) : (
          // Each count is on its own line, and 0 shows as 0, never blank.
          <div className="space-y-2">
            {/* SRS-217.1: the number of documents with summary status Complete. */}
            <p className="text-lg font-semibold text-fg">{`Summarized: ${state.progress.complete}`}</p>
            {/* SRS-217.2: the number of documents with summary status Pending. */}
            <p className="text-lg font-semibold text-fg">{`Pending: ${state.progress.pending}`}</p>
            {/* SRS-217.3: the number of documents with summary status Failed. */}
            <p className="text-lg font-semibold text-fg">{`Failed: ${state.progress.failed}`}</p>
          </div>
        )}
      </Card>
    </AdminShell>
  );
}
