import { useEffect, useState } from 'react';

// Fields returned by GET /api/summaries/progress (SRS-217.1): documents per summary status.
export type SummaryProgress = { complete: number; pending: number; failed: number };

export type SummaryProgressState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'loadFailed' }
  | { status: 'loaded'; progress: SummaryProgress };

// Loads the summary counts for the progress page (SRS-217.1), on every load, so the
// page never shows older counts than the request. The API's error text is never shown.
export function useSummaryProgress(): SummaryProgressState {
  const [state, setState] = useState<SummaryProgressState>({ status: 'loading' });

  useEffect(() => {
    // Ignores a late response after the page unmounts.
    let ignore = false;
    const token = localStorage.getItem('access_token');
    if (!token) { setState({ status: 'signedOut' }); return; }

    async function load() {
      try {
        const res = await fetch('/api/summaries/progress', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (ignore) return;
        if (res.status === 401) setState({ status: 'signedOut' });
        else if (!res.ok) setState({ status: 'loadFailed' });
        else {
          const data = await res.json();
          if (ignore) return;
          if (typeof data.complete === 'number' && typeof data.pending === 'number' && typeof data.failed === 'number') {
            setState({ status: 'loaded', progress: { complete: data.complete, pending: data.pending, failed: data.failed } });
          } else {
            setState({ status: 'loadFailed' });
          }
        }
      } catch {
        if (!ignore) setState({ status: 'loadFailed' });
      }
    }
    load();
    return () => { ignore = true; };
  }, []);

  return state;
}
