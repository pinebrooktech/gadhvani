import type { SpeechOptions } from '../src/profiles.js';
import { openInterpreter, type Interpreter, type InterpreterEvent, type OneWay } from './interpreter.js';
import { isEnglish } from './language.js';

// About a minute of speech at the 64 to 100 ms per frame that clients send.
const MAX_HELD_FRAMES = 1000;
const STALLED_REPLY_MS = 6000;
const UNUSED_REPLY_MS = 3000;

interface Lane {
  direction: OneWay;
  /** Events waiting until it is known which lane's language was spoken. */
  pending: InterpreterEvent[];
  state: 'idle' | 'replying' | 'done';
  /** Still finishing a reply from an earlier round, which must not leak into this one. */
  draining: boolean;
}

export interface Conversation {
  sendAudio(base64: string): void;
  close(): void;
  readonly ended: Promise<void>;
}

/**
 * Full-duplex interpreting: speech is accepted at any time, also while a reply is being sent.
 *
 * A Gemini session has one voice, so a two-way conversation runs one session per direction. Both
 * hear everything; each round, only the one that hears its own source language is passed on.
 */
export async function openConversation(
  options: SpeechOptions,
  onEvent: (event: InterpreterEvent) => void,
): Promise<Conversation> {
  const directions: OneWay[] = options.direction === 'auto' ? ['en-gbm', 'gbm-en'] : [options.direction];
  const lanes = directions.map((direction): Lane => ({ direction, pending: [], state: 'idle', draining: false }));
  let interpreters: Interpreter[] = [];
  let speaking: Lane | null = null;

  // The model ignores speech while it replies, so keep that speech until the reply is over.
  const held: string[] = [];
  let listening = false;
  let timer: NodeJS.Timeout | undefined;

  const listen = () => {
    clearTimeout(timer);
    for (const lane of lanes) {
      lane.draining ||= lane.state === 'replying';
      lane.state = 'idle';
      lane.pending = [];
    }
    speaking = null;
    listening = true;
    for (const audio of held.splice(0)) interpreters.forEach((i) => i.sendAudio(audio));
  };

  const choose = (lane: Lane) => {
    speaking = lane;
    lane.pending.splice(0).forEach(onEvent);
  };

  const onLaneEvent = (lane: Lane, event: InterpreterEvent) => {
    if (lane.draining) {
      if (event.type === 'turnComplete') lane.draining = false;
      return;
    }
    listening = false;
    lane.state = event.type === 'turnComplete' ? 'done' : 'replying';

    if (speaking === lane) onEvent(event);
    else if (!speaking) lane.pending.push(event);

    if (!speaking && lanes.length === 1) choose(lane);
    else if (!speaking && event.type === 'source') {
      const direction = isEnglish(event.text) ? 'en-gbm' : 'gbm-en';
      choose(lanes.find((l) => l.direction === direction)!);
    }

    const active = lanes.filter((l) => !l.draining);
    if (active.every((l) => l.state === 'done')) {
      listen();
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(listen, speaking?.state === 'done' ? UNUSED_REPLY_MS : STALLED_REPLY_MS);
  };

  const opening = await Promise.allSettled(
    lanes.map((lane) =>
      openInterpreter({ ...options, direction: lane.direction }, (event) => onLaneEvent(lane, event)),
    ),
  );
  interpreters = opening.flatMap((o) => (o.status === 'fulfilled' ? [o.value] : []));
  const close = () => {
    clearTimeout(timer);
    listening = false;
    interpreters.forEach((i) => i.close());
  };
  const failed = opening.find((o) => o.status === 'rejected');
  if (failed) {
    close();
    throw failed.reason;
  }
  listen();

  return {
    ended: Promise.race(interpreters.map((i) => i.ended)).finally(close),
    close,
    sendAudio: (audio) => {
      if (listening) interpreters.forEach((i) => i.sendAudio(audio));
      else if (held.length < MAX_HELD_FRAMES) held.push(audio);
    },
  };
}
