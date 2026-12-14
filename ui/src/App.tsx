import { useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { post, useNow, useStatus, type Agent, type Status } from './api';
import { Bot, type Mood } from './Bot';
import { LocalSketch, SketchDefs } from './Sketches';
import { Switchboard } from './Switchboard';
import { brandFor } from './brands';
import { ThemeToggle } from './theme';

/** How the connection to WhatsApp is doing, for a paired account. */
type Link = 'open' | 'reconnecting' | 'offline';

/** Preview of the reconnecting styles (?v=a|b|c); B is the default. */
type Variant = 'a' | 'b' | 'c';
const VARIANT = ((new URLSearchParams(location.search).get('v') ?? 'b') as Variant);

export function App() {
  const { status, offline } = useStatus();
  const paired = Boolean(status && (status.paired || status.status === 'open'));
  // A paired account keeps its dashboard while the socket reconnects or the daemon restarts.
  const dashboard = status && paired && status.status !== 'replaced' && status.status !== 'logged_out' && status.status !== 'waiting_qr';
  const link: Link = offline ? 'offline' : status?.status === 'open' ? 'open' : 'reconnecting';
  const screen = dashboard ? 'dashboard' : offline ? 'offline' : (status?.status ?? 'loading');
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [screen]);

  return (
    <div className={dashboard ? 'page fit' : 'page'}>
      <SketchDefs />
      <header className="bar">
        <span className="wordmark">
          <Bot size={28} mood={offline ? 'sleep' : 'idle'} className="mini" />
          whatsapp-mcp
        </span>
        <span className="bar-right">
          {status && <StatusText status={status} offline={offline} />}
          <ThemeToggle />
        </span>
      </header>

      {dashboard ? (
        <Connected status={status} link={link} variant={VARIANT} />
      ) : offline ? (
        <Notice title="Daemon parado." mood="sleep">
          Rode <code>whatsapp-mcp ui</code> no terminal para iniciar.
        </Notice>
      ) : !status ? null : status.status === 'replaced' ? (
        <Replaced />
      ) : status.status === 'waiting_qr' ? (
        <Pairing status={status} />
      ) : (
        <Notice title="Conectando…" mood="thinking" />
      )}
    </div>
  );
}

function StatusText({ status, offline }: { status: Status; offline: boolean }) {
  const [label, tone] = offline
    ? ['serviço parado', 'bad']
    : status.status === 'open'
      ? ['conectado', 'ok']
      : status.status === 'waiting_qr'
        ? ['aguardando pareamento', 'idle']
        : status.status === 'replaced'
          ? ['sessão substituída', 'bad']
          : status.paired
            ? ['reconectando', 'warn']
            : ['conectando', 'idle'];
  return (
    <span className={`state ${tone}`}>
      <i aria-hidden />
      {label}
    </span>
  );
}

const LINK_TEXT: Record<Exclude<Link, 'open'>, { title: string; body: string }> = {
  reconnecting: {
    title: 'Reconectando ao WhatsApp…',
    body: 'A conexão caiu, o que é normal depois que o computador dorme. Volta sozinha em alguns segundos; nada se perde.',
  },
  offline: {
    title: 'O serviço parou.',
    body: 'O app religa sozinho em alguns segundos. Pelo terminal, rode whatsapp-mcp ui.',
  },
};

/** Banner (B) or floating toast (C) shown over the dashboard while the link is down. Variant A shows only the header pill. */
function LinkNotice({ link, variant }: { link: Link; variant: Variant }) {
  if (link === 'open' || variant === 'a') return null;
  const t = LINK_TEXT[link];
  if (variant === 'c') {
    return (
      <div className="link-toast" role="status">
        <span className={`spinner ${link}`} aria-hidden />
        {t.title}
      </div>
    );
  }
  return (
    <section className="card wide link-banner" role="status">
      <Bot mood={link === 'offline' ? 'sleep' : 'thinking'} size={64} className="mini" />
      <div>
        <strong>{t.title}</strong>
        <p>{t.body}</p>
      </div>
    </section>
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

function Connected({ status, link, variant }: { status: Status; link: Link; variant: Variant }) {
  const now = useNow();
  const down = link !== 'open';
  const phone = status.me?.jid.split('@')[0];
  const fmt = (n: number) => n.toLocaleString('pt-BR');
  const n = status.agents.length;
  const name = firstName(status.me?.name);
  const [dismissing, setDismissing] = useState<Agent | null>(null);

  // Everything fits in one window: a short hero row, then the account and the live board fill the rest.
  return (
    <div className={`dash${down ? ` link-down v-${variant}` : ''}`}>
      <LinkNotice link={link} variant={variant} />
      <section className="card split hero">
        <div className="card-text">
          <h1>Você pede.<br />Ele abre o WhatsApp.</h1>
          <p className="lead">
            Conecte um agente e ele passa a ler suas conversas, buscar mensagens e responder quando você pedir. Mandar
            mensagem sempre espera o seu sim.
          </p>
        </div>
        <Terminal launch={status.launch} />
      </section>

      <div className="dash-row">
        <section className="card account-card">
          <h2>{name ? `Oi, ${name}.` : 'Conectado.'}</h2>
          <p>
            <span className="mono">{phone ? formatPhone(phone) : ''}</span>
            <br />
            {down
              ? `${fmt(status.stats.chats)} conversas guardadas.`
              : status.history.syncing
                ? `Sincronizando histórico${status.history.progress != null ? ` (${status.history.progress}%)` : '…'}`
                : `${fmt(status.stats.chats)} conversas e ${fmt(status.stats.messages)} mensagens.`}
          </p>
          <div className="card-art bot-art">
            <Bot mood={link === 'offline' ? 'sleep' : down ? 'thinking' : 'happy'} size={150} wave={!down} />
          </div>
          <p className="muted small local-note">Tudo fica em <code>~/.whatsapp-mcp</code>, neste computador.</p>
          <div className="card-foot">
            <span className="muted small">Pode me cutucar.</span>
            <LogoutButton account={status.me?.name ?? (phone ? formatPhone(phone) : 'Sua conta')} />
          </div>
        </section>

        <section className="card board-card">
          <div className="board-head">
            <h2>{n === 0 ? 'Nenhum agente ainda.' : n === 1 ? '1 agente ligado.' : `${n} agentes ligados.`}</h2>
            <p className="muted small">
              {n === 0 ? 'Copie o prompt e cole no seu agente; ele aparece aqui.' : 'O cabo pulsa quando um agente usa o WhatsApp.'}
            </p>
          </div>
          <div className="board-fit">
            <Switchboard
              agents={status.agents}
              now={now}
              account={status.me?.name ?? 'Seu WhatsApp'}
              phone={phone ? formatPhone(phone) : ''}
              down={down}
              onDismiss={setDismissing}
            />
          </div>
        </section>
      </div>
      <DismissDialog agent={dismissing} onClose={() => setDismissing(null)} />
    </div>
  );
}

/** Confirms hiding an agent from the panel. It doesn't disconnect it: the agent's own app keeps running. */
function DismissDialog({ agent, onClose }: { agent: Agent | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (agent) {
      setError(null);
      if (!dialog.current?.open) dialog.current?.showModal();
    } else dialog.current?.close();
  }, [agent]);

  const confirm = async () => {
    if (!agent) return;
    setBusy(true);
    setError(null);
    try {
      await post(`/agents/${agent.id}/dismiss`);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg === 'HTTP 404' ? 'O serviço em execução é de uma versão antiga e não sabe remover agentes. Reinicie o app.' : msg);
    } finally {
      setBusy(false);
    }
  };

  const name = agent ? brandFor(agent.name).title : '';
  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-labelledby="dismiss-title"
      onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
      onCancel={(e) => { if (busy) e.preventDefault(); }}
    >
      <div className="modal-panel">
        <h2 id="dismiss-title">Tirar {name} da lista?</h2>
        <p>Serve para limpar sessões antigas que ficaram abertas. O {name} continua com acesso ao WhatsApp.</p>
        <p className="muted small">Se ele voltar a usar o WhatsApp, reaparece aqui sozinho. Para cortar o acesso de vez, remova o servidor "whatsapp" nas configurações de MCP do {name}.</p>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button className="btn" onClick={onClose} disabled={busy} autoFocus>Cancelar</button>
          <button className="btn solid" onClick={confirm} disabled={busy}>{busy ? 'Removendo…' : 'Tirar da lista'}</button>
        </div>
      </div>
    </dialog>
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

Pode ler minhas conversas quando ajudar na tarefa. Só use send_message, send_audio ou mark_read quando eu pedir, e confirme comigo destinatário e conteúdo antes de enviar. Para mandar áudio, gere o arquivo com a ferramenta de voz que eu já uso e passe o caminho para send_audio.`;
}

/** Dark terminal card: what to do, and buttons to copy the prompt or the command. */
function Terminal({ launch }: { launch: Status['launch'] }) {
  const prompt = agentPrompt(launch);
  return (
    <div className="terminal">
      <div className="term-line"><span className="term-caret">›</span> conectar um agente</div>
      <div className="term-out">Copie o prompt e cole no seu agente: Claude Code, Cursor, Claude Desktop ou outro.</div>
      <div className="term-out">Ele se configura sozinho e chama <span className="term-hl">whatsapp_status</span> para confirmar.</div>
      <hr />
      <div className="term-actions">
        <CopyChip text={prompt} label="copiar prompt" primary />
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

/** "Desconectar" opens a confirmation modal; unpairing is not something to do by accident. */
function LogoutButton({ account }: { account: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = () => {
    setError(null);
    dialog.current?.showModal();
  };
  const close = () => dialog.current?.close();
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await post('/logout');
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button className="btn small-btn" onClick={open}>Desconectar</button>
      <dialog
        ref={dialog}
        className="modal"
        aria-labelledby="logout-title"
        // Clicking the backdrop (the dialog element itself, outside the panel) closes it.
        onClick={(e) => { if (e.target === e.currentTarget && !busy) close(); }}
        onCancel={(e) => { if (busy) e.preventDefault(); }}
      >
        <div className="modal-panel">
          <Bot mood="worried" size={96} className="mini" />
          <h2 id="logout-title">Desconectar o WhatsApp?</h2>
          <p>
            <b>{account}</b> deixa de estar pareado com este computador e os agentes perdem o acesso às suas conversas.
          </p>
          <p className="muted small">As mensagens já guardadas continuam aqui. Para voltar, é só escanear o QR code de novo.</p>
          {error && <p className="error">{error}</p>}
          <div className="modal-actions">
            <button className="btn" onClick={close} disabled={busy} autoFocus>Cancelar</button>
            <button className="btn danger" onClick={confirm} disabled={busy}>{busy ? 'Desconectando…' : 'Desconectar'}</button>
          </div>
        </div>
      </dialog>
    </>
  );
}

/* ───────────── helpers ───────────── */

function firstName(name: string | null | undefined): string | null {
  return name?.trim().split(/\s+/)[0] || null;
}

function formatPhone(digits: string): string {
  const m = digits.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `+55 ${m[1]} ${m[2]}-${m[3]}` : `+${digits}`;
}

function shellQuote(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}
