import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core/store.ts';
import { parseContent, parseEdit, toJid } from '../src/core/parse.ts';
import { runTool } from '../src/core/tools.ts';
import type { WhatsAppClient } from '../src/core/whatsapp.ts';

function seeded() {
  const store = new Store(':memory:');
  store.upsertContact({ jid: '5511911112222@s.whatsapp.net', phone: '5511911112222', name: 'Ana Souza' });
  store.upsertContact({ jid: '5511933334444@s.whatsapp.net', phone: '5511933334444', notify: 'Bruno' });
  store.upsertLidMapping('123456789@lid', '5511911112222@s.whatsapp.net');
  store.upsertChat({ jid: '5511911112222@s.whatsapp.net', isGroup: false, unreadCount: 2 });
  store.upsertChat({ jid: '120363000000000000@g.us', name: 'Família', isGroup: true });
  const msgs = [
    { chatJid: '5511911112222@s.whatsapp.net', id: 'A1', fromMe: false, timestamp: 1_765_000_000, text: 'Você vai na reunião amanhã?' },
    { chatJid: '5511911112222@s.whatsapp.net', id: 'A2', fromMe: true, timestamp: 1_765_000_100, text: 'Vou sim' },
    // Same person, stored under the LID before the mapping was known.
    { chatJid: '123456789@lid', id: 'A3', fromMe: false, timestamp: 1_765_000_200, text: 'Leva o relatório' },
    { chatJid: '120363000000000000@g.us', id: 'G1', fromMe: false, timestamp: 1_765_000_050, text: 'Almoço domingo?' },
  ];
  for (const m of msgs) {
    store.upsertMessage({ ...m, senderJid: m.fromMe ? null : m.chatJid, senderName: m.fromMe ? 'Eu' : null, type: 'text' });
  }
  return store;
}

const fakeWa = { status: { status: 'open', me: null, history: { syncing: false, progress: 100 }, lastError: null } } as unknown as WhatsAppClient;

test('parseContent reads text, captions and media labels', () => {
  assert.deepEqual(parseContent({ conversation: 'oi' }), { type: 'text', text: 'oi' });
  assert.deepEqual(parseContent({ extendedTextMessage: { text: 'link aqui' } }), { type: 'text', text: 'link aqui' });
  assert.deepEqual(parseContent({ imageMessage: { caption: 'praia' } }), { type: 'image', text: '[imagem] praia' });
  assert.deepEqual(parseContent({ audioMessage: { ptt: true } }), { type: 'audio', text: '[mensagem de voz]' });
  assert.equal(parseContent({ reactionMessage: { text: '👍' } }), null);
  assert.equal(parseContent({ protocolMessage: { type: 0 } }), null);
  // Ephemeral wrapper is unwrapped.
  assert.deepEqual(parseContent({ ephemeralMessage: { message: { conversation: 'some' } } }), { type: 'text', text: 'some' });
});

test('parseEdit extracts the edited message id and new text', () => {
  const edit = parseEdit({ protocolMessage: { type: 14, key: { id: 'X1' }, editedMessage: { conversation: 'corrigido' } } });
  assert.deepEqual(edit, { id: 'X1', content: { type: 'text', text: 'corrigido' } });
});

test('toJid normalizes phone numbers', () => {
  assert.equal(toJid('+55 (11) 91111-2222'), '5511911112222@s.whatsapp.net');
  assert.equal(toJid('120363000000000000@g.us'), '120363000000000000@g.us');
  assert.throws(() => toJid('123'));
});

test('full-text search ignores accents and case, and prefix-matches', () => {
  const store = seeded();
  assert.deepEqual(store.searchMessages('REUNIAO', { limit: 10 }).map((m) => m.id), ['A1']);
  assert.deepEqual(store.searchMessages('relat', { limit: 10 }).map((m) => m.id), ['A3']);
  assert.deepEqual(store.searchMessages('"); DROP TABLE messages; --', { limit: 10 }), []);
});

test('get_messages resolves a contact by name and merges phone + LID history', async () => {
  const store = seeded();
  const out = (await runTool('get_messages', { chat: 'Ana' }, { store, wa: fakeWa })) as {
    chat: { jid: string; name: string }; messages: { id: string; from: string }[];
  };
  assert.equal(out.chat.jid, '5511911112222@s.whatsapp.net');
  assert.equal(out.chat.name, 'Ana Souza');
  assert.deepEqual(out.messages.map((m) => m.id), ['A1', 'A2', 'A3']);
  assert.equal(out.messages[1]!.from, 'eu');
});

test('list_chats orders by latest message and filters', async () => {
  const store = seeded();
  const all = (await runTool('list_chats', {}, { store, wa: fakeWa })) as { chats: { jid: string; unread?: number }[] };
  assert.equal(all.chats[0]!.jid, '5511911112222@s.whatsapp.net');
  const groups = (await runTool('list_chats', { only_groups: true }, { store, wa: fakeWa })) as { chats: { name: string }[] };
  assert.deepEqual(groups.chats.map((c) => c.name), ['Família']);
  const unread = (await runTool('list_chats', { only_unread: true }, { store, wa: fakeWa })) as { chats: { unread?: number }[] };
  assert.deepEqual(unread.chats.map((c) => c.unread), [2]);
});

test('ambiguous names list the candidates instead of guessing', async () => {
  const store = seeded();
  store.upsertChat({ jid: '5511955556666@s.whatsapp.net', name: 'Ana Paula', isGroup: false });
  await assert.rejects(runTool('get_messages', { chat: 'Ana' }, { store, wa: fakeWa }), /mais de uma conversa/);
});

test('search_contacts finds by name and by phone digits', async () => {
  const store = seeded();
  const byName = (await runTool('search_contacts', { query: 'bru' }, { store, wa: fakeWa })) as { contacts: { jid: string }[] };
  assert.deepEqual(byName.contacts.map((c) => c.jid), ['5511933334444@s.whatsapp.net']);
  const byPhone = (await runTool('search_contacts', { query: '1111-2222' }, { store, wa: fakeWa })) as { contacts: { name: string }[] };
  assert.deepEqual(byPhone.contacts.map((c) => c.name), ['Ana Souza']);
});

test('agente dispensado some da lista e volta ao usar uma ferramenta', async () => {
  const { AgentRegistry } = await import('../src/daemon/agents.ts');
  const reg = new AgentRegistry();
  const a = reg.add('claude-code', '1.0');
  const b = reg.add('cursor', null);
  assert.equal(reg.dismiss(a.id), true);
  assert.deepEqual(reg.list().map((x) => x.id), [b.id]);
  reg.touch(a.id, 'list_chats');
  assert.deepEqual(reg.list().map((x) => x.id), [a.id, b.id]);
  assert.equal(reg.dismiss('nao-existe'), false);
  reg.dismiss(b.id);
  reg.remove(b.id);
  assert.deepEqual(reg.list().map((x) => x.id), [a.id]);
});

// ── Áudio ────────────────────────────────────────────────────────────────────────────────────────

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findFfmpeg, prepareAudio } from '../src/core/audio.ts';

const ffmpeg = findFfmpeg();

test('áudio vira mensagem de voz em Ogg/Opus com duração e onda', { skip: !ffmpeg && 'sem ffmpeg' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wa-audio-test-'));
  try {
    const wav = join(dir, 'fala.wav');
    // 3 s: tom fraco, depois forte, para a onda ter forma.
    execFileSync(ffmpeg!, ['-nostdin', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-af', "volume='if(lt(t,1.5),0.1,1)':eval=frame", join(dir, 'fala.wav')], { stdio: 'ignore' });
    const a = await prepareAudio(wav, true);
    assert.equal(a.ptt, true);
    assert.equal(a.mimetype, 'audio/ogg; codecs=opus');
    assert.equal(a.buffer.subarray(0, 4).toString(), 'OggS');
    assert.equal(a.seconds, 3);
    assert.equal(a.waveform?.length, 64);
    assert.ok(a.waveform![60]! > a.waveform![5]! * 3, 'a parte alta do áudio tem barras maiores');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sem ffmpeg, mp3 sai como arquivo de áudio e wav é recusado com instrução', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wa-audio-test-'));
  try {
    const mp3 = join(dir, 'a.mp3');
    writeFileSync(mp3, Buffer.from('ID3fake'));
    const a = await prepareAudio(mp3, true, null);
    assert.equal(a.ptt, false);
    assert.equal(a.mimetype, 'audio/mpeg');
    assert.match(a.note!, /ffmpeg/);

    const opus = join(dir, 'a.opus');
    writeFileSync(opus, Buffer.from('OggSfake'));
    assert.equal((await prepareAudio(opus, true, null)).ptt, true);

    const wav = join(dir, 'a.wav');
    writeFileSync(wav, Buffer.from('RIFFfake'));
    await assert.rejects(prepareAudio(wav, true, null), /ffmpeg/);
    await assert.rejects(prepareAudio(join(dir, 'nao-existe.mp3'), true, null), /não encontrado/);
    await assert.rejects(prepareAudio('relativo.mp3', true, null), /caminho completo/);
    const txt = join(dir, 'a.txt');
    writeFileSync(txt, 'x');
    await assert.rejects(prepareAudio(txt, true, null), /não suportado/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
