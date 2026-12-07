import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentsState } from '../../app/(app)/documents/useDocuments';

// SRS-213.4, MS, Default scope: "Towns I follow" is selected each time the
// Documents page loads, even after the user chose "All towns" and left.

const hook = vi.hoisted(() => ({ state: { status: 'loading' } as DocumentsState, scopes: [] as string[] }));
vi.mock('../../app/(app)/documents/useDocuments', () => ({
  useDocuments: (scope: string) => {
    hook.scopes.push(scope);
    return hook.state;
  },
}));

import DocumentsPage from '../../app/(app)/documents/page';
import { SCOPE_OPTIONS } from '../../app/(app)/documents/ScopeControl';
import { DEFAULT_SCOPE, useDocumentScope } from '../../app/(app)/documents/useDocumentScope';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

// One visit: the hook as the page uses it. With chooseAll, the user selects All
// towns during the visit (a render-phase update, which React applies at once).
function Visit({ chooseAll }: { chooseAll: boolean }) {
  const { scope, setScope } = useDocumentScope();
  if (chooseAll && scope !== 'all') setScope('all');
  return React.createElement('output', null, scope);
}

function visit(chooseAll = false): string {
  vi.stubGlobal('React', React);
  return renderToStaticMarkup(React.createElement(Visit, { chooseAll })).replace(/<[^>]*>/g, '');
}

function renderPage(): string {
  vi.stubGlobal('React', React);
  hook.state = { status: 'loaded', documents: [], followsTowns: true };
  return renderToStaticMarkup(React.createElement(DocumentsPage));
}

const checkedScope = (markup: string) => markup.match(/<input\b[^>]*name="document-scope"[^>]*checked=""[^>]*value="([^"]*)"/)?.[1];

afterEach(() => {
  vi.unstubAllGlobals();
  hook.scopes.length = 0;
});

describe('Default scope (SRS-213.4)', () => {
  it('is Towns I follow', () => {
    expect(DEFAULT_SCOPE).toBe('followed');
    expect(SCOPE_OPTIONS.find((option) => option.value === DEFAULT_SCOPE)?.label).toBe('Towns I follow');
  });

  it('selects Towns I follow again after the user chose All towns and left, as in the SRS example', () => {
    expect(visit(true)).toBe('all');
    expect(visit()).toBe('followed');
  });

  it('selects Towns I follow on every load', () => {
    expect([visit(), visit(true), visit(), visit()]).toEqual(['followed', 'all', 'followed', 'followed']);
  });

  it('opens the page with Towns I follow checked and loads that scope', () => {
    const markup = renderPage();

    expect(checkedScope(markup)).toBe('followed');
    expect(hook.scopes).toEqual(['followed']);
  });

  it('keeps the scope out of storage, cookies and the address, so nothing carries it to the next load', () => {
    const source = readFileSync(new URL('../../app/(app)/documents/useDocumentScope.ts', import.meta.url), 'utf8')
      .replace(/\/\/.*$/gm, '');

    expect(source).not.toMatch(/localStorage|sessionStorage|document\.cookie|useSearchParams|useRouter|history\./);
  });
});
