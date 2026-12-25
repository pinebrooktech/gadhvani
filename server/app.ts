import express from 'express';
import http from 'http';
import { WebSocketServer, type WebSocket } from 'ws';
import { DEFAULT_OPTIONS, DIRECTIONS, REGISTERS, VOICES, type SpeechOptions } from '../src/profiles.js';
import { MAX_AUDIO_BYTES, parseAudioInput, pcmToWav } from './audio.js';
import {
  InterpreterError,
  interpretRecording,
  MODEL,
  openInterpreter,
  OUTPUT_SAMPLE_RATE,
  type InterpreterEvent,
} from './interpreter.js';

/** Read direction, voice and register, filling in defaults; returns an error message for unknown values. */
export function parseOptions(raw: Record<string, unknown>): SpeechOptions | string {
  const choices = { direction: DIRECTIONS, voice: VOICES, register: REGISTERS };
  const options: Record<string, unknown> = { ...DEFAULT_OPTIONS };
  for (const [name, allowed] of Object.entries(choices)) {
    const value = raw[name] ?? options[name];
    const ids = allowed.map((item) => item.id as string);
    if (!ids.includes(value as string)) return `"${name}" must be one of: ${ids.join(', ')}.`;
    options[name] = value;
  }
  return options as unknown as SpeechOptions;
}

function describeError(err: unknown): { status: number; error: string } {
  if (err instanceof InterpreterError) return { status: err.status, error: err.message };
  console.error(err);
  return { status: 502, error: 'The speech model is unavailable. Please try again.' };
}

/** Validate a request and interpret it. Answers invalid requests itself. */
async function handleRecording(
  req: express.Request,
  res: express.Response,
  onEvent: (event: InterpreterEvent, options: SpeechOptions) => void,
): Promise<SpeechOptions | null> {
  const options = parseOptions(req.body ?? {});
  if (typeof options === 'string') {
    res.status(400).json({ error: options });
    return null;
  }
  const input = parseAudioInput(req.body?.audio, req.body?.mimeType);
  if ('error' in input) {
    res.status(input.status).json({ error: input.error });
    return null;
  }
  // Listen on the response: the request's own 'close' fires as soon as its body has been read.
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  await interpretRecording(input, options, (event) => onEvent(event, options), abort.signal);
  return options;
}

export const app = express();
// Base64 audio is a third larger than its bytes.
app.use(express.json({ limit: Math.ceil(MAX_AUDIO_BYTES * 1.4) }));

app.get('/api', (_req, res) => {
  res.json({
    model: MODEL,
    routes: [
      { method: 'POST', path: '/api/speech-to-speech', returns: 'JSON with a WAV' },
      { method: 'POST', path: '/api/speech-to-speech/stream', returns: 'server-sent events with PCM' },
      { method: 'WS', path: '/ws/speech-to-speech', returns: 'continuous two-way audio' },
      { method: 'GET', path: '/api/health', returns: 'liveness' },
    ],
    directions: DIRECTIONS,
    voices: VOICES,
    registers: REGISTERS.map(({ id, label }) => ({ id, label })),
    defaults: DEFAULT_OPTIONS,
  });
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/speech-to-speech', async (req, res) => {
  let sourceText = '';
  let translatedText = '';
  const audio: Buffer[] = [];
  try {
    const options = await handleRecording(req, res, (event) => {
      if (event.type === 'source') sourceText += event.text;
      else if (event.type === 'translation') translatedText += event.text;
      else if (event.type === 'audio') audio.push(Buffer.from(event.pcm, 'base64'));
    });
    if (!options) return;
    res.json({
      ...options,
      sourceText: sourceText.trim(),
      translatedText: translatedText.trim(),
      mimeType: 'audio/wav',
      audioBase64: pcmToWav(Buffer.concat(audio), OUTPUT_SAMPLE_RATE).toString('base64'),
    });
  } catch (err) {
    const { status, error } = describeError(err);
    res.status(status).json({ error });
  }
});

app.post('/api/speech-to-speech/stream', async (req, res) => {
  const send = (event: string, data: object) => {
    if (!res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  try {
    const options = await handleRecording(req, res, ({ type, ...data }, chosen) => {
      // Headers wait for the first result so that earlier failures keep their HTTP status.
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        send('meta', { ...chosen, sampleRate: OUTPUT_SAMPLE_RATE });
      }
      send(type, data);
    });
    if (!options) return;
    send('done', {});
    res.end();
  } catch (err) {
    const { status, error } = describeError(err);
    if (!res.headersSent) {
      res.status(status).json({ error });
    } else {
      send('error', { error });
      res.end();
    }
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Unknown route. GET /api lists the available ones.' });
});

// Body-parser failures (oversized or malformed JSON) would otherwise be HTML pages.
app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const status = (err as { status?: number }).status ?? 500;
  const error =
    status === 413
      ? 'Recording is too large. Keep it under 3 MB.'
      : status < 500
        ? 'Request body must be valid JSON.'
        : 'Unexpected server error.';
  res.status(status).json({ error });
});

// About a minute of speech at the 64 to 100 ms per frame that clients send.
const MAX_HELD_FRAMES = 1000;
const STALLED_REPLY_MS = 6000;

/** Continuous interpreting: 16 kHz PCM frames in, events out, turns found by voice activity. */
async function handleLiveSocket(ws: WebSocket, query: URLSearchParams) {
  const send = (message: object) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  };
  const options = parseOptions(Object.fromEntries(query));
  if (typeof options === 'string') {
    send({ type: 'error', error: options });
    ws.close(1008);
    return;
  }

  // The model ignores speech while it is connecting or replying, so keep it until it can listen.
  const held: string[] = [];
  let listening = false;
  let sendAudio: (audio: string) => void = () => {};
  let resumeTimer: NodeJS.Timeout | undefined;
  const listen = () => {
    clearTimeout(resumeTimer);
    listening = true;
    held.splice(0).forEach((audio) => sendAudio(audio));
  };
  const onEvent = (event: InterpreterEvent) => {
    send(event);
    if (event.type === 'turnComplete') {
      listen();
    } else {
      listening = false;
      clearTimeout(resumeTimer);
      resumeTimer = setTimeout(listen, STALLED_REPLY_MS);
    }
  };
  ws.on('message', (raw) => {
    try {
      const { audio } = JSON.parse(raw.toString()) as { audio?: unknown };
      if (typeof audio === 'string' && audio) {
        if (listening) sendAudio(audio);
        else if (held.length < MAX_HELD_FRAMES) held.push(audio);
      }
    } catch {
      // Ignore malformed frames.
    }
  });

  try {
    const interpreter = await openInterpreter(options, onEvent, false);
    ws.on('close', () => interpreter.close());
    if (ws.readyState !== ws.OPEN) interpreter.close();
    send({ type: 'ready', ...options, sampleRate: OUTPUT_SAMPLE_RATE });
    sendAudio = (audio) => {
      if (ws.readyState === ws.OPEN) interpreter.sendAudio(audio, 16000);
    };
    listen();
    await interpreter.ended;
  } catch (err) {
    send({ type: 'error', error: describeError(err).error });
  }
  clearTimeout(resumeTimer);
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
  wss.handleUpgrade(request, socket, head, (ws) => void handleLiveSocket(ws, url.searchParams));
});
