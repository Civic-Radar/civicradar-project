'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import LeafLoader from '../../../components/art/LeafLoader';
import Alert from '../../../components/ui/Alert';
import SignedOutNotice from '../../../components/ui/SignedOutNotice';
import type { OfficialInfo } from '../../../../lib/officialsDirectory';
import OfficialDetails from './OfficialDetails';

type State =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'notFound' }
  | { status: 'error' }
  | { status: 'loaded'; official: OfficialInfo };

// SRS-504.2, YA, Official selection: an official's information page, opened from
// the officials directory or from an Official search result (SRS-507.2).
// SRS-505.1 / 505.2 / 505.3: role and voting record.
export default function OfficialPage({ params }: { params: { id: string } }) {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (!token) {
      setState({ status: 'signedOut' });
      return;
    }
    let cancelled = false;
    fetch(`/api/directory/${encodeURIComponent(params.id)}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) return setState({ status: 'signedOut' });
        if (res.status === 404 || res.status === 400) return setState({ status: 'notFound' });
        const data = await res.json();
        if (!res.ok || !data.official) return setState({ status: 'error' });
        setState({ status: 'loaded', official: data.official });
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
        <Link href="/directory" className="mb-4 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          All officials
        </Link>
        {state.status === 'loading' ? (
          <LeafLoader label="Loading official…" />
        ) : state.status === 'signedOut' ? (
          <SignedOutNotice message="You must be logged in to view an official's information." />
        ) : state.status === 'notFound' ? (
          <Alert tone="error">This official could not be found.</Alert>
        ) : state.status === 'error' ? (
          <Alert tone="error" role="alert">This official&apos;s information could not be loaded. Please try again.</Alert>
        ) : (
          <OfficialDetails official={state.official} />
        )}
      </section>
    </main>
  );
}
