import { z } from 'zod';
import { isJidGroup, isLidUser, isPnUser } from 'baileys';
import { prepareAudio } from './audio.js';
import { toJid } from './parse.js';
import type { Store, StoredChat, StoredMessage } from './store.js';
import type { WhatsAppClient } from './whatsapp.js';

/**
 * Tool definitions shared by the daemon (which runs them) and the MCP server (which exposes them).
 * Shapes are zod raw shapes so the MCP SDK can publish them as JSON Schema.
 */
export const TOOLS = {
  whatsapp_status: {
    title: 'Status do WhatsApp',
    description: 'Mostra se o WhatsApp está conectado, qual conta está pareada e quantas conversas e mensagens existem no histórico local.',
    shape: {},
    readOnly: true,
  },
  list_chats: {
    title: 'Listar conversas',
    description:
      'Lista as conversas do WhatsApp, das mais recentes para as mais antigas, com a última mensagem e o número de não lidas. Use query para filtrar por nome ou número.',
    shape: {
      query: z.string().optional().describe('Filtra por nome da conversa/contato ou parte do número.'),
      only_unread: z.boolean().optional().describe('Só conversas com mensagens não lidas.'),
      only_groups: z.boolean().optional().describe('Só grupos.'),
      limit: z.number().int().min(1).max(100).default(20),
      offset: z.number().int().min(0).default(0),
    },
    readOnly: true,
  },
  get_messages: {
    title: 'Ler mensagens de uma conversa',
    description:
      'Lê as mensagens de uma conversa, em ordem cronológica. chat aceita o JID, um número de telefone ou o nome da conversa/contato (precisa identificar uma conversa só).',
    shape: {
      chat: z.string().describe('JID (ex.: 5511999999999@s.whatsapp.net ou ...@g.us), número de telefone ou nome.'),
      limit: z.number().int().min(1).max(200).default(30),
      before: z.string().optional().describe('Só mensagens antes desta data/hora (ISO 8601). Use para paginar para trás.'),
      after: z.string().optional().describe('Só mensagens depois desta data/hora (ISO 8601).'),
    },
    readOnly: true,
  },
  search_messages: {
    title: 'Buscar mensagens',
    description: 'Busca texto em todas as mensagens guardadas (ou numa conversa). Ignora acentos e maiúsculas.',
    shape: {
      query: z.string().min(1).describe('Palavras a buscar.'),
      chat: z.string().optional().describe('Restringe a uma conversa (JID, número ou nome).'),
      limit: z.number().int().min(1).max(100).default(20),
    },
    readOnly: true,
  },
  search_contacts: {
    title: 'Buscar contatos',
    description: 'Busca contatos por nome ou parte do número, para descobrir o JID antes de ler ou enviar mensagens.',
    shape: {
      query: z.string().min(1),
      limit: z.number().int().min(1).max(50).default(10),
    },
    readOnly: true,
  },
  send_message: {
    title: 'Enviar mensagem',
    description:
      'Envia uma mensagem de texto pelo WhatsApp do usuário. to aceita JID, número de telefone (com DDI, ex.: 5511999999999) ou o nome de uma conversa. Só envie quando o usuário pediu explicitamente, com o texto e o destinatário confirmados.',
    shape: {
      to: z.string().describe('JID, número com DDI ou nome da conversa.'),
      text: z.string().min(1).max(4096),
      reply_to: z.string().optional().describe('ID de uma mensagem dessa conversa para responder citando.'),
    },
    readOnly: false,
  },
  send_audio: {
    title: 'Enviar áudio',
    description:
      'Envia um arquivo de áudio pelo WhatsApp do usuário, por padrão como mensagem de voz. Esta ferramenta não gera áudio: ' +
      'crie o arquivo antes com a ferramenta de voz que o usuário tiver (text-to-speech, gravação etc.) e passe o caminho. ' +
      'Aceita mp3, m4a, aac, ogg, opus, wav, aiff, flac e webm, até 16 MB. ' +
      'Só envie quando o usuário pediu explicitamente, com o destinatário e o áudio (o texto falado ou o arquivo) confirmados.',
    shape: {
      to: z.string().describe('JID, número com DDI ou nome da conversa.'),
      path: z.string().min(1).describe('Caminho do arquivo de áudio neste computador.'),
      as_voice: z.boolean().default(true).describe('true: mensagem de voz (microfone, toca na conversa). false: arquivo de áudio.'),
      reply_to: z.string().optional().describe('ID de uma mensagem dessa conversa para responder citando.'),
    },
    readOnly: false,
  },
  mark_read: {
    title: 'Marcar como lida',
    description: 'Marca as mensagens não lidas de uma conversa como lidas (envia o tique azul).',
    shape: {
      chat: z.string().describe('JID, número ou nome da conversa.'),
    },
    readOnly: false,
  },
} as const;

export type ToolName = keyof typeof TOOLS;

export function isToolName(name: string): name is ToolName {
  return Object.hasOwn(TOOLS, name);
}

interface Ctx {
  store: Store;
  wa: WhatsAppClient;
}

export async function runTool(name: ToolName, rawArgs: unknown, { store, wa }: Ctx): Promise<unknown> {
  const args = z.object(TOOLS[name].shape).parse(rawArgs ?? {}) as Record<string, unknown>;

  switch (name) {
    case 'whatsapp_status': {
      const s = wa.status;
      const st = store.stats();
      return {
        status: s.status,
        account: s.me,
        history_sync: s.history,
        stored: {
          chats: st.chats,
          contacts: st.contacts,
          messages: st.messages,
          oldest_message: iso(st.oldest),
          newest_message: iso(st.newest),
        },
        last_error: s.lastError,
      };
    }
    case 'list_chats': {
      const chats = store.listChats({
        query: args.query as string | undefined,
        onlyUnread: args.only_unread as boolean | undefined,
        onlyGroups: args.only_groups as boolean | undefined,
        limit: args.limit as number,
        offset: args.offset as number,
      });
      return { chats: chats.map(formatChat) };
    }
    case 'get_messages': {
      const chat = resolveChat(store, args.chat as string);
      const messages = store.getMessages(chatIds(store, chat.jid), {
        limit: args.limit as number,
        before: toUnix(args.before as string | undefined),
        after: toUnix(args.after as string | undefined),
      });
      return {
        chat: formatChat(chat),
        messages: messages.map(formatMessage),
        note: messages.length === 0 ? 'Nenhuma mensagem guardada nesse intervalo. O histórico local só tem o que o WhatsApp sincronizou ao parear e o que chegou depois.' : undefined,
      };
    }
    case 'search_messages': {
      const chatJids = args.chat ? chatIds(store, resolveChat(store, args.chat as string).jid) : undefined;
      const found = store.searchMessages(args.query as string, { limit: args.limit as number, chatJids });
      return {
        results: found.map((m) => ({ ...formatMessage(m), chat: m.chatJid, chat_name: store.displayName(m.chatJid) })),
      };
    }
    case 'search_contacts': {
      return { contacts: store.searchContacts(args.query as string, args.limit as number) };
    }
    case 'send_message': {
      const to = args.to as string;
      const target = looksLikeAddress(to) ? to : resolveChat(store, to).jid;
      const sent = await wa.sendText(target, args.text as string, args.reply_to as string | undefined);
      return { sent: true, id: sent.id, chat: sent.chatJid, chat_name: store.displayName(sent.chatJid), at: iso(sent.timestamp) };
    }
    case 'send_audio': {
      const to = args.to as string;
      const target = looksLikeAddress(to) ? to : resolveChat(store, to).jid;
      const audio = await prepareAudio(args.path as string, args.as_voice as boolean);
      const sent = await wa.sendAudio(target, audio, args.reply_to as string | undefined);
      return {
        sent: true,
        id: sent.id,
        chat: sent.chatJid,
        chat_name: store.displayName(sent.chatJid),
        at: iso(sent.timestamp),
        as_voice: audio.ptt,
        seconds: audio.seconds,
        note: audio.note,
      };
    }
    case 'mark_read': {
      const chat = resolveChat(store, args.chat as string);
      const n = await wa.markRead(chat.jid);
      return { chat: chat.jid, marked: n };
    }
  }
}

function looksLikeAddress(s: string): boolean {
  return s.includes('@') || /^\+?[\d\s().-]{8,}$/.test(s.trim());
}

/** Finds exactly one chat from a JID, phone number or name; otherwise throws with the candidates. */
function resolveChat(store: Store, input: string): StoredChat {
  if (looksLikeAddress(input)) {
    const jid = toJid(input);
    const alt = isLidUser(jid) ? store.pnForLid(jid) : isPnUser(jid) ? store.lidForPn(jid) : null;
    const chat = store.getChat(jid) ?? (alt ? store.getChat(alt) : null);
    if (chat) return chat;
    if (isJidGroup(jid)) throw new Error(`Grupo ${jid} não encontrado no histórico local.`);
    return { jid, name: store.displayName(jid), isGroup: false, unreadCount: 0, lastMessageAt: null, lastMessageText: null };
  }
  const matches = store.listChats({ query: input, limit: 6, offset: 0 });
  const exact = matches.filter((c) => c.name?.toLowerCase() === input.toLowerCase());
  if (exact.length === 1) return exact[0]!;
  if (matches.length === 1) return matches[0]!;
  if (matches.length === 0) {
    const contacts = store.searchContacts(input, 5);
    if (contacts.length === 1) {
      const c = contacts[0]!;
      return { jid: c.jid, name: c.name ?? c.notify, isGroup: false, unreadCount: 0, lastMessageAt: null, lastMessageText: null };
    }
    throw new Error(`Nenhuma conversa ou contato encontrado para "${input}".`);
  }
  throw new Error(
    `"${input}" corresponde a mais de uma conversa. Use o JID de uma delas:\n` +
      matches.map((c) => `- ${c.name ?? '(sem nome)'}: ${c.jid}`).join('\n'),
  );
}

/** A 1:1 chat may be stored under the phone JID and the LID; read both. */
function chatIds(store: Store, jid: string): string[] {
  const alt = isLidUser(jid) ? store.pnForLid(jid) : isPnUser(jid) ? store.lidForPn(jid) : null;
  return alt ? [jid, alt] : [jid];
}

function formatChat(c: StoredChat) {
  return {
    jid: c.jid,
    name: c.name,
    group: c.isGroup || undefined,
    unread: c.unreadCount || undefined,
    last_message_at: iso(c.lastMessageAt),
    last_message: c.lastMessageText ? truncate(c.lastMessageText, 120) : undefined,
  };
}

function formatMessage(m: StoredMessage) {
  return {
    id: m.id,
    at: iso(m.timestamp),
    from: m.fromMe ? 'eu' : m.senderName ?? m.senderJid,
    from_jid: m.fromMe ? undefined : m.senderJid ?? undefined,
    type: m.type === 'text' ? undefined : m.type,
    text: m.text,
  };
}

function iso(unix: number | null | undefined): string | null {
  if (!unix) return null;
  // Local time with offset, so the model reads times the way the user sees them.
  const d = new Date(unix * 1000);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const pad = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, '0');
  const local = new Date(d.getTime() + off * 60_000).toISOString().slice(0, 19);
  return `${local}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

function toUnix(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const t = Date.parse(s);
  if (Number.isNaN(t)) throw new Error(`Data inválida: "${s}". Use ISO 8601, ex.: 2026-12-01T10:00.`);
  return Math.floor(t / 1000);
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
