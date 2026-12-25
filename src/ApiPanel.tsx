import { useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import type { SpeechOptions } from './profiles';
import { socketUrl } from './utils/liveSession';

function CopyRow({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 2000);
  };
  const Icon = { idle: Copy, copied: Check, failed: X }[state];

  return (
    <div className="flex items-center gap-3 border-t border-border-hairline">
      <h3 className="w-20 shrink-0 text-sm font-medium">{label}</h3>
      <code className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink-muted" title={value}>
        {value}
      </code>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={`Copy ${label}`}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-spruce hover:bg-surface-subtle"
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </button>
      <span role="status" className="sr-only">
        {{ idle: '', copied: `${label} copied`, failed: `Could not copy ${label}` }[state]}
      </span>
    </div>
  );
}

/** Endpoint addresses for this deployment, matching the options chosen above. */
export function ApiPanel({ options }: { options: SpeechOptions }) {
  const { origin } = window.location;
  const body = JSON.stringify({ audio: '<base64 WAV>', mimeType: 'audio/wav', ...options });

  return (
    <details
      open={window.matchMedia('(min-width: 64rem)').matches}
      className="self-start rounded-xl border border-border-hairline bg-surface px-4 lg:col-start-2"
    >
      <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-semibold">API</summary>
      <div className="relative">
        <a
          href="https://github.com/pinebrooktech/gadhvani#routes"
          target="_blank"
          rel="noreferrer"
          className="absolute -top-8 right-0 text-sm text-spruce underline"
        >
          Guide
        </a>
      </div>
      <CopyRow label="WebSocket" value={socketUrl(options)} />
      <CopyRow label="Streaming" value={`${origin}/api/speech-to-speech/stream`} />
      <CopyRow label="Standard" value={`${origin}/api/speech-to-speech`} />
      <CopyRow label="POST body" value={body} />
    </details>
  );
}
