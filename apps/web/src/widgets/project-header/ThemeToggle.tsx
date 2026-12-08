'use client';

import * as React from 'react';
import { Icon } from '@procli/ui';

export type ThemeChoice = 'light' | 'dark';

const STORAGE_KEY = 'procli.theme';

function applyTheme(theme: ThemeChoice): void {
  document.documentElement.dataset.theme = theme;
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* Storage can be unavailable; the choice then lasts for the session only. */
  }
}

/** Light/dark switch. The chosen theme is stamped on the root element. */
export function ThemeToggle(): React.JSX.Element {
  const [theme, setTheme] = React.useState<ThemeChoice>('light');

  React.useEffect(() => {
    const current = document.documentElement.dataset.theme;
    setTheme(current === 'dark' ? 'dark' : 'light');
  }, []);

  function choose(next: ThemeChoice): void {
    setTheme(next);
    applyTheme(next);
  }

  return (
    <div className="pc-themetoggle" role="group" aria-label="Colour theme">
      <button
        type="button"
        className="pc-themetoggle__option"
        aria-pressed={theme === 'light'}
        onClick={() => choose('light')}
      >
        <Icon name="sun" size={17} label="Light theme" />
      </button>
      <button
        type="button"
        className="pc-themetoggle__option"
        aria-pressed={theme === 'dark'}
        onClick={() => choose('dark')}
      >
        <Icon name="moon" size={17} label="Dark theme" />
      </button>
    </div>
  );
}
