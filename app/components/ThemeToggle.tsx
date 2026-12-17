'use client';

import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { THEME_KEY, applyTheme, currentTheme, savedTheme, type Theme } from '../../lib/theme';

// Dark mode switch (team add-on, YA), in the sidebar above Log out. Turning it
// on or off saves the choice; until then the app follows the device setting,
// and keeps following it if the device switches between light and dark.
export default function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    setTheme(currentTheme());

    // No saved choice: follow the device when it changes.
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onDeviceChange = (event: MediaQueryListEvent) => {
      if (savedTheme()) return;
      const next: Theme = event.matches ? 'dark' : 'light';
      applyTheme(next);
      setTheme(next);
    };
    // Another tab changed the theme.
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_KEY) return;
      const next = savedTheme();
      if (!next) return;
      applyTheme(next);
      setTheme(next);
    };
    media?.addEventListener('change', onDeviceChange);
    window.addEventListener('storage', onStorage);
    return () => {
      media?.removeEventListener('change', onDeviceChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const dark = theme === 'dark';

  function toggle() {
    const next: Theme = dark ? 'light' : 'dark';
    applyTheme(next, true);
    setTheme(next);
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      data-tour="theme"
      onClick={toggle}
      className={`flex min-h-12 w-full items-center gap-3 rounded-md p-3 text-left text-sm font-medium text-sidebar-muted transition-colors hover:bg-sidebar-active hover:text-on-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-on-dark ${className}`}
    >
      {dark ? (
        <Moon className="h-5 w-5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
      ) : (
        <Sun className="h-5 w-5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
      )}
      <span className="flex-1">Dark mode</span>
      {/* The switch's track and knob. */}
      <span
        aria-hidden="true"
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${dark ? 'bg-accent' : 'bg-sidebar-active'}`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-on-dark shadow transition-all ${dark ? 'left-[18px]' : 'left-0.5'}`}
        />
      </span>
    </button>
  );
}
