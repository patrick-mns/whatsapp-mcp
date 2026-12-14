import { getContentType, normalizeMessageContent, type proto } from 'baileys';

/** Message kinds that carry no conversation content and are not stored. */
const SKIPPED = new Set<string>([
  'protocolMessage',
  'senderKeyDistributionMessage',
  'fastRatchetKeySenderKeyDistributionMessage',
  'reactionMessage',
  'encReactionMessage',
  'pollUpdateMessage',
  'keepInChatMessage',
  'pinInChatMessage',
  'messageContextInfo',
  'placeholderMessage',
]);

export interface ParsedContent {
  /** Short kind label, such as text, image, audio or poll. */
  type: string;
  /** Readable text for the message, or null when it has none. */
  text: string | null;
}

/**
 * Turns a raw WhatsApp message into a type label and readable text.
 * Returns null for messages that are not conversation content (receipts, key distribution, reactions, etc.).
 */
export function parseContent(message: proto.IMessage | null | undefined): ParsedContent | null {
  const m = normalizeMessageContent(message);
  if (!m) return null;
  const kind = getContentType(m);
  if (!kind || SKIPPED.has(kind)) return null;

  switch (kind) {
    case 'conversation':
      return { type: 'text', text: m.conversation ?? null };
    case 'extendedTextMessage':
      return { type: 'text', text: m.extendedTextMessage?.text ?? null };
    case 'imageMessage':
      return { type: 'image', text: withLabel('[imagem]', m.imageMessage?.caption) };
    case 'videoMessage':
      return { type: 'video', text: withLabel('[vídeo]', m.videoMessage?.caption) };
    case 'ptvMessage':
      return { type: 'video', text: '[vídeo circular]' };
    case 'audioMessage':
      return { type: 'audio', text: m.audioMessage?.ptt ? '[mensagem de voz]' : '[áudio]' };
    case 'documentMessage':
      return { type: 'document', text: withLabel(`[documento: ${m.documentMessage?.fileName ?? 'arquivo'}]`, m.documentMessage?.caption) };
    case 'documentWithCaptionMessage': {
      const doc = m.documentWithCaptionMessage?.message?.documentMessage;
      return { type: 'document', text: withLabel(`[documento: ${doc?.fileName ?? 'arquivo'}]`, doc?.caption) };
    }
    case 'stickerMessage':
    case 'lottieStickerMessage':
      return { type: 'sticker', text: '[figurinha]' };
    case 'locationMessage': {
      const l = m.locationMessage;
      const place = [l?.name, l?.address].filter(Boolean).join(', ');
      return { type: 'location', text: `[localização${place ? `: ${place}` : ''} (${l?.degreesLatitude}, ${l?.degreesLongitude})]` };
    }
    case 'liveLocationMessage':
      return { type: 'location', text: '[localização em tempo real]' };
    case 'contactMessage':
      return { type: 'contact', text: `[contato: ${m.contactMessage?.displayName ?? ''}]` };
    case 'contactsArrayMessage':
      return { type: 'contact', text: `[contatos: ${m.contactsArrayMessage?.contacts?.map((c) => c.displayName).join(', ') ?? ''}]` };
    case 'pollCreationMessage':
    case 'pollCreationMessageV2':
    case 'pollCreationMessageV3':
    case 'pollCreationMessageV4':
    case 'pollCreationMessageV5':
    case 'pollCreationMessageV6': {
      // V4 wraps the poll in a FutureProofMessage.
      const poll = kind === 'pollCreationMessageV4' ? m.pollCreationMessageV4?.message?.pollCreationMessage : m[kind];
      const options = poll?.options?.map((o) => o.optionName).filter(Boolean).join(' | ');
      return { type: 'poll', text: `[enquete: ${poll?.name ?? ''}${options ? ` — ${options}` : ''}]` };
    }
    case 'eventMessage':
      return { type: 'event', text: `[evento: ${m.eventMessage?.name ?? ''}]` };
    case 'groupInviteMessage':
      return { type: 'invite', text: `[convite para o grupo ${m.groupInviteMessage?.groupName ?? ''}]` };
    case 'editedMessage':
      return parseContent(m.editedMessage?.message);
    default:
      return { type: kind.replace(/Message$/, ''), text: null };
  }
}

/** For an edit, returns the id of the edited message and its new content. */
export function parseEdit(message: proto.IMessage | null | undefined): { id: string; content: ParsedContent } | null {
  const m = normalizeMessageContent(message);
  const p = m?.protocolMessage;
  // 14 = MESSAGE_EDIT in proto.Message.ProtocolMessage.Type
  if (!p || p.type !== 14 || !p.key?.id) return null;
  const content = parseContent(p.editedMessage);
  return content ? { id: p.key.id, content } : null;
}

function withLabel(label: string, caption: string | null | undefined): string {
  return caption ? `${label} ${caption}` : label;
}

/** Accepts a JID, or a phone number in any format, and returns a JID. */
export function toJid(input: string): string {
  const s = input.trim();
  if (s.includes('@')) return s;
  const digits = s.replace(/\D/g, '');
  if (digits.length < 8) throw new Error(`"${input}" não parece um número de telefone nem um JID.`);
  return `${digits}@s.whatsapp.net`;
}
