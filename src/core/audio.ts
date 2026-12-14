/**
 * Prepares an audio file for WhatsApp. Where the audio comes from is up to the agent (a text-to-speech
 * tool the user already has, a recording, a file on disk): this only reads the file and, when ffmpeg is
 * available, converts it to what a voice note needs (Ogg/Opus, mono) with the bars of its waveform.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, extname, isAbsolute, join } from 'node:path';

/** WhatsApp's limit for audio. */
export const MAX_AUDIO_BYTES = 16 * 1024 * 1024;

/** Formats WhatsApp plays as they are, without conversion. */
const PLAYABLE: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg; codecs=opus',
  '.opus': 'audio/ogg; codecs=opus',
};

/** Anything else ffmpeg reads (wav, aiff, flac, webm, caf…). */
const CONVERTIBLE = new Set(['.wav', '.aif', '.aiff', '.aifc', '.flac', '.webm', '.caf', '.wma', '.amr', '.3gp', '.mka', '.oga']);

export interface PreparedAudio {
  buffer: Buffer;
  mimetype: string;
  ptt: boolean;
  seconds?: number;
  waveform?: Uint8Array;
  /** Said back to the agent when the audio went out differently from what it asked. */
  note?: string;
}

export async function prepareAudio(path: string, asVoice: boolean, ffmpeg = findFfmpeg()): Promise<PreparedAudio> {
  if (!isAbsolute(path)) throw new Error(`Use o caminho completo do arquivo de áudio (recebi "${path}").`);
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) throw new Error(`Arquivo de áudio não encontrado: ${path}`);
  if (info.size === 0) throw new Error(`O arquivo de áudio está vazio: ${path}`);
  if (info.size > MAX_AUDIO_BYTES) throw new Error(`O áudio tem ${mb(info.size)}; o WhatsApp aceita até ${mb(MAX_AUDIO_BYTES)}.`);

  const ext = extname(path).toLowerCase();
  if (!PLAYABLE[ext] && !CONVERTIBLE.has(ext)) {
    throw new Error(`Formato "${ext || 'sem extensão'}" não suportado. Use mp3, m4a, aac, ogg, opus, wav, aiff, flac ou webm.`);
  }

  // Voice note (or a format WhatsApp can't play): Ogg/Opus via ffmpeg.
  if (ffmpeg && (asVoice || !PLAYABLE[ext])) {
    const dir = await mkdtemp(join(tmpdir(), 'wa-audio-'));
    try {
      const out = join(dir, 'audio.ogg');
      await run(ffmpeg, ['-nostdin', '-y', '-i', path, '-vn', '-map_metadata', '-1', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', '-f', 'ogg', out]);
      const buffer = await readFile(out);
      if (buffer.length > MAX_AUDIO_BYTES) throw new Error(`Depois de convertido o áudio tem ${mb(buffer.length)}; o WhatsApp aceita até ${mb(MAX_AUDIO_BYTES)}.`);
      const { seconds, waveform } = await analyse(ffmpeg, out);
      return { buffer, mimetype: 'audio/ogg; codecs=opus', ptt: asVoice, seconds, waveform };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  if (!PLAYABLE[ext]) {
    throw new Error(`Para enviar ${ext} é preciso o ffmpeg instalado (ou mande mp3, m4a, aac, ogg ou opus). No Mac: brew install ffmpeg.`);
  }
  const buffer = await readFile(path);
  const isOpus = ext === '.ogg' || ext === '.opus';
  if (asVoice && !isOpus) {
    // No ffmpeg to make a voice note: the audio still goes, as a regular audio message.
    return {
      buffer,
      mimetype: PLAYABLE[ext]!,
      ptt: false,
      note: 'Enviado como arquivo de áudio, não como mensagem de voz: para mensagem de voz instale o ffmpeg ou mande um .ogg/.opus.',
    };
  }
  return { buffer, mimetype: PLAYABLE[ext]!, ptt: asVoice && isOpus };
}

/** Duration and 64 bars (0–100) for the voice note's waveform, read from the decoded audio. */
async function analyse(ffmpeg: string, file: string): Promise<{ seconds?: number; waveform?: Uint8Array }> {
  const RATE = 8000;
  const pcm = await run(ffmpeg, ['-nostdin', '-i', file, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], true);
  const samples = Math.floor(pcm.length / 2);
  if (samples === 0) return {};
  const seconds = Math.max(1, Math.round(samples / RATE));

  const BARS = 64;
  const per = Math.max(1, Math.floor(samples / BARS));
  const levels: number[] = [];
  for (let b = 0; b < BARS; b++) {
    let sum = 0;
    let n = 0;
    for (let i = b * per; i < Math.min(samples, (b + 1) * per); i++) {
      sum += Math.abs(pcm.readInt16LE(i * 2));
      n++;
    }
    levels.push(n ? sum / n : 0);
  }
  const peak = Math.max(...levels) || 1;
  return { seconds, waveform: Uint8Array.from(levels.map((l) => Math.round((l / peak) * 100))) };
}

/**
 * ffmpeg from WHATSAPP_MCP_FFMPEG, the PATH or the usual install folders. Apps opened from the Finder get
 * a short PATH without Homebrew, hence the explicit folders.
 */
export function findFfmpeg(): string | null {
  const fromEnv = process.env.WHATSAPP_MCP_FFMPEG;
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : null;
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const dirs = [
    ...(process.env.PATH ?? '').split(delimiter),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/opt/local/bin',
    ...(process.platform === 'win32' && process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links')] : []),
    ...(process.platform === 'win32' ? ['C:\\ffmpeg\\bin', 'C:\\ProgramData\\chocolatey\\bin'] : []),
  ];
  for (const dir of dirs) {
    if (!dir) continue;
    const p = join(dir, exe);
    if (existsSync(p)) return p;
  }
  return null;
}

function run(cmd: string, args: string[], binary = false): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, windowsHide: true, timeout: 120_000 }, (err, stdout, stderr) => {
      if (err) {
        const detail = stderr.toString().trim().split('\n').slice(-2).join(' ');
        reject(new Error(`Não consegui converter o áudio com o ffmpeg: ${detail || err.message}`));
      } else resolve(binary ? stdout : Buffer.alloc(0));
    });
  });
}

function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
