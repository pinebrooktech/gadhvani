/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_MODULATION_PROFILE,
  type AdapterPayload,
  type DatasetPayload,
  type DatasetRow,
  type TranscriptEntry,
  type VoiceModulationProfile,
} from './utils/garhwali';
import { StudioView } from './components/StudioView';
import { LiveTranslateView } from './components/LiveTranslateView';
import { DatasetView } from './components/DatasetView';
import { ModulationView } from './components/ModulationView';

type TabId = 'studio' | 'translate' | 'dataset' | 'modulation';

const STORAGE_KEYS = {
  profile: 'gadhvani_profile_v1',
  customRows: 'gadhvani_custom_phrases_v1',
  transcript: 'gadhvani_transcript_v1',
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('studio');
  const [composerText, setComposerText] = useState('How are you doing today?');
  const [profile, setProfile] = useState<VoiceModulationProfile>(() =>
    readStorage<VoiceModulationProfile>(STORAGE_KEYS.profile, DEFAULT_MODULATION_PROFILE),
  );
  const [customRows, setCustomRows] = useState<DatasetRow[]>(() =>
    readStorage<DatasetRow[]>(STORAGE_KEYS.customRows, []),
  );
  const [transcript, setTranscript] = useState<TranscriptEntry[]>(() =>
    readStorage<TranscriptEntry[]>(STORAGE_KEYS.transcript, []),
  );

  const [dataset, setDataset] = useState<DatasetPayload | null>(null);
  const [datasetLoading, setDatasetLoading] = useState(true);
  const [datasetError, setDatasetError] = useState<string | null>(null);

  const [adapter, setAdapter] = useState<AdapterPayload | null>(null);
  const [adapterLoading, setAdapterLoading] = useState(true);
  const [adapterError, setAdapterError] = useState<string | null>(null);

  const [liveVoiceActive, setLiveVoiceActive] = useState(false);
  const liveVoiceTriggerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.profile, JSON.stringify(profile));
    } catch {
      // ignore quota errors
    }
  }, [profile]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.customRows, JSON.stringify(customRows));
    } catch {
      // ignore quota errors
    }
  }, [customRows]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.transcript,
        JSON.stringify(transcript.slice(0, 40)),
      );
    } catch {
      // ignore quota errors
    }
  }, [transcript]);

  const loadDataset = useCallback(async (force = false) => {
    setDatasetLoading(true);
    setDatasetError(null);
    try {
      const res = await fetch(`/api/dataset${force ? '?refresh=1' : ''}`);
      const data = (await res.json()) as DatasetPayload & { error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setDataset(data);
    } catch (err) {
      setDatasetError(
        err instanceof Error ? `Dataset fetch error: ${err.message}` : 'Unable to load dataset.',
      );
    } finally {
      setDatasetLoading(false);
    }
  }, []);

  const loadAdapter = useCallback(async (force = false) => {
    setAdapterLoading(true);
    setAdapterError(null);
    try {
      const res = await fetch(`/api/adapter${force ? '?refresh=1' : ''}`);
      const data = (await res.json()) as AdapterPayload & { error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setAdapter(data);
    } catch (err) {
      setAdapterError(
        err instanceof Error
          ? `Adapter config fetch error: ${err.message}`
          : 'Unable to load adapter config.',
      );
    } finally {
      setAdapterLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDataset(false);
    void loadAdapter(false);
  }, [loadDataset, loadAdapter]);

  const allDatasetRows = useMemo<DatasetRow[]>(
    () => [...customRows, ...(dataset?.rows ?? [])],
    [customRows, dataset],
  );

  const handleAddCustomRow = useCallback((english: string, garhwali: string) => {
    setCustomRows((prev) => [
      {
        id: `custom-${Date.now()}`,
        english,
        garhwali,
        source: 'custom',
      },
      ...prev,
    ]);
  }, []);

  const handleDeleteCustomRow = useCallback((id: string) => {
    setCustomRows((prev) => prev.filter((row) => row.id !== id));
  }, []);

  const handleAppendTranscript = useCallback((entry: TranscriptEntry) => {
    setTranscript((prev) => [entry, ...prev].slice(0, 40));
  }, []);

  const handleUseInStudio = useCallback((english: string) => {
    setComposerText(english);
    setActiveTab('studio');
    window.scrollTo({ top: 0 });
  }, []);

  const handleSelectTab = (tab: TabId) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0 });
  };

  const handleHeaderAction = () => {
    if (activeTab !== 'studio') {
      setActiveTab('studio');
      setTimeout(() => liveVoiceTriggerRef.current?.(), 80);
    } else {
      liveVoiceTriggerRef.current?.();
    }
  };

  const navItems: ReadonlyArray<{ id: TabId; label: string }> = [
    { id: 'studio', label: 'Studio' },
    { id: 'translate', label: 'Live Translate' },
    { id: 'dataset', label: 'Dataset' },
    { id: 'modulation', label: 'Modulation' },
  ];

  return (
    <div className="min-h-screen bg-[#F6F8F7] text-[#121C1A] flex flex-col">
      {/* Three-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[#DDE3E1] bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:gap-8 sm:px-6">
          {/* Zone 1: Single-element Brand Wordmark */}
          <a
            href="#studio"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('studio');
            }}
            className="font-display text-xl font-bold tracking-tight text-[#121C1A] whitespace-nowrap shrink-0"
          >
            GadhVani
          </a>

          {/* Zone 2: 4 clean single-line navigation links */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-7">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative py-5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active ? 'text-[#0F5C4D]' : 'text-[#52605C] hover:text-[#121C1A]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-[2px] bg-[#0F5C4D]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary action button */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handleHeaderAction}
              className={`min-h-[38px] whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-xs font-medium text-white transition-colors ${
                liveVoiceActive
                  ? 'bg-[#B45309] hover:bg-[#92400E]'
                  : 'bg-[#0F5C4D] hover:bg-[#0B493D]'
              }`}
            >
              {liveVoiceActive ? 'End Live Voice' : 'Live Voice'}
            </button>
          </div>
        </div>

        {/* Mobile single-line scrollable nav bar */}
        <nav
          aria-label="Mobile navigation"
          className="flex md:hidden items-center gap-5 overflow-x-auto border-t border-[#EEF2F0] px-4"
        >
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative py-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active ? 'text-[#0F5C4D]' : 'text-[#52605C]'
                }`}
              >
                {item.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-[#0F5C4D]"
                  />
                )}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {activeTab === 'studio' && (
          <StudioView
            datasetRows={allDatasetRows}
            datasetTotal={dataset?.totalRows ?? 0}
            profile={profile}
            onProfileChange={setProfile}
            composerText={composerText}
            onComposerTextChange={setComposerText}
            transcript={transcript}
            onAppendTranscript={handleAppendTranscript}
            onClearTranscript={() => setTranscript([])}
            onLiveVoiceActiveChange={setLiveVoiceActive}
            liveVoiceTriggerRef={liveVoiceTriggerRef}
          />
        )}

        {activeTab === 'translate' && (
          <LiveTranslateView
            profile={profile}
            customRows={customRows}
            onAppendTranscript={handleAppendTranscript}
          />
        )}

        {activeTab === 'dataset' && (
          <DatasetView
            datasetRows={allDatasetRows}
            datasetTotal={dataset?.totalRows ?? 0}
            sourceUrl={dataset?.sourceUrl || 'https://huggingface.co/datasets/hikinegi/Garhwali-Dataset'}
            loading={datasetLoading}
            error={datasetError}
            isLive={dataset?.live ?? false}
            profile={profile}
            onRefresh={() => void loadDataset(true)}
            onAddCustomRow={handleAddCustomRow}
            onDeleteCustomRow={handleDeleteCustomRow}
            onUseInStudio={handleUseInStudio}
          />
        )}

        {activeTab === 'modulation' && (
          <ModulationView
            adapter={adapter}
            loading={adapterLoading}
            error={adapterError}
            profile={profile}
            onProfileChange={setProfile}
            onRefresh={() => void loadAdapter(true)}
          />
        )}
      </main>

      <footer className="border-t border-[#DDE3E1] bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-[#52605C] sm:px-6">
          <span>GadhVani · Conversational Garhwali Speech & Translation</span>
          <span>
            Sources:{' '}
            <a
              href="https://huggingface.co/datasets/hikinegi/Garhwali-Dataset"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#0F5C4D] hover:underline"
            >
              hikinegi/Garhwali-Dataset
            </a>
            {' · '}
            <a
              href="https://github.com/gaurav-singh-xyz/garhwali-llm/blob/main/adapter_config.json"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#0F5C4D] hover:underline"
            >
              garhwali-llm adapter_config.json
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}
