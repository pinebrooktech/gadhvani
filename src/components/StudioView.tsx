import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Loader2,
  Mic,
  MicOff,
  Play,
  Send,
  Square,
  Trash2,
  Users,
  Volume2,
} from 'lucide-react';
import {
  buildSpeechStyleDirective,
  DIALECT_REGISTERS,
  PRESET_VOICES,
  type DatasetRow,
  type TranscriptEntry,
  type TranslationResult,
  type VoiceModulationProfile,
} from '../utils/garhwali';
import { buildWsUrl, createWavAudioUrl, MicPcmStreamer, PcmStreamPlayer } from '../utils/audioPlayer';
import { WaveformCanvas } from './WaveformCanvas';

interface StudioViewProps {
  datasetRows: DatasetRow[];
  datasetTotal: number;
  profile: VoiceModulationProfile;
  onProfileChange: (next: VoiceModulationProfile) => void;
  composerText: string;
  onComposerTextChange: (value: string) => void;
  transcript: TranscriptEntry[];
  onAppendTranscript: (entry: TranscriptEntry) => void;
  onClearTranscript: () => void;
  onLiveVoiceActiveChange?: (active: boolean) => void;
  liveVoiceTriggerRef?: React.MutableRefObject<(() => void) | null>;
}

const DEFAULT_DIALOGUE = [
  { speaker: 'A', text: 'नमस्कार भैजी, तू कन छै?' },
  { speaker: 'B', text: 'मी बिल्कुल ठीक छौं! आजकल कख रैंदि?' },
  { speaker: 'A', text: 'मी पौड़ी बटि छौं, घर मा सब भल्ला छन।' },
];

export function StudioView({
  datasetRows,
  datasetTotal,
  profile,
  onProfileChange,
  composerText,
  onComposerTextChange,
  transcript,
  onAppendTranscript,
  onClearTranscript,
  onLiveVoiceActiveChange,
  liveVoiceTriggerRef,
}: StudioViewProps) {
  const [translation, setTranslation] = useState<TranslationResult | null>(null);
  const [translating, setTranslating] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [downloadingWav, setDownloadingWav] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Live conversational partner state (gemini-4-live)
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveTextInput, setLiveTextInput] = useState('');
  const [liveUserDraft, setLiveUserDraft] = useState('');
  const [liveBotDraft, setLiveBotDraft] = useState('');

  // Dual-speaker dialogue state (gemini-3.8-flash-tts)
  const [showDialogue, setShowDialogue] = useState(false);
  const [dialogueLines, setDialogueLines] = useState(DEFAULT_DIALOGUE);
  const [dialogueVoiceB, setDialogueVoiceB] = useState('Puck');
  const [dialogueLoading, setDialogueLoading] = useState(false);

  const ttsPlayerRef = useRef<PcmStreamPlayer | null>(null);
  const livePlayerRef = useRef<PcmStreamPlayer | null>(null);
  const micStreamerRef = useRef<MicPcmStreamer | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const abortStreamRef = useRef<AbortController | null>(null);
  const wavAudioRef = useRef<HTMLAudioElement | null>(null);
  const userDraftRef = useRef('');
  const botDraftRef = useRef('');
  const [activeOutputAnalyser, setActiveOutputAnalyser] = useState<AnalyserNode | null>(null);
  const [activeMicAnalyser, setActiveMicAnalyser] = useState<AnalyserNode | null>(null);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);

  useEffect(() => {
    ttsPlayerRef.current = new PcmStreamPlayer(24000, (playing) => {
      setIsAudioPlaying(playing);
      if (playing && ttsPlayerRef.current) {
        setActiveOutputAnalyser(ttsPlayerRef.current.getAnalyser());
      }
    });
    livePlayerRef.current = new PcmStreamPlayer(24000, (playing) => {
      setIsAudioPlaying(playing);
      if (playing && livePlayerRef.current) {
        setActiveOutputAnalyser(livePlayerRef.current.getAnalyser());
      }
    });
    return () => {
      abortStreamRef.current?.abort();
      wsRef.current?.close();
      micStreamerRef.current?.stop();
      ttsPlayerRef.current?.dispose();
      livePlayerRef.current?.dispose();
      if (wavAudioRef.current) {
        wavAudioRef.current.pause();
        wavAudioRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    onLiveVoiceActiveChange?.(liveStatus === 'connected' || liveStatus === 'connecting');
  }, [liveStatus, onLiveVoiceActiveChange]);

  const stopSpeechPlayback = () => {
    abortStreamRef.current?.abort();
    abortStreamRef.current = null;
    ttsPlayerRef.current?.stop();
    if (wavAudioRef.current) {
      wavAudioRef.current.pause();
      wavAudioRef.current = null;
    }
    setSpeaking(false);
    setIsAudioPlaying(false);
  };

  const streamSpeech = async (textToSpeak: string, sourceLabel?: string) => {
    const clean = textToSpeak.trim();
    if (!clean) {
      setErrorMsg('Enter or translate a Garhwali phrase before speaking.');
      return;
    }
    setErrorMsg(null);
    stopSpeechPlayback();
    setSpeaking(true);

    const controller = new AbortController();
    abortStreamRef.current = controller;

    try {
      const response = await fetch('/api/tts/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: clean,
          profile,
        }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const errBody = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Speech request failed (HTTP ${response.status}).`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let currentEvent = 'message';
      let chunkCount = 0;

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
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            const payload = JSON.parse(line.slice(5).trim()) as {
              pcm?: string;
              error?: string;
            };
            if (currentEvent === 'error' && payload.error) {
              throw new Error(payload.error);
            }
            if (currentEvent === 'audio' && payload.pcm) {
              chunkCount++;
              ttsPlayerRef.current?.enqueuePcm16Base64(payload.pcm, profile.cadence);
            }
          }
        }
      }

      if (chunkCount > 0) {
        onAppendTranscript({
          id: `tts-${Date.now()}`,
          timestamp: Date.now(),
          mode: 'tts',
          role: 'assistant',
          sourceText: sourceLabel || clean,
          targetText: clean,
          voiceName: profile.voiceName,
        });
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to stream Garhwali speech.');
      }
    } finally {
      setSpeaking(false);
    }
  };

  const handleTranslate = async (speakAfter: boolean) => {
    const clean = composerText.trim();
    if (!clean) {
      setErrorMsg('Enter an English phrase to translate into Garhwali.');
      return;
    }
    setErrorMsg(null);
    setTranslating(true);

    try {
      const customRows = datasetRows.filter((row) => row.source === 'custom');
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: clean,
          profile,
          customRows,
        }),
      });
      const data = (await res.json()) as TranslationResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Translation failed (HTTP ${res.status}).`);
      }
      setTranslation(data);
      if (speakAfter && data.garhwaliDevanagari) {
        await streamSpeech(data.garhwaliDevanagari, clean);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Translation request failed.');
    } finally {
      setTranslating(false);
    }
  };

  const handleDownloadWav = async () => {
    const textToSpeak = (translation?.garhwaliDevanagari || composerText).trim();
    if (!textToSpeak) {
      setErrorMsg('Enter or translate a phrase before downloading audio.');
      return;
    }
    setErrorMsg(null);
    setDownloadingWav(true);
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: textToSpeak, profile }),
      });
      const data = (await res.json()) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Could not generate WAV audio.');
      }
      const url = createWavAudioUrl(data.audioBase64, data.mimeType || 'audio/wav');
      const link = document.createElement('a');
      link.href = url;
      link.download = `gadhvani-${profile.register}-${Date.now()}.wav`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'WAV export failed.');
    } finally {
      setDownloadingWav(false);
    }
  };

  const handleSynthesizeDialogue = async () => {
    setErrorMsg(null);
    setDialogueLoading(true);
    stopSpeechPlayback();
    try {
      const res = await fetch('/api/tts/dialogue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: dialogueLines,
          profile,
          voiceA: profile.voiceName,
          voiceB: dialogueVoiceB,
        }),
      });
      const data = (await res.json()) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Could not synthesize dialogue.');
      }
      const url = createWavAudioUrl(data.audioBase64, data.mimeType || 'audio/wav');
      const audio = new Audio(url);
      wavAudioRef.current = audio;
      setIsAudioPlaying(true);
      audio.onended = () => {
        setIsAudioPlaying(false);
        URL.revokeObjectURL(url);
      };
      await audio.play();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Dialogue synthesis failed.');
      setIsAudioPlaying(false);
    } finally {
      setDialogueLoading(false);
    }
  };

  const stopLiveConversation = () => {
    micStreamerRef.current?.stop();
    micStreamerRef.current = null;
    setActiveMicAnalyser(null);
    wsRef.current?.close();
    wsRef.current = null;
    livePlayerRef.current?.stop();
    if (userDraftRef.current.trim()) {
      onAppendTranscript({
        id: `live-u-${Date.now()}`,
        timestamp: Date.now(),
        mode: 'live-conversation',
        role: 'user',
        sourceText: userDraftRef.current.trim(),
      });
    }
    if (botDraftRef.current.trim()) {
      onAppendTranscript({
        id: `live-a-${Date.now() + 1}`,
        timestamp: Date.now(),
        mode: 'live-conversation',
        role: 'assistant',
        sourceText: botDraftRef.current.trim(),
        voiceName: profile.voiceName,
      });
    }
    userDraftRef.current = '';
    botDraftRef.current = '';
    setLiveUserDraft('');
    setLiveBotDraft('');
    setLiveStatus('idle');
  };

  const startLiveConversation = async () => {
    setLiveError(null);
    setLiveStatus('connecting');
    stopSpeechPlayback();

    const wsUrl = buildWsUrl('/ws/live-conversation', {
      voice: profile.voiceName,
      register: profile.register,
      rank: String(profile.adapterRank),
      alpha: String(profile.adapterAlpha),
      cadence: String(profile.cadence),
      warmth: String(profile.warmth),
      strictness: String(profile.dialectStrictness),
      retroflex: String(profile.retroflexEmphasis),
    });

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as {
          type: string;
          audio?: string;
          text?: string;
          message?: string;
        };
        if (msg.type === 'ready') {
          setLiveStatus('connected');
        } else if (msg.type === 'audio' && msg.audio) {
          livePlayerRef.current?.enqueuePcm16Base64(msg.audio, profile.cadence);
        } else if (msg.type === 'inputTranscript' && msg.text) {
          userDraftRef.current = `${userDraftRef.current} ${msg.text}`.trim();
          setLiveUserDraft(userDraftRef.current);
        } else if (msg.type === 'outputTranscript' && msg.text) {
          botDraftRef.current = `${botDraftRef.current} ${msg.text}`.trim();
          setLiveBotDraft(botDraftRef.current);
        } else if (msg.type === 'interrupted') {
          livePlayerRef.current?.stop();
        } else if (msg.type === 'turnComplete') {
          if (userDraftRef.current.trim()) {
            onAppendTranscript({
              id: `live-u-${Date.now()}`,
              timestamp: Date.now(),
              mode: 'live-conversation',
              role: 'user',
              sourceText: userDraftRef.current.trim(),
            });
            userDraftRef.current = '';
            setLiveUserDraft('');
          }
          if (botDraftRef.current.trim()) {
            onAppendTranscript({
              id: `live-a-${Date.now() + 1}`,
              timestamp: Date.now(),
              mode: 'live-conversation',
              role: 'assistant',
              sourceText: botDraftRef.current.trim(),
              voiceName: profile.voiceName,
            });
            botDraftRef.current = '';
            setLiveBotDraft('');
          }
        } else if (msg.type === 'error') {
          setLiveError(msg.message || 'Live voice session encountered an error.');
          setLiveStatus('error');
        }
      } catch {
        // Ignore malformed message
      }
    };

    ws.onerror = () => {
      setLiveError('Could not connect to the live voice WebSocket bridge.');
      setLiveStatus('error');
    };

    ws.onclose = () => {
      micStreamerRef.current?.stop();
      micStreamerRef.current = null;
      setActiveMicAnalyser(null);
      setLiveStatus((prev) => (prev === 'error' ? 'error' : 'idle'));
    };

    // Start microphone capture once WebSocket opens; allow text turns even if mic is denied
    ws.onopen = async () => {
      try {
        const mic = new MicPcmStreamer();
        await mic.start((base64Pcm16) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ audio: base64Pcm16 }));
          }
        });
        micStreamerRef.current = mic;
        setActiveMicAnalyser(mic.getAnalyser());
      } catch (err) {
        setLiveError(
          err instanceof Error
            ? `Microphone unavailable (${err.message}). You can still send typed messages below.`
            : 'Microphone unavailable. You can still send typed messages below.',
        );
      }
    };
  };

  const toggleLiveConversation = () => {
    if (liveStatus === 'connected' || liveStatus === 'connecting') {
      stopLiveConversation();
    } else {
      void startLiveConversation();
    }
  };

  if (liveVoiceTriggerRef) {
    liveVoiceTriggerRef.current = toggleLiveConversation;
  }

  const handleSendLiveText = () => {
    const clean = liveTextInput.trim();
    if (!clean || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ text: clean }));
    onAppendTranscript({
      id: `live-ut-${Date.now()}`,
      timestamp: Date.now(),
      mode: 'live-conversation',
      role: 'user',
      sourceText: clean,
    });
    setLiveTextInput('');
  };

  const starterPhrases = datasetRows.slice(0, 4);
  const styleDirective = buildSpeechStyleDirective(profile);

  return (
    <div className="space-y-8">
      {/* Compact Editorial Hero Strip */}
      <section className="relative overflow-hidden rounded-xl border border-[#DDE3E1] bg-[#121C1A]">
        <img
          src="/src/assets/images/garhwal_valley_mist_1798121975934.jpg"
          alt="Morning mist drifting over the Garhwal Himalaya pine ridges in Uttarakhand"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover object-center opacity-70"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0D1614]/90 via-[#0D1614]/55 to-[#0D1614]/30" />
        <div className="relative z-10 flex min-h-[176px] flex-col justify-end p-5 sm:min-h-[192px] sm:p-8">
          <p className="text-xs font-medium tracking-wide text-[#CFE0DB]">
            hikinegi/Garhwali-Dataset ·{' '}
            {datasetTotal > 0 ? `${datasetTotal} parallel pairs` : 'Loading corpus'} · LoRA r=
            {profile.adapterRank} α={profile.adapterAlpha}
          </p>
          <h1 className="mt-1.5 max-w-2xl text-2xl font-semibold tracking-tight text-white text-balance sm:text-3xl">
            Conversational Garhwali Speech Studio
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#DDE7E4]">
            Translate English into spoken Garhwali with regional accent modulation and real-time audio streaming.
          </p>
        </div>
      </section>

      {/* Main Balanced Two-Column Studio Workspace */}
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
        {/* Left Column: Translator & Streaming TTS Composer */}
        <section className="flex flex-col rounded-xl border border-[#DDE3E1] bg-white p-6 lg:col-span-7">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#EEF2F0] pb-4">
            <div>
              <h2 className="text-lg font-semibold text-[#121C1A]">Text-to-Speech Composer</h2>
              <p className="mt-0.5 text-xs text-[#52605C]">
                Grounded in dataset phrasing and your active voice modulation profile
              </p>
            </div>
            <span className="font-mono text-xs text-[#52605C] tabular-nums">
              24 kHz PCM stream
            </span>
          </div>

          <div className="mt-5 space-y-4">
            <div>
              <label htmlFor="studio-input" className="block text-sm font-medium text-[#121C1A]">
                Phrase or sentence
              </label>
              <textarea
                id="studio-input"
                rows={3}
                value={composerText}
                onChange={(e) => onComposerTextChange(e.target.value)}
                placeholder="Type an English sentence or a Garhwali phrase to translate and speak aloud..."
                className="mt-1.5 w-full resize-none rounded-lg border border-[#DDE3E1] bg-[#F6F8F7] px-3.5 py-2.5 text-[15px] leading-relaxed text-[#121C1A] placeholder:text-[#74827E] focus:border-[#0F5C4D] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F5C4D]/15"
              />
            </div>

            {/* Quick parallel examples from dataset */}
            {starterPhrases.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[#52605C]">
                <span className="font-medium text-[#121C1A]">Try from dataset:</span>
                {starterPhrases.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => {
                      onComposerTextChange(row.english);
                      setErrorMsg(null);
                    }}
                    className="whitespace-nowrap border-b border-transparent text-[#0F5C4D] transition-colors hover:border-[#0F5C4D]"
                  >
                    {row.english}
                  </button>
                ))}
              </div>
            )}

            {/* Inline Voice & Dialect selectors */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="studio-voice" className="block text-xs font-medium text-[#52605C]">
                  Voice persona
                </label>
                <select
                  id="studio-voice"
                  value={profile.voiceName}
                  onChange={(e) => onProfileChange({ ...profile, voiceName: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-[#DDE3E1] bg-white px-3 py-2 text-sm text-[#121C1A] focus:border-[#0F5C4D] focus:outline-none focus:ring-2 focus:ring-[#0F5C4D]/15"
                >
                  {PRESET_VOICES.map((voice) => (
                    <option key={voice.id} value={voice.id}>
                      {voice.label} — {voice.description.split(',')[0]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="studio-register" className="block text-xs font-medium text-[#52605C]">
                  Dialect register
                </label>
                <select
                  id="studio-register"
                  value={profile.register}
                  onChange={(e) =>
                    onProfileChange({
                      ...profile,
                      register: e.target.value as VoiceModulationProfile['register'],
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-[#DDE3E1] bg-white px-3 py-2 text-sm text-[#121C1A] focus:border-[#0F5C4D] focus:outline-none focus:ring-2 focus:ring-[#0F5C4D]/15"
                >
                  {DIALECT_REGISTERS.map((reg) => (
                    <option key={reg.id} value={reg.id}>
                      {reg.label} ({reg.region})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Action Bar */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleTranslate(true)}
                disabled={translating || speaking}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F5C4D] px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-[#0B493D] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {translating ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Translate & Speak</span>
              </button>

              <button
                type="button"
                onClick={() => void handleTranslate(false)}
                disabled={translating}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#DDE3E1] bg-white px-3.5 py-2 text-sm font-medium text-[#121C1A] transition-colors hover:bg-[#F6F8F7] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span>Translate</span>
              </button>

              {isAudioPlaying || speaking ? (
                <button
                  type="button"
                  onClick={stopSpeechPlayback}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#B45309]/40 bg-[#FEF3C7]/40 px-3.5 py-2 text-sm font-medium text-[#92400E] transition-colors hover:bg-[#FEF3C7]"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    void streamSpeech(translation?.garhwaliDevanagari || composerText, composerText)
                  }
                  disabled={speaking}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#DDE3E1] bg-white px-3.5 py-2 text-sm font-medium text-[#121C1A] transition-colors hover:bg-[#F6F8F7] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Speak</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleDownloadWav()}
                disabled={downloadingWav}
                aria-label="Download WAV audio"
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-medium text-[#52605C] transition-colors hover:bg-[#F6F8F7] hover:text-[#121C1A] disabled:opacity-50 sm:ml-auto"
              >
                {downloadingWav ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Export WAV</span>
              </button>
            </div>

            {errorMsg && (
              <p
                role="alert"
                className="rounded-lg border border-[#B45309]/30 bg-[#FFFBEB] px-3.5 py-2.5 text-sm text-[#92400E]"
              >
                {errorMsg}
              </p>
            )}
          </div>

          {/* Real-time Audio Output & Translation Breakdown */}
          <div className="mt-6 flex-1 space-y-4 border-t border-[#EEF2F0] pt-5">
            <div className="flex items-center justify-between text-xs text-[#52605C]">
              <span className="font-medium text-[#121C1A]">
                {speaking || isAudioPlaying ? 'Streaming Garhwali audio' : 'Audio output monitor'}
              </span>
              <span className="tabular-nums">
                Cadence {profile.cadence.toFixed(2)}× · Warmth {profile.warmth}%
              </span>
            </div>
            <div className="rounded-lg bg-[#F6F8F7] px-3 py-2">
              <WaveformCanvas
                analyser={activeOutputAnalyser}
                active={speaking || isAudioPlaying}
                label="Garhwali speech output waveform"
                accentColor="#0F5C4D"
                height={52}
              />
            </div>

            {translation ? (
              <div className="space-y-3 pt-1">
                <div>
                  <p className="text-xs font-medium text-[#52605C]">Garhwali (Devanagari)</p>
                  <p className="mt-1 text-2xl font-medium leading-snug text-[#121C1A]">
                    {translation.garhwaliDevanagari}
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-3 border-t border-[#EEF2F0] pt-3 sm:grid-cols-2">
                  <div>
                    <p className="text-xs font-medium text-[#52605C]">Romanized phrasing</p>
                    <p className="mt-1 font-mono text-sm text-[#121C1A]">
                      {translation.garhwaliRoman}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-[#52605C]">Phonetic & tone guide</p>
                    <p className="mt-1 text-sm text-[#52605C]">
                      {translation.phoneticGuide}
                    </p>
                  </div>
                </div>
                <p className="text-xs text-[#52605C]">
                  <span className="font-medium text-[#121C1A]">Tone note: </span>
                  {translation.toneNote}
                </p>
                {translation.matchedExamples.length > 0 && (
                  <p className="text-xs text-[#52605C]">
                    <span className="font-medium text-[#121C1A]">Matched dataset anchor: </span>
                    “{translation.matchedExamples[0].english}” → {translation.matchedExamples[0].garhwali}
                  </p>
                )}
              </div>
            ) : (
              <div className="pt-1 text-xs leading-relaxed text-[#52605C]">
                <p className="font-medium text-[#121C1A]">Active prosody directive</p>
                <p className="mt-1">{styleDirective}</p>
              </div>
            )}
          </div>

          {/* Expandable Dual-Speaker Garhwali Dialogue Mode */}
          <div className="mt-6 border-t border-[#EEF2F0] pt-4">
            <button
              type="button"
              onClick={() => setShowDialogue((prev) => !prev)}
              aria-expanded={showDialogue}
              className="inline-flex items-center gap-2 text-sm font-medium text-[#121C1A] hover:text-[#0F5C4D]"
            >
              <Users className="h-4 w-4 text-[#0F5C4D]" aria-hidden="true" />
              <span>{showDialogue ? 'Hide dual-speaker dialogue' : 'Dual-speaker dialogue generator'}</span>
            </button>

            {showDialogue && (
              <div className="mt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#52605C]">
                  <span>Speaker A uses {profile.voiceName}; choose Speaker B voice:</span>
                  <select
                    aria-label="Speaker B voice"
                    value={dialogueVoiceB}
                    onChange={(e) => setDialogueVoiceB(e.target.value)}
                    className="rounded border border-[#DDE3E1] bg-white px-2 py-1 text-xs text-[#121C1A]"
                  >
                    {PRESET_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
                {dialogueLines.map((line, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-xs font-medium text-[#52605C]">
                      Speaker {line.speaker}
                    </span>
                    <input
                      type="text"
                      aria-label={`Dialogue line ${index + 1}`}
                      value={line.text}
                      onChange={(e) => {
                        const updated = [...dialogueLines];
                        updated[index] = { ...line, text: e.target.value };
                        setDialogueLines(updated);
                      }}
                      className="flex-1 rounded-lg border border-[#DDE3E1] bg-[#F6F8F7] px-3 py-1.5 text-sm text-[#121C1A] focus:border-[#0F5C4D] focus:bg-white focus:outline-none"
                    />
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => void handleSynthesizeDialogue()}
                  disabled={dialogueLoading}
                  className="inline-flex min-h-[36px] items-center gap-2 rounded-lg bg-[#121C1A] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E2E2B] disabled:opacity-60"
                >
                  {dialogueLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Play Dialogue</span>
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Live Conversational Voice Partner & History */}
        <section className="flex flex-col rounded-xl border border-[#DDE3E1] bg-white p-6 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-[#EEF2F0] pb-4">
            <div>
              <h2 className="text-lg font-semibold text-[#121C1A]">Live Voice Partner</h2>
              <p className="mt-0.5 text-xs text-[#52605C]">
                Bidirectional Garhwali dialogue over WebSocket
              </p>
            </div>
            <span className="text-xs font-medium text-[#52605C]">
              {liveStatus === 'connected'
                ? 'Live'
                : liveStatus === 'connecting'
                  ? 'Connecting'
                  : liveStatus === 'error'
                    ? 'Attention'
                    : 'Ready'}
            </span>
          </div>

          <div className="mt-5 flex items-center gap-4">
            <img
              src="/src/assets/images/studio_condenser_mic_1798121976334.jpg"
              alt="Matte dark condenser microphone on honed basalt stone"
              referrerPolicy="no-referrer"
              className="h-20 w-24 shrink-0 rounded-lg object-cover"
            />
            <div className="min-w-0 flex-1 space-y-2.5">
              <p className="text-sm text-[#52605C]">
                Speak naturally in English, Hindi, or Garhwali. Replies stream back in {profile.voiceName} voice.
              </p>
              <button
                type="button"
                onClick={toggleLiveConversation}
                className={`inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                  liveStatus === 'connected' || liveStatus === 'connecting'
                    ? 'bg-[#B45309] text-white hover:bg-[#92400E]'
                    : 'bg-[#0F5C4D] text-white hover:bg-[#0B493D]'
                }`}
              >
                {liveStatus === 'connecting' ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : liveStatus === 'connected' ? (
                  <MicOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Mic className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  {liveStatus === 'connected'
                    ? 'End Conversation'
                    : liveStatus === 'connecting'
                      ? 'Connecting...'
                      : 'Start Conversation'}
                </span>
              </button>
            </div>
          </div>

          <div className="mt-4 rounded-lg bg-[#F6F8F7] px-3 py-2">
            <WaveformCanvas
              analyser={activeMicAnalyser}
              active={liveStatus === 'connected'}
              label="Live microphone input waveform"
              accentColor="#B45309"
              height={40}
            />
          </div>

          {liveError && (
            <p
              role="alert"
              className="mt-3 rounded-lg border border-[#B45309]/30 bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]"
            >
              {liveError}
            </p>
          )}

          {/* Optional text turn during live voice session */}
          {liveStatus === 'connected' && (
            <div className="mt-3 flex gap-2">
              <input
                type="text"
                aria-label="Send message to live voice partner"
                value={liveTextInput}
                onChange={(e) => setLiveTextInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSendLiveText();
                }}
                placeholder="Type a turn during the live session..."
                className="flex-1 rounded-lg border border-[#DDE3E1] bg-white px-3 py-2 text-sm text-[#121C1A] focus:border-[#0F5C4D] focus:outline-none"
              />
              <button
                type="button"
                aria-label="Send text turn"
                onClick={handleSendLiveText}
                className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-[#121C1A] px-3 text-white hover:bg-[#1E2E2B]"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Transcript Log */}
          <div className="mt-5 flex flex-1 flex-col border-t border-[#EEF2F0] pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-medium text-[#52605C]">
                Session transcript ({transcript.length})
              </h3>
              {transcript.length > 0 && (
                <button
                  type="button"
                  onClick={onClearTranscript}
                  className="inline-flex items-center gap-1 text-xs text-[#52605C] hover:text-[#121C1A]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            <div className="mt-3 max-h-[300px] flex-1 space-y-3 overflow-y-auto pr-1">
              {(liveUserDraft || liveBotDraft) && (
                <div className="space-y-1.5 border-b border-[#EEF2F0] pb-2.5 text-sm">
                  {liveUserDraft && (
                    <p className="text-[#52605C]">
                      <span className="font-medium text-[#121C1A]">You: </span>
                      {liveUserDraft}
                    </p>
                  )}
                  {liveBotDraft && (
                    <p className="text-[#0F5C4D]">
                      <span className="font-medium">GadhVani: </span>
                      {liveBotDraft}
                    </p>
                  )}
                </div>
              )}

              {transcript.length === 0 && !liveUserDraft && !liveBotDraft ? (
                <p className="py-8 text-center text-sm text-[#6B7A75]">
                  Translated phrases and live conversation turns will appear here.
                </p>
              ) : (
                transcript.slice(0, 20).map((entry) => (
                  <div
                    key={entry.id}
                    className="border-b border-[#EEF2F0] pb-3 text-sm last:border-b-0"
                  >
                    <div className="flex items-baseline justify-between gap-2 text-xs text-[#52605C]">
                      <span className="font-medium text-[#121C1A]">
                        {entry.role === 'user'
                          ? 'You'
                          : entry.mode === 'tts'
                            ? `TTS · ${entry.voiceName || profile.voiceName}`
                            : entry.mode === 'live-translate'
                              ? 'Live translation'
                              : `GadhVani · ${entry.voiceName || profile.voiceName}`}
                      </span>
                      <span className="font-mono tabular-nums">
                        {new Date(entry.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="mt-1 text-[#121C1A]">
                      {entry.targetText || entry.sourceText}
                    </p>
                    {entry.targetText && entry.targetText !== entry.sourceText && (
                      <p className="mt-0.5 text-xs text-[#52605C]">{entry.sourceText}</p>
                    )}
                    {entry.role === 'assistant' && (entry.targetText || entry.sourceText) && (
                      <button
                        type="button"
                        onClick={() => void streamSpeech(entry.targetText || entry.sourceText)}
                        className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-[#0F5C4D] hover:underline"
                      >
                        <Play className="h-3 w-3" aria-hidden="true" />
                        <span>Replay</span>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
