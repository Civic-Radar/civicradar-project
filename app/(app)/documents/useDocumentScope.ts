import { useState } from 'react';
import type { DocumentScope } from './ScopeControl';

// SRS-213.4: the scope selected each time the Documents page loads.
export const DEFAULT_SCOPE: DocumentScope = 'followed';

export type DocumentScopeState = {
  scope: DocumentScope;
  setScope: (scope: DocumentScope) => void;
};

// The scope the Documents page lists (SRS-213.1), held by the page. It is kept
// only in the page's own state, never in storage, a cookie or the address, so
// leaving the page drops it and the next load starts at Towns I follow again
// (SRS-213.4).
export function useDocumentScope(): DocumentScopeState {
  const [scope, setScope] = useState<DocumentScope>(DEFAULT_SCOPE);
  return { scope, setScope };
}
