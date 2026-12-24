import { useEffect, useRef } from 'react';

interface WaveformCanvasProps {
  analyser: AnalyserNode | null;
  active: boolean;
  label: string;
  accentColor?: string;
  height?: number;
}

export function WaveformCanvas({
  analyser,
  active,
  label,
  accentColor = '#0F5C4D',
  height = 56,
}: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const bufferLength = analyser ? analyser.frequencyBinCount : 64;
    const dataArray = new Uint8Array(bufferLength);
    let phase = 0;

    const drawFrame = () => {
      const width = canvas.width / dpr;
      ctx.clearRect(0, 0, width, height);

      const midY = height / 2;
      const barCount = Math.min(52, Math.max(24, Math.floor(width / 8)));
      const gap = 3;
      const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

      if (active && analyser) {
        analyser.getByteFrequencyData(dataArray);
      }

      for (let i = 0; i < barCount; i++) {
        let amplitude = 0.08;
        if (active && analyser) {
          const binIndex = Math.min(
            bufferLength - 1,
            Math.floor((i / barCount) * (bufferLength * 0.72)),
          );
          amplitude = Math.max(0.1, dataArray[binIndex] / 255);
        } else if (active) {
          amplitude = 0.16 + Math.abs(Math.sin(phase + i * 0.28)) * 0.34;
        }

        const barHeight = Math.max(3, amplitude * (height - 8));
        const x = i * (barWidth + gap);
        const y = midY - barHeight / 2;

        ctx.fillStyle = active ? accentColor : '#C7D1CE';
        ctx.globalAlpha = active ? 0.35 + amplitude * 0.65 : 0.7;
        ctx.fillRect(x, y, barWidth, barHeight);
      }
      ctx.globalAlpha = 1;

      if (active) {
        phase += 0.12;
        rafRef.current = requestAnimationFrame(drawFrame);
      }
    };

    drawFrame();
    window.addEventListener('resize', resize);

    return () => {
      window.removeEventListener('resize', resize);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [analyser, active, accentColor, height]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      data-testid="waveform-canvas"
      data-active={active ? 'true' : 'false'}
      className="w-full block"
      style={{ height: `${height}px` }}
    />
  );
}
