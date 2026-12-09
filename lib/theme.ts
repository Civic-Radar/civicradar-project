// Dark mode (team add-on, YA). The theme is "light" or "dark", set as
// data-theme on <html>, where globals.css swaps the color variables. A choice
// made with the switch is saved in localStorage; with no saved choice the app
// follows the device's light/dark setting.

export type Theme = 'light' | 'dark';

export const THEME_KEY = 'civic-radar-theme';

/** The saved choice, or null when none was made (or storage is blocked). */
export function savedTheme(): Theme | null {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

/** The theme to show: the saved choice, else the device's setting. */
export function preferredTheme(): Theme {
  const saved = savedTheme();
  if (saved) return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** The theme on the page right now. */
export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** Shows the theme and, when save is true, remembers it. */
export function applyTheme(theme: Theme, save = false) {
  const root = document.documentElement;
  root.classList.add('theme-fade');
  root.dataset.theme = theme;
  window.setTimeout(() => root.classList.remove('theme-fade'), 300);
  if (!save) return;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage can be blocked; the theme still applies for this visit.
  }
}

// Runs in <head> before the page paints, so a dark page never flashes light.
// It repeats preferredTheme() in plain JavaScript because it runs before React.
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('${THEME_KEY}');if(t!=='light'&&t!=='dark'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';}document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme='light';}})();`;
