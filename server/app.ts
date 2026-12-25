import express from 'express';
import http from 'http';
import { WebSocketServer, type WebSocket } from 'ws';
import { DEFAULT_OPTIONS, DIALECTS, DIRECTIONS, VOICES } from '../src/profiles.js';
import { openConversation } from './conversation.js';
import { isEnglish } from './language.js';
import { isValidPass } from './pass.js';
import { InterpreterError, MODEL, OUTPUT_SAMPLE_RATE, type SessionOptions } from './interpreter.js';

/** Read direction, voice and dialect, filling in defaults; returns an error message for unknown values. */
export function parseOptions(query: URLSearchParams): SessionOptions | string {
  const choices = { direction: DIRECTIONS, voice: VOICES, dialect: DIALECTS };
  const options: Record<string, string> = { ...DEFAULT_OPTIONS };
  for (const [name, allowed] of Object.entries(choices)) {
    const value = query.get(name) ?? options[name];
    const ids: string[] = allowed.map((item) => item.id);
    if (!ids.includes(value)) return `"${name}" must be one of: ${ids.join(', ')}.`;
    options[name] = value;
  }
  return { ...options, ...(query.get('teaching') === '1' && { teaching: true }) } as unknown as SessionOptions;
}

export const app = express();

app.get('/api', (_req, res) => {
  res.json({
    model: MODEL,
    socket: '/ws/speech-to-speech',
    directions: DIRECTIONS,
    voices: VOICES,
    dialects: DIALECTS.map(({ id, label }) => ({ id, label })),
    defaults: DEFAULT_OPTIONS,
  });
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Unknown route. Speech runs over the WebSocket at /ws/speech-to-speech.' });
});

// Longer lines are cut: a spoken sentence is far shorter.
const MAX_TEXT_LENGTH = 1000;

/** With GADHVANI_SECRET set, only this site's own page and holders of a pass may connect. */
function mayConnect(request: http.IncomingMessage, query: URLSearchParams): boolean {
  const secret = process.env.GADHVANI_SECRET;
  if (!secret) return true;
  const pass = query.get('pass');
  if (pass) return isValidPass(secret, pass);
  const { origin, host } = request.headers;
  return !!origin && URL.canParse(origin) && new URL(origin).host === host;
}

async function handleSocket(ws: WebSocket, query: URLSearchParams) {
  const send = (message: object) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  };
  const options = parseOptions(query);
  if (typeof options === 'string') {
    send({ type: 'error', error: options });
    ws.close(1008);
    return;
  }

  // Speech that arrives while the model is still connecting is kept, not lost.
  type Input = { audio?: unknown; text?: unknown };
  const early: Input[] = [];
  let accept = (input: Input) => {
    if (early.length < 200) early.push(input);
  };
  ws.on('message', (raw) => {
    try {
      const input = JSON.parse(raw.toString()) as Input | null;
      if (input) accept(input);
    } catch {
      // Ignore malformed frames.
    }
  });

  try {
    const conversation = await openConversation(options, (event) =>
      send(event.type === 'source' ? { ...event, language: isEnglish(event.text) ? 'en' : 'gbm' } : event),
    );
    ws.on('close', conversation.close);
    if (ws.readyState !== ws.OPEN) conversation.close();
    send({ type: 'ready', ...options, sampleRate: OUTPUT_SAMPLE_RATE });
    accept = ({ audio, text }) => {
      if (ws.readyState !== ws.OPEN) return;
      if (typeof audio === 'string' && audio) conversation.sendAudio(audio);
      if (typeof text === 'string' && text.trim()) conversation.sendText(text.trim().slice(0, MAX_TEXT_LENGTH));
    };
    early.forEach((input) => accept(input));
    await conversation.ended;
  } catch (err) {
    if (!(err instanceof InterpreterError)) console.error(err);
    const error = err instanceof InterpreterError ? err.message : 'The speech model is unavailable. Please try again.';
    send({ type: 'error', error });
  }
  ws.close();
}

export const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url || '/', 'http://localhost');
  if (url.pathname !== '/ws/speech-to-speech') {
    // The Vite dev server handles its own upgrades on this server.
    if (process.env.NODE_ENV === 'production' || url.pathname.startsWith('/ws')) socket.destroy();
    return;
  }
  wss.handleUpgrade(request, socket, head, (ws) => {
    if (mayConnect(request, url.searchParams)) {
      void handleSocket(ws, url.searchParams);
      return;
    }
    ws.send(JSON.stringify({ type: 'error', error: 'A valid pass is needed to connect.' }));
    ws.close(1008);
  });
});
