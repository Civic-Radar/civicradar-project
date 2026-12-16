import { useEffect, useState } from 'react';
import { isFailureReason, type FailureReason } from '../../../lib/summaries/failureReasons';

// Each Failed document's last failure reason by document id, from
// GET /api/summaries/failure-reasons (SRS-217.5); null where none was recorded
// (SRS-217.6). Empty while loading or if the reasons could not be loaded, so
// the page then shows no reason rather than a wrong one.
export type FailureReasons = Record<string, FailureReason | null>;

export function useFailureReasons(): { loaded: boolean; reasons: FailureReasons } {
  const [state, setState] = useState<{ loaded: boolean; reasons: FailureReasons }>({ loaded: false, reasons: {} });

  useEffect(() => {
    // Ignores a late response after the page unmounts.
    let ignore = false;
    const token = localStorage.getItem('access_token');
    if (!token) return;

    async function load() {
      try {
        const res = await fetch('/api/summaries/failure-reasons', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (ignore || !res.ok) return;
        const data = await res.json();
        if (ignore || !data || typeof data.reasons !== 'object' || data.reasons === null) return;
        const reasons: FailureReasons = {};
        for (const [id, reason] of Object.entries(data.reasons)) {
          reasons[id] = isFailureReason(reason) ? reason : null;
        }
        setState({ loaded: true, reasons });
      } catch {
        // No reasons shown; the rest of the queue still works.
      }
    }
    load();
    return () => { ignore = true; };
  }, []);

  return state;
}
