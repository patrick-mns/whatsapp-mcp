import { readFile } from 'node:fs/promises';
import { DAEMON_FILE } from '../core/config.js';

export interface DaemonInfo {
  pid: number;
  port: number;
  token: string;
}

/** Returns the running daemon's address, or null when none answers. */
export async function readDaemonInfo(): Promise<DaemonInfo | null> {
  let info: DaemonInfo;
  try {
    info = JSON.parse(await readFile(DAEMON_FILE, 'utf8'));
  } catch {
    return null;
  }
  try {
    process.kill(info.pid, 0);
  } catch {
    return null; // stale file from a daemon that died
  }
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/health`, { signal: AbortSignal.timeout(1500) });
    const data = (await res.json()) as { pid?: number };
    return data.pid === info.pid ? info : null;
  } catch {
    return null;
  }
}
