'use client';

// SRS-217.1, MS, Completed summary count
// SRS-217.2, MS, Pending summary count
// SRS-217.3, MS, Failed summary count
// SRS-217.4, MS, Admin-only access

import Alert from '../../../components/ui/Alert';
import Badge, { type BadgeTone } from '../../../components/ui/Badge';
import { useIsAdministrator } from '../../../admin/retrieval/useIsAdministrator';
import { ACCESS_DENIED_MESSAGE } from '../../../admin/summaries/accessMessages';
import { useSummaryProgress } from '../../../admin/summaries/useSummaryProgress';
import AdminPage, { AdminHeader } from '../AdminPage';
import SummaryQueue from './SummaryQueue';

// Only a system administrator sees the summarization progress. Everyone else gets the
// access-denied message, no heading and no count. The progress route enforces the role itself.
export default function SummaryProgressPage() {
  const isAdministrator = useIsAdministrator();

  if (isAdministrator === null) {
    return (
      <AdminPage>
        <p className="text-fg-muted">Loading…</p>
      </AdminPage>
    );
  }

  // SRS-217.4: an access-denied message and nothing else, no heading and no count. The
  // counts are loaded only by SummaryProgress below, so a resident's page never asks for them.
  if (!isAdministrator) {
    return (
      <AdminPage>
        <Alert tone="error" role="alert">{ACCESS_DENIED_MESSAGE}</Alert>
      </AdminPage>
    );
  }

  return <SummaryProgress />;
}

// One count card. The SRS line ("Summarized: 40") is the text for assistive
// technology; the tag, large number and "documents" are its visual form.
function CountCard({ label, tone, line, count }: { label: string; tone: BadgeTone; line: string; count: number }) {
  return (
    <div className="rounded-xl border border-line bg-card p-6 md:p-8">
      <p className="sr-only">{line}</p>
      <div aria-hidden="true">
        <Badge tone={tone} className="px-2.5 py-1.5 text-sm">{label}</Badge>
        <span className="mt-6 block font-display text-6xl leading-none text-fg">{count}</span>
        <span className="mt-6 block text-sm text-fg-muted">{count === 1 ? 'document' : 'documents'}</span>
      </div>
    </div>
  );
}

function SummaryProgress() {
  const state = useSummaryProgress();

  return (
    <AdminPage>
      <AdminHeader
        title="Summarization progress"
        description="How many documents have been summarized. The count is read each time this page opens."
      />

      <section aria-label="Summary counts" className="mt-8">
        {state.status === 'loading' ? (
          <p className="text-fg-muted">Loading…</p>
        ) : state.status === 'signedOut' ? (
          <p className="text-fg-muted">You must be logged in to view summarization progress.</p>
        ) : state.status === 'loadFailed' ? (
          <Alert tone="error" role="alert">Summarization progress could not be loaded. Please try again.</Alert>
        ) : (
          // Each count is on its own line, and 0 shows as 0, never blank.
          <div className="grid gap-4 md:grid-cols-3 md:gap-6">
            {/* SRS-217.1: the number of documents with summary status Complete. */}
            <CountCard label="Complete" tone="success" line={`Summarized: ${state.progress.complete}`} count={state.progress.complete} />
            {/* SRS-217.2: the number of documents with summary status Pending. */}
            <CountCard label="Pending" tone="warning" line={`Pending: ${state.progress.pending}`} count={state.progress.pending} />
            {/* SRS-217.3: the number of documents with summary status Failed. */}
            <CountCard label="Failed" tone="danger" line={`Failed: ${state.progress.failed}`} count={state.progress.failed} />
          </div>
        )}
      </section>

      <SummaryQueue />
    </AdminPage>
  );
}
