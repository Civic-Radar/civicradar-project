// Tests for SRS-310.5, AO, Access after session expiry:
// "The system shall require the user to sign in again before showing saved
//  extractions when the user's session has expired."
//
// Acceptance: Given the user's session has expired, When the user opens the
// Saved Extractions page, Then the sign-in page is shown before any extraction
// is displayed.
//
// Done by SessionGuard (issue #521, KJ), which wraps every page under app/(app).
// These tests check it for an expired session on the saved extraction pages.
import { readFileSync } from 'node:fs';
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

// A token shaped like a Supabase access token, ending at `exp` (seconds).
function tokenEndingAt(exp: number): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: 'user-a', exp })}.signature`;
}

const EXPIRED = tokenEndingAt(Math.floor(Date.now() / 1000) - 60);
const EXPIRES_IN_10_SECONDS = tokenEndingAt(Math.floor(Date.now() / 1000) + 10);

let redirectedTo: string[] = [];
let stored: string | null = null;

beforeEach(() => {
  vi.stubGlobal('React', React);
  redirectedTo = [];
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

describe('SRS-310.5: an expired session must sign in again before seeing saved extractions', () => {
  it('opening the Saved Extractions page with an expired session goes to the sign-in page (the acceptance example)', () => {
    stored = EXPIRED;
    savedPage();
    expect(redirectedTo).toEqual(['/login?expired=1']);
  });

  it('no extraction is shown before the sign-in page', () => {
    stored = EXPIRED;
    expect(savedPage()).toBe('');
  });

  it('the expired token is forgotten, so it is not used again', () => {
    stored = EXPIRED;
    savedPage();
    expect(stored).toBeNull();
  });

  it('a session about to expire counts as expired', () => {
    expect(sessionState(EXPIRES_IN_10_SECONDS)).toBe('expired');
    stored = EXPIRES_IN_10_SECONDS;
    savedPage();
    expect(redirectedTo).toEqual(['/login?expired=1']);
  });

  it('a token that cannot be read counts as expired', () => {
    stored = 'not-a-token';
    savedPage();
    expect(redirectedTo).toEqual(['/login?expired=1']);
  });

  it('the sign-in page says the session expired', () => {
    const login = readFileSync(join(process.cwd(), 'app/login/page.tsx'), 'utf8');
    expect(login).toContain("get('expired') === '1'");
    expect(login).toContain('Your session expired. Please sign in again.');
  });

  it('the check runs again while the page is open and when the tab gets focus', () => {
    const guard = readFileSync(join(process.cwd(), 'app/components/SessionGuard.tsx'), 'utf8');
    expect(guard).toContain('window.setInterval(check, CHECK_EVERY_MS)');
    expect(guard).toContain('window.addEventListener("focus", check)');
  });

  it('the saved extractions API also refuses an expired session', async () => {
    vi.doMock('../../lib/supabase', () => ({
      getSupabaseClient: () => ({
        auth: { getUser: async () => ({ data: { user: null }, error: { status: 401, message: 'token is expired' } }) },
      }),
    }));
    const { GET } = await import('../../app/api/extractions/route');
    const res = await GET(new Request('http://localhost/api/extractions?saved=1', { headers: { Authorization: `Bearer ${EXPIRED}` } }));
    expect(res.status).toBe(401);
    expect(await res.json()).not.toHaveProperty('extractions');
  });
});
