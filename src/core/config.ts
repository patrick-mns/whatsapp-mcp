import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Where the session credentials, the local message store and the daemon state live. */
export const DATA_DIR = process.env.WHATSAPP_MCP_DIR ?? join(homedir(), '.whatsapp-mcp');
export const AUTH_DIR = join(DATA_DIR, 'auth');
export const DB_PATH = join(DATA_DIR, 'store.db');
/** Written by the running daemon: { pid, port, token }. Readable only by the user. */
export const DAEMON_FILE = join(DATA_DIR, 'daemon.json');

/** Port for the local daemon (API + UI). 0 picks a free one. */
export const DAEMON_PORT = Number(process.env.WHATSAPP_MCP_PORT ?? 47321);

/** Pino log level for Baileys. Logs always go to stderr, never stdout (stdout is the MCP channel). */
export const LOG_LEVEL = process.env.WHATSAPP_MCP_LOG_LEVEL ?? 'warn';

export function ensureDataDir(): void {
  // 0o700: the folder holds the keys to the WhatsApp account.
  mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });
}
