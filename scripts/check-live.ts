// Real speech through every voice and dialect, both ways: npm run check:live -- https://your-deployment
// English goes in, and the Garhwali that comes back is spoken to the reverse direction.
import { readFileSync } from 'node:fs';
import { REGISTERS, VOICES } from '../src/profiles.js';
import { peakLevel, readWav } from '../server/audio.js';

const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const fixture = (name: string) =>
  readFileSync(new URL(`../tests/fixtures/${name}.wav`, import.meta.url)).toString('base64');
const statement = fixture('statement-en');
// The model is tempted to answer this one, or to ignore it.
const question = fixture('question-en');

async function speak(body: object, retries = 2): Promise<any> {
  const started = Date.now();
  const res = await fetch(`${base}/api/speech-to-speech`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mimeType: 'audio/wav', ...body }),
    signal: AbortSignal.timeout(40_000),
  });
  const text = await res.text();
  if (res.status === 429 && retries > 0) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    return speak(body, retries - 1);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 160)}`);
  const data = JSON.parse(text);
  const { pcm } = readWav(Buffer.from(data.audioBase64, 'base64'))!;
  if (pcm.length < 24_000 || peakLevel(pcm) < 500) throw new Error('silent or empty audio');
  return { ...data, ms: Date.now() - started };
}

function expectWords(text: string, words: RegExp[], context: string) {
  const missing = words.filter((word) => !word.test(text));
  if (missing.length) throw new Error(`missing ${missing.join(' ')} in "${text}" ${context}`);
}

async function roundTrip(profile: object, audio: string, heard: RegExp[], returned: RegExp[]) {
  const there = await speak({ ...profile, direction: 'en-gbm', audio });
  expectWords(there.sourceText, heard, '(transcript)');
  const back = await speak({ ...profile, direction: 'gbm-en', audio: there.audioBase64 });
  expectWords(back.translatedText, returned, `(from "${there.translatedText}")`);
  return `${there.ms}ms ${there.translatedText} => ${back.ms}ms ${back.translatedText}`;
}

const checks = VOICES.flatMap((v) =>
  REGISTERS.map((r) => ({
    label: `${v.id}/${r.id}`,
    run: () =>
      roundTrip({ voice: v.id, register: r.id }, statement, [/morning/i, /brother/i, /tomorrow/i], [/^(?!.*\b(sister|yesterday|and I)\b).*brother/i, /Delhi/i, /home/i, /tomorrow/i]),
  })),
);
checks.unshift({
  label: 'question is translated, not answered',
  run: () => roundTrip({}, question, [/capital/i], [/capital/i, /France/i, /\?/]),
});

const total = checks.length;
let failures = 0;
async function worker() {
  for (let check = checks.shift(); check; check = checks.shift()) {
    try {
      console.log(`ok   ${check.label} ${await check.run()}`);
    } catch (err) {
      failures++;
      console.log(`FAIL ${check.label}: ${(err as Error).message}`);
    }
  }
}

// Gemini limits how many Live sessions run at once, so stay low.
await Promise.all(Array.from({ length: 4 }, worker));
console.log(`${total - failures}/${total} checks passed`);
process.exitCode = failures ? 1 : 0;
