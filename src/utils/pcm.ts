/**
 * Convert Float32 audio samples (-1..1) into little-endian 16-bit PCM base64
 * for Gemini Live API (`audio/pcm;rate=16000`).
 */
export function float32ToPcm16Base64(float32: Float32Array): string {
  const bytes = new Uint8Array(float32.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(i * 2, int16, true);
  }

  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Join base64 PCM chunks into one base64 string (each chunk may carry its own padding). */
export function joinPcm16Base64(chunks: string[]): string {
  return btoa(chunks.map((chunk) => atob(chunk)).join(''));
}

/**
 * Decode little-endian 16-bit PCM base64 (`audio/l16`) into normalized Float32Array
 * for gapless Web Audio API playback.
 */
export function pcm16Base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLength = binary.length - (binary.length % 2);
  const sampleCount = byteLength / 2;
  const output = new Float32Array(sampleCount);
  const buffer = new ArrayBuffer(byteLength);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < byteLength; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(buffer);
  for (let i = 0; i < sampleCount; i++) {
    output[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return output;
}

/**
 * Downsample Float32 audio from a source sample rate (e.g. 48000Hz) to 16000Hz.
 */
export function downsampleFloat32(
  input: Float32Array,
  sourceRate: number,
  targetRate = 16000,
): Float32Array {
  if (sourceRate === targetRate || input.length === 0) return input;
  const ratio = sourceRate / targetRate;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}
