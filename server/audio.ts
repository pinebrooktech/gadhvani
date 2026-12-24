/** Vercel rejects request bodies over 4.5 MB; base64 adds a third, leaving 3 MB of audio (~95 s of 16 kHz PCM). */
export const MAX_AUDIO_BYTES = 3 * 1024 * 1024;

const CONTAINER_AUDIO_TYPES = new Set([
  'audio/wav',
  'audio/mp3',
  'audio/mpeg',
  'audio/m4a',
  'audio/mp4',
  'audio/aac',
  'audio/ogg',
  'audio/opus',
  'audio/flac',
  'audio/aiff',
  'audio/webm',
]);

export type AudioInput = { data: string; mimeType: string } | { status: number; error: string };

/** Wrap mono 16-bit little-endian PCM in a WAV container. */
export function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Return the samples of a WAV file, or the buffer unchanged when it is already bare PCM. */
export function stripWavHeader(audio: Buffer): Buffer {
  if (audio.toString('latin1', 0, 4) !== 'RIFF') return audio;
  let offset = 12;
  while (offset + 8 <= audio.length) {
    const size = audio.readUInt32LE(offset + 4);
    if (audio.toString('latin1', offset, offset + 4) === 'data') {
      return audio.subarray(offset + 8, Math.min(audio.length, offset + 8 + size));
    }
    offset += 8 + size + (size % 2);
  }
  return Buffer.alloc(0);
}

/** Validate recorded speech from a request; raw `audio/pcm;rate=N` becomes WAV so the model can read it. */
export function parseAudioInput(audio: unknown, mimeType: unknown): AudioInput {
  if (typeof audio !== 'string' || !audio) {
    return { status: 400, error: 'Provide recorded speech as base64 in "audio".' };
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) {
    return { status: 400, error: '"audio" must be plain base64, without a data: prefix.' };
  }
  const bytes = Buffer.from(audio, 'base64');
  if (bytes.length > MAX_AUDIO_BYTES) {
    return { status: 413, error: 'Recording is too large. Keep it under 3 MB.' };
  }

  const [rawType, ...params] = String(mimeType ?? '').toLowerCase().split(';').map((p) => p.trim());
  const type = rawType === 'audio/x-wav' || rawType === 'audio/wave' ? 'audio/wav' : rawType;
  if (type === 'audio/pcm') {
    const rate = Number(params.find((p) => p.startsWith('rate='))?.slice(5) ?? 16000);
    if (!Number.isInteger(rate) || rate < 8000 || rate > 48000) {
      return { status: 400, error: 'PCM sample rate must be between 8000 and 48000.' };
    }
    return { data: pcmToWav(bytes, rate).toString('base64'), mimeType: 'audio/wav' };
  }
  if (!CONTAINER_AUDIO_TYPES.has(type)) {
    return { status: 415, error: 'Unsupported "mimeType". Send WAV, WebM, MP3, M4A, OGG, FLAC, or audio/pcm;rate=16000.' };
  }
  return { data: audio, mimeType: type };
}
