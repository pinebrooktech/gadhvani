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

## Deployment

On Vercel, `api/server.ts` serves all `/api/*` and `/ws/*` traffic. Set `GEMINI_API_KEY` in the project's environment variables.

`npm test` runs offline against a stub. `npm run check:s2s -- https://gadhvani.vercel.app` sends real speech through all 25 voice and register combinations.
