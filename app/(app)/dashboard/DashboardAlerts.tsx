'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, Bell, ChevronRight } from 'lucide-react';
import { describeAlerts, type AlertRow, type AlertView } from '../../../lib/alerts';

// SRS-501.6, YA, Alert list display: the resident's in-app alerts on the
// dashboard, newest first. SRS-502.1: each alert opens its meeting's details
// page. The alerts come from GET /api/alerts (SRS-404.3); the full list, with
// Mark as seen, stays on the Alerts page.

export const DASHBOARD_ALERT_LIMIT = 5;
export const NO_ALERTS = 'No alerts yet. When a meeting you follow is added or changes, it will show up here.';

/** Newest first by when the alert was created; ties keep the newer alert id first. */
export function newestFirst(rows: AlertRow[]): AlertRow[] {
  return [...rows].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime() || b.alert_id - a.alert_id,
  );
}

type State =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'error' }
  | { status: 'loaded'; alerts: AlertView[]; total: number };

export function AlertItems({ alerts }: { alerts: AlertView[] }) {
  return (
    <ul aria-label="Recent alerts" className="m-0 flex list-none flex-col divide-y divide-line p-0">
      {alerts.map((alert) => (
        <li key={alert.id}>
          {/* SRS-502.1: an alert opens its meeting's details page. */}
          <Link
            href={alert.meetingHref}
            className="group flex items-start gap-3 px-5 py-3.5 transition hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          >
            <span
              aria-hidden="true"
              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${alert.seen ? 'bg-transparent' : 'bg-accent'}`}
            />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-sm font-semibold text-fg">{alert.headline}</span>
                {!alert.seen ? <span className="sr-only">(new)</span> : null}
                {alert.foundAt ? <span className="text-xs text-fg-muted">{alert.foundAt}</span> : null}
              </span>
              <span className="mt-0.5 block break-words text-sm text-fg-muted">
                {alert.meetingTitle} · {alert.town}
              </span>
              {alert.change ? (
                <span className="mt-0.5 block break-words text-xs text-fg-muted">
                  {alert.change.previous} → <span className="font-semibold text-fg">{alert.change.current}</span>
                </span>
              ) : alert.detail ? (
                <span className="mt-0.5 block truncate text-xs text-fg-muted">{alert.detail}</span>
              ) : null}
            </span>
            <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-fg-subtle group-hover:text-accent" aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function DashboardAlerts() {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (!token) {
      setState({ status: 'signedOut' });
      return;
    }
    let cancelled = false;
    fetch('/api/alerts', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) return setState({ status: 'signedOut' });
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.alerts)) return setState({ status: 'error' });
        const rows = newestFirst(data.alerts as AlertRow[]);
        setState({ status: 'loaded', alerts: describeAlerts(rows.slice(0, DASHBOARD_ALERT_LIMIT)), total: rows.length });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Signed out: the meetings section already says so.
  if (state.status === 'signedOut') return null;

  return (
    <section aria-labelledby="dashboard-alerts-heading" className="mt-10">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="dashboard-alerts-heading" className="font-display text-2xl font-normal tracking-tight">
          Recent alerts
        </h2>
        {state.status === 'loaded' && state.total > 0 ? (
          <Link href="/alerts" className="inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
            {state.total > DASHBOARD_ALERT_LIMIT ? `See all ${state.total} alerts` : 'Open Alerts'}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
      <div className="overflow-hidden rounded-xl border border-line bg-card">
        {state.status === 'loading' ? (
          <p className="px-5 py-6 text-sm text-fg-muted">Loading your alerts…</p>
        ) : state.status === 'error' ? (
          <p role="alert" className="px-5 py-6 text-sm text-danger-soft">Your alerts could not be loaded. Please try again.</p>
        ) : state.alerts.length === 0 ? (
          <p className="flex items-center gap-3 px-5 py-6 text-sm text-fg-muted">
            <Bell className="h-5 w-5 shrink-0 text-fg-subtle" aria-hidden="true" />
            {NO_ALERTS}
          </p>
        ) : (
          <AlertItems alerts={state.alerts} />
        )}
      </div>
    </section>
  );
}
