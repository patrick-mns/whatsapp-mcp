import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { DATA_DIR, ensureDataDir } from '../core/config.js';
import { nodeLaunch } from '../core/launch.js';
import { TOOLS, type ToolName } from '../core/tools.js';
import { readDaemonInfo, type DaemonInfo } from '../daemon/info.js';

const VERSION = '0.1.0';

/**
 * stdio MCP server. It holds no WhatsApp connection itself: every tool call goes to the local daemon,
 * which it starts in the background if needed. That way several MCP clients and the UI share one session.
 */
export async function runMcpServer(): Promise<void> {
  let daemon: DaemonInfo | null = null;
  let agentId: string | null = null;
  let clientName = 'cliente MCP';
  let clientVersion: string | null = null;
  let presence: AbortController | null = null;

  let connecting: Promise<DaemonInfo> | null = null;

  /** The daemon, started if needed. While the presence stream is open the daemon is known to be alive. */
  async function getDaemon(): Promise<DaemonInfo> {
    if (daemon && agentId) return daemon;
    connecting ??= (async () => {
      daemon = await ensureDaemon();
      await connectPresence(daemon);
      return daemon;
    })().finally(() => {
      connecting = null;
    });
    return connecting;
  }

  /**
   * Long-lived stream that makes this client show up in the UI's "agentes conectados" list.
   * Resolves once the daemon has assigned an agent id (or after a short timeout).
   */
  function connectPresence(d: DaemonInfo): Promise<void> {
    presence?.abort();
    const ctrl = new AbortController();
    presence = ctrl;
    const qs = new URLSearchParams({ name: clientName, ...(clientVersion ? { version: clientVersion } : {}) });
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 1500);
      const ready = () => { clearTimeout(timer); resolve(); };
      fetch(`http://127.0.0.1:${d.port}/api/agents/connect?${qs}`, {
        headers: { authorization: `Bearer ${d.token}` },
        signal: ctrl.signal,
      })
        .then(async (res) => {
          const reader = res.body!.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const m = buf.match(/event: hello\ndata: (.+)\n/);
            if (m) {
              agentId = JSON.parse(m[1]!).agentId;
              buf = '';
              ready();
            }
          }
          throw new Error('stream closed');
        })
        .catch(() => {
          ready();
          if (presence !== ctrl) return; // replaced by a newer stream
          agentId = null;
          // Daemon went away: bring it back (restarting it if needed) after a short pause.
          setTimeout(() => getDaemon().catch(() => {}), 2000);
        });
    });
  }

  async function callTool(name: ToolName, args: unknown) {
    const d = await getDaemon();
    const res = await fetch(`http://127.0.0.1:${d.port}/api/tools/${name}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${d.token}`,
        'content-type': 'application/json',
        ...(agentId ? { 'x-agent-id': agentId } : {}),
      },
      body: JSON.stringify(name === 'send_audio' ? withAbsolutePath(args) : args ?? {}),
    });
    const data = (await res.json()) as { result?: unknown; error?: string };
    if (data.error) {
      return { isError: true, content: [{ type: 'text' as const, text: `${data.error}\n\nPainel: http://127.0.0.1:${d.port}` }] };
    }
    return { content: [{ type: 'text' as const, text: JSON.stringify(data.result, null, 2) }] };
  }

  const server = new McpServer(
    { name: 'whatsapp-mcp', version: VERSION },
    {
      instructions:
        'Acesso ao WhatsApp pessoal do usuário. Leia conversas à vontade quando for útil para a tarefa. ' +
        'Envie mensagens (send_message), áudios (send_audio) ou marque como lidas (mark_read) só quando o usuário pedir, ' +
        'confirmando destinatário e conteúdo antes. Para áudio, gere o arquivo com a ferramenta de voz que o usuário tiver ' +
        'e passe o caminho para send_audio. Horários vêm no fuso local do usuário.',
    },
  );

  for (const [name, def] of Object.entries(TOOLS) as [ToolName, (typeof TOOLS)[ToolName]][]) {
    server.registerTool(
      name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.shape,
        annotations: {
          title: def.title,
          readOnlyHint: def.readOnly,
          destructiveHint: false,
          openWorldHint: !def.readOnly, // sending reaches other people
        },
      },
      (async (args: unknown) => {
        try {
          return await callTool(name, args);
        } catch (err) {
          return { isError: true, content: [{ type: 'text' as const, text: `Falha ao falar com o daemon do whatsapp-mcp: ${String(err)}` }] };
        }
      }) as never,
    );
  }

  server.server.oninitialized = () => {
    const info = server.server.getClientVersion();
    if (info?.name) clientName = info.name;
    clientVersion = info?.version ?? null;
    getDaemon().catch((err) => console.error(`whatsapp-mcp: ${String(err)}`));
  };

  await server.connect(new StdioServerTransport());
}

/** Returns the running daemon, starting one in the background if none answers. */
export async function ensureDaemon({ openOnPair = true } = {}): Promise<DaemonInfo> {
  const existing = await readDaemonInfo();
  if (existing) return existing;

  ensureDataDir();
  const log = openSync(join(DATA_DIR, 'daemon.log'), 'a');
  // Re-run this same CLI as a detached daemon (as Node, also from inside the Electron app).
  const run = nodeLaunch('daemon', ...(openOnPair ? ['--open-on-pair'] : []));
  const child = spawn(run.command, run.args, {
    detached: true,
    stdio: ['ignore', log, log],
    env: { ...process.env, ...run.env },
    windowsHide: true,
  });
  child.unref();

  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const info = await readDaemonInfo();
    if (info) return info;
  }
  throw new Error(`o daemon não iniciou; veja ${join(DATA_DIR, 'daemon.log')}`);
}

/**
 * The daemon runs elsewhere (other folder, maybe started by the desktop app), so a path the agent gives
 * relative to its own folder, or with ~, is resolved here before it's sent over.
 */
function withAbsolutePath(args: unknown): unknown {
  const a = (args ?? {}) as { path?: unknown };
  if (typeof a.path !== 'string') return a;
  const p = a.path.trim();
  const expanded = p === '~' || p.startsWith('~/') || p.startsWith('~\\') ? join(homedir(), p.slice(1)) : p;
  return { ...a, path: resolve(expanded) };
}
