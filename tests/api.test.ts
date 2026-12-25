import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before, beforeEach } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { addToConversation, type ConversationEvent, type Turn } from '../src/conversation.js';
import { DIALECTS, DIRECTIONS, VOICES } from '../src/profiles.js';
import { isEnglish } from '../server/language.js';
import { signPass } from '../server/pass.js';

// Stand-in for the Gemini Live API: each session replies to every third audio frame.
const TO_ENGLISH = 'say the same thing in English';
let sessions: { setup: any; heard: number[]; texts: string[]; toEnglish: boolean }[] = [];
let mode: 'reply' | 'slow' | 'quota' | 'drop' = 'reply';
let spoken = 'How is he?';

const upstreamHttp = http.createServer();
new WebSocketServer({ server: upstreamHttp }).on('connection', (ws) => {
  const send = (message: object) => ws.send(JSON.stringify(message));
  let session: (typeof sessions)[number];
  const reply = async () => {
    if (mode === 'drop') return ws.close(1011, 'internal');
    send({ serverContent: { inputTranscription: { text: spoken } } });
    send({ serverContent: { outputTranscription: { text: session.toEnglish ? 'to English' : 'to Garhwali' } } });
    const data = Buffer.alloc(4800, session.toEnglish ? 1 : 2).toString('base64');
    send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data } }] } } });
    if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, session.toEnglish ? 400 : 250));
    send({ serverContent: { turnComplete: true } });
  };
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.setup) {
      session = { setup: msg.setup, heard: [], texts: [], toEnglish: JSON.stringify(msg.setup).includes(TO_ENGLISH) };
      sessions.push(session);
      if (mode === 'quota') ws.close(1011, 'You exceeded your current quota');
      else send({ setupComplete: {} });
    } else if (msg.realtimeInput?.text) {
      session.texts.push(msg.realtimeInput.text);
      void reply();
    } else if (msg.realtimeInput?.audio) {
      session.heard.push(Buffer.from(msg.realtimeInput.audio.data, 'base64')[0]);
      if (session.heard.length % 3 === 0) void reply();
    }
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
  sessions = [];
  mode = 'reply';
  spoken = 'How is he?';
});
after(() => {
  for (const s of [server, upstreamHttp]) {
    s.close();
    s.closeAllConnections();
  }
});

function openSocket(query: string) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws/speech-to-speech?${query}`);
  const messages: any[] = [];
  ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
  const say = (...frames: number[]) =>
    frames.forEach((n) => ws.send(JSON.stringify({ audio: Buffer.alloc(3200, n).toString('base64') })));
  const turns = (count: number) =>
    new Promise<void>((resolve) => {
      ws.on('message', () => {
        if (messages.filter((m) => m.type === 'turnComplete').length === count) resolve();
      });
    });
  return { ws, messages, say, turns, closed: new Promise((resolve) => ws.on('close', resolve)) };
}

for (const { id: direction } of DIRECTIONS) {
  for (const voice of VOICES) {
    for (const { id: dialect, style } of DIALECTS) {
      test(`${direction} ${voice.id} ${dialect}`, async () => {
        spoken = direction === 'gbm-en' ? 'Tu kakh rehndi?' : 'Where do you live?';
        const { ws, messages, say, turns, closed } = openSocket(`direction=${direction}&voice=${voice.id}&dialect=${dialect}`);
        // Sent before the model is connected, so this also covers keeping early speech.
        ws.on('open', () => say(1, 2, 3));
        await turns(1);
        ws.close();
        await closed;

        const reply = direction === 'gbm-en' ? 'to English' : 'to Garhwali';
        assert.deepEqual(messages[0], { type: 'ready', direction, voice: voice.id, dialect, sampleRate: 24000 });
        assert.deepEqual(messages.slice(1).map((m) => m.text ?? m.type), [spoken, reply, 'audio', 'turnComplete']);
        assert.equal(messages[1].language, direction === 'gbm-en' ? 'gbm' : 'en');
        assert.equal(Buffer.from(messages[3].pcm, 'base64')[0], direction === 'gbm-en' ? 1 : 2);

        assert.deepEqual(
          sessions.map((s) => s.toEnglish).sort(),
          direction === 'auto' ? [false, true] : [direction === 'gbm-en'],
        );
        for (const { setup, heard, toEnglish } of sessions) {
          assert.match(setup.model, /gemini-4-live$/);
          const speech = setup.generationConfig.speechConfig;
          assert.equal(speech.voiceConfig.prebuiltVoiceConfig.voiceName, toEnglish ? voice.english : voice.garhwali);
          assert.equal(speech.languageCode, toEnglish ? 'en-IN' : 'hi-IN');
          assert.ok(JSON.stringify(setup.systemInstruction).includes(style));
          assert.deepEqual(heard, [1, 2, 3]);
        }
      });
    }
  }
}

test('there are four voices, one per gender and language', () => {
  assert.equal(new Set(VOICES.flatMap((v) => [v.english, v.garhwali])).size, 4);
});

test('a two-way conversation takes speech during replies and answers each speaker in turn', async () => {
  mode = 'slow';
  const { ws, messages, say, turns, closed } = openSocket('direction=auto');
  ws.on('open', () => say(1, 2, 3));
  let duringReply: number[] = [];
  ws.on('message', () => {
    if (messages.length !== 2) return;
    // The first reply has begun: the other speaker talks over it.
    spoken = 'Me theek chaun.';
    say(4, 5, 6);
    setTimeout(() => (duringReply = sessions.map((s) => s.heard.length)), 100);
  });
  await turns(2);
  ws.close();
  await closed;
  assert.deepEqual(duringReply, [3, 3]);
  assert.deepEqual(sessions.map((s) => s.heard), [[1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6]]);
  assert.deepEqual(
    messages.filter((m) => m.text).map((m) => m.text),
    ['How is he?', 'to Garhwali', 'Me theek chaun.', 'to English'],
  );
});

test('written lines are spoken one reply at a time', async () => {
  mode = 'slow';
  const { ws, turns, closed } = openSocket('direction=en-gbm&teaching=1');
  const write = (text: string) => ws.send(JSON.stringify({ text }));
  ws.on('open', () => write('Well done.'));
  setTimeout(() => ['Say hello.', 'Try again.'].forEach(write), 150);
  await turns(2);
  assert.deepEqual(sessions[0].texts, ['[LINE] Well done.', '[LINE] Say hello. Try again.']);
  assert.match(JSON.stringify(sessions[0].setup.systemInstruction), /The speaker is a teacher/);
  ws.close();
  await closed;
});

test('a two-way conversation speaks a written line in the other language only', async () => {
  const { ws, messages, turns, closed } = openSocket('direction=auto');
  ws.on('open', () => ws.send(JSON.stringify({ text: 'Where do you live?' })));
  await turns(1);
  ws.close();
  await closed;
  assert.deepEqual(sessions.flatMap((s) => s.texts.map(() => s.toEnglish)), [false]);
  assert.equal(messages.find((m) => m.type === 'translation').text, 'to Garhwali');
});

test('with a secret set, only passes and the site itself may connect', async () => {
  process.env.GADHVANI_SECRET = 'shared';
  try {
    const now = Math.floor(Date.now() / 1000);
    const first = async (query: string, origin?: string) => {
      const ws = new WebSocket(`${base.replace('http', 'ws')}/ws/speech-to-speech?${query}`, { origin });
      const message = await new Promise<any>((resolve) => ws.on('message', (raw) => resolve(JSON.parse(raw.toString()))));
      ws.close();
      return message.type;
    };
    assert.equal(await first(`pass=${signPass('shared', now + 60)}`, 'https://school.example'), 'ready');
    assert.equal(await first('', base), 'ready');
    assert.equal(await first('', 'https://school.example'), 'error');
    assert.equal(await first(''), 'error');
    assert.equal(await first(`pass=${signPass('shared', now - 1)}`, base), 'error');
    assert.equal(await first(`pass=${signPass('other', now + 60)}`), 'error');
    assert.equal(await first(`pass=${signPass('shared', now + 86_400)}`), 'error');
  } finally {
    delete process.env.GADHVANI_SECRET;
  }
});

test('the spoken language is recognized from its transcript', () => {
  for (const text of ['How are you?', 'My name is Camel.', 'The train to Mumbai leaves at 7:30.', 'No.', 'Two cows.']) {
    assert.equal(isEnglish(text), true, text);
  }
  for (const text of ['Me tengo.', 'मैं ठीक सों', 'તું રાત્રે', 'Main theek son. Hamar ghar ma dui ghar chhan.', 'tucán', '']) {
    assert.equal(isEnglish(text), false, text);
  }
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
  mode = 'drop';
  const dropped = openSocket('direction=auto');
  dropped.ws.on('open', () => dropped.say(1, 2, 3));
  await dropped.closed;
  assert.equal(dropped.messages.at(-1).type, 'error');
});

test('only the index and health check are served over HTTP', async () => {
  const status = async (path: string, method = 'GET') =>
    (await fetch(base + path, { method, signal: AbortSignal.timeout(5000) })).status;
  assert.equal(await status('/api'), 200);
  assert.equal(await status('/api/health'), 200);
  assert.equal(await status('/api/speech-to-speech', 'POST'), 404);
  assert.equal(await status('/api/speech-to-speech/stream', 'POST'), 404);
});
