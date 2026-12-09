import { useEffect, useState } from 'react';
import type { DocumentScope } from './ScopeControl';

// Fields returned by GET /api/documents (SRS-201.1, town_name SRS-212.1,
// summary_status SRS-210.3, document_type and meeting_start_at for the entry's details line,
// meeting_time_zone so the meeting date uses the town's zone, SRS-202.2,
// body_name SRS-202.4).
export type DocumentListEntry = {
  document_id: number;
  title: string;
  town_id: number;
  meeting_id: number;
  retrieved_at: string;
  summary_status: 'Pending' | 'Complete' | 'Failed';
  document_type: 'Agenda' | 'Packet' | 'Minutes' | 'Other';
  town_name: string | null;
  meeting_start_at: string | null;
  meeting_time_zone: string | null;
  // The governing body that published it (SRS-202.4); null when the meeting has none.
  body_name: string | null;
};

export type DocumentsState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'loadFailed' }
  // followsTowns is false when the user follows no town (SRS-201.3).
  | { status: 'loaded'; documents: DocumentListEntry[]; followsTowns: boolean };

// The API address for a scope: the followed towns, or every supported town (SRS-213.2).
export function documentsUrl(scope: DocumentScope): string {
  return scope === 'all' ? '/api/documents?scope=all' : '/api/documents';
}

// Loads the documents in the selected scope for the Documents page, again each
// time the scope changes. The API's error text is never shown.
export function useDocuments(scope: DocumentScope = 'followed'): DocumentsState {
  const [state, setState] = useState<DocumentsState>({ status: 'loading' });

  useEffect(() => {
    // Ignores a late response after the scope changes or the page unmounts.
    let ignore = false;
    const token = localStorage.getItem('access_token');
    if (!token) { setState({ status: 'signedOut' }); return; }
    setState({ status: 'loading' });

    async function load() {
      try {
        const res = await fetch(documentsUrl(scope), {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (ignore) return;
        if (res.status === 401) setState({ status: 'signedOut' });
        else if (!res.ok) setState({ status: 'loadFailed' });
        else {
          const data = await res.json();
          if (!ignore) {
            setState({ status: 'loaded', documents: data.documents ?? [], followsTowns: data.follows_towns !== false });
          }
        }
      } catch {
        if (!ignore) setState({ status: 'loadFailed' });
      }
    }
    load();
    return () => { ignore = true; };
  }, [scope]);

  return state;
}
