import { EventEmitter } from 'node:events';
import { rm } from 'node:fs/promises';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestWaWebVersion,
  isJidGroup,
  isLidUser,
  isPnUser,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  toNumber,
  useMultiFileAuthState,
  type AnyMessageContent,
  type Chat,
  type Contact,
  type WAMessage,
  type WASocket,
} from 'baileys';
import { pino } from 'pino';
import type { PreparedAudio } from './audio.js';
import { AUTH_DIR, LOG_LEVEL, ensureDataDir } from './config.js';
import { parseContent, parseEdit, toJid } from './parse.js';
import type { Store } from './store.js';

export interface SentMessage {
  id: string;
  chatJid: string;
  timestamp: number;
}

export type ConnectionStatus =
  | 'starting'
  | 'waiting_qr' // not paired: a QR code (or pairing code) is waiting to be scanned
  | 'connecting'
  | 'open'
  | 'reconnecting'
  | 'logged_out'
  | 'replaced'; // another client took over this session

export interface StatusSnapshot {
  status: ConnectionStatus;
  qr: string | null;
  pairingCode: string | null;
  me: { jid: string; name: string | null } | null;
  /** Saved credentials exist: the account is paired even while the socket is (re)connecting. */
  paired: boolean;
  lastError: string | null;
  history: { syncing: boolean; progress: number | null };
}

/**
 * Owns the WhatsApp Web connection. Emits 'status' (StatusSnapshot) and 'message' (StoredMessage)
 * so the daemon can push them to the UI.
 */
export class WhatsAppClient extends EventEmitter {
  private sock: WASocket | null = null;
  private snapshot: StatusSnapshot = {
    status: 'starting',
    qr: null,
    pairingCode: null,
    me: null,
    paired: false,
    lastError: null,
    history: { syncing: false, progress: null },
  };
  private retries = 0;
  private stopped = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private pairingPhone: string | null = null;
  private logger = pino({ level: LOG_LEVEL }, pino.destination(2));

  constructor(private store: Store) {
    super();
  }

  get status(): StatusSnapshot {
    return structuredClone(this.snapshot);
  }

  private setStatus(patch: Partial<StatusSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.emit('status', this.status);
  }

  async start(): Promise<void> {
    this.stopped = false;
    ensureDataDir();
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    // Known before the socket opens, so the UI can keep the dashboard during (re)connects.
    if (state.creds.registered && state.creds.me?.id) {
      const jid = jidNormalizedUser(state.creds.me.id);
      this.setStatus({ paired: true, me: this.snapshot.me ?? { jid, name: state.creds.me.name ?? null } });
    } else {
      this.setStatus({ paired: false });
    }
    // WhatsApp rejects stale client versions, so ask for the current web version (fall back to Baileys' default).
    const { version } = await fetchLatestWaWebVersion().catch(() => ({ version: undefined }));

    const sock = makeWASocket({
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, this.logger) },
      ...(version ? { version } : {}),
      logger: this.logger,
      // A desktop identity makes WhatsApp send the full history on first pairing.
      // (macOS 'Desktop' is refused by the server as of Dec 2026; Windows 'Desktop' is accepted.)
      browser: Browsers.windows('Desktop'),
      syncFullHistory: true,
      markOnlineOnConnect: false, // don't show "online" or stop phone notifications just because the daemon runs
      getMessage: async () => undefined,
    });
    // A socket left from a previous start (reconnect, restart after pairing) is retired first, so its late
    // events can't touch the new one.
    const previous = this.sock;
    this.sock = sock;
    previous?.end(undefined);

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (u) => {
      // Events from a retired socket arrive late (its "close" especially) and would clear the live one.
      if (this.sock !== sock) return;
      if (u.qr) {
        if (this.pairingPhone && !state.creds.registered) {
          try {
            const code = await sock.requestPairingCode(this.pairingPhone);
            this.setStatus({ status: 'waiting_qr', qr: u.qr, pairingCode: code });
          } catch (err) {
            this.setStatus({ status: 'waiting_qr', qr: u.qr, lastError: `Falha ao pedir código de pareamento: ${String(err)}` });
          }
          this.pairingPhone = null;
        } else {
          this.setStatus({ status: 'waiting_qr', qr: u.qr });
        }
      }
      if (u.connection === 'connecting' && this.snapshot.status !== 'waiting_qr') {
        this.setStatus({ status: 'connecting' });
      }
      if (u.connection === 'open') {
        this.retries = 0;
        const meJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : null;
        this.setStatus({
          status: 'open',
          paired: true,
          qr: null,
          pairingCode: null,
          lastError: null,
          me: meJid ? { jid: meJid, name: sock.user?.name ?? sock.user?.notify ?? null } : null,
        });
      }
      if (u.connection === 'close') {
        const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        const message = u.lastDisconnect?.error?.message ?? null;
        this.sock = null;
        if (this.stopped) return;
        if (code === DisconnectReason.loggedOut) {
          // Credentials are dead: wipe them so the next start shows a fresh QR.
          await rm(AUTH_DIR, { recursive: true, force: true });
          this.setStatus({ status: 'logged_out', qr: null, me: null, paired: false, lastError: message });
          this.scheduleReconnect(500); // restart into QR mode
        } else if (code === DisconnectReason.connectionReplaced) {
          this.setStatus({ status: 'replaced', lastError: 'Outra sessão abriu com as mesmas credenciais. Reconecte pela UI quando quiser.' });
        } else {
          this.setStatus({ status: 'reconnecting', lastError: message });
          // 515 (restartRequired) happens right after pairing: reconnect immediately.
          this.scheduleReconnect(code === DisconnectReason.restartRequired ? 0 : Math.min(30_000, 1000 * 2 ** this.retries++));
        }
      }
    });

    sock.ev.on('messaging-history.set', ({ chats, contacts, messages, lidPnMappings, progress, isLatest }) => {
      this.store.transaction(() => {
        for (const m of lidPnMappings ?? []) this.store.upsertLidMapping(m.lid, m.pn);
        for (const c of contacts) this.saveContact(c);
        for (const c of chats) this.saveChat(c);
        for (const m of messages) this.saveMessage(m);
      });
      this.setStatus({ history: { syncing: !isLatest && progress !== 100, progress: progress ?? null } });
    });

    sock.ev.on('messaging-history.status', ({ status }) => {
      if (status === 'complete') this.setStatus({ history: { syncing: false, progress: 100 } });
    });

    sock.ev.on('lid-mapping.update', ({ lid, pn }) => this.store.upsertLidMapping(lid, pn));
    sock.ev.on('contacts.upsert', (cs) => this.store.transaction(() => cs.forEach((c) => this.saveContact(c))));
    sock.ev.on('contacts.update', (cs) =>
      this.store.transaction(() => cs.forEach((c) => c.id && this.saveContact(c as Contact))),
    );
    sock.ev.on('chats.upsert', (cs) => this.store.transaction(() => cs.forEach((c) => this.saveChat(c))));
    sock.ev.on('chats.update', (cs) =>
      this.store.transaction(() => cs.forEach((c) => c.id && this.saveChat(c as Chat))),
    );
    sock.ev.on('chats.delete', (ids) => this.store.transaction(() => ids.forEach((id) => this.store.deleteChat(this.canonical(id)))));
    sock.ev.on('groups.upsert', (gs) =>
      this.store.transaction(() => gs.forEach((g) => this.store.upsertChat({ jid: g.id, name: g.subject, isGroup: true }))),
    );
    sock.ev.on('groups.update', (gs) =>
      this.store.transaction(() =>
        gs.forEach((g) => g.id && g.subject && this.store.upsertChat({ jid: g.id, name: g.subject, isGroup: true })),
      ),
    );

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      this.store.transaction(() => {
        for (const m of messages) {
          const saved = this.saveMessage(m);
          if (saved && type === 'notify') {
            if (!m.key.fromMe) this.store.bumpUnread(saved.chatJid);
            this.emit('message', saved);
          }
        }
      });
    });
  }

  private scheduleReconnect(delayMs: number): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.start().catch((err) => this.setStatus({ status: 'reconnecting', lastError: String(err) }));
    }, delayMs);
  }

  /** Reconnect manually, for example after the session was replaced. */
  async reconnect(): Promise<void> {
    await this.stop();
    await this.start();
  }

  /** Ask for an 8-character pairing code for this phone number instead of scanning the QR code. */
  async requestPairingCode(phone: string): Promise<void> {
    this.pairingPhone = phone.replace(/\D/g, '');
    if (this.sock && this.snapshot.status === 'waiting_qr') {
      const code = await this.sock.requestPairingCode(this.pairingPhone);
      this.pairingPhone = null;
      this.setStatus({ pairingCode: code });
    }
  }

  async logout(): Promise<void> {
    try {
      await this.sock?.logout();
    } catch {
      // already closed; the credentials get wiped below either way
    }
    await this.stop();
    await rm(AUTH_DIR, { recursive: true, force: true });
    this.setStatus({ status: 'logged_out', me: null, paired: false, qr: null, pairingCode: null });
    await this.start();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const sock = this.sock;
    this.sock = null; // first, so the socket's own close event is ignored
    sock?.end(undefined);
  }

  async sendText(to: string, text: string, quotedId?: string): Promise<SentMessage> {
    return this.send(to, { text }, quotedId);
  }

  /** Sends audio already prepared by prepareAudio (a voice note when ptt is set). */
  async sendAudio(to: string, audio: PreparedAudio, quotedId?: string): Promise<SentMessage> {
    // waveform isn't in Baileys' types, but it reads it from the content (and skips computing its own).
    const content = { audio: audio.buffer, mimetype: audio.mimetype, ptt: audio.ptt, seconds: audio.seconds, waveform: audio.waveform } as AnyMessageContent;
    return this.send(to, content, quotedId);
  }

  private async send(to: string, content: AnyMessageContent, quotedId?: string): Promise<SentMessage> {
    const sock = this.requireOpen();
    let jid = toJid(to);
    if (isPnUser(jid)) {
      const [result] = (await sock.onWhatsApp(jid.split('@')[0]!)) ?? [];
      if (!result?.exists) throw new Error(`O número ${jid.split('@')[0]} não tem WhatsApp.`);
      jid = jidNormalizedUser(result.jid);
    }
    const chatJid = this.canonical(jid);
    let quoted: WAMessage | undefined;
    if (quotedId) {
      const q = this.store.getMessage(chatJid, quotedId);
      if (!q) throw new Error(`Mensagem ${quotedId} não encontrada nessa conversa.`);
      quoted = {
        key: { remoteJid: jid, id: q.id, fromMe: q.fromMe, participant: q.senderJid ?? undefined },
        message: { conversation: q.text ?? '' },
      };
    }
    const sent = await sock.sendMessage(jid, content, quoted ? { quoted } : undefined);
    if (!sent) throw new Error('O WhatsApp não confirmou o envio.');
    const saved = this.saveMessage(sent);
    if (saved) this.emit('message', saved);
    return { id: sent.key.id!, chatJid, timestamp: saved?.timestamp ?? Math.floor(Date.now() / 1000) };
  }

  async markRead(chatJid: string): Promise<number> {
    const sock = this.requireOpen();
    const unread = this.store.unreadIncoming(chatJid, 50);
    if (unread.length) {
      await sock.readMessages(
        unread.map((m) => ({ remoteJid: chatJid, id: m.id, fromMe: false, participant: isJidGroup(chatJid) ? m.senderJid ?? undefined : undefined })),
      );
    }
    this.store.clearUnread(chatJid);
    return unread.length;
  }

  private requireOpen(): WASocket {
    if (!this.sock || this.snapshot.status !== 'open') {
      throw new Error(`WhatsApp não está conectado (status: ${this.snapshot.status}). Abra a UI do whatsapp-mcp para parear ou reconectar.`);
    }
    return this.sock;
  }

  /**
   * One JID per person: WhatsApp may identify the same user by a LID (@lid) or a phone JID.
   * Prefer the phone JID when the mapping is known, so the same chat isn't stored twice.
   */
  private canonical(jid: string, alt?: string | null): string {
    const j = jidNormalizedUser(jid);
    if (isLidUser(j)) {
      if (alt && isPnUser(alt)) {
        const pn = jidNormalizedUser(alt);
        this.store.upsertLidMapping(j, pn);
        return pn;
      }
      return this.store.pnForLid(j) ?? j;
    }
    return j;
  }

  private saveContact(c: Contact): void {
    if (!c.id) return;
    if (c.lid && c.phoneNumber) this.store.upsertLidMapping(jidNormalizedUser(c.lid), jidNormalizedUser(c.phoneNumber));
    const jid = this.canonical(c.id, c.phoneNumber);
    this.store.upsertContact({
      jid,
      phone: isPnUser(jid) ? jid.split('@')[0] : c.phoneNumber?.split('@')[0] ?? null,
      name: c.name ?? null,
      notify: c.notify ?? c.verifiedName ?? null,
    });
  }

  private saveChat(c: Chat): void {
    if (!c.id || c.id === 'status@broadcast' || c.id.endsWith('@newsletter')) return;
    const jid = this.canonical(c.id, c.pnJid);
    const ts = c.conversationTimestamp ? toNumber(c.conversationTimestamp) : c.lastMessageRecvTimestamp ?? null;
    this.store.upsertChat({
      jid,
      name: c.name ?? null,
      isGroup: Boolean(isJidGroup(jid)),
      unreadCount: c.unreadCount ?? null,
      lastMessageAt: ts,
    });
  }

  private saveMessage(m: WAMessage) {
    const remote = m.key.remoteJid;
    if (!remote || !m.key.id || remote === 'status@broadcast' || remote.endsWith('@newsletter')) return null;
    const chatJid = this.canonical(remote, m.key.remoteJidAlt);
    const isGroup = Boolean(isJidGroup(chatJid));

    const edit = parseEdit(m.message);
    if (edit) {
      this.store.updateMessageText(chatJid, edit.id, edit.content.text);
      return null;
    }
    const content = parseContent(m.message);
    if (!content) return null;

    const senderJid = m.key.fromMe
      ? this.snapshot.me?.jid ?? null
      : isGroup
        ? m.key.participant ? this.canonical(m.key.participant, m.key.participantAlt) : null
        : chatJid;
    if (!m.key.fromMe && senderJid && m.pushName) {
      this.store.upsertContact({ jid: senderJid, notify: m.pushName });
    }
    this.store.upsertChat({ jid: chatJid, isGroup });
    const saved = {
      id: m.key.id,
      chatJid,
      senderJid,
      senderName: m.key.fromMe ? 'Eu' : m.pushName ?? (senderJid ? this.store.displayName(senderJid) : null),
      fromMe: Boolean(m.key.fromMe),
      timestamp: m.messageTimestamp ? toNumber(m.messageTimestamp) : Math.floor(Date.now() / 1000),
      type: content.type,
      text: content.text,
    };
    this.store.upsertMessage(saved);
    return saved;
  }
}
