import { useState } from 'react';
import { ArrowUpRight, Loader2, RefreshCw, RotateCcw, Volume2 } from 'lucide-react';
import {
  buildSpeechStyleDirective,
  computeLoraScaling,
  DEFAULT_MODULATION_PROFILE,
  DIALECT_REGISTERS,
  PRESET_VOICES,
  type AdapterPayload,
  type VoiceModulationProfile,
} from '../utils/garhwali';
import { PcmStreamPlayer } from '../utils/audioPlayer';

interface ModulationViewProps {
  adapter: AdapterPayload | null;
  loading: boolean;
  error: string | null;
  profile: VoiceModulationProfile;
  onProfileChange: (next: VoiceModulationProfile) => void;
  onRefresh: () => void;
}

export function ModulationView({
  adapter,
  loading,
  error,
  profile,
  onProfileChange,
  onRefresh,
}: ModulationViewProps) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);

  const cfg = adapter?.config;
  const history = adapter?.history ?? [];
  const scaling = computeLoraScaling(profile.adapterRank, profile.adapterAlpha);
  const styleDirective = buildSpeechStyleDirective(profile);

  const handleTestVoice = async () => {
    setTestError(null);
    setTesting(true);
    const player = new PcmStreamPlayer(24000);
    try {
      const sampleText =
        profile.register === 'respectful'
          ? 'नमस्कार जी, आप कन छौ? घर मा सब ठीक छन?'
          : 'नमस्कार भैजी, तू कन छै? मी बिल्कुल ठीक छौं।';
      const res = await fetch('/api/tts/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: sampleText, profile }),
      });
      if (!res.ok || !res.body) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Test failed (HTTP ${res.status}).`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let eventName = 'message';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) {
            const payload = JSON.parse(line.slice(5).trim()) as { pcm?: string; error?: string };
            if (eventName === 'error' && payload.error) throw new Error(payload.error);
            if (eventName === 'audio' && payload.pcm) {
              player.enqueuePcm16Base64(payload.pcm, profile.cadence);
            }
          }
        }
      }
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Unable to preview voice profile.');
    } finally {
      setTesting(false);
    }
  };

  // Build clean SVG loss curve geometry from real hist.json data
  const chartWidth = 680;
  const chartHeight = 220;
  const pad = { top: 18, right: 20, bottom: 32, left: 48 };
  const plotW = chartWidth - pad.left - pad.right;
  const plotH = chartHeight - pad.top - pad.bottom;

  const minStep = history.length ? history[0].step : 0;
  const maxStep = history.length ? history[history.length - 1].step : 840;
  const losses = history.map((h) => h.loss);
  const minLoss = losses.length ? Math.floor(Math.min(...losses) * 10) / 10 - 0.1 : 1.2;
  const maxLoss = losses.length ? Math.ceil(Math.max(...losses) * 10) / 10 + 0.05 : 2.5;

  const xFor = (step: number) =>
    pad.left + ((step - minStep) / Math.max(1, maxStep - minStep)) * plotW;
  const yFor = (loss: number) =>
    pad.top + (1 - (loss - minLoss) / Math.max(0.1, maxLoss - minLoss)) * plotH;

  const linePath = history
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xFor(pt.step).toFixed(1)} ${yFor(pt.loss).toFixed(1)}`)
    .join(' ');
  const areaPath =
    history.length > 0
      ? `${linePath} L ${xFor(maxStep).toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${xFor(minStep).toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`
      : '';

  const hovered = hoverIndex !== null && history[hoverIndex] ? history[hoverIndex] : null;
  const yTicks = [minLoss, (minLoss + maxLoss) / 2, maxLoss];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DDE3E1] pb-5">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight text-[#121C1A] sm:text-3xl">
            Voice Modulation & LoRA Profile
          </h1>
          <p className="mt-1 text-sm text-[#52605C]">
            Grounded in real hyperparameters from{' '}
            <a
              href={adapter?.sourceUrl || 'https://github.com/gaurav-singh-xyz/garhwali-llm/blob/main/adapter_config.json'}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-[#0F5C4D] hover:underline"
            >
              gaurav-singh-xyz/garhwali-llm
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg border border-[#DDE3E1] bg-white px-4 py-2 text-sm font-medium text-[#121C1A] hover:bg-[#F6F8F7] disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Reload Adapter Config</span>
        </button>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-[#B45309]/30 bg-[#FFFBEB] px-3.5 py-2.5 text-sm text-[#92400E]"
        >
          {error}
        </p>
      )}

      {/* Real Adapter Metrics Strip */}
      <section className="grid grid-cols-2 divide-x divide-y divide-[#EEF2F0] overflow-hidden rounded-xl border border-[#DDE3E1] bg-white sm:grid-cols-3 lg:grid-cols-6 lg:divide-y-0">
        {[
          { label: 'Base model', value: cfg ? cfg.base_model.replace('Qwen/', '') : '—' },
          { label: 'LoRA rank / alpha', value: cfg ? `${cfg.rank} / ${cfg.alpha}` : '—' },
          {
            label: 'Adapter scaling',
            value: cfg ? `${computeLoraScaling(cfg.rank, cfg.alpha).toFixed(2)}×` : '—',
          },
          { label: 'Dropout', value: cfg ? String(cfg.dropout) : '—' },
          {
            label: 'Train examples',
            value: cfg ? cfg.train_examples.toLocaleString() : '—',
          },
          {
            label: 'Final loss',
            value: cfg ? cfg.final_loss.toFixed(4) : '—',
          },
        ].map((metric) => (
          <div key={metric.label} className="p-4">
            <p className="text-xs text-[#52605C]">{metric.label}</p>
            <p className="mt-1 font-mono text-base font-semibold text-[#121C1A] tabular-nums">
              {metric.value}
            </p>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
        {/* Left: Real Training Loss Curve from hist.json */}
        <section className="flex flex-col rounded-xl border border-[#DDE3E1] bg-white p-6 lg:col-span-7">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#EEF2F0] pb-4">
            <div>
              <h2 className="text-lg font-semibold text-[#121C1A]">Training Loss Curve</h2>
              <p className="mt-0.5 text-xs text-[#52605C]">
                Actual recorded loss from <code className="font-mono">hist.json</code> ({history.length} checkpoints · {cfg?.tensors ?? 224} adapter tensors)
              </p>
            </div>
            {hovered && (
              <span className="font-mono text-xs font-medium text-[#0F5C4D] tabular-nums">
                Step {hovered.step} · Loss {hovered.loss.toFixed(4)}
              </span>
            )}
          </div>

          <div className="mt-4 flex-1">
            {history.length > 0 ? (
              <svg
                viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                className="w-full h-auto"
                role="img"
                aria-label="Training loss curve for Garhwali LoRA adapter"
                onMouseLeave={() => setHoverIndex(null)}
              >
                {yTicks.map((tick, idx) => (
                  <g key={idx}>
                    <line
                      x1={pad.left}
                      y1={yFor(tick)}
                      x2={chartWidth - pad.right}
                      y2={yFor(tick)}
                      stroke="#EEF2F0"
                      strokeWidth="1"
                    />
                    <text
                      x={pad.left - 8}
                      y={yFor(tick) + 4}
                      textAnchor="end"
                      fill="#52605C"
                      fontSize="11"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {tick.toFixed(2)}
                    </text>
                  </g>
                ))}

                <path d={areaPath} fill="#0F5C4D" opacity="0.08" />
                <path
                  d={linePath}
                  fill="none"
                  stroke="#0F5C4D"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />

                {hovered && (
                  <g>
                    <line
                      x1={xFor(hovered.step)}
                      y1={pad.top}
                      x2={xFor(hovered.step)}
                      y2={pad.top + plotH}
                      stroke="#0F5C4D"
                      strokeDasharray="3 3"
                      strokeWidth="1"
                    />
                    <circle
                      cx={xFor(hovered.step)}
                      cy={yFor(hovered.loss)}
                      r="4.5"
                      fill="#0F5C4D"
                      stroke="#FFFFFF"
                      strokeWidth="2"
                    />
                  </g>
                )}

                {/* Hit columns for crisp hover inspection */}
                {history.map((pt, i) => (
                  <rect
                    key={pt.step}
                    x={xFor(pt.step) - plotW / Math.max(1, history.length * 2)}
                    y={pad.top}
                    width={plotW / Math.max(1, history.length)}
                    height={plotH}
                    fill="transparent"
                    onMouseEnter={() => setHoverIndex(i)}
                  />
                ))}

                <text
                  x={pad.left}
                  y={chartHeight - 8}
                  fill="#52605C"
                  fontSize="11"
                  fontFamily="JetBrains Mono, monospace"
                >
                  Step {minStep}
                </text>
                <text
                  x={chartWidth - pad.right}
                  y={chartHeight - 8}
                  textAnchor="end"
                  fill="#52605C"
                  fontSize="11"
                  fontFamily="JetBrains Mono, monospace"
                >
                  Step {maxStep}
                </text>
              </svg>
            ) : (
              <div className="flex h-48 items-center justify-center text-sm text-[#6B7A75]">
                {loading ? 'Loading real training checkpoints...' : 'Training history unavailable.'}
              </div>
            )}
          </div>

          <div className="mt-4 border-t border-[#EEF2F0] pt-4 text-xs leading-relaxed text-[#52605C]">
            <p className="font-medium text-[#121C1A]">
              Target attention projections: {(cfg?.targets ?? ['q_proj', 'k_proj', 'v_proj', 'o_proj']).join(', ')}
            </p>
            <p className="mt-1">
              The linked GitHub repository provides a text LoRA adapter trained on Qwen3-0.6B with VAANI Garhwali transcripts. GadhVani applies its exact rank/alpha scaling ratio and regional accent cues to steer live voice synthesis and prosody conditioning in real time.
            </p>
          </div>
        </section>

        {/* Right: Interactive Voice Modulation Controls */}
        <section className="flex flex-col rounded-xl border border-[#DDE3E1] bg-white p-5 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-[#EEF2F0] pb-3">
            <div>
              <h2 className="text-lg font-semibold text-[#121C1A]">Prosody Tuning</h2>
              <p className="mt-0.5 text-xs text-[#52605C]">
                Live parameters applied to TTS & conversation
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onProfileChange({
                  ...DEFAULT_MODULATION_PROFILE,
                  adapterRank: cfg?.rank ?? 16,
                  adapterAlpha: cfg?.alpha ?? 32,
                })
              }
              className="inline-flex items-center gap-1 text-xs font-medium text-[#52605C] hover:text-[#121C1A]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>

          <div className="mt-3.5 flex-1 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="mod-voice" className="block text-xs font-medium text-[#52605C]">
                  Voice persona
                </label>
                <select
                  id="mod-voice"
                  value={profile.voiceName}
                  onChange={(e) => onProfileChange({ ...profile, voiceName: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-[#DDE3E1] bg-white px-2.5 py-1.5 text-sm text-[#121C1A]"
                >
                  {PRESET_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="mod-register" className="block text-xs font-medium text-[#52605C]">
                  Region / register
                </label>
                <select
                  id="mod-register"
                  value={profile.register}
                  onChange={(e) =>
                    onProfileChange({
                      ...profile,
                      register: e.target.value as VoiceModulationProfile['register'],
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-[#DDE3E1] bg-white px-2.5 py-1.5 text-sm text-[#121C1A]"
                >
                  {DIALECT_REGISTERS.map((reg) => (
                    <option key={reg.id} value={reg.id}>
                      {reg.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <div className="flex justify-between text-xs">
                <label htmlFor="mod-alpha" className="font-medium text-[#121C1A]">
                  Adaptation alpha (α / r = {scaling.toFixed(2)}×)
                </label>
                <span className="font-mono text-[#52605C] tabular-nums">
                  α={profile.adapterAlpha} · r={profile.adapterRank}
                </span>
              </div>
              <input
                id="mod-alpha"
                type="range"
                min={8}
                max={64}
                step={2}
                value={profile.adapterAlpha}
                onChange={(e) =>
                  onProfileChange({ ...profile, adapterAlpha: Number(e.target.value) })
                }
                className="mt-1.5 w-full"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs">
                <label htmlFor="mod-cadence" className="font-medium text-[#121C1A]">
                  Speaking cadence
                </label>
                <span className="font-mono text-[#52605C] tabular-nums">
                  {profile.cadence.toFixed(2)}×
                </span>
              </div>
              <input
                id="mod-cadence"
                type="range"
                min={0.75}
                max={1.25}
                step={0.01}
                value={profile.cadence}
                onChange={(e) => onProfileChange({ ...profile, cadence: Number(e.target.value) })}
                className="mt-1.5 w-full"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs">
                <label htmlFor="mod-warmth" className="font-medium text-[#121C1A]">
                  Vocal warmth & pitch contour
                </label>
                <span className="font-mono text-[#52605C] tabular-nums">{profile.warmth}%</span>
              </div>
              <input
                id="mod-warmth"
                type="range"
                min={0}
                max={100}
                value={profile.warmth}
                onChange={(e) => onProfileChange({ ...profile, warmth: Number(e.target.value) })}
                className="mt-1.5 w-full"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs">
                <label htmlFor="mod-strictness" className="font-medium text-[#121C1A]">
                  Garhwali lexicon strictness
                </label>
                <span className="font-mono text-[#52605C] tabular-nums">
                  {profile.dialectStrictness}%
                </span>
              </div>
              <input
                id="mod-strictness"
                type="range"
                min={0}
                max={100}
                value={profile.dialectStrictness}
                onChange={(e) =>
                  onProfileChange({ ...profile, dialectStrictness: Number(e.target.value) })
                }
                className="mt-1.5 w-full"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs">
                <label htmlFor="mod-retroflex" className="font-medium text-[#121C1A]">
                  Retroflex & nasal emphasis
                </label>
                <span className="font-mono text-[#52605C] tabular-nums">
                  {profile.retroflexEmphasis}%
                </span>
              </div>
              <input
                id="mod-retroflex"
                type="range"
                min={0}
                max={100}
                value={profile.retroflexEmphasis}
                onChange={(e) =>
                  onProfileChange({ ...profile, retroflexEmphasis: Number(e.target.value) })
                }
                className="mt-1.5 w-full"
              />
            </div>
          </div>

          <div className="mt-5 space-y-3 border-t border-[#EEF2F0] pt-4">
            <div>
              <p className="text-xs font-medium text-[#52605C]">Compiled prosody directive</p>
              <p className="mt-1 rounded-lg bg-[#F6F8F7] p-3 font-mono text-[11px] leading-relaxed text-[#121C1A]">
                {styleDirective}
              </p>
            </div>
            {testError && (
              <p role="alert" className="text-xs font-medium text-[#B45309]">
                {testError}
              </p>
            )}
            <button
              type="button"
              onClick={() => void handleTestVoice()}
              disabled={testing}
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg bg-[#0F5C4D] px-4 py-2 text-sm font-medium text-white hover:bg-[#0B493D] disabled:opacity-60"
            >
              {testing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Preview Voice Profile</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
