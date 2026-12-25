# GadhVani

By [PineBrook Technologies](https://pinebrooktechnologies.com).

Speech-to-speech between English and Garhwali, both ways, on Gemini 4 Live.

- Phrasebook: https://huggingface.co/datasets/hikinegi/Garhwali-Dataset

## Options

Every route takes the same three options.

| Option | Values | Default |
| --- | --- | --- |
| `direction` | `en-gbm` (English to Garhwali), `gbm-en` (Garhwali to English), `auto` (each turn into the other language) | `en-gbm` |
| `voice` | `Kore`, `Puck`, `Charon`, `Fenrir`, `Zephyr` | `Kore` |
| `register` | `conversational`, `pauri`, `tehri`, `chamoli`, `respectful` | `conversational` |

`register` is the Garhwali dialect: the one spoken for `en-gbm`, the one to expect for `gbm-en`.

## Routes

| Route | Use it for |
| --- | --- |
| `POST /api/speech-to-speech/stream` | One recording in, audio streamed back as it is spoken |
| `POST /api/speech-to-speech` | One recording in, a complete WAV back |
| `WS /ws/speech-to-speech` | Continuous interpreting while someone talks |
| `GET /api` | Routes and options |
| `GET /api/health` | Liveness |

### Recordings

```json
{ "audio": "<base64>", "mimeType": "audio/wav", "direction": "en-gbm", "voice": "Kore", "register": "pauri" }
```

Audio is mono 16-bit, as `audio/wav` or `audio/pcm;rate=16000`, up to 3 MB.

The plain route returns `sourceText`, `translatedText`, `audioBase64` (24 kHz WAV) and the options used.

The streaming route sends server-sent events: `meta` (options and `sampleRate`), then `source` and `translation` (`text` to append) and `audio` (`pcm`: base64 24 kHz mono 16-bit) as they arrive, then `done`, or `error` if the model fails partway. Earlier failures are ordinary JSON errors with an HTTP status.

```bash
printf '{"audio":"%s","mimeType":"audio/wav","direction":"en-gbm"}' "$(base64 < speech.wav | tr -d '\n')" |
  curl -N https://gadhvani.vercel.app/api/speech-to-speech/stream -H 'Content-Type: application/json' -d @-
```

### Socket

Connect to `/ws/speech-to-speech?direction=en-gbm&voice=Kore&register=pauri` and send `{"audio":"<base64 16 kHz mono 16-bit PCM>"}` about every 100 ms. Pauses end a turn, and the connection stays open for the whole conversation. Speech sent during a reply is interpreted right after it. Messages have a `type`: `ready`, `source`, `translation`, `audio`, `turnComplete` or `error`. Reconnect when the socket closes: Gemini limits a session to 15 minutes, and Vercel may close it sooner.

## Running

Set `GEMINI_API_KEY`, then:

```bash
npm install && npm run build && npm start
```

The server listens on `PORT` (default 3000), so it runs as is on Railway or any container host. On Vercel, `api/server.ts` serves `/api/*` and `/ws/*`.

`npm test` runs offline. `npm run check:live -- <url>` sends real speech through all 25 profiles in both directions.
