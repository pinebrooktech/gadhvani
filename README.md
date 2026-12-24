# GadhVani

## Speech-to-Speech | English to Garhwali

- Dataset - https://huggingface.co/datasets/hikinegi/Garhwali-Dataset
- Finetuning reference - https://github.com/gaurav-singh-xyz/garhwali-llm/

## Speech-to-speech endpoint

`POST /api/speech-to-speech` takes recorded speech and returns it spoken in Garhwali.

```json
{
  "audio": "<base64>",
  "mimeType": "audio/wav",
  "profile": { "voiceName": "Kore", "register": "pauri" }
}
```

`mimeType` can be WAV, WebM, MP3, M4A, OGG, FLAC, or `audio/pcm;rate=16000`. Audio is limited to 3 MB. `profile` and `customRows` are optional.

The response has `sourceText`, `sourceLanguage`, `garhwaliDevanagari`, `garhwaliRoman`, and `audioBase64` (24 kHz WAV), plus the `voice` and `register` used.

### Streaming

`POST /api/speech-to-speech/stream` takes the same body and answers with server-sent events, so playback can start before the whole reply is spoken:

| Event | Data |
| --- | --- |
| `transcript` | `sourceText`, `sourceLanguage`, `garhwaliDevanagari`, `garhwaliRoman`, `voice`, `register` |
| `meta` | `sampleRate` (24000), `voice`, `style` |
| `audio` | `pcm`: base64 mono 16-bit PCM, repeated |
| `done` | `chunks` |
| `error` | `error` |

```bash
printf '{"audio":"%s","mimeType":"audio/wav","profile":{"voiceName":"Kore","register":"pauri"}}' "$(base64 < speech.wav | tr -d '\n')" |
  curl -N https://gadhvani.vercel.app/api/speech-to-speech/stream -H 'Content-Type: application/json' -d @-
```

## All routes

`GET /api` returns this list, with the available voices and registers.

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Liveness check |
| `GET /api/dataset` | Garhwali phrase pairs |
| `GET /api/adapter` | LoRA adapter config and loss history |
| `POST /api/translate` | Text to Garhwali text |
| `POST /api/tts` | Garhwali text to WAV |
| `POST /api/tts/stream` | Garhwali text to streamed PCM (SSE) |
| `POST /api/tts/dialogue` | Two-speaker dialogue to WAV |
| `POST /api/speech-to-speech` | Recorded speech to Garhwali WAV |
| `POST /api/speech-to-speech/stream` | Recorded speech to streamed Garhwali PCM (SSE) |
| `WS /ws/live-conversation` | Live Garhwali voice chat |
| `WS /ws/live-translate` | Live interpreting into Hindi, English, Nepali, Punjabi, Spanish or French |

## Deployment

On Vercel, `api/server.ts` serves all `/api/*` and `/ws/*` traffic. Set `GEMINI_API_KEY` in the project's environment variables.

`npm test` runs offline against a stub. `npm run check:s2s -- https://gadhvani.vercel.app` sends real speech through all 25 voice and register combinations.
