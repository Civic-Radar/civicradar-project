// Team add-on, YA: the guided tour (Tutorial). It starts on its own the first
// time a resident reaches the dashboard, lights up one sidebar item per step,
// and can be replayed from "Take the tour" in the sidebar.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOUR_STEPS, placeCard, shouldAutoStart, tourDoneKey, userIdFromToken } from '../../lib/tutorial';

vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }));

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};
import { TourCard } from '../../app/components/Tutorial';

const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
const noop = () => {};
const card = (index: number, inMenu = false) =>
  renderToStaticMarkup(React.createElement(TourCard, { index, onBack: noop, onNext: noop, onSkip: noop, inMenu }));

beforeEach(() => vi.stubGlobal('React', React));
afterEach(() => vi.unstubAllGlobals());

describe('the steps', () => {
  it('welcomes, walks through 10 parts of the sidebar and dashboard, and closes', () => {
    expect(TOUR_STEPS.map((s) => s.target)).toEqual([
      null, '/dashboard', 'calendar', 'assistant', '/meetings', '/search', '/directory', '/letters', '/alerts', '/preferences', 'theme', null,
    ]);
    expect(TOUR_STEPS[0].title).toBe('Welcome to Civic Radar');
    expect(TOUR_STEPS.at(-1)!.title).toBe("You're all set");
  });

  it('every step points at something that is marked in the sidebar', () => {
    const sidebar = readFileSync('app/components/Sidebar.tsx', 'utf8');
    const toggle = readFileSync('app/components/ThemeToggle.tsx', 'utf8');
    expect(sidebar).toContain('data-tour={item.href}');
    expect(toggle).toContain('data-tour="theme"');
    for (const { target } of TOUR_STEPS) {
      if (target && target.startsWith('/')) expect(sidebar).toContain(`href: "${target}"`);
    }
  });
});

describe('when it starts', () => {
  it('starts on its own on the dashboard for someone who has not finished it', () => {
    expect(shouldAutoStart('/dashboard', 'user-1', false)).toBe(true);
    expect(shouldAutoStart('/dashboard', 'user-1', true)).toBe(false);
    expect(shouldAutoStart('/meetings', 'user-1', false)).toBe(false);
    expect(shouldAutoStart('/dashboard', null, false)).toBe(false);
  });

  it('remembers it per user, so a new resident on the same computer still sees it', () => {
    expect(tourDoneKey('user-1')).not.toBe(tourDoneKey('user-2'));
    expect(userIdFromToken(jwt({ sub: 'user-1', exp: 1 }))).toBe('user-1');
    expect(userIdFromToken('not-a-token')).toBeNull();
    expect(userIdFromToken(null)).toBeNull();
  });

  it('can be replayed from "Take the tour" in the sidebar', () => {
    const sidebar = readFileSync('app/components/Sidebar.tsx', 'utf8');
    expect(sidebar).toContain('Take the tour');
    expect(sidebar).toContain('new Event(START_TOUR_EVENT)');
    expect(readFileSync('app/(app)/layout.tsx', 'utf8')).toContain('<Tutorial />');
  });
});

describe('the card', () => {
  it('is a labeled dialog; the welcome offers Start the tour or Not now', () => {
    const html = card(0);
    expect(html).toMatch(/role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="tour-title"/);
    expect(html).toContain('Start the tour');
    expect(html).toContain('Not now');
    expect(html).toContain('aria-label="Close the tour"');
  });

  it('shows "Step 3 of 10" with Back and Next in the middle', () => {
    const html = card(3);
    expect(html).toContain('Step 3 of 10');
    expect(html).toContain('>Back<');
    expect(html).toContain('>Next<');
  });

  it('ends with Done', () => {
    expect(card(TOUR_STEPS.length - 1)).toContain('>Done<');
  });

  it('on phones says the item is in the menu', () => {
    expect(card(2, true)).toContain('Find it in the menu');
    expect(card(2, false)).not.toContain('Find it in the menu');
  });
});

describe('where the card goes', () => {
  const viewport = { width: 1280, height: 800 };
  const size = { width: 320, height: 180 };

  it('sits to the right of a sidebar item, lined up with it', () => {
    const pos = placeCard({ top: 300, left: 16, width: 208, height: 48 }, size, viewport);
    expect(pos.left).toBe(16 + 208 + 14);
    expect(pos.top).toBe(300 + 24 - 90);
  });

  it('stays inside the window near the bottom', () => {
    const pos = placeCard({ top: 760, left: 16, width: 208, height: 48 }, size, viewport);
    expect(pos.top + size.height).toBeLessThanOrEqual(viewport.height - 12);
  });

  it('goes below the item when there is no room on the right, and centers with no item', () => {
    const narrow = { width: 400, height: 800 };
    expect(placeCard({ top: 100, left: 20, width: 300, height: 40 }, size, narrow).top).toBe(100 + 40 + 14);
    expect(placeCard(null, size, viewport)).toEqual({ top: 310, left: 480 });
  });
});

describe('Sprint 7 features in the tour', () => {
  it('covers the calendar, assistant, letters, search suggestions, topic colors, holidays and discussions', () => {
    const text = TOUR_STEPS.map((s) => `${s.title} ${s.body}`).join(' ');
    for (const words of ['Your calendar', 'Ask Civic Radar', 'Write a letter', 'suggestion', 'its own color', 'holiday', 'discussion']) {
      expect(text).toContain(words);
    }
  });

  it('marks the calendar and assistant on the dashboard, and never says they are in the menu', () => {
    expect(readFileSync('app/(app)/dashboard/MeetingCalendar.tsx', 'utf8')).toContain('data-tour="calendar"');
    expect(readFileSync('app/(app)/dashboard/Assistant.tsx', 'utf8')).toContain('data-tour="assistant"');
    expect(TOUR_STEPS.filter((s) => s.onDashboard).map((s) => s.target)).toEqual(['calendar', 'assistant']);
    expect(readFileSync('app/components/Tutorial.tsx', 'utf8')).toContain('!TOUR_STEPS[index].onDashboard && spot === null');
  });

  it('goes to the dashboard first when started from another page', () => {
    const tutorial = readFileSync('app/components/Tutorial.tsx', 'utf8');
    expect(tutorial).toContain("if (window.location.pathname !== '/dashboard') router.push('/dashboard');");
  });
});
