import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConversationalSystemInstruction,
  buildSpeechStyleDirective,
  computeLoraScaling,
  DEFAULT_MODULATION_PROFILE,
  downsampleFloat32,
  float32ToPcm16Base64,
  isAllowedTranslateTarget,
  matchDatasetExamples,
  pcm16Base64ToFloat32,
  validateCustomPhrase,
  type DatasetRow,
} from './garhwali';

const sampleRows: DatasetRow[] = [
  { id: '1', english: 'My name is Kamal.', garhwali: 'Myaar naam kamal cha.', source: 'huggingface' },
  { id: '2', english: 'How are you?', garhwali: 'Tu kan che?', source: 'huggingface' },
  { id: '3', english: 'I am fine.', garhwali: 'Me theek choun.', source: 'huggingface' },
  { id: '4', english: 'Where do you live?', garhwali: 'Tu kakh rehndi?', source: 'huggingface' },
  {
    id: '5',
    english: 'How is your grandfather feeling now?',
    garhwali: 'Tyaar daada ab kan cha?',
    source: 'huggingface',
  },
];

test('computeLoraScaling computes alpha/rank accurately with safe minimums', () => {
  assert.equal(computeLoraScaling(16, 32), 2);
  assert.equal(computeLoraScaling(32, 16), 0.5);
  assert.equal(computeLoraScaling(0, 32), 32);
});

test('buildSpeechStyleDirective reflects register, cadence, warmth, and scaling', () => {
  const directive = buildSpeechStyleDirective({
    ...DEFAULT_MODULATION_PROFILE,
    register: 'pauri',
    cadence: 0.82,
    warmth: 85,
    adapterRank: 8,
    adapterAlpha: 24,
  });
  assert.match(directive, /Pauri valley inflection/i);
  assert.match(directive, /unhurried, deliberate/i);
  assert.match(directive, /warm, hospitable/i);
  assert.match(directive, /3\.00x/);
});

test('matchDatasetExamples prioritizes exact and lexical overlaps', () => {
  const matches = matchDatasetExamples('How is my grandfather now?', sampleRows, 3);
  assert.equal(matches.length, 3);
  assert.equal(matches[0].id, '5');

  const exact = matchDatasetExamples('How are you?', sampleRows, 2);
  assert.equal(exact[0].id, '2');
});

test('buildConversationalSystemInstruction includes parallel examples and dialect notes', () => {
  const instruction = buildConversationalSystemInstruction(DEFAULT_MODULATION_PROFILE, sampleRows.slice(0, 2));
  assert.match(instruction, /Garhwali/);
  assert.match(instruction, /Myaar naam kamal cha\./);
  assert.match(instruction, /Tu kan che\?/);
});

test('validateCustomPhrase enforces non-empty trimmed inputs and max length', () => {
  assert.equal(validateCustomPhrase('   ', 'ठीक छ').valid, false);
  assert.equal(validateCustomPhrase('Hello', '').valid, false);
  const ok = validateCustomPhrase('  Good morning  ', '  Syamanya  ');
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.english, 'Good morning');
    assert.equal(ok.garhwali, 'Syamanya');
  }
  assert.equal(validateCustomPhrase('a'.repeat(250), 'ok').valid, false);
});

test('isAllowedTranslateTarget accepts configured BCP-47 targets and rejects unknown codes', () => {
  assert.equal(isAllowedTranslateTarget('hi'), true);
  assert.equal(isAllowedTranslateTarget('en'), true);
  assert.equal(isAllowedTranslateTarget('xx-invalid'), false);
});

test('PCM16 base64 encode/decode round-trips clamped Float32 samples cleanly', () => {
  const input = new Float32Array([-1.5, -0.5, 0, 0.25, 0.75, 1.5]);
  const encoded = float32ToPcm16Base64(input);
  const decoded = pcm16Base64ToFloat32(encoded);
  assert.equal(decoded.length, input.length);
  assert.ok(Math.abs(decoded[0] - -1) < 0.001);
  assert.ok(Math.abs(decoded[1] - -0.5) < 0.001);
  assert.ok(Math.abs(decoded[2] - 0) < 0.001);
  assert.ok(Math.abs(decoded[3] - 0.25) < 0.001);
  assert.ok(Math.abs(decoded[4] - 0.75) < 0.001);
  assert.ok(Math.abs(decoded[5] - 1) < 0.001);
});

test('downsampleFloat32 reduces 48kHz audio to 16kHz preserving approximate duration', () => {
  const input = new Float32Array(4800).fill(0.5);
  const down = downsampleFloat32(input, 48000, 16000);
  assert.equal(down.length, 1600);
  assert.ok(Math.abs(down[100] - 0.5) < 0.0001);
});
