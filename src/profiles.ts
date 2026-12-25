export const DIRECTIONS = [
  { id: 'en-gbm', label: 'English → Garhwali' },
  { id: 'gbm-en', label: 'Garhwali → English' },
  { id: 'auto', label: 'English ⇄ Garhwali' },
] as const;

// Each choice pairs an English voice with a Garhwali one, since a translation can be in either.
export const VOICES = [
  { id: 'female', label: 'Female', english: 'Zephyr', garhwali: 'Kore' },
  { id: 'male', label: 'Male', english: 'Puck', garhwali: 'Charon' },
] as const;

export const DIALECTS = [
  { id: 'pauri', label: 'Pauri', style: 'Pauri Garhwal speech with clear nasal vowel endings' },
  { id: 'tehri', label: 'Tehri', style: 'Tehri Garhwal speech with smooth vowel glides and a slight sentence-final rise' },
  { id: 'chamoli', label: 'Chamoli', style: 'upper-valley Chamoli speech with clear retroflex consonants' },
] as const;

export type Direction = (typeof DIRECTIONS)[number]['id'];
export type VoiceId = (typeof VOICES)[number]['id'];
export type DialectId = (typeof DIALECTS)[number]['id'];

export interface SpeechOptions {
  direction: Direction;
  voice: VoiceId;
  dialect: DialectId;
}

export const DEFAULT_OPTIONS: SpeechOptions = {
  direction: 'auto',
  voice: 'female',
  dialect: 'pauri',
};
