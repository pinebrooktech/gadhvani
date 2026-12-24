import { useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Loader2, Play, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import {
  validateCustomPhrase,
  type DatasetRow,
  type VoiceModulationProfile,
} from '../utils/garhwali';
import { PcmStreamPlayer } from '../utils/audioPlayer';

interface DatasetViewProps {
  datasetRows: DatasetRow[];
  datasetTotal: number;
  sourceUrl: string;
  loading: boolean;
  error: string | null;
  isLive: boolean;
  profile: VoiceModulationProfile;
  onRefresh: () => void;
  onAddCustomRow: (english: string, garhwali: string) => void;
  onDeleteCustomRow: (id: string) => void;
  onUseInStudio: (english: string) => void;
}

export function DatasetView({
  datasetRows,
  datasetTotal,
  sourceUrl,
  loading,
  error,
  isLive,
  profile,
  onRefresh,
  onAddCustomRow,
  onDeleteCustomRow,
  onUseInStudio,
}: DatasetViewProps) {
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'huggingface' | 'custom'>('all');
  const [englishInput, setEnglishInput] = useState('');
  const [garhwaliInput, setGarhwaliInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [playingRowId, setPlayingRowId] = useState<string | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);

  const playerRef = useRef<PcmStreamPlayer | null>(null);

  const customCount = useMemo(
    () => datasetRows.filter((row) => row.source === 'custom').length,
    [datasetRows],
  );
  const hfCount = useMemo(
    () => datasetRows.filter((row) => row.source === 'huggingface').length,
    [datasetRows],
  );

  const filteredRows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return datasetRows.filter((row) => {
      if (sourceFilter !== 'all' && row.source !== sourceFilter) return false;
      if (!term) return true;
      return (
        row.english.toLowerCase().includes(term) || row.garhwali.toLowerCase().includes(term)
      );
    });
  }, [datasetRows, query, sourceFilter]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateCustomPhrase(englishInput, garhwaliInput);
    if (!validation.valid) {
      setFormError(validation.error);
      return;
    }
    setFormError(null);
    onAddCustomRow(validation.english, validation.garhwali);
    setEnglishInput('');
    setGarhwaliInput('');
  };

  const handlePlayRow = async (row: DatasetRow) => {
    setTtsError(null);
    setPlayingRowId(row.id);
    try {
      if (!playerRef.current) {
        playerRef.current = new PcmStreamPlayer(24000);
      } else {
        playerRef.current.stop();
      }

      const res = await fetch('/api/tts/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: row.garhwali,
          profile,
        }),
      });
      if (!res.ok || !res.body) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Speech request failed (HTTP ${res.status}).`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let eventType = 'message';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line.startsWith('event:')) {
            eventType = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            const payload = JSON.parse(line.slice(5).trim()) as { pcm?: string; error?: string };
            if (eventType === 'error' && payload.error) throw new Error(payload.error);
            if (eventType === 'audio' && payload.pcm) {
              playerRef.current?.enqueuePcm16Base64(payload.pcm, profile.cadence);
            }
          }
        }
      }
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : 'Could not synthesize row audio.');
    } finally {
      setPlayingRowId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DDE3E1] pb-5">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight text-[#121C1A] sm:text-3xl">
            Garhwali Parallel Corpus
          </h1>
          <p className="mt-1 text-sm text-[#52605C]">
            Live rows from{' '}
            <a
              href={sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-[#0F5C4D] hover:underline"
            >
              hikinegi/Garhwali-Dataset
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>{' '}
            · {datasetTotal || hfCount} Hugging Face rows · {customCount} custom pairs
            {!isLive && !loading ? ' · cached snapshot' : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg border border-[#DDE3E1] bg-white px-4 py-2 text-sm font-medium text-[#121C1A] hover:bg-[#F6F8F7] disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh Dataset</span>
        </button>
      </div>

      {/* Add Custom Phrase Form (feeds directly into Studio translation & live voice prompt) */}
      <section className="rounded-xl border border-[#DDE3E1] bg-white p-6">
        <h2 className="text-base font-semibold text-[#121C1A]">Add Custom Phrase Pair</h2>
        <p className="mt-0.5 text-xs text-[#52605C]">
          Saved locally in your browser and prioritized when translating or speaking in the Studio.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-5">
            <label htmlFor="custom-en" className="block text-xs font-medium text-[#52605C]">
              English phrase
            </label>
            <input
              id="custom-en"
              type="text"
              value={englishInput}
              onChange={(e) => setEnglishInput(e.target.value)}
              placeholder="e.g., Let us drink tea together."
              className="mt-1 w-full rounded-lg border border-[#DDE3E1] bg-[#F6F8F7] px-3 py-2 text-sm text-[#121C1A] focus:border-[#0F5C4D] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="md:col-span-5">
            <label htmlFor="custom-ga" className="block text-xs font-medium text-[#52605C]">
              Garhwali translation (Devanagari or Roman)
            </label>
            <input
              id="custom-ga"
              type="text"
              value={garhwaliInput}
              onChange={(e) => setGarhwaliInput(e.target.value)}
              placeholder="e.g., Chala dagadi cha piyaa."
              className="mt-1 w-full rounded-lg border border-[#DDE3E1] bg-[#F6F8F7] px-3 py-2 text-sm text-[#121C1A] focus:border-[#0F5C4D] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex items-end md:col-span-2">
            <button
              type="submit"
              className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F5C4D] px-4 py-2 text-sm font-medium text-white hover:bg-[#0B493D]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Phrase</span>
            </button>
          </div>
        </form>

        {formError && (
          <p role="alert" className="mt-2.5 text-xs font-medium text-[#B45309]">
            {formError}
          </p>
        )}
      </section>

      {/* Search & Filter Toolbar */}
      <section className="rounded-xl border border-[#DDE3E1] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F0] px-5 py-4">
          <div className="relative min-w-[240px] flex-1 max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7A75]"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search parallel Garhwali phrases"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search English or Garhwali phrases..."
              className="w-full rounded-lg border border-[#DDE3E1] bg-[#F6F8F7] py-2 pl-9 pr-3 text-sm text-[#121C1A] focus:border-[#0F5C4D] focus:bg-white focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="Filter phrase source"
            className="flex items-center gap-1 rounded-lg bg-[#F1F4F3] p-1"
          >
            {(
              [
                { id: 'all', label: `All (${datasetRows.length})` },
                { id: 'huggingface', label: `Hugging Face (${hfCount})` },
                { id: 'custom', label: `My Phrases (${customCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={sourceFilter === tab.id}
                onClick={() => setSourceFilter(tab.id)}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  sourceFilter === tab.id
                    ? 'bg-white text-[#121C1A] shadow-sm'
                    : 'text-[#52605C] hover:text-[#121C1A]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {(error || ttsError) && (
          <p
            role="alert"
            className="mx-5 mt-4 rounded-lg border border-[#B45309]/30 bg-[#FFFBEB] px-3.5 py-2.5 text-sm text-[#92400E]"
          >
            {error || ttsError}
          </p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#DDE3E1] bg-[#F9FBFA] text-xs font-medium text-[#52605C]">
                <th className="w-12 px-5 py-3 tabular-nums">#</th>
                <th className="px-4 py-3">English</th>
                <th className="px-4 py-3">Garhwali</th>
                <th className="w-28 px-4 py-3">Source</th>
                <th className="w-44 px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F0]">
              {loading && datasetRows.length === 0 ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={idx}>
                    <td className="px-5 py-3.5" colSpan={5}>
                      <div className="h-4 w-full animate-pulse rounded bg-[#EEF2F0]" />
                    </td>
                  </tr>
                ))
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-[#6B7A75]">
                    No parallel phrases match your filter. Clear the search or add a custom phrase above.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row, idx) => (
                  <tr key={row.id} className="transition-colors hover:bg-[#F9FBFA]">
                    <td className="px-5 py-3 font-mono text-xs text-[#6B7A75] tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="px-4 py-3 text-[#121C1A]">{row.english}</td>
                    <td className="px-4 py-3 font-mono text-[13px] text-[#0F5C4D]">
                      {row.garhwali}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#52605C]">
                      {row.source === 'custom' ? 'Custom' : 'HF Train'}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handlePlayRow(row)}
                          disabled={playingRowId === row.id}
                          aria-label={`Speak ${row.english}`}
                          className="inline-flex min-h-[32px] items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs font-medium text-[#0F5C4D] hover:bg-[#0F5C4D]/10 disabled:opacity-50"
                        >
                          {playingRowId === row.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Speak</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onUseInStudio(row.english)}
                          className="inline-flex min-h-[32px] items-center whitespace-nowrap rounded px-2 py-1 text-xs font-medium text-[#121C1A] hover:bg-[#EEF2F0]"
                        >
                          Use
                        </button>
                        {row.source === 'custom' && (
                          <button
                            type="button"
                            onClick={() => onDeleteCustomRow(row.id)}
                            aria-label={`Delete custom phrase ${row.english}`}
                            className="inline-flex min-h-[32px] items-center rounded px-1.5 py-1 text-[#52605C] hover:bg-[#FEE2E2] hover:text-[#B91C1C]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
