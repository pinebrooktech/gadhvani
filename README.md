# GadhVani

By [PineBrook Technologies](https://pinebrooktechnologies.com).

Speech-to-speech between English and Garhwali, both ways, on Gemini 4 Live.

- Phrasebook: https://huggingface.co/datasets/hikinegi/Garhwali-Dataset

## WebSocket

Connect to:

```
wss://gadhvani.vercel.app/ws/speech-to-speech?direction=auto&voice=female&dialect=pauri
```

| Option | Values | Default |
| --- | --- | --- |
| `direction` | `auto` (both ways, each turn into the other language), `en-gbm` (English or Hindi to Garhwali), `gbm-en` (Garhwali to English) | `auto` |
| `voice` | `female`, `male`; each has its own English and Garhwali voice | `female` |
| `dialect` | `pauri`, `tehri`, `chamoli` | `pauri` |

Audio flows both ways at once on the one connection. Keep sending the microphone, including pauses and while a reply plays, as `{"audio":"<base64 16 kHz mono 16-bit PCM>"}` about every 100 ms. A pause ends a turn. Speech sent during a reply is accepted and interpreted as soon as that reply ends.

To have text spoken instead, send `{"text":"..."}`. It starts within about a second, and lines sent during a reply follow it. Add `teaching=1` when the text comes from a teacher: English that the listener should say or learn then stays in English.

Messages have a `type`:

| Type | Fields |
| --- | --- |
| `ready` | the options in use and `sampleRate` |
| `source` | `text`: what was said; `language`: `en`, or `gbm` for anything else |
| `translation` | `text`: the next piece of the translation |
| `audio` | `pcm`: base64 24 kHz mono 16-bit PCM to play |
| `turnComplete` | |
| `error` | `error`: a message to show; the socket then closes |

Reconnect when the socket closes: Gemini limits a session to 15 minutes, and Vercel may close it sooner. In `auto`, Hindi counts as the Garhwali side and comes back in English. To voice a Hindi-speaking app in Garhwali, send its audio with `direction=en-gbm`.

`auto` uses two Gemini sessions per conversation, one per direction; the others use one.

`GET /api` lists the options and `GET /api/health` is a liveness check.

### Access

Without `GADHVANI_SECRET`, anyone can connect. With it, only this site's own page and holders of a pass can. The other application's server makes a pass per user and adds it to the address as `pass=<expiry>.<signature>`: the expiry in Unix seconds, at most 40 minutes ahead, and its HMAC-SHA256 with the secret, in base64url (see `server/pass.ts`). The check on the site's own page keeps out other websites, not scripts that imitate a browser.

## Running

Set `GEMINI_API_KEY`, then:

```bash
npm install && npm run build && npm start
```

The server listens on `PORT` (default 3000), so it runs as is on Railway or any container host. On Vercel, `api/server.ts` serves `/api/*` and `/ws/*`.

`npm test` runs offline. `npm run check:live -- <url>` sends real speech through every voice and dialect in both directions, then a two-way conversation with overlapping speech.
