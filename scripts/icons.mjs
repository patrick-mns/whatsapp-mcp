// Renders the app and tray icons from the mascot's SVG. Run with: npx electron scripts/icons.mjs
import { app, BrowserWindow } from 'electron';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const BODY =
  'M66 46 H134 A28 28 0 0 1 162 74 V122 A28 28 0 0 1 134 150 H90 L58 174 L64 150 A28 28 0 0 1 38 122 V74 A28 28 0 0 1 66 46 Z';

// Happy face: closed-eye arcs and a smile, as in the panel.
const FACE = `
  <g fill="none" stroke="#8affc1" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M74 98 Q81 88 88 98" /><path d="M112 98 Q119 88 126 98" />
    <path d="M88 110 Q100 120 112 110" />
  </g>`;

/** App icon: dark rounded tile with the cream speech-bubble bot. macOS-style padding (824 of 1024). */
const appIcon = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <rect x="100" y="100" width="824" height="824" rx="185" fill="#0f1012" />
  <g transform="translate(512 528) scale(3.35) translate(-100 -110)">
    <path d="${BODY}" fill="#fffaf0" stroke="#fffaf0" stroke-width="5" stroke-linejoin="round" />
    <rect x="54" y="62" width="92" height="68" rx="16" fill="#1c1e1d" />
    ${FACE}
  </g>
</svg>`;

/** macOS menu-bar template: black + alpha only; the screen is cut out so it reads at 16 pt. */
const trayTemplate = (px) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="30 38 140 140" width="${px}" height="${px}">
  <defs><mask id="m">
    <path d="${BODY}" fill="#fff" stroke="#fff" stroke-width="8" stroke-linejoin="round" />
    <rect x="58" y="66" width="84" height="60" rx="14" fill="#000" />
    <rect x="76" y="84" width="14" height="22" rx="7" fill="#fff" />
    <rect x="110" y="84" width="14" height="22" rx="7" fill="#fff" />
  </mask></defs>
  <rect x="0" y="0" width="200" height="200" fill="#000" mask="url(#m)" />
</svg>`;

/** Windows tray: the colored mascot. */
const trayColor = (px) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="30 38 140 140" width="${px}" height="${px}">
  <path d="${BODY}" fill="#fffaf0" stroke="#141416" stroke-width="9" stroke-linejoin="round" />
  <rect x="56" y="64" width="88" height="64" rx="15" fill="#1c1e1d" />
  <rect x="76" y="84" width="14" height="22" rx="7" fill="#8affc1" />
  <rect x="110" y="84" width="14" height="22" rx="7" fill="#8affc1" />
</svg>`;

/** Renders at ≥256 px (tiny offscreen windows fail to load) and scales down. */
async function render(svg, px) {
  const size = Math.max(px, 256);
  svg = svg.replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`);
  const w = new BrowserWindow({
    width: size,
    height: size,
    show: false,
    transparent: true,
    frame: false,
    useContentSize: true,
    webPreferences: { offscreen: true },
  });
  const html = `<!doctype html><style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block}</style>${svg}`;
  const dir = mkdtempSync(join(tmpdir(), 'icons-'));
  const file = join(dir, 'icon.html');
  writeFileSync(file, html);
  await w.loadFile(file);
  rmSync(dir, { recursive: true, force: true });
  await new Promise((r) => setTimeout(r, 150));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  w.destroy();
  return img.resize({ width: px, height: px, quality: 'best' }).toPNG();
}

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {}); // windows come and go between renders
app.dock?.hide();
app.whenReady().then(async () => {
  mkdirSync(join(root, 'build'), { recursive: true });
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'build/icon.png'), await render(appIcon, 1024));
  writeFileSync(join(root, 'assets/trayTemplate.png'), await render(trayTemplate(16), 16));
  writeFileSync(join(root, 'assets/trayTemplate@2x.png'), await render(trayTemplate(32), 32));
  writeFileSync(join(root, 'assets/tray.png'), await render(trayColor(32), 32));
  console.log('ícones gerados em build/ e assets/');
  app.quit();
});
