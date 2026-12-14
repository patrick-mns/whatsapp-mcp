import { DatabaseSync } from 'node:sqlite';

export interface StoredMessage {
  id: string;
  chatJid: string;
  senderJid: string | null;
  senderName: string | null;
  fromMe: boolean;
  timestamp: number;
  type: string;
  text: string | null;
}

export interface StoredChat {
  jid: string;
  name: string | null;
  isGroup: boolean;
  unreadCount: number;
  lastMessageAt: number | null;
  lastMessageText: string | null;
}

export interface StoredContact {
  jid: string;
  phone: string | null;
  name: string | null;
  notify: string | null;
}

/**
 * Local SQLite store. Baileys only streams events; it keeps no history itself,
 * so everything the tools can read comes from here.
 * WAL mode lets other processes read while the connected one writes.
 */
export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS chats (
        jid TEXT PRIMARY KEY,
        name TEXT,
        is_group INTEGER NOT NULL DEFAULT 0,
        unread_count INTEGER NOT NULL DEFAULT 0,
        last_message_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS contacts (
        jid TEXT PRIMARY KEY,
        phone TEXT,
        name TEXT,
        notify TEXT
      );

      -- WhatsApp now identifies users by LID (@lid) as well as by phone (@s.whatsapp.net).
      CREATE TABLE IF NOT EXISTS lid_map (
        lid TEXT PRIMARY KEY,
        pn TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        chat_jid TEXT NOT NULL,
        id TEXT NOT NULL,
        sender_jid TEXT,
        sender_name TEXT,
        from_me INTEGER NOT NULL,
        timestamp INTEGER NOT NULL,
        type TEXT NOT NULL,
        text TEXT,
        PRIMARY KEY (chat_jid, id)
      );
      CREATE INDEX IF NOT EXISTS messages_chat_ts ON messages (chat_jid, timestamp DESC);
      CREATE INDEX IF NOT EXISTS messages_ts ON messages (timestamp DESC);

      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        text, content='messages', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2'
      );
      CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text);
      END;
      CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
      END;
      CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
        INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text);
      END;
    `);
  }

  transaction(fn: () => void): void {
    this.db.exec('BEGIN');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  upsertChat(chat: { jid: string; name?: string | null; isGroup: boolean; unreadCount?: number | null; lastMessageAt?: number | null }): void {
    this.db
      .prepare(
        `INSERT INTO chats (jid, name, is_group, unread_count, last_message_at)
         VALUES (?, ?, ?, COALESCE(?, 0), ?)
         ON CONFLICT(jid) DO UPDATE SET
           name = COALESCE(excluded.name, chats.name),
           unread_count = COALESCE(?, chats.unread_count),
           last_message_at = MAX(COALESCE(excluded.last_message_at, 0), COALESCE(chats.last_message_at, 0))`,
      )
      .run(chat.jid, chat.name ?? null, chat.isGroup ? 1 : 0, chat.unreadCount ?? null, chat.lastMessageAt ?? null, chat.unreadCount ?? null);
  }

  upsertContact(c: { jid: string; phone?: string | null; name?: string | null; notify?: string | null }): void {
    this.db
      .prepare(
        `INSERT INTO contacts (jid, phone, name, notify) VALUES (?, ?, ?, ?)
         ON CONFLICT(jid) DO UPDATE SET
           phone = COALESCE(excluded.phone, contacts.phone),
           name = COALESCE(excluded.name, contacts.name),
           notify = COALESCE(excluded.notify, contacts.notify)`,
      )
      .run(c.jid, c.phone ?? null, c.name ?? null, c.notify ?? null);
  }

  upsertLidMapping(lid: string, pn: string): void {
    this.db.prepare(`INSERT INTO lid_map (lid, pn) VALUES (?, ?) ON CONFLICT(lid) DO UPDATE SET pn = excluded.pn`).run(lid, pn);
  }

  pnForLid(lid: string): string | null {
    const row = this.db.prepare(`SELECT pn FROM lid_map WHERE lid = ?`).get(lid) as { pn: string } | undefined;
    return row?.pn ?? null;
  }

  lidForPn(pn: string): string | null {
    const row = this.db.prepare(`SELECT lid FROM lid_map WHERE pn = ?`).get(pn) as { lid: string } | undefined;
    return row?.lid ?? null;
  }

  upsertMessage(m: StoredMessage): void {
    this.db
      .prepare(
        `INSERT INTO messages (chat_jid, id, sender_jid, sender_name, from_me, timestamp, type, text)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(chat_jid, id) DO UPDATE SET
           sender_name = COALESCE(excluded.sender_name, messages.sender_name),
           type = excluded.type,
           text = COALESCE(excluded.text, messages.text)`,
      )
      .run(m.chatJid, m.id, m.senderJid, m.senderName, m.fromMe ? 1 : 0, m.timestamp, m.type, m.text);
    this.db
      .prepare(`UPDATE chats SET last_message_at = MAX(COALESCE(last_message_at, 0), ?) WHERE jid = ?`)
      .run(m.timestamp, m.chatJid);
  }

  getMessage(chatJid: string, id: string): StoredMessage | null {
    const r = this.db.prepare(`SELECT * FROM messages WHERE chat_jid = ? AND id = ?`).get(chatJid, id) as MessageRow | undefined;
    return r ? rowToMessage(r) : null;
  }

  updateMessageText(chatJid: string, id: string, text: string | null): void {
    this.db.prepare(`UPDATE messages SET text = ? WHERE chat_jid = ? AND id = ?`).run(text, chatJid, id);
  }

  bumpUnread(chatJid: string): void {
    this.db.prepare(`UPDATE chats SET unread_count = unread_count + 1 WHERE jid = ?`).run(chatJid);
  }

  clearUnread(chatJid: string): void {
    this.db.prepare(`UPDATE chats SET unread_count = 0 WHERE jid = ?`).run(chatJid);
  }

  /** The most recent incoming messages, as many as the chat's unread count (capped by limit). */
  unreadIncoming(chatJid: string, limit: number): StoredMessage[] {
    const chat = this.db.prepare(`SELECT unread_count FROM chats WHERE jid = ?`).get(chatJid) as { unread_count: number } | undefined;
    const n = Math.min(chat?.unread_count ?? 0, limit);
    if (n <= 0) return [];
    const rows = this.db
      .prepare(`SELECT * FROM messages WHERE chat_jid = ? AND from_me = 0 ORDER BY timestamp DESC LIMIT ?`)
      .all(chatJid, n) as unknown as MessageRow[];
    return rows.map(rowToMessage);
  }

  deleteChat(jid: string): void {
    this.db.prepare(`DELETE FROM messages WHERE chat_jid = ?`).run(jid);
    this.db.prepare(`DELETE FROM chats WHERE jid = ?`).run(jid);
  }

  /** Best display name for a JID: saved contact name, chat name, then the name the person set. */
  displayName(jid: string): string | null {
    const alt = jid.endsWith('@lid') ? this.pnForLid(jid) : this.lidForPn(jid);
    const ids = alt ? [jid, alt] : [jid];
    for (const id of ids) {
      const c = this.db.prepare(`SELECT name, notify FROM contacts WHERE jid = ?`).get(id) as { name: string | null; notify: string | null } | undefined;
      if (c?.name) return c.name;
      const chat = this.db.prepare(`SELECT name FROM chats WHERE jid = ?`).get(id) as { name: string | null } | undefined;
      if (chat?.name) return chat.name;
      if (c?.notify) return c.notify;
    }
    return null;
  }

  listChats(opts: { limit: number; offset: number; query?: string; onlyUnread?: boolean; onlyGroups?: boolean }): StoredChat[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.onlyUnread) where.push('c.unread_count > 0');
    if (opts.onlyGroups) where.push('c.is_group = 1');
    if (opts.query) {
      where.push(`(c.name LIKE ? OR c.jid LIKE ? OR ct.name LIKE ? OR ct.notify LIKE ?)`);
      const q = `%${opts.query}%`;
      params.push(q, q, q, q);
    }
    const sql = `
      SELECT c.jid, COALESCE(c.name, ct.name, ct.notify) AS name, c.is_group, c.unread_count, c.last_message_at,
        (SELECT m.text FROM messages m WHERE m.chat_jid = c.jid ORDER BY m.timestamp DESC LIMIT 1) AS last_text
      FROM chats c LEFT JOIN contacts ct ON ct.jid = c.jid
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY COALESCE(c.last_message_at, 0) DESC
      LIMIT ? OFFSET ?`;
    params.push(opts.limit, opts.offset);
    const rows = this.db.prepare(sql).all(...params) as {
      jid: string; name: string | null; is_group: number; unread_count: number; last_message_at: number | null; last_text: string | null;
    }[];
    return rows.map((r) => ({
      jid: r.jid,
      name: r.name ?? this.displayName(r.jid),
      isGroup: r.is_group === 1,
      unreadCount: r.unread_count,
      lastMessageAt: r.last_message_at,
      lastMessageText: r.last_text,
    }));
  }

  getChat(jid: string): StoredChat | null {
    const r = this.db.prepare(`SELECT jid, name, is_group, unread_count, last_message_at FROM chats WHERE jid = ?`).get(jid) as
      | { jid: string; name: string | null; is_group: number; unread_count: number; last_message_at: number | null }
      | undefined;
    if (!r) return null;
    return {
      jid: r.jid,
      name: r.name ?? this.displayName(r.jid),
      isGroup: r.is_group === 1,
      unreadCount: r.unread_count,
      lastMessageAt: r.last_message_at,
      lastMessageText: null,
    };
  }

  getMessages(chatJids: string[], opts: { limit: number; before?: number; after?: number }): StoredMessage[] {
    const where = [`chat_jid IN (${chatJids.map(() => '?').join(',')})`];
    const params: (string | number)[] = [...chatJids];
    if (opts.before) { where.push('timestamp < ?'); params.push(opts.before); }
    if (opts.after) { where.push('timestamp > ?'); params.push(opts.after); }
    params.push(opts.limit);
    const rows = this.db
      .prepare(`SELECT * FROM messages WHERE ${where.join(' AND ')} ORDER BY timestamp DESC LIMIT ?`)
      .all(...params) as unknown as MessageRow[];
    return rows.map(rowToMessage).reverse();
  }

  searchMessages(query: string, opts: { limit: number; chatJids?: string[] }): StoredMessage[] {
    // Quote each term so user input can't break FTS5 syntax; prefix-match the last one.
    const terms = query.split(/\s+/).filter(Boolean).map((t) => `"${t.replace(/"/g, '""')}"`);
    if (terms.length === 0) return [];
    terms[terms.length - 1] += '*';
    const params: (string | number)[] = [terms.join(' ')];
    let chatFilter = '';
    if (opts.chatJids?.length) {
      chatFilter = `AND m.chat_jid IN (${opts.chatJids.map(() => '?').join(',')})`;
      params.push(...opts.chatJids);
    }
    params.push(opts.limit);
    const rows = this.db
      .prepare(
        `SELECT m.* FROM messages_fts f JOIN messages m ON m.rowid = f.rowid
         WHERE messages_fts MATCH ? ${chatFilter}
         ORDER BY m.timestamp DESC LIMIT ?`,
      )
      .all(...params) as unknown as MessageRow[];
    return rows.map(rowToMessage);
  }

  searchContacts(query: string, limit: number): StoredContact[] {
    const q = `%${query}%`;
    const digits = query.replace(/\D/g, '');
    const rows = this.db
      .prepare(
        `SELECT jid, phone, name, notify FROM contacts
         WHERE name LIKE ? OR notify LIKE ? ${digits.length >= 4 ? 'OR jid LIKE ? OR phone LIKE ?' : ''}
         ORDER BY (name IS NULL), name LIMIT ?`,
      )
      .all(...(digits.length >= 4 ? [q, q, `%${digits}%`, `%${digits}%`, limit] : [q, q, limit])) as {
        jid: string; phone: string | null; name: string | null; notify: string | null;
      }[];
    return rows.map((r) => ({
      jid: r.jid,
      phone: r.phone ?? (r.jid.endsWith('@s.whatsapp.net') ? r.jid : this.pnForLid(r.jid)),
      name: r.name,
      notify: r.notify,
    }));
  }

  stats(): { chats: number; contacts: number; messages: number; oldest: number | null; newest: number | null } {
    const one = (sql: string) => (this.db.prepare(sql).get() as { n: number | null }).n;
    return {
      chats: one('SELECT COUNT(*) AS n FROM chats') ?? 0,
      contacts: one('SELECT COUNT(*) AS n FROM contacts') ?? 0,
      messages: one('SELECT COUNT(*) AS n FROM messages') ?? 0,
      oldest: one('SELECT MIN(timestamp) AS n FROM messages'),
      newest: one('SELECT MAX(timestamp) AS n FROM messages'),
    };
  }

  close(): void {
    this.db.close();
  }
}

interface MessageRow {
  chat_jid: string; id: string; sender_jid: string | null; sender_name: string | null;
  from_me: number; timestamp: number; type: string; text: string | null;
}

function rowToMessage(r: MessageRow): StoredMessage {
  return {
    id: r.id,
    chatJid: r.chat_jid,
    senderJid: r.sender_jid,
    senderName: r.sender_name,
    fromMe: r.from_me === 1,
    timestamp: r.timestamp,
    type: r.type,
    text: r.text,
  };
}
