export interface DatasetRow {
  id: string;
  english: string;
  garhwali: string;
  source: 'huggingface' | 'custom';
  instruction?: string;
}

export interface AdapterConfig {
  base_model: string;
  rank: number;
  alpha: number;
  dropout: number;
  targets: string[];
  tensors: number;
  train_examples: number;
  final_loss: number;
}

export interface LossPoint {
  step: number;
  loss: number;
}

export interface AdapterPayload {
  config: AdapterConfig;
  history: LossPoint[];
  sourceUrl: string;
  fetchedAt: string;
  live: boolean;
}

export interface DatasetPayload {
  datasetId: string;
  totalRows: number;
  rows: DatasetRow[];
  sourceUrl: string;
  fetchedAt: string;
  live: boolean;
}

export type DialectRegister = 'conversational' | 'pauri' | 'tehri' | 'chamoli' | 'respectful';

export interface VoiceModulationProfile {
  voiceName: string;
  register: DialectRegister;
  adapterRank: number;
  adapterAlpha: number;
  cadence: number; // 0.7 to 1.3
  warmth: number; // 0 to 100
  dialectStrictness: number; // 0 to 100
  retroflexEmphasis: number; // 0 to 100
}

export interface TranslationResult {
  english: string;
  garhwaliDevanagari: string;
  garhwaliRoman: string;
  phoneticGuide: string;
  toneNote: string;
  styleDirective: string;
  matchedExamples: Array<{ english: string; garhwali: string }>;
}

export interface SpeechToSpeechResult {
  sourceText: string;
  sourceLanguage: string;
  garhwaliDevanagari: string;
  garhwaliRoman: string;
  audioBase64: string;
  mimeType: string;
  voice: string;
  register: DialectRegister;
  styleDirective: string;
}

export interface TranscriptEntry {
  id: string;
  timestamp: number;
  mode: 'tts' | 'live-conversation' | 'live-translate';
  role: 'user' | 'assistant' | 'translation';
  sourceText: string;
  targetText?: string;
  romanText?: string;
  voiceName?: string;
}

export const PRESET_VOICES = [
  { id: 'Kore', label: 'Kore', description: 'Warm, articulate, balanced for conversational Garhwali' },
  { id: 'Puck', label: 'Puck', description: 'Bright, natural cadence for everyday dialogue' },
  { id: 'Charon', label: 'Charon', description: 'Calm, grounded lower register for respectful tone' },
  { id: 'Fenrir', label: 'Fenrir', description: 'Resonant, steady storytelling delivery' },
  { id: 'Zephyr', label: 'Zephyr', description: 'Light, clear phrasing for learners and greetings' },
] as const;

/** Served by POST /api/speech-to-speech; the live interpreter model does not speak Garhwali. */
export const GARHWALI_TARGET = { code: 'gbm', label: 'Garhwali', shortLabel: 'Garhwali' } as const;

export const LIVE_TRANSLATE_TARGETS = [
  {
    code: 'hi',
    label: 'Hindi (Garhwali-inflected)',
    shortLabel: 'Hindi / Garhwali',
    glossaryHint:
      'Translate naturally into spoken Hindi while favoring warm Uttarakhand/Garhwali phrasing and familiar honorifics when appropriate (e.g., भैजी, दिदी, बढ़िया, ठीक छ).',
  },
  {
    code: 'en',
    label: 'English (from Garhwali / Hindi)',
    shortLabel: 'English',
    glossaryHint:
      'Translate spoken Garhwali, Kumaoni, or Hindi speech accurately into natural, conversational English while preserving honorifics and cultural context.',
  },
  {
    code: 'ne',
    label: 'Nepali (Pahari sister language)',
    shortLabel: 'Nepali',
    glossaryHint:
      'Translate into natural conversational Nepali, keeping Central Himalayan warmth and kinship terms clear.',
  },
  {
    code: 'pa',
    label: 'Punjabi',
    shortLabel: 'Punjabi',
    glossaryHint: 'Translate clearly into natural conversational Punjabi.',
  },
  {
    code: 'es',
    label: 'Spanish',
    shortLabel: 'Spanish',
    glossaryHint: 'Translate clearly into natural conversational Spanish.',
  },
  {
    code: 'fr',
    label: 'French',
    shortLabel: 'French',
    glossaryHint: 'Translate clearly into natural conversational French.',
  },
] as const;

export const DIALECT_REGISTERS: ReadonlyArray<{
  id: DialectRegister;
  label: string;
  region: string;
  description: string;
}> = [
  {
    id: 'conversational',
    label: 'Conversational',
    region: 'Pan-Garhwal',
    description: 'Natural everyday hill speech as found in the hikinegi dataset.',
  },
  {
    id: 'pauri',
    label: 'Pauri',
    region: 'Pauri Garhwal',
    description: 'Crisp nasal endings and measured cadence typical of Pauri valley speech.',
  },
  {
    id: 'tehri',
    label: 'Tehri',
    region: 'Tehri Garhwal',
    description: 'Soft vowel glides and melodic sentence-final rise.',
  },
  {
    id: 'chamoli',
    label: 'Chamoli',
    region: 'Upper Garhwal',
    description: 'Slightly slower, grounded phrasing with clear retroflex consonants.',
  },
  {
    id: 'respectful',
    label: 'Respectful',
    region: 'Elders / Formal',
    description: 'Uses honorific forms (आप, तुमरु, छन) suited for elders and guests.',
  },
];

export const DEFAULT_MODULATION_PROFILE: VoiceModulationProfile = {
  voiceName: 'Kore',
  register: 'conversational',
  adapterRank: 16,
  adapterAlpha: 32,
  cadence: 0.96,
  warmth: 72,
  dialectStrictness: 78,
  retroflexEmphasis: 65,
};

export function computeLoraScaling(rank: number, alpha: number): number {
  const safeRank = Math.max(1, Number.isFinite(rank) ? rank : 16);
  const safeAlpha = Math.max(1, Number.isFinite(alpha) ? alpha : 32);
  return Math.round((safeAlpha / safeRank) * 100) / 100;
}

export function buildSpeechStyleDirective(profile: VoiceModulationProfile): string {
  const scaling = computeLoraScaling(profile.adapterRank, profile.adapterAlpha);
  const tempoLabel =
    profile.cadence < 0.88
      ? 'unhurried, deliberate hill cadence'
      : profile.cadence > 1.08
        ? 'brisk, lively conversational pace'
        : 'steady, natural conversational pace';

  const warmthLabel =
    profile.warmth >= 70
      ? 'warm, hospitable mountain tone with gentle pitch contours'
      : profile.warmth <= 35
        ? 'neutral, clear documentary tone'
        : 'friendly, composed tone';

  const retroflexLabel =
    profile.retroflexEmphasis >= 70
      ? 'crisp Pahari retroflex consonants (ळ, ण, ड) and natural nasalization'
      : 'soft, accessible phonetic articulation';

  const registerNote: Record<DialectRegister, string> = {
    conversational: 'everyday Garhwali phrasing',
    pauri: 'Pauri valley inflection with clear nasal vowel endings',
    tehri: 'Tehri cadence with smooth vowel transitions and a slight upward clause contour',
    chamoli: 'upper-valley Chamoli pacing with grounded low-mid pitch',
    respectful: 'deferential, gracious intonation suited for speaking with elders',
  };

  return `Speak authentic Garhwali (गढ़वळी) in ${registerNote[profile.register]}; ${tempoLabel}; ${warmthLabel}; ${retroflexLabel}; accent adaptation strength ${scaling.toFixed(2)}x.`;
}

function tokenizeForMatch(text: string): string[] {
  const stopWords = new Set(['is', 'am', 'are', 'the', 'a', 'an', 'to', 'of', 'in', 'on', 'do', 'did', 'you', 'i', 'my', 'your']);
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !stopWords.has(token));
}

export function matchDatasetExamples(
  query: string,
  rows: DatasetRow[],
  limit = 6,
): DatasetRow[] {
  if (!rows.length) return [];
  const trimmed = query.trim();
  if (!trimmed) return rows.slice(0, limit);

  const queryTokens = new Set(tokenizeForMatch(trimmed));
  const loweredQuery = trimmed.toLowerCase();

  const scored = rows.map((row, index) => {
    const englishLower = row.english.toLowerCase();
    let score = 0;

    if (englishLower === loweredQuery) {
      score += 100;
    } else if (englishLower.includes(loweredQuery) || loweredQuery.includes(englishLower)) {
      score += 20;
    }

    const rowTokens = tokenizeForMatch(row.english);
    for (const token of rowTokens) {
      if (queryTokens.has(token)) {
        score += 5;
      } else if ([...queryTokens].some((q) => q.startsWith(token) || token.startsWith(q))) {
        score += 2;
      }
    }

    return { row, score, index };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });

  const relevant = scored.filter((item) => item.score > 0).slice(0, limit);
  if (relevant.length >= Math.min(3, limit)) {
    return relevant.map((item) => item.row);
  }

  // Pad with representative conversational rows from the start of the dataset
  const picked = new Set(relevant.map((item) => item.row.id));
  const result = relevant.map((item) => item.row);
  for (const row of rows) {
    if (result.length >= limit) break;
    if (!picked.has(row.id)) {
      result.push(row);
      picked.add(row.id);
    }
  }
  return result;
}

export function buildConversationalSystemInstruction(
  profile: VoiceModulationProfile,
  examples: DatasetRow[],
): string {
  const styleDirective = buildSpeechStyleDirective(profile);
  const exampleLines = examples
    .slice(0, 12)
    .map((ex) => `- English: "${ex.english}" -> Garhwali: "${ex.garhwali}"`)
    .join('\n');

  return [
    'You are GadhVani, a warm, fluent conversational Garhwali (गढ़वळी) voice partner from Uttarakhand, India.',
    'Always respond primarily in natural spoken Garhwali using accurate Pahari grammar, vocabulary, and nasal vowel patterns.',
    'Keep spoken replies concise (1 to 3 short sentences) so the conversation feels immediate and natural.',
    `Dialect strictness: ${profile.dialectStrictness}/100 (favor Garhwali words like कन, भल्लु, नौं, कख, भौत, छौं, छन over generic Hindi).`,
    `Voice modulation direction: ${styleDirective}`,
    exampleLines
      ? `Reference English-to-Garhwali parallel pairs from hikinegi/Garhwali-Dataset:\n${exampleLines}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function validateCustomPhrase(
  english: string,
  garhwali: string,
): { valid: true; english: string; garhwali: string } | { valid: false; error: string } {
  const cleanEn = english.trim();
  const cleanGa = garhwali.trim();
  if (!cleanEn) {
    return { valid: false, error: 'Enter the English phrase.' };
  }
  if (!cleanGa) {
    return { valid: false, error: 'Enter the Garhwali translation.' };
  }
  if (cleanEn.length > 240 || cleanGa.length > 240) {
    return { valid: false, error: 'Keep each phrase under 240 characters.' };
  }
  return { valid: true, english: cleanEn, garhwali: cleanGa };
}

export function isAllowedTranslateTarget(code: string): boolean {
  return LIVE_TRANSLATE_TARGETS.some((target) => target.code === code);
}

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
