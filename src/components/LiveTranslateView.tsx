import { useEffect, useRef, useState } from 'react';
import { Copy, Loader2, Mic, MicOff, Trash2 } from 'lucide-react';
import {
  DIALECT_REGISTERS,
  GARHWALI_TARGET,
  joinPcm16Base64,
  LIVE_TRANSLATE_TARGETS,
  PRESET_VOICES,
  type DatasetRow,
  type SpeechToSpeechResult,
  type TranscriptEntry,
  type VoiceModulationProfile,
} from '../utils/garhwali';
import { buildWsUrl, createWavAudioUrl, MicPcmStreamer, PcmStreamPlayer } from '../utils/audioPlayer';
import { WaveformCanvas } from './WaveformCanvas';

interface LiveTranslateViewProps {
  profile: VoiceModulationProfile;
  customRows: DatasetRow[];
  onAppendTranscript: (entry: TranscriptEntry) => void;
}

interface TranslateLine {
  id: string;
  text: string;
  timestamp: number;
}

export function LiveTranslateView({ profile, customRows, onAppendTranscript }: LiveTranslateViewProps) {
  const [targetCode, setTargetCode] = useState<string>(GARHWALI_TARGET.code);
  const [mirrorVoice, setMirrorVoice] = useState(true);
  const [voiceName, setVoiceName] = useState(profile.voiceName);
  const [echoTarget, setEchoTarget] = useState(false);

  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'translating' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [inputLines, setInputLines] = useState<TranslateLine[]>([]);
  const [outputLines, setOutputLines] = useState<TranslateLine[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [micAnalyser, setMicAnalyser] = useState<AnalyserNode | null>(null);
  const [outAnalyser, setOutAnalyser] = useState<AnalyserNode | null>(null);
  const [outputActive, setOutputActive] = useState(false);

  const isGarhwali = targetCode === GARHWALI_TARGET.code;
  const busy = status === 'live' || status === 'connecting' || status === 'translating';

  const wsRef = useRef<WebSocket | null>(null);
  const micRef = useRef<MicPcmStreamer | null>(null);
  const playerRef = useRef<PcmStreamPlayer | null>(null);
  const recordingRef = useRef<string[]>([]);
  const requestRef = useRef<AbortController | null>(null);
  const clipRef = useRef<HTMLAudioElement | null>(null);
  const pendingInputRef = useRef('');
  const pendingOutputRef = useRef('');

  useEffect(() => {
    playerRef.current = new PcmStreamPlayer(24000, (playing) => {
      setOutputActive(playing);
      if (playing && playerRef.current) {
        setOutAnalyser(playerRef.current.getAnalyser());
      }
    });
    return () => {
      requestRef.current?.abort();
      clipRef.current?.pause();
      wsRef.current?.close();
      micRef.current?.stop();
      playerRef.current?.dispose();
    };
  }, []);

  const stopSession = () => {
    micRef.current?.stop();
    micRef.current = null;
    setMicAnalyser(null);
    wsRef.current?.close();
    wsRef.current = null;
    playerRef.current?.stop();
    setOutputActive(false);

    if (pendingInputRef.current.trim()) {
      const text = pendingInputRef.current.trim();
      setInputLines((prev) => [{ id: `in-${Date.now()}`, text, timestamp: Date.now() }, ...prev]);
      pendingInputRef.current = '';
    }
    if (pendingOutputRef.current.trim()) {
      const text = pendingOutputRef.current.trim();
      setOutputLines((prev) => [{ id: `out-${Date.now()}`, text, timestamp: Date.now() }, ...prev]);
      pendingOutputRef.current = '';
    }
    setStatus('idle');
  };

  // Garhwali has no live interpreter model: record one utterance, then translate and speak it.
  const startRecording = async () => {
    setErrorMsg(null);
    setStatus('connecting');
    clipRef.current?.pause();
    recordingRef.current = [];
    const mic = new MicPcmStreamer();
    micRef.current = mic;
    try {
      await mic.start((base64Pcm16) => {
        recordingRef.current.push(base64Pcm16);
        // Chunks are 4096 samples at 16 kHz, so this is about a minute.
        if (recordingRef.current.length >= 235) void finishRecording();
      });
      if (micRef.current !== mic) {
        mic.stop();
        return;
      }
      setMicAnalyser(mic.getAnalyser());
      setStatus('live');
    } catch (err) {
      mic.stop();
      micRef.current = null;
      setErrorMsg(
        err instanceof Error
          ? `Microphone access failed: ${err.message}`
          : 'Microphone permission was denied or no microphone is available.',
      );
      setStatus('error');
    }
  };

  const finishRecording = async () => {
    micRef.current?.stop();
    micRef.current = null;
    setMicAnalyser(null);
    const chunks = recordingRef.current;
    recordingRef.current = [];
    if (chunks.length === 0) {
      setStatus('idle');
      return;
    }

    setStatus('translating');
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const res = await fetch('/api/speech-to-speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audio: joinPcm16Base64(chunks),
          mimeType: 'audio/pcm;rate=16000',
          profile,
          customRows,
        }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as SpeechToSpeechResult & { error?: string };
      if (!res.ok) throw new Error(data.error || `Translation failed (HTTP ${res.status}).`);

      const timestamp = Date.now();
      setInputLines((prev) => [{ id: `in-${timestamp}`, text: data.sourceText, timestamp }, ...prev]);
      setOutputLines((prev) => [
        { id: `out-${timestamp}`, text: data.garhwaliDevanagari, timestamp },
        ...prev,
      ]);
      onAppendTranscript({
        id: `lt-${timestamp}`,
        timestamp,
        mode: 'live-translate',
        role: 'translation',
        sourceText: data.sourceText,
        targetText: data.garhwaliDevanagari,
        romanText: data.garhwaliRoman,
        voiceName: data.voice,
      });
      setStatus('idle');

      const url = createWavAudioUrl(data.audioBase64, data.mimeType);
      const clip = new Audio(url);
      clipRef.current = clip;
      clip.onended = () => URL.revokeObjectURL(url);
      await clip.play().catch(() => {
        setErrorMsg('The translation is ready, but the browser blocked audio playback.');
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setErrorMsg(err instanceof Error ? err.message : 'Translation request failed.');
      setStatus('error');
    }
  };

  const handleToggle = () => {
    if (isGarhwali) {
      if (status === 'live') void finishRecording();
      else if (status === 'idle' || status === 'error') void startRecording();
    } else if (status === 'live' || status === 'connecting') {
      stopSession();
    } else {
      void startSession();
    }
  };

  const startSession = async () => {
    setErrorMsg(null);
    setStatus('connecting');

    const wsUrl = buildWsUrl('/ws/live-translate', {
      target: targetCode,
      mirror: mirrorVoice ? 'true' : 'false',
      voice: voiceName,
      echo: echoTarget ? 'true' : 'false',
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
          setStatus('live');
        } else if (msg.type === 'inputTranscript' && msg.text) {
          pendingInputRef.current = `${pendingInputRef.current} ${msg.text}`.trim();
          const current = pendingInputRef.current;
          setInputLines((prev) => {
            if (prev[0]?.id === 'live-input-draft') {
              return [{ id: 'live-input-draft', text: current, timestamp: Date.now() }, ...prev.slice(1)];
            }
            return [{ id: 'live-input-draft', text: current, timestamp: Date.now() }, ...prev];
          });
        } else if (msg.type === 'outputTranscript' && msg.text) {
          pendingOutputRef.current = `${pendingOutputRef.current} ${msg.text}`.trim();
          const current = pendingOutputRef.current;
          setOutputLines((prev) => {
            if (prev[0]?.id === 'live-output-draft') {
              return [{ id: 'live-output-draft', text: current, timestamp: Date.now() }, ...prev.slice(1)];
            }
            return [{ id: 'live-output-draft', text: current, timestamp: Date.now() }, ...prev];
          });
        } else if (msg.type === 'audio' && msg.audio) {
          playerRef.current?.enqueuePcm16Base64(msg.audio, 1);
        } else if (msg.type === 'interrupted') {
          playerRef.current?.stop();
        } else if (msg.type === 'turnComplete') {
          const src = pendingInputRef.current.trim();
          const tgt = pendingOutputRef.current.trim();
          if (src) {
            setInputLines((prev) => [
              { id: `in-${Date.now()}`, text: src, timestamp: Date.now() },
              ...prev.filter((l) => l.id !== 'live-input-draft'),
            ]);
          }
          if (tgt) {
            setOutputLines((prev) => [
              { id: `out-${Date.now()}`, text: tgt, timestamp: Date.now() },
              ...prev.filter((l) => l.id !== 'live-output-draft'),
            ]);
          }
          if (src || tgt) {
            onAppendTranscript({
              id: `lt-${Date.now()}`,
              timestamp: Date.now(),
              mode: 'live-translate',
              role: 'translation',
              sourceText: src || 'Spoken input',
              targetText: tgt || 'Audio output',
            });
          }
          pendingInputRef.current = '';
          pendingOutputRef.current = '';
        } else if (msg.type === 'error') {
          setErrorMsg(msg.message || 'Live translation session error.');
          setStatus('error');
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onerror = () => {
      setErrorMsg('Unable to reach the live translation WebSocket bridge.');
      setStatus('error');
    };

    ws.onclose = () => {
      micRef.current?.stop();
      micRef.current = null;
      setMicAnalyser(null);
      setStatus((prev) => (prev === 'error' ? 'error' : 'idle'));
    };

    ws.onopen = async () => {
      try {
        const mic = new MicPcmStreamer();
        await mic.start((base64Pcm16) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ audio: base64Pcm16 }));
          }
        });
        micRef.current = mic;
        setMicAnalyser(mic.getAnalyser());
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? `Microphone access failed: ${err.message}`
            : 'Microphone permission was denied or no microphone is available.',
        );
        ws.close();
        setStatus('error');
      }
    };
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  const selectedTarget =
    LIVE_TRANSLATE_TARGETS.find((t) => t.code === targetCode) || GARHWALI_TARGET;
  const registerLabel = DIALECT_REGISTERS.find((r) => r.id === profile.register)?.label;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DDE3E1] pb-5">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight text-[#121C1A] sm:text-3xl">
            Live Speech-to-Speech Translation
          </h1>
          <p className="mt-1 text-sm text-[#52605C]">
            {isGarhwali
              ? 'Speak in English or Hindi and hear it back in Garhwali, in your chosen voice profile.'
              : 'Real-time 16 kHz mic streaming and 24 kHz translated voice playback via the dedicated interpreter pipeline.'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleToggle}
          disabled={status === 'translating' || (isGarhwali && status === 'connecting')}
          className={`inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-lg px-5 py-2.5 text-sm font-medium text-white transition-colors disabled:opacity-70 ${
            status === 'live' || status === 'connecting'
              ? 'bg-[#B45309] hover:bg-[#92400E]'
              : 'bg-[#0F5C4D] hover:bg-[#0B493D]'
          }`}
        >
          {status === 'connecting' || status === 'translating' ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : status === 'live' ? (
            <MicOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Mic className="h-4 w-4" aria-hidden="true" />
          )}
          <span>
            {status === 'live'
              ? isGarhwali
                ? 'Stop & Translate'
                : 'Stop Live Translation'
              : status === 'connecting'
                ? 'Connecting...'
                : status === 'translating'
                  ? 'Translating...'
                  : isGarhwali
                    ? 'Record Speech'
                    : 'Start Live Translation'}
          </span>
        </button>
      </div>

      {/* Controls Strip */}
      <section className="rounded-xl border border-[#DDE3E1] bg-white p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label htmlFor="lt-target" className="block text-xs font-medium text-[#52605C]">
              Target language
            </label>
            <select
              id="lt-target"
              value={targetCode}
              disabled={busy}
              onChange={(e) => setTargetCode(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#DDE3E1] bg-white px-3 py-2 text-sm text-[#121C1A] focus:border-[#0F5C4D] focus:outline-none disabled:bg-[#F6F8F7] disabled:text-[#52605C]"
            >
              {[GARHWALI_TARGET, ...LIVE_TRANSLATE_TARGETS].map((target) => (
                <option key={target.code} value={target.code}>
                  {target.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="lt-voice" className="block text-xs font-medium text-[#52605C]">
              Output voice
            </label>
            <select
              id="lt-voice"
              value={isGarhwali ? profile.voiceName : voiceName}
              disabled={isGarhwali || mirrorVoice || busy}
              onChange={(e) => setVoiceName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#DDE3E1] bg-white px-3 py-2 text-sm text-[#121C1A] focus:border-[#0F5C4D] focus:outline-none disabled:bg-[#F6F8F7] disabled:text-[#52605C]"
            >
              {PRESET_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col justify-end gap-2 text-sm text-[#121C1A]">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={!isGarhwali && mirrorVoice}
                disabled={isGarhwali || busy}
                onChange={(e) => setMirrorVoice(e.target.checked)}
                className="h-4 w-4 accent-[#0F5C4D]"
              />
              <span>Mirror speaker voice automatically</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={!isGarhwali && echoTarget}
                disabled={isGarhwali || busy}
                onChange={(e) => setEchoTarget(e.target.checked)}
                className="h-4 w-4 accent-[#0F5C4D]"
              />
              <span>Echo input already in target language</span>
            </label>
          </div>
        </div>

        <p className="mt-4 border-t border-[#EEF2F0] pt-3 text-xs text-[#52605C]">
          <span className="font-medium text-[#121C1A]">
            {isGarhwali ? 'Voice profile: ' : 'Glossary hint: '}
          </span>
          {isGarhwali
            ? `${profile.voiceName}, ${registerLabel} register. Change it in the Studio or Modulation tab.`
            : 'glossaryHint' in selectedTarget && selectedTarget.glossaryHint}
        </p>

        {errorMsg && (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-[#B45309]/30 bg-[#FFFBEB] px-3.5 py-2.5 text-sm text-[#92400E]"
          >
            {errorMsg}
          </p>
        )}
      </section>

      {/* Dual Real-Time Transcripts & Waveforms */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="flex min-h-[340px] flex-col rounded-xl border border-[#DDE3E1] bg-white p-6">
          <div className="flex items-center justify-between border-b border-[#EEF2F0] pb-3">
            <div>
              <h2 className="text-base font-semibold text-[#121C1A]">Source Speech</h2>
              <p className="text-xs text-[#52605C]">Auto-detected · 16 kHz PCM microphone stream</p>
            </div>
            <span className="text-xs font-medium text-[#52605C]">
              {status === 'live' ? 'Listening' : 'Idle'}
            </span>
          </div>
          <div className="mt-3 rounded-lg bg-[#F6F8F7] px-3 py-2">
            <WaveformCanvas
              analyser={micAnalyser}
              active={status === 'live'}
              label="Source microphone waveform"
              accentColor="#B45309"
              height={48}
            />
          </div>
          <div className="mt-4 flex-1 space-y-3 overflow-y-auto">
            {inputLines.length === 0 ? (
              <p className="py-10 text-center text-sm text-[#6B7A75]">
                {isGarhwali
                  ? 'Record a sentence in English or Hindi to see its transcript here.'
                  : 'Start live translation and speak into your microphone to see source transcripts here.'}
              </p>
            ) : (
              inputLines.map((line) => (
                <div key={line.id} className="border-b border-[#EEF2F0] pb-3 last:border-b-0">
                  <p className="text-[15px] leading-relaxed text-[#121C1A]">{line.text}</p>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="flex min-h-[340px] flex-col rounded-xl border border-[#DDE3E1] bg-white p-6">
          <div className="flex items-center justify-between border-b border-[#EEF2F0] pb-3">
            <div>
              <h2 className="text-base font-semibold text-[#121C1A]">
                Translated Output ({selectedTarget.shortLabel})
              </h2>
              <p className="text-xs text-[#52605C]">
                {isGarhwali
                  ? `Voice: ${profile.voiceName}`
                  : mirrorVoice
                    ? 'Voice-mirrored'
                    : `Voice: ${voiceName}`} · 24 kHz PCM playback
              </p>
            </div>
            {(inputLines.length > 0 || outputLines.length > 0) && (
              <button
                type="button"
                onClick={() => {
                  setInputLines([]);
                  setOutputLines([]);
                }}
                className="inline-flex items-center gap-1 text-xs text-[#52605C] hover:text-[#121C1A]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
          </div>
          <div className="mt-3 rounded-lg bg-[#F6F8F7] px-3 py-2">
            <WaveformCanvas
              analyser={outAnalyser}
              active={outputActive}
              label="Translated speech output waveform"
              accentColor="#0F5C4D"
              height={48}
            />
          </div>
          <div className="mt-4 flex-1 space-y-3 overflow-y-auto">
            {outputLines.length === 0 ? (
              <p className="py-10 text-center text-sm text-[#6B7A75]">
                {isGarhwali
                  ? 'The Garhwali translation will appear here and play aloud.'
                  : 'Real-time translated audio and captions will stream into this pane.'}
              </p>
            ) : (
              outputLines.map((line) => (
                <div
                  key={line.id}
                  className="flex items-start justify-between gap-3 border-b border-[#EEF2F0] pb-3 last:border-b-0"
                >
                  <p className="text-[15px] leading-relaxed text-[#0F5C4D]">{line.text}</p>
                  <button
                    type="button"
                    aria-label={`Copy translation ${line.text.slice(0, 20)}`}
                    onClick={() => void handleCopy(line.id, line.text)}
                    className="shrink-0 rounded p-1.5 text-[#52605C] hover:bg-[#F6F8F7] hover:text-[#121C1A]"
                  >
                    {copiedId === line.id ? (
                      <span className="text-xs font-medium text-[#0F5C4D]">Copied</span>
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
