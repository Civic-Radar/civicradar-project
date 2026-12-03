// Tests for SRS-310.1, AO, Sign-in required:
// "The system shall redirect a visitor who is not signed in to the sign-in page
//  when the visitor requests any saved extraction page."
//
// Acceptance: Given a visitor is not signed in, When the visitor requests the
// Saved Extractions page address, Then the visitor is redirected to the sign-in
// page.
//
// The redirect is done by SessionGuard (issue #521, KJ), which wraps every page
// under app/(app). These tests check that it covers the saved extraction pages,
// and that a visitor with no session is sent to /login before anything shows.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionState } from '../../lib/session';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

// Run SessionGuard's check during a server render, as the browser would right
// after the page loads. (A server render does not run effects by itself.)
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useEffect: (effect: () => void) => { effect(); } };
});
vi.mock('next/navigation', () => ({ usePathname: () => '/extractions' }));

import SessionGuard from '../../app/components/SessionGuard';

// The saved extraction pages (SRS-304.1, SRS-302.1, and the Officials tab, SRS-311.1).
const SAVED_EXTRACTION_PAGES = [
  'app/(app)/extractions/page.tsx',
  'app/(app)/extractions/[id]/page.tsx',
  'app/(app)/officials/page.tsx',
  'app/(app)/extract/page.tsx',
];

let redirectedTo: string[] = [];
let stored: string | null = null;

beforeEach(() => {
  vi.stubGlobal('React', React);
  redirectedTo = [];
  stored = null;
  vi.stubGlobal('localStorage', { getItem: () => stored, removeItem: () => { stored = null; } });
  vi.stubGlobal('window', {
    location: { replace: (url: string) => { redirectedTo.push(url); } },
    setInterval: () => 0,
    clearInterval: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  });
});

afterEach(() => vi.unstubAllGlobals());

const savedPage = () =>
  renderToStaticMarkup(
    React.createElement(SessionGuard, null, React.createElement('p', null, 'Saved extraction: Salem City Council agenda')),
  );

describe('SRS-310.1: a visitor who is not signed in is sent to the sign-in page', () => {
  it('a visitor with no session requesting the Saved Extractions page is redirected to /login (the acceptance example)', () => {
    savedPage();
    expect(redirectedTo).toEqual(['/login']);
  });

  it('nothing from the saved extraction page is shown to the visitor', () => {
    expect(savedPage()).toBe('');
  });

  it('a visitor with no session is "signed-out"', () => {
    expect(sessionState(null)).toBe('signed-out');
    expect(sessionState('')).toBe('signed-out');
  });

  it.each(SAVED_EXTRACTION_PAGES)('%s is inside the signed-in area that SessionGuard wraps', (file) => {
    expect(existsSync(join(process.cwd(), file))).toBe(true);
    expect(file.startsWith('app/(app)/')).toBe(true);
  });

  it('the signed-in area wraps every page in SessionGuard', () => {
    const layout = readFileSync(join(process.cwd(), 'app/(app)/layout.tsx'), 'utf8');
    expect(layout).toContain('import SessionGuard from "../components/SessionGuard";');
    expect(layout).toMatch(/<SessionGuard>[\s\S]*\{children\}[\s\S]*<\/SessionGuard>/);
  });

  it('the saved extractions API also refuses a request with no session', async () => {
    const { GET } = await import('../../app/api/extractions/route');
    const res = await GET(new Request('http://localhost/api/extractions?saved=1'));
    expect(res.status).toBe(401);
  });
});
