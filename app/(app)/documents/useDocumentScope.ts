import { useState } from 'react';
import type { DocumentScope } from './ScopeControl';

export type DocumentScopeState = {
  scope: DocumentScope;
  setScope: (scope: DocumentScope) => void;
};

// The scope the Documents page lists (SRS-213.1), held by the page.
export function useDocumentScope(): DocumentScopeState {
  const [scope, setScope] = useState<DocumentScope>('followed');
  return { scope, setScope };
}
