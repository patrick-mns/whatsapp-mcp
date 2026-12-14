import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter-tight/latin-400.css';
import '@fontsource/inter-tight/latin-500.css';
import '@fontsource/inter-tight/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import { App } from './App';
import { applySavedTheme } from './theme';
import './styles.css';

applySavedTheme();
// Inside the macOS app the window has no title bar: the panel's top bar takes its place.
if (new URLSearchParams(location.search).get('shell') === 'mac') document.documentElement.classList.add('shell-mac');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
