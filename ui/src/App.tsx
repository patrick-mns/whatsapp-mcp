import { useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { post, useNow, useStatus, type Agent, type Status } from './api';

export function App() {
  const { status, offline } = useStatus();

  return (
    <div className="page">
      <header className="bar">
        <span className="wordmark">whatsapp-mcp</span>
        {status && <StatusText status={status} offline={offline} />}
      </header>

      {offline && !status ? (
        <Notice title="Daemon parado">
          Rode <code>whatsapp-mcp ui</code> no terminal para iniciar.
        </Notice>
      ) : !status ? (
        <Notice title="Carregando…" />
      ) : status.status === 'open' ? (
        <Connected status={status} />
      ) : status.status === 'replaced' ? (
        <Replaced />
      ) : status.status === 'waiting_qr' ? (
        <Pairing status={status} />
      ) : (
        <Notice title={status.status === 'reconnecting' ? 'Reconectando…' : 'Conectando…'}>
          {status.lastError && <span className="muted">{status.lastError}</span>}
        </Notice>
      )}
    </div>
  );
}

function StatusText({ status, offline }: { status: Status; offline: boolean }) {
  const [label, tone] = offline
    ? ['daemon offline', 'bad']
    : status.status === 'open'
      ? ['conectado', 'ok']
      : status.status === 'waiting_qr'
        ? ['aguardando pareamento', 'idle']
        : status.status === 'replaced'
          ? ['sessão substituída', 'bad']
          : ['conectando', 'idle'];
  return (
    <span className={`state ${tone}`}>
      <i aria-hidden />
      {label}
    </span>
  );
}

function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <section className="notice">
      <h1>{title}</h1>
      {children && <p>{children}</p>}
    </section>
  );
}

/* ───────────── Pareamento ───────────── */

function Pairing({ status }: { status: Status }) {
  const [mode, setMode] = useState<'qr' | 'phone'>('qr');

  return (
    <section className="pairing">
      <div className="pairing-text">
        <h1>Conecte o WhatsApp deste computador</h1>
        <ol className="steps">
          <li>Abra o WhatsApp no celular.</li>
          <li>Vá em <b>Configurações → Aparelhos conectados</b>.</li>
          <li>Toque em <b>Conectar um aparelho</b>.</li>
          <li>{mode === 'qr' ? 'Escaneie o código ao lado.' : <>Toque em <b>Conectar com número</b> e digite o código.</>}</li>
        </ol>
        <p className="fine">
          As mensagens ficam só neste computador, em <code>~/.whatsapp-mcp</code>. A conexão usa o protocolo do
          WhatsApp Web e não é oficial.
        </p>
      </div>

      <div className="pairing-box">
        {mode === 'qr' ? <QrCode value={status.qr} /> : <PhonePairing code={status.pairingCode} />}
        <button className="text-btn" onClick={() => setMode(mode === 'qr' ? 'phone' : 'qr')}>
          {mode === 'qr' ? 'Usar número de telefone' : 'Usar QR code'}
        </button>
      </div>
    </section>
  );
}

function QrCode({ value }: { value: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (value && canvas.current) {
      QRCode.toCanvas(canvas.current, value, { width: 248, margin: 0, color: { dark: '#141414', light: '#ffffff' } });
    }
  }, [value]);
  return <div className="qr">{value ? <canvas ref={canvas} aria-label="QR code para parear" /> : <span className="muted">gerando…</span>}</div>;
}

function PhonePairing({ code }: { code: string | null }) {
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (code) {
    return (
      <div className="qr code-box">
        <span className="label">código</span>
        <span className="code">{code.slice(0, 4)}-{code.slice(4)}</span>
      </div>
    );
  }

  return (
    <form
      className="qr phone-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await post('/pairing-code', { phone });
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="label" htmlFor="phone">número com DDI</label>
      <input id="phone" inputMode="tel" autoComplete="tel" placeholder="55 11 99999 9999" value={phone} onChange={(e) => setPhone(e.target.value)} />
      {error && <p className="error">{error}</p>}
      <button className="btn solid" disabled={busy || phone.replace(/\D/g, '').length < 10}>
        {busy ? 'Gerando…' : 'Gerar código'}
      </button>
    </form>
  );
}

function Replaced() {
  const [busy, setBusy] = useState(false);
  return (
    <Notice title="Sessão aberta em outro lugar">
      Outro programa usou as mesmas credenciais e esta conexão caiu.{' '}
      <button className="btn" disabled={busy} onClick={() => { setBusy(true); post('/reconnect').finally(() => setBusy(false)); }}>
        Reconectar aqui
      </button>
    </Notice>
  );
}

/* ───────────── Conectado ───────────── */

function Connected({ status }: { status: Status }) {
  const now = useNow();
  const phone = status.me?.jid.split('@')[0];
  const fmt = (n: number) => n.toLocaleString('pt-BR');

  return (
    <>
      <Row label="Conta">
        <div className="account">
          <div>
            <div className="strong">{status.me?.name ?? 'Conta conectada'}</div>
            <div className="muted mono">{phone ? formatPhone(phone) : ''}</div>
          </div>
          <LogoutButton />
        </div>
      </Row>

      <Row label="Histórico">
        <span>
          {status.history.syncing
            ? `Sincronizando${status.history.progress != null ? ` (${status.history.progress}%)` : '…'}`
            : `${fmt(status.stats.chats)} conversas, ${fmt(status.stats.messages)} mensagens`}
        </span>
      </Row>

      <Row label="Conectar agente">
        <ConnectAgent launch={status.launch} />
      </Row>

      <Row label={`Agentes · ${status.agents.length}`}>
        {status.agents.length === 0 ? (
          <p className="muted">Nenhum agente conectado. Ele aparece aqui assim que se conectar.</p>
        ) : (
          <AgentTable agents={status.agents} now={now} />
        )}
      </Row>
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="row">
      <h2 className="label">{label}</h2>
      <div className="row-body">{children}</div>
    </section>
  );
}

function AgentTable({ agents, now }: { agents: Agent[]; now: number }) {
  return (
    <table className="agents">
      <thead>
        <tr>
          <th>Agente</th>
          <th>Última ação</th>
          <th className="num">Chamadas</th>
          <th className="num">Conectado</th>
        </tr>
      </thead>
      <tbody>
        {agents.map((a) => {
          const active = a.lastActivityAt != null && now - a.lastActivityAt < 60_000;
          return (
            <tr key={a.id}>
              <td>
                <span className={`tick ${active ? 'on' : ''}`} aria-label={active ? 'ativo agora' : 'ocioso'} />
                <span className="strong">{prettyName(a.name)}</span>
                {a.version && <span className="muted mono small"> {a.version}</span>}
              </td>
              <td className="muted">
                {a.lastActivityAt ? <><span className="mono">{a.lastTool}</span>, {ago(a.lastActivityAt, now)}</> : '—'}
              </td>
              <td className="num mono">{a.toolCalls}</td>
              <td className="num muted">{ago(a.connectedAt, now)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Prompt the user pastes into any agent so it configures this MCP server by itself. */
function agentPrompt(launch: Status['launch']): string {
  const argv = [launch.command, ...launch.args];
  const config = JSON.stringify({ mcpServers: { whatsapp: { command: launch.command, args: launch.args } } }, null, 2);
  return `Configure o servidor MCP "whatsapp" para você ter acesso ao meu WhatsApp. Ele roda localmente via stdio:

  command: ${launch.command}
  args: ${JSON.stringify(launch.args)}

Se você for o Claude Code, rode:
  claude mcp add whatsapp --scope user -- ${argv.map(shellQuote).join(' ')}

Em outro cliente (Claude Desktop, Cursor, Windsurf, VS Code), adicione à configuração de MCP:
${config.replace(/^/gm, '  ')}

Se precisar reiniciar para carregar o servidor, me avise. Depois chame whatsapp_status e me diga qual conta está conectada.

Pode ler minhas conversas quando ajudar na tarefa. Só use send_message ou mark_read quando eu pedir, e confirme comigo destinatário e texto antes de enviar.`;
}

function ConnectAgent({ launch }: { launch: Status['launch'] }) {
  const prompt = agentPrompt(launch);
  const command = `claude mcp add whatsapp --scope user -- ${[launch.command, ...launch.args].map(shellQuote).join(' ')}`;

  return (
    <div className="connect">
      <p>Cole este prompt no seu agente (Claude Code, Cursor, Claude Desktop…) e ele se configura sozinho.</p>
      <div className="doc">
        <div className="doc-bar">
          <span className="mono small muted">prompt</span>
          <CopyButton text={prompt} label="Copiar prompt" solid />
        </div>
        <pre>{prompt}</pre>
      </div>
      <div className="cmd">
        <span className="muted small">Ou, no terminal:</span>
        <code title={command}>{command}</code>
        <CopyButton text={command} label="Copiar" />
      </div>
    </div>
  );
}

function CopyButton({ text, label, solid }: { text: string; label: string; solid?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className={`btn ${solid ? 'solid' : ''}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          // Clipboard API blocked: fall back to a hidden textarea.
          const ta = Object.assign(document.createElement('textarea'), { value: text });
          document.body.append(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      }}
    >
      {copied ? 'Copiado' : label}
    </button>
  );
}

function LogoutButton() {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) return <button className="text-btn" onClick={() => setConfirming(true)}>Desconectar</button>;
  return (
    <span className="confirm">
      <span className="small">Desparear este computador?</span>
      <button className="btn danger" onClick={() => post('/logout')}>Desparear</button>
      <button className="text-btn" onClick={() => setConfirming(false)}>Cancelar</button>
    </span>
  );
}

/* ───────────── helpers ───────────── */

const KNOWN: Record<string, string> = {
  'claude-code': 'Claude Code',
  'claude-ai': 'Claude',
  'claude-desktop': 'Claude Desktop',
  cursor: 'Cursor',
  'cursor-vscode': 'Cursor',
  'visual-studio-code': 'VS Code',
  windsurf: 'Windsurf',
};

function prettyName(name: string): string {
  return KNOWN[name.toLowerCase()] ?? name.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function ago(ts: number, now: number): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return 'agora';
  const m = Math.round(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `há ${h} h`;
  return `há ${Math.round(h / 24)} d`;
}

function formatPhone(digits: string): string {
  const m = digits.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `+55 ${m[1]} ${m[2]}-${m[3]}` : `+${digits}`;
}

function shellQuote(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}
