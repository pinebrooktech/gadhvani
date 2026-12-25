import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before, beforeEach } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { addToConversation, type ConversationEvent, type Turn } from '../src/conversation.js';
import { DIRECTIONS, REGISTERS, VOICES } from '../src/profiles.js';
import { pcmToWav, readWav } from '../server/audio.js';

// Stand-in for the Gemini Live API: records setup and audio, then replies in its message format.
const REPLY = Buffer.alloc(4800, 7);
const clip = readFileSync(new URL('./fixtures/statement-en.wav', import.meta.url));
let setups: any[] = [];
let heard: Buffer[] = [];
let mode: 'reply' | 'slow' | 'mute' | 'quota' | 'drop' = 'reply';

const upstreamHttp = http.createServer();
new WebSocketServer({ server: upstreamHttp }).on('connection', (ws) => {
  const send = (message: object) => ws.send(JSON.stringify(message));
  let frames = 0;
  const reply = () => {
    if (mode === 'drop') return ws.close(1011, 'internal');
    if (mode === 'slow') {
      send({ serverContent: { inputTranscription: { text: 'one' } } });
      setTimeout(() => send({ serverContent: { turnComplete: true } }), 300);
      return;
    }
    if (mode === 'reply') {
      send({ serverContent: { inputTranscription: { text: 'How is ' } } });
      send({ serverContent: { inputTranscription: { text: 'he?' } } });
      send({ serverContent: { outputTranscription: { text: 'कन छ?' } } });
      for (let i = 0; i < 2; i++) {
        const inlineData = { mimeType: 'audio/pcm;rate=24000', data: REPLY.toString('base64') };
        send({ serverContent: { modelTurn: { parts: [{ inlineData }] } } });
      }
    }
    send({ serverContent: { turnComplete: true } });
  };
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.setup) {
      setups.push(msg.setup);
      if (mode === 'quota') ws.close(1011, 'You exceeded your current quota');
      else send({ setupComplete: {} });
      return;
    }
    if (msg.realtimeInput?.audio) {
      heard.push(Buffer.from(msg.realtimeInput.audio.data, 'base64'));
      const automatic = !setups.at(-1).realtimeInputConfig?.automaticActivityDetection?.disabled;
      if (automatic && ++frames === 3) reply();
    }
    if (msg.realtimeInput?.activityEnd) reply();
  });
});

let base = '';
let server: http.Server;
before(async () => {
  await new Promise<void>((resolve) => upstreamHttp.listen(0, '127.0.0.1', resolve));
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(upstreamHttp.address() as AddressInfo).port}`;
  ({ server } = await import('../server/app.js'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(() => {
  setups = [];
  heard = [];
  mode = 'reply';
});
after(() => {
  for (const s of [server, upstreamHttp]) {
    s.close();
    s.closeAllConnections();
  }
});

const recording = { audio: clip.toString('base64'), mimeType: 'audio/wav' };
const post = (path: string, body: unknown) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
async function events(res: Response) {
  return (await res.text())
    .trim()
    .split('\n\n')
    .map((block) => block.match(/^event: (.+)\ndata: (.+)$/)!)
    .map(([, name, data]) => ({ name, data: JSON.parse(data) }));
}

for (const { id: direction } of DIRECTIONS) {
  for (const { id: voice } of VOICES) {
    for (const { id: register, style } of REGISTERS) {
      test(`${direction} ${voice} ${register}`, async () => {
        const options = { direction, voice, register };
        const res = await post('/api/speech-to-speech/stream', { ...recording, ...options });
        assert.equal(res.status, 200);
        const got = await events(res);
        assert.deepEqual(
          got.map((e) => e.name),
          ['meta', 'source', 'source', 'translation', 'audio', 'audio', 'done'],
        );
        assert.deepEqual(got[0].data, { ...options, sampleRate: 24000 });
        assert.deepEqual(Buffer.from(got[4].data.pcm, 'base64'), REPLY);

        const [setup] = setups;
        assert.match(setup.model, /gemini-4-live$/);
        const speech = setup.generationConfig.speechConfig;
        assert.equal(speech.voiceConfig.prebuiltVoiceConfig.voiceName, voice);
        assert.equal(speech.languageCode, direction === 'gbm-en' ? 'en-IN' : 'hi-IN');
        const instruction = JSON.stringify(setup.systemInstruction);
        assert.ok(instruction.includes(style));
        assert.equal(/say the same thing in Garhwali/.test(instruction), direction !== 'gbm-en');
        assert.equal(/say the same thing in English/.test(instruction), direction !== 'en-gbm');
        // 0.6 s of silence, the clip, then 1 s of silence, at 16 kHz.
        const sent = Buffer.concat(heard);
        const { pcm } = readWav(clip)!;
        assert.equal(sent.length, 19_200 + pcm.length + 32_000);
        assert.deepEqual(sent.subarray(19_200, 19_200 + pcm.length), pcm);
      });
    }
  }
}

test('the plain route returns the whole reply as a WAV', async () => {
  const res = await post('/api/speech-to-speech', recording);
  const { audioBase64, ...rest } = (await res.json()) as any;
  assert.equal(res.status, 200);
  assert.deepEqual(rest, {
    direction: 'en-gbm',
    voice: 'Kore',
    register: 'conversational',
    sourceText: 'How is he?',
    translatedText: 'कन छ?',
    mimeType: 'audio/wav',
  });
  const wav = readWav(Buffer.from(audioBase64, 'base64'))!;
  assert.equal(wav.sampleRate, 24000);
  assert.deepEqual(wav.pcm, Buffer.concat([REPLY, REPLY]));
});

test('invalid requests are refused before reaching the model', async () => {
  for (const path of ['/api/speech-to-speech', '/api/speech-to-speech/stream']) {
    const status = async (body: object) => (await post(path, body)).status;
    assert.equal(await status({}), 400);
    assert.equal(await status({ ...recording, voice: 'Nobody' }), 400);
    assert.equal(await status({ ...recording, direction: 'en-fr' }), 400);
    assert.equal(await status({ ...recording, mimeType: 'audio/webm' }), 415);
    assert.equal(await status({ audio: 'AAAA', mimeType: 'audio/pcm;rate=1' }), 400);
    assert.equal(await status({ audio: Buffer.alloc(32000).toString('base64'), mimeType: 'audio/pcm' }), 422);
    assert.equal(await status({ audio: 'A'.repeat(6 * 1024 * 1024) }), 413);
  }
  assert.equal(setups.length, 0);
});

test('model failures keep their HTTP status on both routes', async () => {
  for (const path of ['/api/speech-to-speech', '/api/speech-to-speech/stream']) {
    mode = 'mute';
    assert.equal((await post(path, recording)).status, 422);
    mode = 'quota';
    assert.equal((await post(path, recording)).status, 429);
    mode = 'drop';
    assert.equal((await post(path, recording)).status, 502);
  }
});

function openSocket(query: string) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws/speech-to-speech?${query}`);
  const messages: any[] = [];
  ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
  return { ws, messages, closed: new Promise((resolve) => ws.on('close', resolve)) };
}

test('the socket interprets continuously and keeps audio sent before it is ready', async () => {
  const { ws, messages, closed } = openSocket('direction=gbm-en&voice=Puck&register=tehri');
  ws.on('open', () => {
    for (let i = 0; i < 3; i++) ws.send(JSON.stringify({ audio: Buffer.alloc(3200, i + 1).toString('base64') }));
  });
  ws.on('message', () => {
    if (messages.at(-1).type === 'turnComplete') ws.close();
  });
  await closed;
  assert.deepEqual(
    messages.map((m) => m.type),
    ['ready', 'source', 'source', 'translation', 'audio', 'audio', 'turnComplete'],
  );
  assert.equal(messages[0].voice, 'Puck');
  assert.deepEqual(heard.map((b) => b[0]), [1, 2, 3]);
});

test('speech during a reply is held and delivered afterwards', async () => {
  mode = 'slow';
  const { ws, messages, closed } = openSocket('direction=auto');
  const say = (n: number) => ws.send(JSON.stringify({ audio: Buffer.alloc(3200, n).toString('base64') }));
  ws.on('open', () => [1, 2, 3].forEach(say));
  let duringReply = 0;
  ws.on('message', () => {
    const { type } = messages.at(-1);
    if (type === 'source') {
      [4, 5].forEach(say);
      setTimeout(() => (duringReply = heard.length), 150);
    } else if (type === 'turnComplete') {
      setTimeout(() => ws.close(), 100);
    }
  });
  await closed;
  assert.equal(duringReply, 3);
  assert.deepEqual(heard.map((b) => b[0]), [1, 2, 3, 4, 5]);
});

test('conversation turns pair what was said with its reply', () => {
  const events: ConversationEvent[] = [
    { type: 'source', text: 'How are ' },
    { type: 'source', text: 'you?' },
    { type: 'translation', text: 'Tu kan ' },
    { type: 'translation', text: 'che?' },
    { type: 'source', text: 'Me theek chaun.' },
    { type: 'translation', text: 'I am fine.' },
    { type: 'turnComplete' },
    { type: 'turnComplete' },
  ];
  const turns = events.reduce<Turn[]>(addToConversation, []);
  assert.deepEqual(
    turns.map(({ source, reply, done }) => ({ source, reply, done })),
    [
      { source: 'How are you?', reply: 'Tu kan che?', done: true },
      { source: 'Me theek chaun.', reply: 'I am fine.', done: true },
    ],
  );
});

test('the socket explains invalid options and upstream failures', async () => {
  const invalid = openSocket('voice=Nobody');
  await invalid.closed;
  assert.match(invalid.messages[0].error, /"voice" must be one of/);
  mode = 'quota';
  const failed = openSocket('');
  await failed.closed;
  assert.match(failed.messages[0].error, /quota/);
});

test('removed routes are gone', async () => {
  assert.equal((await post('/api/tts', {})).status, 404);
  assert.equal((await fetch(`${base}/api/dataset`)).status, 404);
});

test('WAV reading skips extra chunks and refuses stereo', () => {
  const wav = pcmToWav(REPLY, 24000);
  const list = Buffer.from('LIST\x04\x00\x00\x00abcd', 'latin1');
  assert.deepEqual(readWav(Buffer.concat([wav.subarray(0, 36), list, wav.subarray(36)])), { pcm: REPLY, sampleRate: 24000 });
  const stereo = Buffer.from(wav);
  stereo.writeUInt16LE(2, 22);
  assert.equal(readWav(stereo), null);
});
