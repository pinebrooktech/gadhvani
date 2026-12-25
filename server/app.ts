import express from 'express';
import http from 'http';
import { WebSocketServer, type WebSocket } from 'ws';
import { DEFAULT_OPTIONS, DIALECTS, DIRECTIONS, VOICES, type SpeechOptions } from '../src/profiles.js';
import { openConversation } from './conversation.js';
import { InterpreterError, MODEL, OUTPUT_SAMPLE_RATE } from './interpreter.js';

/** Read direction, voice and dialect, filling in defaults; returns an error message for unknown values. */
export function parseOptions(query: URLSearchParams): SpeechOptions | string {
  const choices = { direction: DIRECTIONS, voice: VOICES, dialect: DIALECTS };
  const options: Record<string, string> = { ...DEFAULT_OPTIONS };
  for (const [name, allowed] of Object.entries(choices)) {
    const value = query.get(name) ?? options[name];
    const ids: string[] = allowed.map((item) => item.id);
    if (!ids.includes(value)) return `"${name}" must be one of: ${ids.join(', ')}.`;
    options[name] = value;
  }
  return options as unknown as SpeechOptions;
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
  const early: string[] = [];
  let sendAudio = (audio: string) => {
    if (early.length < 200) early.push(audio);
  };
  ws.on('message', (raw) => {
    try {
      const { audio } = JSON.parse(raw.toString()) as { audio?: unknown };
      if (typeof audio === 'string' && audio) sendAudio(audio);
    } catch {
      // Ignore malformed frames.
    }
  });

  try {
    const conversation = await openConversation(options, send);
    ws.on('close', conversation.close);
    if (ws.readyState !== ws.OPEN) conversation.close();
    send({ type: 'ready', ...options, sampleRate: OUTPUT_SAMPLE_RATE });
    sendAudio = (audio) => {
      if (ws.readyState === ws.OPEN) conversation.sendAudio(audio);
    };
    early.forEach((audio) => sendAudio(audio));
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
  wss.handleUpgrade(request, socket, head, (ws) => void handleSocket(ws, url.searchParams));
});
