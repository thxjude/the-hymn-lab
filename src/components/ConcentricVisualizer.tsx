import { useEffect, useRef, useState } from 'react';
import { audioEngine } from '../lib/audioEngine';

interface Props {
  accentHex: string;
  isPlaying: boolean;
  size?: number;
  artworkUrl?: string;
}

/**
 * Minimal concentric-ring audio visualizer echoing the attached hymn lab logo.
 * Driven smoothly by Web Audio AnalyserNode frequency bins (respects reduced motion).
 */
export function ConcentricVisualizer({ accentHex, isPlaying, size = 280, artworkUrl }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [imgErr, setImgErr] = useState(false);

  useEffect(() => {
    setImgErr(false);
  }, [artworkUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let phase = 0;
    let smoothedEnergy = 0;

    const draw = () => {
      ctx.clearRect(0, 0, size, size);
      const cx = size / 2;
      const cy = size / 2;

      const { energy, bands } = audioEngine.sampleSpectrum();
      const target = isPlaying ? Math.max(0.14, energy) : 0.02;
      smoothedEnergy += (target - smoothedEnergy) * 0.14;
      phase += reduceMotion ? 0 : isPlaying ? 0.012 : 0.003;

      // Subtle atmospheric halo
      const halo = ctx.createRadialGradient(cx, cy, size * 0.08, cx, cy, size * 0.48);
      halo.addColorStop(0, `${accentHex}${isPlaying ? '22' : '10'}`);
      halo.addColorStop(1, 'rgba(10,10,12,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, size, size);

      // Concentric broken-arc grooves mirroring the logo's vinyl note geometry
      const ringCount = 5;
      for (let i = 0; i < ringCount; i++) {
        const rawBand = bands[Math.min(bands.length - 1, i * 4 + 2)] ?? 0;
        const syntheticPulse =
          isPlaying && energy < 0.01
            ? (Math.sin(phase * (3.2 + i * 0.9) + i * 1.3) * 0.5 + 0.5) * 0.24
            : 0;
        const bandVal = Math.max(rawBand, syntheticPulse);
        const baseRadius = size * (0.21 + i * 0.056);
        const radius = baseRadius + (reduceMotion ? 0 : (bandVal * 10 + smoothedEnergy * 8) * (1 - i * 0.12));

        ctx.beginPath();
        const start = phase * (i % 2 === 0 ? 1 : -0.7) + i * 1.1;
        const span = Math.PI * (1.28 + (i % 2) * 0.34);
        ctx.arc(cx, cy, radius, start, start + span);
        ctx.strokeStyle = i === 1 ? `${accentHex}99` : `rgba(244, 244, 246, ${0.14 + (1 - i / ringCount) * 0.22})`;
        ctx.lineWidth = i === 0 ? 1.8 : 1.15;
        ctx.lineCap = 'round';
        ctx.stroke();

        // Companion opposite subtle arc
        ctx.beginPath();
        ctx.arc(cx, cy, radius, start + span + 0.38, start + Math.PI * 2 - 0.25);
        ctx.strokeStyle = `rgba(244, 244, 246, ${0.06 + bandVal * 0.18})`;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      if (!reduceMotion) {
        raf = window.requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [accentHex, isPlaying, size]);

  return (
    <div
      className="relative flex items-center justify-center select-none"
      style={{ width: size, height: size }}
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none"
        style={{ width: size, height: size }}
      />
      <div
        className="relative z-10 flex items-center justify-center rounded-full bg-[#121216]/90 border border-white/10 overflow-hidden transition-transform duration-300"
        style={{
          width: size * 0.34,
          height: size * 0.34,
          transform: isPlaying ? 'scale(1.03)' : 'scale(1)',
        }}
      >
        {artworkUrl && !imgErr ? (
          <img
            src={artworkUrl}
            alt="Album artwork"
            referrerPolicy="no-referrer"
            onError={() => setImgErr(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <img
            src="/logo-mark.png"
            alt="the hymn lab emblem"
            className="w-[62%] h-[62%] object-contain opacity-95"
          />
        )}
      </div>
    </div>
  );
}
