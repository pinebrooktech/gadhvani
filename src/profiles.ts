export const DIRECTIONS = [
  { id: 'en-gbm', label: 'English → Garhwali' },
  { id: 'gbm-en', label: 'Garhwali → English' },
  { id: 'auto', label: 'English ⇄ Garhwali' },
] as const;

export const VOICES = [
  { id: 'Kore', description: 'Warm and articulate' },
  { id: 'Puck', description: 'Bright and natural' },
  { id: 'Charon', description: 'Calm and low' },
  { id: 'Fenrir', description: 'Resonant and steady' },
  { id: 'Zephyr', description: 'Light and clear' },
] as const;

export const REGISTERS = [
  { id: 'conversational', label: 'Conversational', style: 'everyday Garhwali phrasing at a natural pace' },
  { id: 'pauri', label: 'Pauri', style: 'Pauri Garhwal speech with clear nasal vowel endings' },
  { id: 'tehri', label: 'Tehri', style: 'Tehri Garhwal speech with smooth vowel glides and a slight sentence-final rise' },
  { id: 'chamoli', label: 'Chamoli', style: 'upper-valley Chamoli speech, slower and grounded, with clear retroflex consonants' },
  { id: 'respectful', label: 'Respectful', style: 'polite honorific forms and a gracious tone, as when speaking with elders' },
] as const;

export type Direction = (typeof DIRECTIONS)[number]['id'];
export type VoiceId = (typeof VOICES)[number]['id'];
export type RegisterId = (typeof REGISTERS)[number]['id'];

export interface SpeechOptions {
  direction: Direction;
  voice: VoiceId;
  register: RegisterId;
}

export const DEFAULT_OPTIONS: SpeechOptions = {
  direction: 'en-gbm',
  voice: 'Kore',
  register: 'conversational',
};
