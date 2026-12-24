import {
  downsampleFloat32,
  float32ToPcm16Base64,
  pcm16Base64ToFloat32,
} from './garhwali';

/**
 * Gapless 24kHz PCM playback scheduler using Web Audio API.
 * Exposes an AnalyserNode for crisp real-time waveform rendering.
 */
export class PcmStreamPlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private sampleRate: number;
  private onActivityChange?: (playing: boolean) => void;

  constructor(sampleRate = 24000, onActivityChange?: (playing: boolean) => void) {
    this.sampleRate = sampleRate;
    this.onActivityChange = onActivityChange;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioContext({ sampleRate: this.sampleRate });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.78;
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  enqueuePcm16Base64(base64: string, playbackRate = 1): void {
    const ctx = this.ensureContext();
    const float32 = pcm16Base64ToFloat32(base64);
    if (float32.length === 0) return;

    const buffer = ctx.createBuffer(1, float32.length, this.sampleRate);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = Math.min(1.3, Math.max(0.7, playbackRate));
    if (this.analyser) {
      source.connect(this.analyser);
    } else {
      source.connect(ctx.destination);
    }

    const now = ctx.currentTime;
    if (this.nextStartTime < now + 0.02) {
      this.nextStartTime = now + 0.04;
    }

    const startTime = this.nextStartTime;
    source.start(startTime);
    const effectiveDuration = buffer.duration / source.playbackRate.value;
    this.nextStartTime = startTime + effectiveDuration;

    this.activeSources.add(source);
    if (this.activeSources.size === 1) {
      this.onActivityChange?.(true);
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0) {
        this.onActivityChange?.(false);
      }
    };
  }

  stop(): void {
    for (const source of this.activeSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
    this.onActivityChange?.(false);
  }

  dispose(): void {
    this.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
    this.analyser = null;
  }
}

/**
 * 16kHz mono microphone streamer encoding Float32 frames into PCM16 base64 chunks.
 */
export class MicPcmStreamer {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private analyser: AnalyserNode | null = null;

  getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  async start(onChunk: (base64Pcm16: string) => void): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is not supported in this browser.');
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    // Prefer 16kHz context; fall back gracefully with manual downsampling if browser overrides.
    try {
      this.ctx = new AudioContext({ sampleRate: 16000 });
    } catch {
      this.ctx = new AudioContext();
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.72;

    this.processor = this.ctx.createScriptProcessor(4096, 1, 1);
    const muteGain = this.ctx.createGain();
    muteGain.gain.value = 0;

    this.source.connect(this.analyser);
    this.analyser.connect(this.processor);
    this.processor.connect(muteGain);
    muteGain.connect(this.ctx.destination);

    const nativeRate = this.ctx.sampleRate;
    this.processor.onaudioprocess = (event) => {
      const channel = event.inputBuffer.getChannelData(0);
      const resampled = nativeRate === 16000 ? channel : downsampleFloat32(channel, nativeRate, 16000);
      const base64 = float32ToPcm16Base64(resampled);
      onChunk(base64);
    };
  }

  stop(): void {
    if (this.processor) {
      this.processor.onaudioprocess = null;
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
  }
}

/**
 * Play a WAV base64 audio clip (unary TTS / dialogue response) and return an HTMLAudioElement.
 */
export function createWavAudioUrl(base64: string, mimeType = 'audio/wav'): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

export function buildWsUrl(pathname: string, params: Record<string, string>): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const query = new URLSearchParams(params).toString();
  return `${protocol}//${window.location.host}${pathname}${query ? `?${query}` : ''}`;
}
