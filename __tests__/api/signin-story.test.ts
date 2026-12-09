// Team add-on, YA: the sign-in page's animated story (SignInStory), from the
// "Sign-in page with animation" video. Five scenes with a caption each, a
// Pause / Play / Replay control, shown only on the sign-in page.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href, ...rest }, children),
}));

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

import SignInStory, { CAPTIONS, FEATURED_OFFICIAL } from '../../app/components/art/SignInStory';
import AuthCard from '../../app/components/AuthCard';

beforeEach(() => vi.stubGlobal('React', React));
afterEach(() => vi.unstubAllGlobals());

describe('Sign-in story', () => {
  it('tells the five-scene story from the video, in order', () => {
    expect(CAPTIONS).toEqual([
      'Town meetings are hard to follow.',
      'Open Civic Radar.',
      'Get each meeting in plain words.',
      'Find the officials to contact.',
      "Now you're in the know.",
    ]);
  });

  it('has a labeled control to pause the animation, and hides the art from screen readers', () => {
    const html = renderToStaticMarkup(React.createElement(SignInStory));
    expect(html).toMatch(/<button[^>]*aria-label="Pause the sign-in animation"[^>]*>Pause<\/button>/);
    expect(html).toContain('aria-hidden="true"');
  });

  it('plays on the sign-in page and stands still on its last scene on the sign-up page', () => {
    const card = (story?: 'play' | 'still') =>
      renderToStaticMarkup(React.createElement(AuthCard, { title: 'T', subtitle: 'S', story, children: null }));
    expect(card('play')).toContain('Pause the sign-in animation');

    const still = card('still');
    expect(still).toContain("Now you&#x27;re in the know.");
    expect(still).toContain('story-static');
    expect(still).not.toContain('<button');

    expect(card()).not.toContain('story-');

    expect(readFileSync('app/login/page.tsx', 'utf8')).toMatch(/<AuthCard[^>]* story="play">/);
    expect(readFileSync('app/register/page.tsx', 'utf8')).toMatch(/story="still"/);
  });

  it('has one dot per scene that jumps to it, each labeled with its caption', () => {
    const html = renderToStaticMarkup(React.createElement(SignInStory));
    CAPTIONS.forEach((caption, i) => {
      const label = `Show scene ${i + 1} of 5: ${caption}`.replace("'", '&#x27;');
      expect(html).toContain(`aria-label="${label}"`);
    });
    expect(html).toMatch(/aria-current="step"[^>]*aria-label|aria-label="Show scene 1 of 5[^"]*"[^>]*aria-current="step"/);
  });

  it('shows a real Salem official, Alice Merkl, on the contact card, by her initial', () => {
    expect(FEATURED_OFFICIAL).toEqual({ name: 'Alice Merkl', title: 'Presiding · Salem City Council' });
    expect(readFileSync('app/components/art/SignInStory.tsx', 'utf8')).not.toMatch(/Priya Raman|Health Director/);
  });

  it('on small screens shows only the captions, with a Pause button, in the strip above the form', () => {
    const html = renderToStaticMarkup(React.createElement(SignInStory, { variant: 'compact' }));
    expect(html).toContain('Pause the sign-in animation');
    expect(html).not.toContain('<svg');

    const card = renderToStaticMarkup(
      React.createElement(AuthCard, { title: 'T', subtitle: 'S', story: 'play', children: null }),
    );
    expect(card).toMatch(/class="[^"]*hidden lg:block/); // full story: wide screens
    expect(card).toMatch(/class="[^"]*lg:hidden/); // captions only: small screens
  });

  it('holds still for people who ask for reduced motion', () => {
    const css = readFileSync('app/globals.css', 'utf8');
    const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain("[class*='story-']");
    expect(readFileSync('app/components/art/SignInStory.tsx', 'utf8')).toContain("matchMedia('(prefers-reduced-motion: reduce)')");
  });
});
