'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import LeafLoader from '../../../../components/art/LeafLoader';
import Alert from '../../../../components/ui/Alert';
import SignedOutNotice from '../../../../components/ui/SignedOutNotice';
import type { MeetingUpdate } from '../../../../../lib/meetingHistory';
import HistoryList from './HistoryList';

type HistoryMeeting = { meeting_id: number; title: string | null; town_name: string | null; meeting_time_zone: string };

type State =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'notFound' }
  | { status: 'error' }
  | { status: 'loaded'; meeting: HistoryMeeting; updates: MeetingUpdate[] };

// SRS-503.1, YA, History access: a meeting's update history, opened from the
// history link on its details page. Any signed-in user can open it, whether or
// not they follow the meeting. SRS-503.2 / SRS-503.4: the records, or the empty message.
export default function MeetingHistoryPage({ params }: { params: { id: string } }) {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (!token) {
      setState({ status: 'signedOut' });
      return;
    }
    let cancelled = false;
    fetch(`/api/meetings/${encodeURIComponent(params.id)}/history`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) return setState({ status: 'signedOut' });
        if (res.status === 404 || res.status === 400) return setState({ status: 'notFound' });
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.updates)) return setState({ status: 'error' });
        setState({ status: 'loaded', meeting: data.meeting, updates: data.updates });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [params.id]);

  return (
    <main className="min-w-0 flex-1 p-4 text-fg sm:p-8">
      <section className="mx-auto w-full max-w-3xl">
        <Link
          href={`/meetings/${encodeURIComponent(params.id)}`}
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to meeting details
        </Link>

        <p className="mt-4 text-xs font-semibold uppercase tracking-[0.17em] text-accent">Update history</p>

        {state.status === 'loading' ? (
          <LeafLoader label="Loading update history…" />
        ) : state.status === 'signedOut' ? (
          <SignedOutNotice className="mt-6" message="You must be logged in to view a meeting's update history." />
        ) : state.status === 'notFound' ? (
          <Alert tone="error" className="mt-6">This meeting could not be found.</Alert>
        ) : state.status === 'error' ? (
          <Alert tone="error" role="alert" className="mt-6">
            This meeting&apos;s update history could not be loaded. Please try again.
          </Alert>
        ) : (
          <>
            <h1 className="mt-2 break-words font-display text-3xl font-normal leading-tight tracking-tight sm:text-4xl">
              {state.meeting.title || 'Untitled meeting'}
            </h1>
            {state.meeting.town_name ? <p className="mt-2 text-fg-muted">{state.meeting.town_name}</p> : null}
            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-fg-muted">
              Every change Civic Radar has recorded for this meeting, oldest first.
            </p>
            <div className="mt-6">
              <HistoryList updates={state.updates} timeZone={state.meeting.meeting_time_zone} />
            </div>
          </>
        )}
      </section>
    </main>
  );
}
