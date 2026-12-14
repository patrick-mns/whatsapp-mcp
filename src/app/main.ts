/**
 * Desktop app (Electron). The app is only a shell: the WhatsApp connection lives in the same detached daemon
 * the CLI uses, so agents keep working with the window closed and even after the app quits.
 *
 * The app's binary doubles as Node: with ELECTRON_RUN_AS_NODE=1 it runs dist/index.js (daemon or MCP server).
 */
import { app, BrowserWindow, Menu, nativeImage, nativeTheme, shell, Tray } from 'electron';
import { join } from 'node:path';
import { readDaemonInfo } from '../daemon/info.js';
import { ensureDaemon } from '../mcp/server.js';

const ASSETS = join(app.getAppPath(), 'assets');
const isMac = process.platform === 'darwin';

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setName('WhatsApp MCP');
  app.on('second-instance', () => void showWindow());
  app.on('activate', () => void showWindow());
  app.on('before-quit', () => {
    quitting = true;
  });
  // Closing the window keeps the app in the tray / menu bar.
  app.on('window-all-closed', () => {});

  app.whenReady().then(async () => {
    createTray();
    // When started with the computer (Windows passes --hidden), just bring the service up quietly.
    if (process.argv.includes('--hidden')) await ensureDaemon({ openOnPair: false }).catch(() => {});
    else await showWindow();
    // Keep the daemon up while the app runs (it can die if the machine sleeps for long, or be stopped by hand).
    setInterval(async () => {
      if (!(await readDaemonInfo())) await ensureDaemon({ openOnPair: false }).catch(() => {});
    }, 10_000).unref();
  });
}

async function showWindow(): Promise<void> {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }

  win = new BrowserWindow({
    width: 1180,
    height: 860,
    minWidth: 420,
    minHeight: 560,
    title: 'WhatsApp MCP',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0c0e' : '#f2f3f5',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.on('closed', () => {
    win = null;
  });

  // Links that leave the panel open in the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('http://127.0.0.1:')) {
      e.preventDefault();
      if (/^https?:/.test(url)) void shell.openExternal(url);
    }
  });

  try {
    const d = await ensureDaemon({ openOnPair: false });
    await win.loadURL(`http://127.0.0.1:${d.port}/`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(errorPage(msg))}`);
  }
}

function createTray(): void {
  const icon = isMac
    ? nativeImage.createFromPath(join(ASSETS, 'trayTemplate.png'))
    : nativeImage.createFromPath(join(ASSETS, 'tray.png'));
  if (isMac) icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip('WhatsApp MCP');
  if (!isMac) tray.on('click', () => void showWindow());

  const build = () =>
    Menu.buildFromTemplate([
      { label: 'Abrir painel', click: () => void showWindow() },
      { type: 'separator' },
      {
        label: 'Abrir ao iniciar o computador',
        type: 'checkbox',
        checked: app.getLoginItemSettings().openAtLogin,
        click: (item) => {
          app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] });
        },
      },
      { type: 'separator' },
      { label: 'Sair', role: 'quit' },
    ]);
  tray.setContextMenu(build());
}

function errorPage(message: string): string {
  const esc = message.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
  return `<!doctype html><meta charset="utf-8"><title>WhatsApp MCP</title>
<body style="font:16px/1.6 system-ui;background:#f2f3f5;color:#0f1012;display:grid;place-items:center;height:100vh;margin:0">
<div style="background:#fff;border-radius:28px;padding:44px;max-width:520px">
<h2 style="margin:0 0 8px">Não consegui iniciar o serviço.</h2>
<p style="color:#4a4d55;margin:0 0 16px">Feche e abra o app de novo. Se continuar, veja o arquivo <code>~/.whatsapp-mcp/daemon.log</code>.</p>
<pre style="background:#f6f7f8;padding:12px;border-radius:12px;white-space:pre-wrap">${esc}</pre></div>`;
}
