'use client';

// SRS-105.1, KJ, Activity history display
// The account owner's activity history: the 50 most recent sign-ins, settings changes
// and permission changes on their account.

import { useEffect, useState } from 'react';
import { alertClasses } from '../../components/ui/Alert';
import { cardClasses } from '../../components/ui/Card';
import PageShell from '../../components/ui/PageShell';
import SignedOutNotice from '../../components/ui/SignedOutNotice';
import { HISTORY_LIMIT, HISTORY_LOAD_ERROR, type ActivityRecord } from '../../../lib/activity';
import ActivityList from './ActivityList';

export default function ActivityPage() {
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState('');
  const [activities, setActivities] = useState<ActivityRecord[]>([]);

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (!token) { setSignedOut(true); setLoading(false); return; }

    (async () => {
      try {
        const res = await fetch('/api/activity', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        const data = await res.json();
        if (res.status === 401) { setSignedOut(true); return; }
        if (!res.ok) { setError(data.error || HISTORY_LOAD_ERROR); return; }
        setActivities(data.activities ?? []);
      } catch {
        setError(HISTORY_LOAD_ERROR);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <PageShell eyebrow="Civic Radar" title="Activity history">
      {loading ? (
        <p className="mt-6 text-fg-subtle">Loading…</p>
      ) : signedOut ? (
        <SignedOutNotice className="mt-6" message="You must be logged in to see your activity history." />
      ) : error ? (
        <p role="alert" className={alertClasses('error', 'mt-6')}>{error}</p>
      ) : (
        <>
          <p className="mt-2 text-sm text-fg-muted">
            The {HISTORY_LIMIT} most recent sign-ins, settings changes and permission changes on your account, newest first.
          </p>
          <section className={cardClasses('mt-6 min-w-0')} aria-label="Activity history">
            <ActivityList activities={activities} />
          </section>
        </>
      )}
    </PageShell>
  );
}
