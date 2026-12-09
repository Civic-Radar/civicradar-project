// Team add-on, YA: dark mode. A switch in the sidebar sets data-theme on <html>;
// globals.css swaps every color variable; the choice is saved, and with no
// saved choice the app follows the device's light/dark setting.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_KEY, THEME_SCRIPT, applyTheme, currentTheme, preferredTheme, savedTheme } from '../../lib/theme';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};
import ThemeToggle from '../../app/components/ThemeToggle';

// A tiny browser: <html>'s dataset and classes, localStorage, and the device setting.
function fakeBrowser({ deviceDark = false, stored = {} as Record<string, string>, storageBlocked = false } = {}) {
  const classes = new Set<string>();
  const html = {
    dataset: {} as Record<string, string>,
    classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) },
  };
  const store = { ...stored };
  const localStorage = {
    getItem: (k: string) => {
      if (storageBlocked) throw new Error('blocked');
      return k in store ? store[k] : null;
    },
    setItem: (k: string, v: string) => {
      if (storageBlocked) throw new Error('blocked');
      store[k] = v;
    },
  };
  vi.stubGlobal('document', { documentElement: html });
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('window', {
    matchMedia: (q: string) => ({ matches: q.includes('dark') && deviceDark }),
    setTimeout: (fn: () => void) => fn(),
    localStorage,
  });
  return { html, store };
}

beforeEach(() => vi.stubGlobal('React', React));
afterEach(() => vi.unstubAllGlobals());

describe('choosing the theme', () => {
  it('follows the device when nothing is saved', () => {
    fakeBrowser({ deviceDark: true });
    expect(savedTheme()).toBeNull();
    expect(preferredTheme()).toBe('dark');
    fakeBrowser({ deviceDark: false });
    expect(preferredTheme()).toBe('light');
  });

  it('a saved choice wins over the device', () => {
    fakeBrowser({ deviceDark: true, stored: { [THEME_KEY]: 'light' } });
    expect(preferredTheme()).toBe('light');
  });

  it('ignores a saved value that is not light or dark', () => {
    fakeBrowser({ deviceDark: true, stored: { [THEME_KEY]: 'purple' } });
    expect(savedTheme()).toBeNull();
    expect(preferredTheme()).toBe('dark');
  });

  it('switching sets data-theme on <html> and saves the choice', () => {
    const { html, store } = fakeBrowser();
    applyTheme('dark', true);
    expect(html.dataset.theme).toBe('dark');
    expect(currentTheme()).toBe('dark');
    expect(store[THEME_KEY]).toBe('dark');
  });

  it('still switches when storage is blocked', () => {
    const { html } = fakeBrowser({ storageBlocked: true });
    expect(() => applyTheme('dark', true)).not.toThrow();
    expect(html.dataset.theme).toBe('dark');
    expect(savedTheme()).toBeNull();
  });

  it('the <head> script picks the same theme before the page paints', () => {
    for (const [deviceDark, stored, expected] of [
      [true, {}, 'dark'],
      [false, {}, 'light'],
      [true, { [THEME_KEY]: 'light' }, 'light'],
      [false, { [THEME_KEY]: 'dark' }, 'dark'],
    ] as const) {
      const { html } = fakeBrowser({ deviceDark, stored: { ...stored } });
      new Function(THEME_SCRIPT)();
      expect(html.dataset.theme).toBe(expected);
    }
    expect(readFileSync('app/layout.tsx', 'utf8')).toContain('__html: THEME_SCRIPT');
  });
});

describe('the switch and the dark colors', () => {
  it('is a labeled switch in the sidebar, above Log out', () => {
    const html = renderToStaticMarkup(React.createElement(ThemeToggle));
    expect(html).toMatch(/<button[^>]*role="switch"[^>]*aria-checked="false"/);
    expect(html).toContain('Dark mode');

    const sidebar = readFileSync('app/components/Sidebar.tsx', 'utf8');
    expect(sidebar.indexOf('<ThemeToggle />')).toBeGreaterThan(-1);
    expect(sidebar.indexOf('<ThemeToggle />')).toBeLessThan(sidebar.indexOf('onClick={logOut}'));
  });

  it('gives every light color variable a dark value', () => {
    const css = readFileSync('app/globals.css', 'utf8');
    const block = (selector: string) => {
      const start = css.indexOf(selector);
      return css.slice(start, css.indexOf('}', start));
    };
    const names = (text: string) => [...text.matchAll(/(--color-[a-z-]+):/g)].map((m) => m[1]).sort();
    expect(names(block(":root[data-theme='dark'] {"))).toEqual(names(block(':root {')));
  });

  it('leaves no hard-coded light colors in the pages it fixed', () => {
    for (const file of ['app/components/AlertNotifications.tsx', 'app/components/art/SignInStory.tsx', 'app/(app)/directory/[id]/OfficialDetails.tsx', 'app/(app)/setup/SkipSetupButton.tsx']) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/\b(bg|text|ring)-(white|black)\b|bg-\[#|text-\[#|text-(slate|red)-\d/);
    }
  });
});
