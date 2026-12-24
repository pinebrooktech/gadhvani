/** Vercel rejects request bodies over 4.5 MB; base64 adds a third, leaving 3 MB (~95 s of 16 kHz PCM). */
export const MAX_AUDIO_BYTES = 3 * 1024 * 1024;

export interface PcmAudio {
  pcm: Buffer;
  sampleRate: number;
}
export type AudioInput = PcmAudio | { status: number; error: string };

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

/** Read a mono 16-bit PCM WAV file; null when it is anything else. */
export function readWav(file: Buffer): PcmAudio | null {
  if (file.toString('latin1', 0, 4) !== 'RIFF') return null;
  let sampleRate = 0;
  let offset = 12;
  while (offset + 8 <= file.length) {
    const id = file.toString('latin1', offset, offset + 4);
    const size = file.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ' && body + 16 <= file.length) {
      const mono16 = file.readUInt16LE(body + 2) === 1 && file.readUInt16LE(body + 14) === 16;
      if (!mono16) return null;
      sampleRate = file.readUInt32LE(body + 4);
    } else if (id === 'data') {
      return sampleRate ? { pcm: file.subarray(body, Math.min(file.length, body + size)), sampleRate } : null;
    }
    offset = body + size + (size % 2);
  }
  return null;
}

export function peakLevel(pcm: Buffer): number {
  let peak = 0;
  for (let i = 0; i + 1 < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
  return peak;
}

/** Validate recorded speech from a request body. */
export function parseAudioInput(audio: unknown, mimeType: unknown): AudioInput {
  if (typeof audio !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) {
    return { status: 400, error: 'Provide recorded speech as plain base64 in "audio".' };
  }
  const bytes = Buffer.from(audio, 'base64');
  if (bytes.length > MAX_AUDIO_BYTES) {
    return { status: 413, error: 'Recording is too large. Keep it under 3 MB.' };
  }

  const [type, ...params] = String(mimeType ?? '').toLowerCase().split(';').map((p) => p.trim());
  let input: PcmAudio | null = null;
  if (type === 'audio/pcm') {
    const rate = params.find((p) => p.startsWith('rate='))?.slice(5) ?? '16000';
    input = { pcm: bytes, sampleRate: Number(rate) };
  } else if (type === 'audio/wav' || type === 'audio/x-wav') {
    input = readWav(bytes);
  }
  if (!input) {
    return { status: 415, error: 'Send mono 16-bit audio as audio/wav or audio/pcm;rate=16000.' };
  }
  if (!Number.isInteger(input.sampleRate) || input.sampleRate < 8000 || input.sampleRate > 48000) {
    return { status: 400, error: 'Sample rate must be between 8000 and 48000.' };
  }
  if (peakLevel(input.pcm) < 200) {
    return { status: 422, error: 'The recording is silent. Please try again.' };
  }
  return input;
}
