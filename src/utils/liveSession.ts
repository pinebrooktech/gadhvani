import type { ConversationEvent } from '../conversation';
import type { SpeechOptions } from '../profiles';
import { MicPcmStreamer, type PcmStreamPlayer } from './audioPlayer';

interface LiveHandlers {
  onReady(): void;
  onEvent(event: ConversationEvent): void;
  /** The session is over; error is null when it ended normally. */
  onEnd(error: string | null): void;
}

export function socketUrl(options: SpeechOptions): string {
  const origin = window.location.origin.replace(/^http/, 'ws');
  return `${origin}/ws/speech-to-speech?${new URLSearchParams({ ...options })}`;
}

const SILENCE_100_MS = btoa('\0'.repeat(3200));
const FINISH_QUIET_MS = 4000;

/** A hands-free conversation: the microphone stays open and replies play as they arrive. */
export class LiveSession {
  private mic = new MicPcmStreamer();
  private ws: WebSocket | null = null;
  private queued: string[] = [];
  private readyAt = 0;
  private ended = false;
  private finishing: number | undefined;

  constructor(
    private options: SpeechOptions,
    private player: PcmStreamPlayer,
    private handlers: LiveHandlers,
  ) {}

  async start(): Promise<void> {
    this.connect();
    try {
      await this.mic.start((audio) => this.send(audio));
      if (this.ended || this.finishing) this.mic.stop();
    } catch (err) {
      this.end(`Microphone unavailable: ${err instanceof Error ? err.message : 'permission denied'}`);
    }
  }

  /** Stop listening, but let a reply to the last words finish first. */
  finish(awaitReply: boolean): void {
    this.mic.stop();
    if (!awaitReply || this.finishing || !this.readyAt) {
      this.end(null);
      return;
    }
    this.endWhenQuiet();
    // The interpreter replies after a pause, so give it one.
    for (let i = 0; i < 20; i++) this.send(SILENCE_100_MS);
  }

  private endWhenQuiet() {
    clearTimeout(this.finishing);
    this.finishing = window.setTimeout(() => this.end(null), FINISH_QUIET_MS);
  }

  /** Leave at once, cutting off any reply. */
  close(): void {
    this.player.stop();
    this.end(null);
  }

  private send(audio: string) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ audio }));
    else if (this.queued.length < 150) this.queued.push(audio);
  }

  private connect() {
    const ws = new WebSocket(socketUrl(this.options));
    this.ws = ws;
    let error: string | null = null;
    ws.onopen = () => this.queued.splice(0).forEach((audio) => this.send(audio));
    ws.onmessage = ({ data }) => {
      if (this.ended) return;
      if (this.finishing) this.endWhenQuiet();
      const message = JSON.parse(data);
      if (message.type === 'ready') {
        this.readyAt = Date.now();
        this.handlers.onReady();
      } else if (message.type === 'audio') {
        this.player.enqueuePcm16Base64(message.pcm);
      } else if (message.type === 'error') {
        error = message.error;
      } else {
        this.handlers.onEvent(message);
      }
    };
    ws.onclose = () => {
      if (this.ended) return;
      // Hosts and Gemini cap how long one connection may last; carry on in a new one.
      const wasStable = this.readyAt > 0 && Date.now() - this.readyAt > 20_000;
      if (wasStable && !this.finishing) {
        this.readyAt = 0;
        this.handlers.onEvent({ type: 'turnComplete' });
        this.connect();
      } else {
        this.end(this.finishing ? null : (error ?? 'Connection lost. Please try again.'));
      }
    };
  }

  private end(error: string | null) {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.finishing);
    this.mic.stop();
    this.ws?.close();
    this.handlers.onEnd(error);
  }
}
