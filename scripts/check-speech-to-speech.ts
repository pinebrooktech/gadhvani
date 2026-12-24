// Sends real speech through every voice and register: npm run check:s2s -- https://gadhvani.vercel.app
import { DEFAULT_MODULATION_PROFILE, DIALECT_REGISTERS, PRESET_VOICES } from '../src/utils/garhwali.js';
import { stripWavHeader } from '../server/audio.js';

const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const PHRASE = 'Good morning. How is your grandfather feeling now?';

async function post(path: string, body: unknown): Promise<any> {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

function peak(pcm: Buffer): number {
  let max = 0;
  for (let i = 0; i + 1 < pcm.length; i += 2) max = Math.max(max, Math.abs(pcm.readInt16LE(i)));
  return max;
}

// The input clip is spoken by the server's own TTS, so no recording has to be checked in.
const clip = await post('/api/tts', { text: PHRASE });
const pcm = stripWavHeader(Buffer.from(clip.audioBase64, 'base64'));
const recording = { audio: pcm.toString('base64'), mimeType: 'audio/pcm;rate=24000' };

const queue = PRESET_VOICES.flatMap((v) => DIALECT_REGISTERS.map((r) => ({ voiceName: v.id, register: r.id })));
const total = queue.length;
let failures = 0;

async function worker() {
  for (let item = queue.shift(); item; item = queue.shift()) {
    const label = `${item.voiceName}/${item.register}`;
    const started = Date.now();
    try {
      const out = await post('/api/speech-to-speech', {
        ...recording,
        profile: { ...DEFAULT_MODULATION_PROFILE, ...item },
      });
      const speech = stripWavHeader(Buffer.from(out.audioBase64, 'base64'));
      const seconds = speech.length / 48_000;
      if (!/grandfather/i.test(out.sourceText)) throw new Error(`misheard: "${out.sourceText}"`);
      if (!/[\u0900-\u097F]/.test(out.garhwaliDevanagari)) throw new Error('no Devanagari translation');
      if (out.voice !== item.voiceName || out.register !== item.register) throw new Error('wrong profile');
      if (seconds < 0.5 || peak(speech) < 500) throw new Error(`silent or empty audio (${seconds.toFixed(1)}s)`);
      console.log(`ok   ${label} ${Date.now() - started}ms, ${seconds.toFixed(1)}s audio: ${out.garhwaliDevanagari}`);
    } catch (err) {
      failures++;
      console.log(`FAIL ${label}: ${(err as Error).message}`);
    }
  }
}

await Promise.all(Array.from({ length: 4 }, worker));
console.log(`${total - failures}/${total} profiles passed`);
process.exitCode = failures ? 1 : 0;
