import { useCallback, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'clipcli-theme';

function getInitialTheme(): Theme {
  if (typeof window === 'undefined') return 'dark';
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Ignore storage access failures in private contexts
  }
  if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);

  useEffect(() => {
    const root = document.documentElement;
    // Disable transitions only while the palette changes. Independent color
    // transitions can temporarily leave text against the previous background.
    root.classList.add('theme-switching');
    root.classList.toggle('dark', theme === 'dark');
    root.classList.toggle('light', theme === 'light');

    // Give the browser one painted frame with the complete new palette before
    // restoring the normal hover, focus, and interaction transitions.
    let restoreFrame = 0;
    const themeFrame = window.requestAnimationFrame(() => {
      restoreFrame = window.requestAnimationFrame(() => {
        root.classList.remove('theme-switching');
      });
    });
    return () => {
      window.cancelAnimationFrame(themeFrame);
      window.cancelAnimationFrame(restoreFrame);
      root.classList.remove('theme-switching');
    };
  }, [theme]);

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!media) return;

    const handleChange = (e: MediaQueryListEvent) => {
      try {
        if (window.localStorage.getItem(STORAGE_KEY)) return;
      } catch {
        // Ignore
      }
      setTheme(e.matches ? 'dark' : 'light');
    };

    media.addEventListener?.('change', handleChange);
    return () => media.removeEventListener?.('change', handleChange);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, []);

  return { theme, toggleTheme };
}
