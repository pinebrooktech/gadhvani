import {
  downsampleFloat32,
  float32ToPcm16Base64,
  pcm16Base64ToFloat32,
} from './pcm';

/**
 * Gapless 24kHz PCM playback scheduler using Web Audio API.
 */
export class PcmStreamPlayer {
  private ctx: AudioContext | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private sampleRate: number;

  constructor(sampleRate = 24000) {
    this.sampleRate = sampleRate;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioContext({ sampleRate: this.sampleRate });
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  /** Call from a click handler so the browser allows playback once audio arrives. */
  unlock(): void {
    this.ensureContext();
  }

  enqueuePcm16Base64(base64: string): void {
    const ctx = this.ensureContext();
    const float32 = pcm16Base64ToFloat32(base64);
    if (float32.length === 0) return;

    const buffer = ctx.createBuffer(1, float32.length, this.sampleRate);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    if (this.nextStartTime < now + 0.02) {
      this.nextStartTime = now + 0.04;
    }

    const startTime = this.nextStartTime;
    source.start(startTime);
    this.nextStartTime = startTime + buffer.duration;

    this.activeSources.add(source);

    source.onended = () => {
      this.activeSources.delete(source);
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
  }

  dispose(): void {
    this.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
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
    // Stopping drops the unfinished block, so keep it short (64 ms) to not clip the last word.
    this.processor = this.ctx.createScriptProcessor(1024, 1, 1);
    const muteGain = this.ctx.createGain();
    muteGain.gain.value = 0;

    this.source.connect(this.processor);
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
