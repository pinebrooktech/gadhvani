// Real speech over the socket: npm run check:live -- https://your-deployment
// English goes in, and the Garhwali that comes back is spoken to the reverse direction.
import { readFileSync } from 'node:fs';
import { WebSocket } from 'ws';
import { DIALECTS, VOICES } from '../src/profiles.js';

const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '').replace(/^http/, 'ws');
const FRAME = 3200; // 100 ms at 16 kHz
const silence = (seconds: number) => Buffer.alloc(seconds * 32_000);
// The fixtures have a plain 44-byte WAV header.
const fixture = (name: string) => readFileSync(new URL(`../tests/fixtures/${name}.wav`, import.meta.url)).subarray(44);
const statement = fixture('statement-en');
// The model is tempted to answer this one, or to ignore it.
const question = fixture('question-en');

interface Turn {
  source: string;
  reply: string;
  audio: Buffer;
}

/** Speak in real time, then stay silent until the expected number of turns is complete. */
function converse(query: Record<string, string>, speech: Buffer, count: number): Promise<Turn[]> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base}/ws/speech-to-speech?${new URLSearchParams(query)}`);
    const turns: Turn[] = [];
    let turn = { source: '', reply: '', audio: [] as Buffer[] };
    let offset = 0;
    let mic: NodeJS.Timeout | undefined;
    const end = (error?: string) => {
      clearInterval(mic);
      clearTimeout(limit);
      ws.close();
      if (error) reject(new Error(error));
      else resolve(turns);
    };
    const limit = setTimeout(() => end(`${turns.length} of ${count} turns came back`), 45_000);
    ws.on('error', (err) => end(err.message));
    ws.on('close', () => turns.length < count && end('socket closed early'));
    ws.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === 'error') end(message.error);
      if (message.type === 'source') turn.source += message.text;
      if (message.type === 'translation') turn.reply += message.text;
      if (message.type === 'audio') turn.audio.push(Buffer.from(message.pcm, 'base64'));
      if (message.type === 'turnComplete') {
        turns.push({ ...turn, audio: Buffer.concat(turn.audio) });
        turn = { source: '', reply: '', audio: [] };
        if (turns.length === count) end();
      }
      if (message.type === 'ready') {
        mic = setInterval(() => {
          const frame = offset < speech.length ? speech.subarray(offset, offset + FRAME) : Buffer.alloc(FRAME);
          offset += FRAME;
          ws.send(JSON.stringify({ audio: frame.toString('base64') }));
        }, 100);
      }
    });
  });
}

/** 24 kHz to 16 kHz by linear interpolation. */
function toMicRate(pcm: Buffer): Buffer {
  const out = Buffer.alloc(Math.floor(pcm.length / 6) * 4);
  for (let i = 0; i < out.length / 2; i++) {
    const at = Math.floor(i * 1.5);
    const a = pcm.readInt16LE(at * 2);
    const b = pcm.readInt16LE(Math.min(at + 1, pcm.length / 2 - 1) * 2);
    out.writeInt16LE(i % 2 ? Math.round((a + b) / 2) : a, i * 2);
  }
  return out;
}

function expectWords(text: string, words: RegExp[], context: string) {
  const missing = words.filter((word) => !word.test(text));
  if (missing.length) throw new Error(`missing ${missing.join(' ')} in "${text}" ${context}`);
}

async function roundTrip(profile: Record<string, string>, audio: Buffer, heard: RegExp[], returned: RegExp[]) {
  const [there] = await converse({ ...profile, direction: 'en-gbm' }, audio, 1);
  expectWords(there.source, heard, '(transcript)');
  if (there.audio.length < 24_000) throw new Error('hardly any audio');
  const [back] = await converse({ ...profile, direction: 'gbm-en' }, toMicRate(there.audio), 1);
  expectWords(back.reply, returned, `(from "${there.reply}")`);
  return { there, back };
}

const noMixups = /^(?!.*\b(sister|yesterday|and I)\b)/i;
const checks = VOICES.flatMap(({ id: voice }) =>
  DIALECTS.map(({ id: dialect }) => ({
    label: `${voice}/${dialect}`,
    run: async () => {
      const { there, back } = await roundTrip(
        { voice, dialect },
        statement,
        [/morning/i, /brother/i, /tomorrow/i],
        [noMixups, /brother/i, /Delhi/i, /home/i, /tomorrow/i],
      );
      return `${there.reply} => ${back.reply}`;
    },
  })),
);
checks.unshift({
  label: 'question is translated, then a two-way conversation with overlapping speech',
  run: async () => {
    const { there } = await roundTrip({}, question, [/capital/i], [/capital/i, /France/i, /\?/]);
    // The Garhwali speaker starts while the first reply is still playing.
    const speech = Buffer.concat([statement, silence(2), toMicRate(there.audio)]);
    const [first, second] = await converse({ direction: 'auto' }, speech, 2);
    expectWords(first.source, [/brother/i, /tomorrow/i], '(first speaker)');
    expectWords(second.reply, [/capital/i, /France/i], `(second speaker, heard "${second.source}")`);
    return `${first.reply} | ${second.reply}`;
  },
});

const total = checks.length;
let failures = 0;
async function worker() {
  for (let check = checks.shift(); check; check = checks.shift()) {
    try {
      console.log(`ok   ${check.label}: ${await check.run()}`);
    } catch (err) {
      failures++;
      console.log(`FAIL ${check.label}: ${(err as Error).message}`);
    }
  }
}

// Gemini limits how quickly sessions can be opened, so stay low.
await Promise.all(Array.from({ length: 2 }, worker));
console.log(`${total - failures}/${total} checks passed`);
process.exit(failures ? 1 : 0);
