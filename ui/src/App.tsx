import { useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { post, useNow, useStatus, type Agent, type Status } from './api';
import { Bot, type Mood } from './Bot';
import { LocalSketch, PlugSketch, SketchDefs } from './Sketches';
import { Switchboard } from './Switchboard';
import { brandFor } from './brands';

export function App() {
  const { status, offline } = useStatus();

  return (
    <div className="page">
      <SketchDefs />
      <header className="bar">
        <span className="wordmark">
          <Bot size={28} mood={offline ? 'sleep' : 'idle'} className="mini" />
          whatsapp-mcp
        </span>
        {status && <StatusText status={status} offline={offline} />}
      </header>

      {offline ? (
        <Notice title="Daemon parado." mood="sleep">
          Rode <code>whatsapp-mcp ui</code> no terminal para iniciar.
        </Notice>
      ) : !status ? (
        <Notice title="Carregando…" mood="thinking" />
      ) : status.status === 'open' ? (
        <Connected status={status} />
      ) : status.status === 'replaced' ? (
        <Replaced />
      ) : status.status === 'waiting_qr' ? (
        <Pairing status={status} />
      ) : (
        <Notice title={status.status === 'reconnecting' ? 'Reconectando…' : 'Conectando…'} mood="thinking">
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

function Notice({ title, mood, children }: { title: string; mood: Mood; children?: ReactNode }) {
  return (
    <section className="card notice">
      <Bot mood={mood} size={190} />
      <h1>{title}</h1>
      {children && <p>{children}</p>}
    </section>
  );
}

/* ───────────── Pareamento ───────────── */

function Pairing({ status }: { status: Status }) {
  const [mode, setMode] = useState<'qr' | 'phone'>('qr');

  return (
    <div className="bento">
      <section className="card wide split">
        <div className="card-text">
          <h1>Conecte seu WhatsApp.</h1>
          <p className="lead">Pareie este computador como um aparelho conectado. Depois, qualquer agente que você ligar aqui consegue ler e responder suas conversas.</p>
          <ol className="steps">
            <li>Abra o WhatsApp no celular.</li>
            <li>Vá em <b>Configurações → Aparelhos conectados</b>.</li>
            <li>Toque em <b>Conectar um aparelho</b>.</li>
            <li>{mode === 'qr' ? 'Escaneie o código.' : <>Toque em <b>Conectar com número</b> e digite o código.</>}</li>
          </ol>
        </div>

        <div className="pairing-box">
          <div className="qr-wrap">
            <Bot mood={mode === 'qr' ? 'peek' : status.pairingCode ? 'happy' : 'thinking'} size={132} className="peeker" />
            {mode === 'qr' ? <QrCode value={status.qr} /> : <PhonePairing code={status.pairingCode} />}
          </div>
          <button className="text-btn" onClick={() => setMode(mode === 'qr' ? 'phone' : 'qr')}>
            {mode === 'qr' ? 'Usar número de telefone' : 'Usar QR code'}
          </button>
        </div>
      </section>

      <section className="card">
        <h2>Fica tudo aqui.</h2>
        <p>As mensagens ficam em <code>~/.whatsapp-mcp</code>, neste computador. Nada vai para a nuvem.</p>
        <LocalSketch />
      </section>
      <section className="card span-2 note-card">
        <h2>Não é oficial.</h2>
        <p>A conexão usa o protocolo do WhatsApp Web, como um navegador faria. Use na sua própria conta e com moderação: envio em massa pode fazer o número ser bloqueado.</p>
      </section>
    </div>
  );
}

function QrCode({ value }: { value: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (value && canvas.current) {
      QRCode.toCanvas(canvas.current, value, { width: 236, margin: 0, color: { dark: '#111111', light: '#ffffff' } });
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
    <Notice title="Sessão aberta em outro lugar." mood="worried">
      Outro programa usou as mesmas credenciais e esta conexão caiu.{' '}
      <button className="btn solid" disabled={busy} onClick={() => { setBusy(true); post('/reconnect').finally(() => setBusy(false)); }}>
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
  const n = status.agents.length;
  const name = firstName(status.me?.name);

  return (
    <div className="bento">
      <section className="card wide split">
        <div className="card-text">
          <h1>Você pede.<br />Ele abre o WhatsApp.</h1>
          <p className="lead">
            Conecte um agente e ele passa a ler suas conversas, buscar mensagens e responder quando você pedir. Mandar
            mensagem sempre espera o seu sim.
          </p>
        </div>
        <Terminal launch={status.launch} />
      </section>

      <section className="card account-card">
        <h2>{name ? `Oi, ${name}.` : 'Conectado.'}</h2>
        <p>
          <span className="mono">{phone ? formatPhone(phone) : ''}</span>
          <br />
          {status.history.syncing
            ? `Sincronizando histórico${status.history.progress != null ? ` (${status.history.progress}%)` : '…'}`
            : `${fmt(status.stats.chats)} conversas e ${fmt(status.stats.messages)} mensagens.`}
        </p>
        <div className="card-art bot-art">
          <Bot mood="happy" size={170} wave />
        </div>
        <div className="card-foot">
          <span className="muted small">Pode me cutucar.</span>
          <LogoutButton />
        </div>
      </section>

      <section className="card">
        <h2>{n === 0 ? 'Nenhum agente ainda.' : n === 1 ? '1 agente ligado.' : `${n} agentes ligados.`}</h2>
        {n === 0 ? (
          <>
            <p>Copie o prompt acima e cole no seu agente. Ele aparece aqui assim que se conectar.</p>
            <PlugSketch />
          </>
        ) : (
          <AgentList agents={status.agents} now={now} />
        )}
      </section>

      <section className="card">
        <h2>Fica tudo aqui.</h2>
        <p>As mensagens ficam em <code>~/.whatsapp-mcp</code>, neste computador. Nada vai para a nuvem.</p>
        <LocalSketch />
      </section>

      <section className="card wide board-card">
        <div className="board-head">
          <h2>Conexões ao vivo.</h2>
          <p className="muted small">O cabo pulsa quando um agente está usando o WhatsApp.</p>
        </div>
        <Switchboard
          agents={status.agents}
          now={now}
          account={status.me?.name ?? 'Seu WhatsApp'}
          phone={phone ? formatPhone(phone) : ''}
        />
      </section>
    </div>
  );
}

function AgentList({ agents, now }: { agents: Agent[]; now: number }) {
  return (
    <ul className="agent-list">
      {agents.map((a) => {
        const active = a.lastActivityAt != null && now - a.lastActivityAt < 60_000;
        return (
          <li key={a.id} className={active ? 'on' : ''}>
            <span className="led" aria-label={active ? 'ativo agora' : 'ocioso'} />
            <div className="agent-main">
              <strong>{prettyName(a.name)}</strong>
              <span className="muted small">
                {a.lastActivityAt ? <><span className="mono">{a.lastTool}</span> · {ago(a.lastActivityAt, now)}</> : 'ainda sem chamadas'}
              </span>
            </div>
            <span className="calls mono" title="chamadas">{a.toolCalls}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** `claude mcp add` command for this install, including env vars (the desktop app needs one). */
function claudeCommand(launch: Status['launch']): string {
  const env = Object.entries(launch.env ?? {}).map(([k, v]) => `-e ${k}=${shellQuote(v)} `).join('');
  return `claude mcp add whatsapp --scope user ${env}-- ${[launch.command, ...launch.args].map(shellQuote).join(' ')}`;
}

/** Prompt the user pastes into any agent so it configures this MCP server by itself. */
function agentPrompt(launch: Status['launch']): string {
  const env = launch.env && Object.keys(launch.env).length ? launch.env : undefined;
  const config = JSON.stringify({ mcpServers: { whatsapp: { command: launch.command, args: launch.args, ...(env ? { env } : {}) } } }, null, 2);
  return `Configure o servidor MCP "whatsapp" para você ter acesso ao meu WhatsApp. Ele roda localmente via stdio:

  command: ${launch.command}
  args: ${JSON.stringify(launch.args)}${env ? `\n  env: ${JSON.stringify(env)}` : ''}

Se você for o Claude Code, rode:
  ${claudeCommand(launch)}

Em outro cliente (Claude Desktop, Cursor, Windsurf, VS Code), adicione à configuração de MCP:
${config.replace(/^/gm, '  ')}

Se precisar reiniciar para carregar o servidor, me avise. Depois chame whatsapp_status e me diga qual conta está conectada.

Pode ler minhas conversas quando ajudar na tarefa. Só use send_message ou mark_read quando eu pedir, e confirme comigo destinatário e texto antes de enviar.`;
}

/** Dark terminal card: what to do, and buttons to copy the prompt or the command. */
function Terminal({ launch }: { launch: Status['launch'] }) {
  const prompt = agentPrompt(launch);
  const command = claudeCommand(launch);
  return (
    <div className="terminal">
      <div className="term-line"><span className="term-caret">›</span> conectar um agente</div>
      <div className="term-out">Copie o prompt e cole no seu agente: Claude Code, Cursor, Claude Desktop ou outro.</div>
      <div className="term-out">Ele se configura sozinho e chama <span className="term-hl">whatsapp_status</span> para confirmar.</div>
      <hr />
      <div className="term-q">O que você quer copiar?</div>
      <div className="term-actions">
        <CopyChip text={prompt} label="prompt" primary />
        <CopyChip text={command} label="comando do claude code" />
      </div>
    </div>
  );
}

function CopyChip({ text, label, primary }: { text: string; label: string; primary?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className={`chip ${primary ? 'primary' : ''} ${copied ? 'copied' : ''}`}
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
      {copied ? 'copiado ✓' : label}
    </button>
  );
}

function LogoutButton() {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) return <button className="text-btn" onClick={() => setConfirming(true)}>Desconectar</button>;
  return (
    <span className="confirm">
      <span className="small">Desparear?</span>
      <button className="btn danger" onClick={() => post('/logout')}>Sim</button>
      <button className="text-btn" onClick={() => setConfirming(false)}>Não</button>
    </span>
  );
}

/* ───────────── helpers ───────────── */

function prettyName(name: string): string {
  return brandFor(name).title;
}

function firstName(name: string | null | undefined): string | null {
  return name?.trim().split(/\s+/)[0] || null;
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
