import type { SpeechOptions } from '../profiles';

export interface SpeechHandlers {
  onSource(text: string): void;
  onTranslation(text: string): void;
  onAudio(pcm: string): void;
}

/** Send a recording to the streaming endpoint and report results as they arrive. */
export async function streamSpeech(
  recording: { audio: string; mimeType: string },
  options: SpeechOptions,
  handlers: SpeechHandlers,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/speech-to-speech/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...recording, ...options }),
    signal,
  });
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Translation failed (HTTP ${res.status}).`);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let done = false;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += chunk.value;
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';
    for (const block of blocks) {
      const [eventLine, dataLine] = block.split('\n');
      const data = JSON.parse(dataLine.slice('data: '.length));
      switch (eventLine.slice('event: '.length)) {
        case 'source':
          handlers.onSource(data.text);
          break;
        case 'translation':
          handlers.onTranslation(data.text);
          break;
        case 'audio':
          handlers.onAudio(data.pcm);
          break;
        case 'error':
          throw new Error(data.error);
        case 'done':
          done = true;
      }
    }
  }
  if (!done) throw new Error('The connection dropped before the translation finished.');
}
