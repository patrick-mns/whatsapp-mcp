import { useEffect, useState } from 'react';

type Theme = 'light' | 'dark';
const KEY = 'wa-theme';
const media = window.matchMedia('(prefers-color-scheme: dark)');

function stored(): Theme | null {
  try {
    const t = localStorage.getItem(KEY);
    return t === 'light' || t === 'dark' ? t : null;
  } catch {
    return null;
  }
}

/** Applies the saved choice before React renders, so the page doesn't flash the other theme. */
export function applySavedTheme(): void {
  const t = stored();
  if (t) document.documentElement.dataset.theme = t;
}

/** Sun/moon button. Without a saved choice the page follows the system theme. */
export function ThemeToggle() {
  const [choice, setChoice] = useState<Theme | null>(stored);
  const [systemDark, setSystemDark] = useState(media.matches);

  useEffect(() => {
    const onChange = () => setSystemDark(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const current: Theme = choice ?? (systemDark ? 'dark' : 'light');
  const next: Theme = current === 'dark' ? 'light' : 'dark';

  const toggle = () => {
    // Picking the system's own theme goes back to "follow the system".
    const systemTheme: Theme = systemDark ? 'dark' : 'light';
    const value = next === systemTheme ? null : next;
    try {
      if (value) localStorage.setItem(KEY, value);
      else localStorage.removeItem(KEY);
    } catch {}
    if (value) document.documentElement.dataset.theme = value;
    else delete document.documentElement.dataset.theme;
    setChoice(value);
  };

  const label = next === 'dark' ? 'Usar tema escuro' : 'Usar tema claro';
  return (
    <button className="theme-btn" onClick={toggle} title={label} aria-label={label}>
      {current === 'dark' ? (
        <svg viewBox="0 0 20 20" aria-hidden>
          <circle cx="10" cy="10" r="3.6" />
          <path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M4.7 15.3 6 14M14 6l1.3-1.3" />
        </svg>
      ) : (
        <svg viewBox="0 0 20 20" aria-hidden>
          <path d="M15.8 12.6A6.6 6.6 0 0 1 7.4 4.2a6.6 6.6 0 1 0 8.4 8.4Z" />
        </svg>
      )}
    </button>
  );
}
