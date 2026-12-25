import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Loader2, Mic, Square, Trash2 } from 'lucide-react';
import { ApiPanel } from './ApiPanel';
import { addToConversation, type ConversationEvent, type Turn } from './conversation';
import { DEFAULT_OPTIONS, DIALECTS, DIRECTIONS, VOICES, type SpeechOptions } from './profiles';
import { PcmStreamPlayer } from './utils/audioPlayer';
import { LiveSession } from './utils/liveSession';

type Status = 'idle' | 'starting' | 'listening' | 'finishing';

const FIELDS = [
  { name: 'direction', label: 'Language', choices: DIRECTIONS.map((d) => ({ id: d.id, label: d.label })) },
  { name: 'voice', label: 'Voice', choices: VOICES.map((v) => ({ id: v.id, label: v.label })) },
  { name: 'dialect', label: 'Dialect', choices: DIALECTS.map((d) => ({ id: d.id, label: d.label })) },
] as const;

function Conversation({ turns }: { turns: Turn[] }) {
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    boxRef.current?.scrollTo({ top: boxRef.current.scrollHeight });
  }, [turns]);

  return (
    <div
      ref={boxRef}
      role="log"
      aria-label="Conversation"
      tabIndex={0}
      className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4"
    >
      {turns.length === 0 && <p className="m-auto text-sm text-ink-muted">Tap the mic and speak.</p>}
      {turns.map((turn) => (
        <div key={turn.id} className="flex flex-col gap-2">
          {turn.source && (
            <p className="max-w-[80%] self-start rounded-2xl rounded-tl-sm bg-surface-subtle px-4 py-2 leading-relaxed">
              <span className="sr-only">You: </span>
              {turn.source}
            </p>
          )}
          {(turn.reply || !turn.done) && (
            <p className="max-w-[80%] self-end rounded-2xl rounded-tr-sm bg-spruce px-4 py-2 leading-relaxed text-white">
              <span className="sr-only">Translation: </span>
              {turn.reply || '…'}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const [options, setOptions] = useState<SpeechOptions>(DEFAULT_OPTIONS);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);

  const playerRef = useRef<PcmStreamPlayer | null>(null);
  const liveRef = useRef<LiveSession | null>(null);

  useEffect(
    () => () => {
      liveRef.current?.close();
      playerRef.current?.dispose();
    },
    [],
  );

  const busy = status !== 'idle';
  const add = (event: ConversationEvent) => setTurns((prev) => addToConversation(prev, event));

  const start = () => {
    setError(null);
    setStatus('starting');
    const player = (playerRef.current ??= new PcmStreamPlayer(24000));
    player.stop();
    player.unlock();
    const session = new LiveSession(options, player, {
      onReady: () => setStatus((s) => (s === 'starting' ? 'listening' : s)),
      onEvent: add,
      onEnd: (message) => {
        liveRef.current = null;
        add({ type: 'turnComplete' });
        setError(message);
        setStatus('idle');
      },
    });
    liveRef.current = session;
    void session.start();
  };

  const onMic = () => {
    if (status === 'idle') {
      start();
    } else if (status === 'listening') {
      setStatus('finishing');
      liveRef.current?.finish(true);
    } else {
      liveRef.current?.close();
    }
  };

  const waiting = status === 'starting' || status === 'finishing';
  const micLabel = {
    idle: 'Start talking',
    starting: 'Connecting',
    listening: 'Listening. Tap to end',
    finishing: 'Translating',
  }[status];

  return (
    <div className="flex h-dvh min-h-[560px] flex-col text-ink">
      <header className="flex shrink-0 items-center justify-between gap-3 px-4 py-2">
        <a href="https://pinebrooktechnologies.com" className="flex items-center gap-1.5">
          <img src="/pinebrook-mark.webp" alt="PineBrook Technologies" width="36" height="36" />
          <img src="/pinebrook-word.webp" alt="" width="71" height="36" className="hidden sm:block" />
        </a>
        <h1 className="text-xl font-bold tracking-tight">GadhVani</h1>
        <a
          href="https://pinebrooktechnologies.com"
          target="_blank"
          rel="noreferrer"
          className="flex min-h-[44px] items-center gap-1 text-xs text-spruce hover:underline sm:text-sm"
        >
          <span>
            <span className="hidden sm:inline">pinebrooktechnologies.com</span>
            <span className="sm:hidden">Website</span>
          </span>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </header>

      <main className="mx-auto grid min-h-0 w-full max-w-6xl flex-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-3 px-4 pb-3 lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-4 lg:pb-4">
        <div className="grid grid-cols-2 gap-2 lg:col-start-2 lg:grid-cols-1 lg:gap-3">
          {FIELDS.map(({ name, label, choices }) => (
            <label
              key={name}
              className={`block text-xs font-medium text-ink-muted ${name === 'direction' ? 'col-span-2 lg:col-span-1' : ''}`}
            >
              <span className={name === 'direction' ? 'sr-only lg:not-sr-only' : ''}>{label}</span>
              <select
                value={options[name]}
                disabled={busy}
                onChange={(e) => setOptions((o) => ({ ...o, [name]: e.target.value }) as SpeechOptions)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-border-hairline bg-surface px-3 text-sm text-ink disabled:bg-canvas disabled:text-ink-muted"
              >
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>

        <section className="flex min-h-0 flex-col rounded-xl border border-border-hairline bg-surface lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <Conversation turns={turns} />
          {error && (
            <p role="alert" className="mx-4 mb-2 rounded-lg bg-deodar/10 px-3 py-2 text-sm text-deodar">
              {error}
            </p>
          )}
          <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 border-t border-border-hairline px-4 py-2">
            <span />
            <div className="flex flex-col items-center gap-1">
              <button
                type="button"
                onClick={onMic}
                aria-label={micLabel}
                className={`flex h-14 w-14 items-center justify-center rounded-full text-white ${
                  status === 'listening' ? 'animate-pulse bg-deodar' : 'bg-spruce hover:bg-spruce-hover'
                }`}
              >
                {waiting ? (
                  <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
                ) : status === 'listening' ? (
                  <Square className="h-5 w-5 fill-current" aria-hidden="true" />
                ) : (
                  <Mic className="h-6 w-6" aria-hidden="true" />
                )}
              </button>
              <span role="status" className="text-xs text-ink-muted">
                {{ idle: ' ', starting: 'Connecting', listening: 'Listening', finishing: 'Translating' }[status]}
              </span>
            </div>
            <button
              type="button"
              disabled={busy || turns.length === 0}
              onClick={() => setTurns([])}
              aria-label="Clear conversation"
              className="flex h-11 w-11 items-center justify-center justify-self-end rounded-lg text-ink-muted hover:bg-surface-subtle disabled:opacity-30"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </section>

        <ApiPanel options={options} />
      </main>
    </div>
  );
}
