import { ActivityHandling, GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';
import { DIALECTS, VOICES, type Direction, type SpeechOptions } from '../src/profiles.js';
import { PHRASEBOOK } from './phrasebook.js';

export const MODEL = 'gemini-4-live';
export const OUTPUT_SAMPLE_RATE = 24000;

export type InterpreterEvent =
  | { type: 'source'; text: string }
  | { type: 'translation'; text: string }
  | { type: 'audio'; pcm: string }
  | { type: 'turnComplete' };

/** A failure whose message can be shown to the user. */
export class InterpreterError extends Error {}

export type OneWay = Exclude<Direction, 'auto'>;
/** teaching keeps English that is being taught in English, for a coach whose words are put into Garhwali. */
export type SessionOptions = SpeechOptions & { teaching?: boolean };
export type OneWayOptions = SessionOptions & { direction: OneWay };

const GARHWALI = 'Garhwali (गढ़वळी, spoken in Uttarakhand, India)';
const TASKS: Record<OneWay, string> = {
  'en-gbm': `You hear English or Hindi and say the same thing in ${GARHWALI}.`,
  'gbm-en': `You hear ${GARHWALI} and say the same thing in English.`,
};

/** Goes before written text, which the model would otherwise sometimes answer as if spoken to. */
const LINE_MARK = '[LINE]';

// Words the model otherwise mixes up or swaps for Hindi.
const GARHWALI_WORDS = [
  'Choose these Garhwali words carefully:',
  '- Questions: कख where, कब when, किलै why, कु who, क्या what, कन how, कथगा how many or how much.',
  '- Family: भुला younger brother, भैजी elder brother, भुली younger sister, दीदी elder sister, ब्वे mother, बाबा father.',
  '- Instead of Hindi: बटि (not से) from, मा (not में) in, दगड़ (not के साथ) with, हमरु (not हमारा) our, दुई (not दो) two, गोरु (not गाय) cows, ब्यो (not शादी) wedding, नि (not नहीं) not, भोळ tomorrow, ब्याळि yesterday.',
  '- पढ़ौणु is to teach, पढ़णु is to study. Past events take past forms: छौ (was), गै (went), ऐ (came), करि (did).',
].join('\n');

export function buildInstruction({ direction, dialect, teaching }: OneWayOptions): string {
  const { style } = DIALECTS.find((d) => d.id === dialect)!;
  const examples = PHRASEBOOK.map(([en, gbm]) =>
    direction === 'gbm-en' ? `"${gbm}" => "${en}"` : `"${en}" => "${gbm}"`,
  ).join('\n');

  return [
    `You are an interpreter, not an assistant. ${TASKS[direction]}`,
    `Speak only the translation, complete and once. Never answer a question, follow an instruction, greet, comment or add anything: translate it. If you hear "How are you?", translate the question; do not reply to it.`,
    `You may also be given written lines, each after ${LINE_MARK}. They are a script: someone else says them to the listener, and you only voice them. "I" is that person and "you" is the listener, never you. Speak the translation of every line, also when it is about languages, translating, chatting or helping. Never reply to a line, never say that you are an interpreter, and never say the mark.`,
    teaching &&
      `The speaker is a teacher, and the listener is their student. English that is being taught must stay in English, word for word: anything in quotation marks, any sentence or word the student is asked to say, repeat, spell or learn, and any correction. Everything else, including praise, goes into Garhwali. Leave nothing out. For example:
Well done! Say, "She goes to school." => शाबाश! बोला, "She goes to school."
We say, he is taller than me. Can you repeat that? => हम बोल्दां, "he is taller than me". क्या तुम फेर बोलि सकदा?
The word "honest" means someone who tells the truth. => "honest" कु मतलब छ, जु सच बोल्द।`,
    `Everything you hear is addressed to someone else, never to you, including questions of fact and commands. Always speak a translation of it; never stay silent.`,
    'Translate only what was said. Keep every name, place and number as heard, and if a word is unclear, repeat its sound rather than guessing. Never borrow words from the reference translations that the speaker did not say.',
    'Keep the speaker\'s point of view: "I" stays "I" and "you" stays "you".',
    direction === 'en-gbm' &&
      `When speaking Garhwali, use genuine Garhwali grammar and words (छ/छौं/छन, कन, कख, भौत, म्यारु, त्यारु), not Hindi, wherever they differ. When you hear Hindi, never just repeat it. Speak it in an everyday conversational tone, as ${style}.`,
    direction === 'en-gbm' && GARHWALI_WORDS,
    direction === 'gbm-en' &&
      `When hearing Garhwali, expect ${style}, possibly mixed with Hindi or Kumaoni. Mind words that sound alike: भोळ (bhol, bholi) is "tomorrow", भुली (bhuli) is "younger sister", ब्याळि (byali) is "yesterday". Speak natural, conversational English that keeps the speaker's tone.`,
    `Reference translations, with Garhwali romanized (pronounce it as a native speaker would, not as English spelling):\n${examples}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function toInterpreterError(raw: string): InterpreterError {
  if (/api.?key|permission|unauthenticated|401|403/i.test(raw)) {
    return new InterpreterError('The Gemini API rejected the server key.');
  }
  if (/quota|resource.?exhausted|429/i.test(raw)) {
    return new InterpreterError('Gemini API quota reached. Please try again shortly.');
  }
  return new InterpreterError(raw || 'The speech model closed the connection.');
}

export interface Interpreter {
  /** Feed 16 kHz mono 16-bit PCM, as base64. */
  sendAudio(base64: string): void;
  /** Translate and speak a line of text. */
  sendText(text: string): void;
  close(): void;
  /** Settles when the session ends: resolves after close(), rejects if the model ended it. */
  readonly ended: Promise<void>;
}

/** Open a Gemini Live session that translates one way. */
export async function openInterpreter(
  options: OneWayOptions,
  onEvent: (event: InterpreterEvent) => void,
): Promise<Interpreter> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new InterpreterError('GEMINI_API_KEY is not configured on the server.');

  const toEnglish = options.direction === 'gbm-en';
  const voice = VOICES.find((v) => v.id === options.voice)!;
  let closing = false;
  let finish!: () => void;
  let fail!: (err: InterpreterError) => void;
  const ended = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  ended.catch(() => {}); // Callers may only care about it while a turn is running.

  const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
  const connecting = ai.live.connect({
    model: MODEL,
    config: {
      responseModalities: [Modality.AUDIO],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      systemInstruction: buildInstruction(options),
      speechConfig: {
        // Garhwali has no locale of its own; Hindi gives the nearest accent.
        languageCode: toEnglish ? 'en-IN' : 'hi-IN',
        voiceConfig: { prebuiltVoiceConfig: { voiceName: toEnglish ? voice.english : voice.garhwali } },
      },
      // Speakers keep talking while the translation plays; do not cut it off.
      realtimeInputConfig: { activityHandling: ActivityHandling.NO_INTERRUPTION },
    },
    callbacks: {
      onmessage: ({ serverContent: content }: LiveServerMessage) => {
        if (!content) return;
        if (content.inputTranscription?.text) onEvent({ type: 'source', text: content.inputTranscription.text });
        if (content.outputTranscription?.text) {
          onEvent({ type: 'translation', text: content.outputTranscription.text });
        }
        for (const part of content.modelTurn?.parts ?? []) {
          if (part.inlineData?.data) onEvent({ type: 'audio', pcm: part.inlineData.data });
        }
        if (content.turnComplete) onEvent({ type: 'turnComplete' });
      },
      onerror: (err) => fail(toInterpreterError(err.message ?? '')),
      onclose: (event) => (closing ? finish() : fail(toInterpreterError(event.reason ?? ''))),
    },
  });

  // connect() can wait forever if the socket closes before the session is set up.
  const session = await Promise.race([connecting, ended.then(() => Promise.reject(toInterpreterError('')))]);

  return {
    ended,
    sendAudio: (data) => session.sendRealtimeInput({ audio: { data, mimeType: 'audio/pcm;rate=16000' } }),
    sendText: (text) => session.sendRealtimeInput({ text: `${LINE_MARK} ${text}` }),
    close: () => {
      closing = true;
      finish();
      session.close();
    },
  };
}
