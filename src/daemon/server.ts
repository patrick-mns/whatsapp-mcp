import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DAEMON_FILE, DAEMON_PORT, DATA_DIR, DB_PATH, ensureDataDir } from '../core/config.js';
import { Store } from '../core/store.js';
import { isToolName, runTool } from '../core/tools.js';
import { WhatsAppClient } from '../core/whatsapp.js';
import { APP_ROOT, IN_ELECTRON, nodeLaunch } from '../core/launch.js';
import { AgentRegistry } from './agents.js';
import { readDaemonInfo } from './info.js';

const LOCK_FILE = join(DATA_DIR, 'daemon.lock');
const here = dirname(fileURLToPath(import.meta.url));
/** Built UI: dist/ui next to dist/daemon when compiled, or <repo>/dist/ui when run from src with tsx. */
const UI_DIR = [join(here, '../ui'), join(here, '../../dist/ui')].find((d) => existsSync(join(d, 'index.html')));

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

export interface DaemonOptions {
  /** Open the UI in the browser when the account needs pairing (used when an MCP client auto-starts the daemon). */
  openOnPair?: boolean;
}

export async function runDaemon(opts: DaemonOptions = {}): Promise<void> {
  ensureDataDir();
  const running = await readDaemonInfo();
  if (running) {
    console.error(`whatsapp-mcp: o daemon já está rodando (pid ${running.pid}) em http://127.0.0.1:${running.port}`);
    process.exit(0);
  }
  // Two MCP clients may start a daemon at the same moment; only one may own the WhatsApp session.
  if (!acquireLock()) {
    console.error('whatsapp-mcp: outro daemon está iniciando; saindo.');
    process.exit(0);
  }

  const store = new Store(DB_PATH);
  const wa = new WhatsAppClient(store);
  const agents = new AgentRegistry();
  const token = randomBytes(24).toString('base64url');
  const sseClients = new Set<ServerResponse>();

  const broadcast = (event: string, data: unknown) => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) res.write(payload);
  };
  // How an MCP client should launch this server; shown in the UI so it can be copied.
  const launch = nodeLaunch();
  const statusPayload = () => ({ ...wa.status, stats: store.stats(), agents: agents.list(), launch });
  wa.on('status', () => broadcast('status', statusPayload()));
  agents.on('change', (list) => broadcast('agents', list));

  let port = 0;
  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (!res.headersSent) json(res, 500, { error: String(err?.message ?? err) });
      else res.end();
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // DNS-rebinding guard: only answer requests addressed to this machine.
    const host = req.headers.host ?? '';
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return json(res, 403, { error: 'host not allowed' });

    const url = new URL(req.url ?? '/', `http://${host}`);

    if (url.pathname === '/health') return json(res, 200, { ok: true, pid: process.pid });

    if (url.pathname.startsWith('/api/')) {
      if (!authorized(req, url)) return json(res, 401, { error: 'unauthorized' });
      return api(req, res, url);
    }
    return serveUi(res, url.pathname);
  }

  function authorized(req: IncomingMessage, url: URL): boolean {
    const header = req.headers.authorization?.replace(/^Bearer /, '');
    // EventSource can't send headers, so SSE passes the token in the query string.
    const given = header ?? url.searchParams.get('token') ?? '';
    const a = Buffer.from(given);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const path = url.pathname.slice('/api'.length);

    if (req.method === 'GET' && path === '/status') return json(res, 200, statusPayload());

    if (req.method === 'GET' && path === '/events') {
      sse(res);
      res.write(`event: status\ndata: ${JSON.stringify(statusPayload())}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // An MCP client holds this stream open for as long as it is connected.
    if (req.method === 'GET' && path === '/agents/connect') {
      const agent = agents.add(url.searchParams.get('name') || 'cliente MCP', url.searchParams.get('version'));
      sse(res);
      res.write(`event: hello\ndata: ${JSON.stringify({ agentId: agent.id })}\n\n`);
      req.on('close', () => agents.remove(agent.id));
      return;
    }

    const dismiss = path.match(/^\/agents\/([\w-]+)\/dismiss$/)?.[1];
    if (req.method === 'POST' && dismiss) {
      return agents.dismiss(dismiss) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'agente não encontrado' });
    }

    if (req.method === 'POST' && path === '/pairing-code') {
      const { phone } = (await body(req)) as { phone?: string };
      if (!phone || phone.replace(/\D/g, '').length < 10) return json(res, 400, { error: 'Informe o número com DDI e DDD, ex.: 5511999999999.' });
      await wa.requestPairingCode(phone);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && path === '/logout') {
      await wa.logout();
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && path === '/reconnect') {
      await wa.reconnect();
      return json(res, 200, { ok: true });
    }

    const tool = path.match(/^\/tools\/([a-z_]+)$/)?.[1];
    if (req.method === 'POST' && tool) {
      if (!isToolName(tool)) return json(res, 404, { error: `ferramenta desconhecida: ${tool}` });
      const agentId = req.headers['x-agent-id'];
      agents.touch(typeof agentId === 'string' ? agentId : undefined, tool);
      try {
        const result = await runTool(tool, await body(req), { store, wa });
        return json(res, 200, { result });
      } catch (err) {
        const message = err instanceof Error ? (err.name === 'ZodError' ? `Argumentos inválidos: ${err.message}` : err.message) : String(err);
        return json(res, 200, { error: message });
      }
    }

    return json(res, 404, { error: 'not found' });
  }

  async function serveUi(res: ServerResponse, pathname: string): Promise<void> {
    if (!UI_DIR) {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('UI não compilada. Rode `npm run build` no projeto whatsapp-mcp.');
      return;
    }
    const rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
    let file = join(UI_DIR, rel);
    if (!file.startsWith(UI_DIR + sep) || !existsSync(file) || rel === '') file = join(UI_DIR, 'index.html');
    let content: Buffer | string = await readFile(file);
    const isIndex = file.endsWith('index.html');
    if (isIndex) {
      // The page reads the token from here. Other websites can't read this response (no CORS headers).
      content = content.toString('utf8').replace('</head>', `<meta name="wa-token" content="${token}"></head>`);
    }
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': isIndex ? 'no-store' : 'public, max-age=31536000, immutable',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
    });
    res.end(content);
  }

  port = await listen(server, DAEMON_PORT);
  await writeFile(DAEMON_FILE, JSON.stringify({ pid: process.pid, port, token }), { mode: 0o600 });
  console.error(`whatsapp-mcp: daemon rodando em http://127.0.0.1:${port}`);

  let opened = false;
  wa.on('status', (s) => {
    // Open the panel only if nobody has it open already (e.g. the desktop app window).
    if (opts.openOnPair && process.env.WHATSAPP_MCP_OPEN_UI !== '0' && !opened && s.status === 'waiting_qr' && sseClients.size === 0) {
      opened = true;
      if (IN_ELECTRON) openApp();
      else openBrowser(`http://127.0.0.1:${port}`);
    }
  });

  await wa.start();

  const shutdown = async () => {
    await wa.stop();
    // Only remove the file if it is still ours.
    const info = (() => { try { return JSON.parse(readFileSync(DAEMON_FILE, 'utf8')); } catch { return null; } })();
    if (info?.pid === process.pid) await rm(DAEMON_FILE, { force: true });
    for (const r of sseClients) r.end();
    server.close();
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

function acquireLock(): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(LOCK_FILE, String(process.pid), { flag: 'wx', mode: 0o600 });
      process.on('exit', () => {
        try {
          if (readFileSync(LOCK_FILE, 'utf8') === String(process.pid)) unlinkSync(LOCK_FILE);
        } catch {}
      });
      return true;
    } catch {
      const pid = Number(readFileSync(LOCK_FILE, 'utf8'));
      try {
        process.kill(pid, 0);
        return false; // holder is alive
      } catch {
        unlinkSync(LOCK_FILE); // stale lock, try again
      }
    }
  }
  return false;
}

function listen(server: ReturnType<typeof createServer>, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && port !== 0) {
        server.off('error', onError);
        listen(server, 0).then(resolve, reject);
      } else reject(err);
    };
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', onError);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

function sse(res: ServerResponse): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
  res.on('close', () => clearInterval(ping));
}

function json(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 1_000_000) throw new Error('corpo da requisição grande demais');
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

export function openBrowser(url: string): void {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

/** Opens the desktop app's window (a running instance just shows itself; see the single-instance lock). */
function openApp(): void {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  // The packaged app ignores APP_ROOT (it always runs its own resources); in dev it is the app to load.
  spawn(process.execPath, [APP_ROOT], { stdio: 'ignore', detached: true, env }).on('error', () => {}).unref();
}
