import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeftRight, Loader2, Mic, Square } from 'lucide-react';
import { ApiPanel } from './ApiPanel';
import { DEFAULT_OPTIONS, DIRECTIONS, REGISTERS, VOICES, type RegisterId, type VoiceId } from './profiles';
import { MicPcmStreamer, PcmStreamPlayer } from './utils/audioPlayer';
import { joinPcm16Base64 } from './utils/pcm';
import { streamSpeech } from './utils/speechClient';

// Microphone chunks are 1024 samples at 16 kHz, so this is about a minute.
const MAX_CHUNKS = 940;

type Status = 'idle' | 'starting' | 'recording' | 'translating';

const selectClass =
  'mt-1 min-h-[44px] w-full rounded-lg border border-border-hairline bg-surface px-3 text-sm disabled:bg-canvas disabled:text-ink-muted';

function Panel({ title, text, placeholder }: { title: string; text: string; placeholder: string }) {
  return (
    <section className="flex min-h-0 flex-col rounded-xl border border-border-hairline bg-surface p-4">
      <h2 className="text-sm font-semibold text-ink-muted">{title}</h2>
      <p className={`mt-2 min-h-0 flex-1 overflow-y-auto leading-relaxed ${text ? 'text-lg' : 'text-sm text-ink-muted'}`}>{text || placeholder}</p>
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-sm font-medium text-ink-muted">
      {label}
      {children}
    </label>
  );
}

export default function App() {
  const [options, setOptions] = useState(DEFAULT_OPTIONS);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState('');
  const [translation, setTranslation] = useState('');

  const micRef = useRef<MicPcmStreamer | null>(null);
  const playerRef = useRef<PcmStreamPlayer | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const chunksRef = useRef<string[]>([]);

  useEffect(
    () => () => {
      requestRef.current?.abort();
      micRef.current?.stop();
      playerRef.current?.dispose();
    },
    [],
  );

  const direction = DIRECTIONS.find((d) => d.id === options.direction)!;
  const busy = status !== 'idle';

  const finish = async () => {
    const mic = micRef.current;
    if (!mic) return;
    micRef.current = null;
    mic.stop();
    const chunks = chunksRef.current;
    if (chunks.length === 0) {
      setError('The recording was too short. Please try again.');
      setStatus('idle');
      return;
    }

    setStatus('translating');
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      await streamSpeech(
        { audio: joinPcm16Base64(chunks), mimeType: 'audio/pcm;rate=16000' },
        options,
        {
          onSource: (text) => setSource((prev) => prev + text),
          onTranslation: (text) => setTranslation((prev) => prev + text),
          onAudio: (pcm) => playerRef.current?.enqueuePcm16Base64(pcm),
        },
        controller.signal,
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Translation failed.');
    }
    setStatus('idle');
  };

  const start = async () => {
    setError(null);
    setSource('');
    setTranslation('');
    setStatus('starting');
    playerRef.current ??= new PcmStreamPlayer(24000);
    playerRef.current.stop();
    playerRef.current.unlock();
    chunksRef.current = [];

    const mic = new MicPcmStreamer();
    micRef.current = mic;
    try {
      await mic.start((chunk) => {
        chunksRef.current.push(chunk);
        if (chunksRef.current.length >= MAX_CHUNKS) void finish();
      });
      setStatus('recording');
    } catch (err) {
      mic.stop();
      micRef.current = null;
      setError(`Microphone unavailable: ${err instanceof Error ? err.message : 'permission denied'}`);
      setStatus('idle');
    }
  };

  return (
    <main className="mx-auto flex h-dvh min-h-[560px] max-w-3xl flex-col gap-3 px-4 py-4 text-ink sm:gap-5 sm:py-8">
      <header className="flex flex-wrap items-baseline gap-x-4">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">GadhVani</h1>
        <p className="text-sm text-ink-muted sm:text-base">
          Speak {direction.from} and hear it in {direction.to}.
        </p>
      </header>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        <div className="col-span-2 sm:col-span-1">
          <span className="block text-sm font-medium text-ink-muted">Direction</span>
          <button
            type="button"
            disabled={busy}
            aria-label={`${direction.from} to ${direction.to}. Swap direction`}
            onClick={() => {
              setOptions((o) => ({ ...o, direction: o.direction === 'en-gbm' ? 'gbm-en' : 'en-gbm' }));
              setSource('');
              setTranslation('');
            }}
            className={`${selectClass} flex items-center justify-between hover:border-spruce`}
          >
            <span>{direction.from}</span>
            <ArrowLeftRight className="h-4 w-4 text-spruce" aria-hidden="true" />
            <span>{direction.to}</span>
          </button>
        </div>
        <Field label="Voice">
          <select
            value={options.voice}
            disabled={busy}
            onChange={(e) => setOptions((o) => ({ ...o, voice: e.target.value as VoiceId }))}
            className={selectClass}
          >
            {VOICES.map((v) => (
              <option key={v.id} value={v.id}>
                {v.id}: {v.description.toLowerCase()}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Garhwali dialect">
          <select
            value={options.register}
            disabled={busy}
            onChange={(e) => setOptions((o) => ({ ...o, register: e.target.value as RegisterId }))}
            className={selectClass}
          >
            {REGISTERS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <button
        type="button"
        disabled={status === 'starting' || status === 'translating'}
        onClick={() => void (status === 'recording' ? finish() : start())}
        className={`flex min-h-[52px] w-full shrink-0 items-center justify-center gap-2 rounded-lg text-base font-medium text-white disabled:opacity-70 ${
          status === 'recording' ? 'bg-deodar' : 'bg-spruce hover:bg-spruce-hover'
        }`}
      >
        {status === 'idle' && <Mic className="h-5 w-5" aria-hidden="true" />}
        {status === 'recording' && <Square className="h-5 w-5" aria-hidden="true" />}
        {(status === 'starting' || status === 'translating') && (
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        )}
        {
          {
            idle: `Speak ${direction.from}`,
            starting: 'Starting microphone…',
            recording: 'Stop and translate',
            translating: 'Translating…',
          }[status]
        }
      </button>

      {error && (
        <p role="alert" className="rounded-lg border border-deodar/30 bg-deodar/5 px-4 py-2 text-sm text-deodar">
          {error}
        </p>
      )}

      <div aria-live="polite" className="grid min-h-0 flex-1 grid-cols-2 gap-3 sm:gap-4">
        <Panel title={direction.from} text={source} placeholder="What you say appears here." />
        <Panel title={direction.to} text={translation} placeholder="The translation appears here and plays aloud." />
      </div>

      <ApiPanel options={options} />
    </main>
  );
}
