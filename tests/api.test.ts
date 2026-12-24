import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';
import {
  buildSpeechStyleDirective,
  DEFAULT_MODULATION_PROFILE,
  DIALECT_REGISTERS,
  PRESET_VOICES,
  type SpeechToSpeechResult,
} from '../src/utils/garhwali.js';
import { pcmToWav, stripWavHeader } from '../server/audio.js';

// Stand-in for the Gemini API: records requests and answers in the Interactions format.
const PCM = Buffer.alloc(4800, 7);
let upstreamRequests: any[] = [];
let transcript = 'Where do you live?';
const upstream = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  upstreamRequests.push(body);
  const audio = { type: 'audio', mime_type: 'audio/l16', data: PCM.toString('base64') };
  if (body.stream) {
    res.setHeader('Content-Type', 'text/event-stream');
    const event = { event_type: 'step.delta', index: 0, delta: audio };
    res.end(`event: step.delta\ndata: ${JSON.stringify(event)}\n\n`);
    return;
  }
  const content = body.model.includes('tts')
    ? audio
    : {
        type: 'text',
        text: JSON.stringify({
          sourceText: transcript,
          sourceLanguage: 'en',
          garhwaliDevanagari: transcript && 'तू कख रैंदि?',
          garhwaliRoman: transcript && 'Tu kakh raindi?',
        }),
      };
  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({ id: 'x', status: 'completed', steps: [{ type: 'model_output', content: [content] }] }),
  );
});

let base = '';
let server: http.Server;

before(async () => {
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  ({ server } = await import('../server/app.js'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.close();
  upstream.close();
});

const post = (path: string, body: unknown) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
const recording = { audio: Buffer.alloc(3200).toString('base64'), mimeType: 'audio/pcm;rate=16000' };

for (const { id: voiceName } of PRESET_VOICES) {
  for (const { id: register } of DIALECT_REGISTERS) {
    test(`speech-to-speech: ${voiceName} / ${register}`, async () => {
      upstreamRequests = [];
      const profile = { ...DEFAULT_MODULATION_PROFILE, voiceName, register };
      const res = await post('/api/speech-to-speech', { ...recording, profile });
      const data = (await res.json()) as SpeechToSpeechResult;
      assert.equal(res.status, 200, JSON.stringify(data));

      const [understand, speak] = upstreamRequests;
      assert.equal(understand.input[0].mime_type, 'audio/wav');
      assert.match(understand.input[1].text, new RegExp(`"${register}" register`));
      assert.equal(speak.input[0].text, 'तू कख रैंदि?');
      assert.equal(speak.input[0].annotations[0].style, buildSpeechStyleDirective(profile));
      assert.equal(speak.generation_config.speech_config[0].voice, voiceName);

      assert.equal(data.sourceText, 'Where do you live?');
      assert.equal(data.voice, voiceName);
      assert.equal(data.register, register);
      const wav = Buffer.from(data.audioBase64, 'base64');
      assert.equal(wav.toString('latin1', 0, 4), 'RIFF');
      assert.deepEqual(stripWavHeader(wav), PCM);
    });

    test(`speech-to-speech stream: ${voiceName} / ${register}`, async () => {
      upstreamRequests = [];
      const profile = { ...DEFAULT_MODULATION_PROFILE, voiceName, register };
      const res = await post('/api/speech-to-speech/stream', { ...recording, profile });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
      const events = (await res.text())
        .trim()
        .split('\n\n')
        .map((block) => block.match(/^event: (.+)\ndata: (.+)$/)!)
        .map(([, name, data]) => ({ name, data: JSON.parse(data) }));

      assert.deepEqual(events.map((e) => e.name), ['transcript', 'meta', 'audio', 'done']);
      assert.equal(events[0].data.sourceText, 'Where do you live?');
      assert.equal(events[0].data.register, register);
      assert.deepEqual(Buffer.from(events[2].data.pcm, 'base64'), PCM);
      const speak = upstreamRequests[1];
      assert.equal(speak.stream, true);
      assert.equal(speak.generation_config.speech_config[0].voice, voiceName);
      assert.equal(speak.input[0].annotations[0].style, buildSpeechStyleDirective(profile));
    });
  }
}

test('speech-to-speech rejects unusable recordings', async () => {
  const status = async (body: unknown) => (await post('/api/speech-to-speech', body)).status;
  assert.equal(await status({}), 400);
  assert.equal(await status({ ...recording, audio: 'data:audio/wav;base64,AAAA' }), 400);
  assert.equal(await status({ ...recording, mimeType: 'video/mp4' }), 415);
  assert.equal(await status({ ...recording, mimeType: 'audio/pcm;rate=1' }), 400);
  assert.equal(await status({ ...recording, audio: 'A'.repeat(4 * 1024 * 1024 + 400) }), 413);

  const oversized = await post('/api/speech-to-speech', { audio: 'A'.repeat(6 * 1024 * 1024) });
  assert.equal(oversized.status, 413);
  assert.match(((await oversized.json()) as { error: string }).error, /too large/);
});

test('speech-to-speech reports silence instead of speaking', async () => {
  upstreamRequests = [];
  transcript = '';
  const res = await post('/api/speech-to-speech', recording);
  const streamed = await post('/api/speech-to-speech/stream', recording);
  transcript = 'Where do you live?';
  assert.equal(res.status, 422);
  assert.equal(streamed.status, 422);
  assert.equal(upstreamRequests.length, 2);
});

test('streaming TTS delivers audio and finishes', async () => {
  const res = await post('/api/tts/stream', { text: 'नमस्कार' });
  const body = await res.text();
  assert.match(body, /event: audio/);
  assert.match(body, /event: done/);
});

test('stripWavHeader skips extra chunks and leaves bare PCM alone', () => {
  const wav = pcmToWav(PCM, 24000);
  const list = Buffer.from('LIST\x04\x00\x00\x00abcd', 'latin1');
  assert.deepEqual(stripWavHeader(Buffer.concat([wav.subarray(0, 36), list, wav.subarray(36)])), PCM);
  assert.deepEqual(stripWavHeader(PCM), PCM);
});

test('GET /api lists exactly the HTTP routes the server registers', async () => {
  const { app } = await import('../server/app.js');
  const registered = (app as any)._router.stack
    .filter((layer: any) => layer.route)
    .map(({ route }: any) => `${Object.keys(route.methods)[0].toUpperCase()} ${route.path}`);
  const { routes } = (await (await fetch(`${base}/api`)).json()) as any;
  const listed = routes.filter((r: any) => r.method !== 'WS').map((r: any) => `${r.method} ${r.path}`);
  assert.deepEqual(listed.sort(), registered.sort());
});
