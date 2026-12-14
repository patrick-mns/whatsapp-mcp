import { useEffect, useState } from 'react';

export type ConnectionStatus = 'starting' | 'waiting_qr' | 'connecting' | 'open' | 'reconnecting' | 'logged_out' | 'replaced';

export interface Agent {
  id: string;
  name: string;
  version: string | null;
  connectedAt: number;
  lastActivityAt: number | null;
  lastTool: string | null;
  toolCalls: number;
}

export interface Status {
  status: ConnectionStatus;
  qr: string | null;
  pairingCode: string | null;
  me: { jid: string; name: string | null } | null;
  lastError: string | null;
  history: { syncing: boolean; progress: number | null };
  stats: { chats: number; contacts: number; messages: number };
  agents: Agent[];
  launch: { command: string; args: string[]; env?: Record<string, string> };
}

/** Injected by the daemon into index.html. In `vite dev` there is no injection: pass ?token= (from ~/.whatsapp-mcp/daemon.json). */
const token =
  document.querySelector<HTMLMetaElement>('meta[name="wa-token"]')?.content ??
  new URLSearchParams(location.search).get('token') ??
  '';

export async function post(path: string, body?: unknown): Promise<void> {
  const res = await fetch(`./api${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
}

/** Live daemon state over SSE. `null` until the first event; `offline` when the daemon can't be reached. */
export function useStatus(): { status: Status | null; offline: boolean } {
  const [status, setStatus] = useState<Status | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const es = new EventSource(`./api/events?token=${encodeURIComponent(token)}`);
    es.addEventListener('status', (e) => {
      setOffline(false);
      setStatus(JSON.parse((e as MessageEvent).data));
    });
    es.addEventListener('agents', (e) => {
      const agents = JSON.parse((e as MessageEvent).data) as Agent[];
      setStatus((s) => (s ? { ...s, agents } : s));
    });
    es.onerror = () => setOffline(true);
    es.onopen = () => setOffline(false);
    return () => es.close();
  }, []);

  return { status, offline };
}

/** Re-renders every `ms` so relative times stay fresh. */
export function useNow(ms = 15_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
