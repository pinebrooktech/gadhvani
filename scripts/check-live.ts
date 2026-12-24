// Real speech through every voice and dialect, both ways: npm run check:live -- https://your-deployment
// English goes in, and the Garhwali that comes back is spoken to the reverse direction.
import { readFileSync } from 'node:fs';
import { REGISTERS, VOICES } from '../src/profiles.js';
import { peakLevel, readWav } from '../server/audio.js';

const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const clip = readFileSync(new URL('../tests/fixtures/grandfather-en.wav', import.meta.url)).toString('base64');

async function speak(body: object) {
  const started = Date.now();
  const res = await fetch(`${base}/api/speech-to-speech`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mimeType: 'audio/wav', ...body }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 160)}`);
  const data = JSON.parse(text);
  const { pcm } = readWav(Buffer.from(data.audioBase64, 'base64'))!;
  if (pcm.length < 24_000 || peakLevel(pcm) < 500) throw new Error('silent or empty audio');
  return { ...data, ms: Date.now() - started };
}

const queue = VOICES.flatMap((v) => REGISTERS.map((r) => ({ voice: v.id, register: r.id })));
const total = queue.length;
let failures = 0;

async function worker() {
  for (let profile = queue.shift(); profile; profile = queue.shift()) {
    const label = `${profile.voice}/${profile.register}`;
    try {
      const there = await speak({ ...profile, direction: 'en-gbm', audio: clip });
      if (!/दाद|बुबा/.test(there.translatedText)) throw new Error(`lost the meaning: ${there.translatedText}`);
      const back = await speak({ ...profile, direction: 'gbm-en', audio: there.audioBase64 });
      if (!/grand(father|pa)/i.test(back.translatedText)) throw new Error(`lost on the way back: ${there.translatedText} => ${back.translatedText}`);
      console.log(`ok   ${label} ${there.ms}ms ${there.translatedText} => ${back.ms}ms ${back.translatedText}`);
    } catch (err) {
      failures++;
      console.log(`FAIL ${label}: ${(err as Error).message}`);
    }
  }
}

await Promise.all(Array.from({ length: 6 }, worker));
console.log(`${total - failures}/${total} profiles passed in both directions`);
process.exitCode = failures ? 1 : 0;
