/**
 * Pure client-side HTML5 Canvas + MediaRecorder Video Composer & Exporter.
 * Supports 9:16 Reels, 1:1 Square, and 16:9 Landscape exports with color filters,
 * brightness/contrast/saturation/blur/vignette/grain, audio-reactive visualizer overlays,
 * kinetic synced .lrc lyric captions, Ken Burns image motion, fade transitions,
 * and mixed audio tracks — 100% private in browser, zero server cost.
 */

import { getActiveLyricIndex, parseLrc } from './lrc';

export type AspectRatioId = '9:16' | '1:1' | '16:9';
export type VideoFilterPreset =
  | 'none'
  | 'noir'
  | 'cinema'
  | 'warm-gold'
  | 'fade'
  | 'moody'
  | 'dreamy'
  | 'vivid';
export type VisualizerStyle = 'none' | 'rings' | 'bars' | 'wave';
export type CaptionStyle = 'minimal' | 'box' | 'glow';
export type CaptionPosition = 'bottom' | 'center' | 'top';

export interface VideoEditParams {
  aspectRatio: AspectRatioId;
  filter: VideoFilterPreset;
  brightness: number; // 0.5 to 1.5
  contrast: number; // 0.5 to 1.8
  saturation: number; // 0 to 2.0
  blurPx: number; // 0 to 12
  vignette: number; // 0 to 1
  grain: number; // 0 to 0.35
  kenBurns: boolean;
  fadeInSec: number; // 0 to 4
  fadeOutSec: number; // 0 to 4
  accentHex: string;
  bgColorTop: string;
  bgColorBottom: string;
  titleText: string;
  subtitleText: string;
  watermarkText: string;
  lrcLyrics: string;
  captionStyle: CaptionStyle;
  captionPosition: CaptionPosition;
  captionSize: number; // 0.7 to 1.4
  captionColor: string;
  visualizerStyle: VisualizerStyle;
}

export const DEFAULT_VIDEO_EDIT: VideoEditParams = {
  aspectRatio: '9:16',
  filter: 'cinema',
  brightness: 1,
  contrast: 1.05,
  saturation: 1,
  blurPx: 0,
  vignette: 0.38,
  grain: 0.04,
  kenBurns: true,
  fadeInSec: 0.6,
  fadeOutSec: 1.0,
  accentHex: '#E6D5B8',
  bgColorTop: '#16161d',
  bgColorBottom: '#0A0A0C',
  titleText: '',
  subtitleText: '',
  watermarkText: 'the hymn lab',
  lrcLyrics: '',
  captionStyle: 'minimal',
  captionPosition: 'bottom',
  captionSize: 1,
  captionColor: '#F4F4F6',
  visualizerStyle: 'rings',
};

export const FILTER_PRESETS: Array<{ id: VideoFilterPreset; label: string; css: string }> = [
  { id: 'none', label: 'Natural', css: '' },
  { id: 'cinema', label: 'Cinema', css: 'contrast(1.12) saturate(0.88) sepia(0.08)' },
  { id: 'noir', label: 'Noir B&W', css: 'grayscale(1) contrast(1.24) brightness(0.95)' },
  { id: 'warm-gold', label: 'Warm Gold', css: 'sepia(0.28) saturate(1.22) brightness(1.04)' },
  { id: 'fade', label: 'Film Fade', css: 'contrast(0.88) brightness(1.06) saturate(0.8)' },
  { id: 'moody', label: 'Moody', css: 'brightness(0.82) contrast(1.18) saturate(0.75)' },
  { id: 'dreamy', label: 'Dreamy', css: 'brightness(1.08) contrast(0.92) saturate(1.15)' },
  { id: 'vivid', label: 'Vivid', css: 'contrast(1.1) saturate(1.38)' },
];

export const ASPECT_DIMENSIONS: Record<AspectRatioId, { width: number; height: number; label: string }> = {
  '9:16': { width: 720, height: 1280, label: '9:16 Reel' },
  '1:1': { width: 720, height: 720, label: '1:1 Square' },
  '16:9': { width: 1280, height: 720, label: '16:9 Wide' },
};

function buildFilterString(params: VideoEditParams): string {
  const preset = FILTER_PRESETS.find((f) => f.id === params.filter)?.css ?? '';
  const parts = [
    preset,
    `brightness(${params.brightness.toFixed(2)})`,
    `contrast(${params.contrast.toFixed(2)})`,
    `saturate(${params.saturation.toFixed(2)})`,
    params.blurPx > 0.1 ? `blur(${params.blurPx.toFixed(1)}px)` : '',
  ].filter(Boolean);
  return parts.join(' ');
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  media: HTMLVideoElement | HTMLImageElement,
  naturalW: number,
  naturalH: number,
  canvasW: number,
  canvasH: number,
  zoom: number,
) {
  if (!naturalW || !naturalH) return;
  const mediaRatio = naturalW / naturalH;
  const canvasRatio = canvasW / canvasH;
  let drawW = canvasW;
  let drawH = canvasH;
  if (mediaRatio > canvasRatio) {
    drawH = canvasH * zoom;
    drawW = drawH * mediaRatio;
  } else {
    drawW = canvasW * zoom;
    drawH = drawW / mediaRatio;
  }
  const dx = (canvasW - drawW) / 2;
  const dy = (canvasH - drawH) / 2;
  ctx.drawImage(media, dx, dy, drawW, drawH);
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

export interface DrawFrameContext {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  totalDurationSec: number;
  params: VideoEditParams;
  image?: HTMLImageElement | null;
  video?: HTMLVideoElement | null;
  energy?: number; // 0..1 audio energy
  bands?: number[]; // 32 normalized frequency bands
}

export function drawStudioFrame({
  ctx,
  width,
  height,
  timeSec,
  totalDurationSec,
  params,
  image,
  video,
  energy = 0.25,
  bands,
}: DrawFrameContext) {
  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // 1. Background gradient
  const grad = ctx.createLinearGradient(0, 0, width * 0.4, height);
  grad.addColorStop(0, params.bgColorTop);
  grad.addColorStop(1, params.bgColorBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient glow
  const glow = ctx.createRadialGradient(
    width * 0.5,
    height * 0.4,
    width * 0.05,
    width * 0.5,
    height * 0.4,
    Math.max(width, height) * 0.65,
  );
  glow.addColorStop(0, `${params.accentHex}24`);
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // 2. Background Video or Image with color filters & Ken Burns motion
  const filterStr = buildFilterString(params);
  ctx.save();
  ctx.filter = filterStr || 'none';
  const zoom =
    params.kenBurns && image && totalDurationSec > 0
      ? 1 + 0.08 * Math.min(1, timeSec / totalDurationSec)
      : 1;

  if (video && video.readyState >= 2 && video.videoWidth > 0) {
    drawCoverImage(ctx, video, video.videoWidth, video.videoHeight, width, height, 1.0);
  } else if (image && image.complete && image.naturalWidth > 0) {
    drawCoverImage(ctx, image, image.naturalWidth, image.naturalHeight, width, height, zoom);
  }
  ctx.restore();

  // 3. Soft vignette for readability
  if (params.vignette > 0.01) {
    const vig = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      Math.min(width, height) * 0.25,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.72,
    );
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, `rgba(0,0,0,${(params.vignette * 0.85).toFixed(2)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
  }

  // Subtle film grain speckles
  if (params.grain > 0.01) {
    const dots = Math.floor(params.grain * 240);
    ctx.fillStyle = `rgba(255,255,255,${(params.grain * 0.28).toFixed(3)})`;
    for (let i = 0; i < dots; i++) {
      const rx = ((Math.sin(i * 12.9898 + timeSec * 17.3) * 43758.5453) % 1 + 1) % 1;
      const ry = ((Math.sin(i * 78.233 + timeSec * 13.7) * 24634.6345) % 1 + 1) % 1;
      ctx.fillRect(rx * width, ry * height, 1.5, 1.5);
    }
  }

  // 4. Audio-reactive Visualizer Layer
  const cx = width * 0.5;
  const cy = params.aspectRatio === '9:16' ? height * 0.44 : height * 0.46;
  const minDim = Math.min(width, height);
  const pulse = 0.2 + energy * 0.8;

  if (params.visualizerStyle === 'rings') {
    for (let r = 0; r < 5; r++) {
      const base = minDim * (0.1 + r * 0.048);
      const radius = base + Math.sin(timeSec * 2.2 - r * 0.7) * (6 + pulse * 14) + pulse * (r + 1) * 4;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(10, radius), 0, Math.PI * 2);
      ctx.strokeStyle =
        r === 0
          ? params.accentHex
          : `${params.accentHex}${Math.round((0.55 - r * 0.09) * 255)
              .toString(16)
              .padStart(2, '0')}`;
      ctx.lineWidth = r === 0 ? 2.5 : 1.5;
      ctx.stroke();
    }
  } else if (params.visualizerStyle === 'bars') {
    const count = 32;
    const totalW = width * 0.72;
    const barW = totalW / count - 3;
    const startX = (width - totalW) / 2;
    const baseY = height * 0.62;
    ctx.fillStyle = params.accentHex;
    for (let i = 0; i < count; i++) {
      const bandVal =
        bands && bands[i] !== undefined
          ? bands[i]
          : 0.25 + 0.55 * Math.abs(Math.sin(timeSec * 3.1 + i * 0.42)) * pulse;
      const h = Math.max(6, bandVal * minDim * 0.22);
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.roundRect(startX + i * (barW + 3), baseY - h, barW, h, 4);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else if (params.visualizerStyle === 'wave') {
    ctx.beginPath();
    const waveY = height * 0.58;
    const waveW = width * 0.76;
    const startX = (width - waveW) / 2;
    for (let x = 0; x <= waveW; x += 6) {
      const t = x / waveW;
      const env = Math.sin(t * Math.PI);
      const y =
        waveY +
        Math.sin(t * 14 + timeSec * 4.5) * (12 + pulse * 28) * env +
        Math.sin(t * 24 - timeSec * 3.0) * 6 * env;
      if (x === 0) ctx.moveTo(startX + x, y);
      else ctx.lineTo(startX + x, y);
    }
    ctx.strokeStyle = params.accentHex;
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  // 5. Title & Subtitle overlay
  if (params.titleText.trim() || params.subtitleText.trim()) {
    const titleY = params.aspectRatio === '9:16' ? height * 0.14 : height * 0.15;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (params.titleText.trim()) {
      ctx.font = `600 ${Math.round(minDim * 0.056)}px "Outfit", system-ui, sans-serif`;
      ctx.fillStyle = '#F4F4F6';
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 12;
      ctx.fillText(params.titleText.trim().slice(0, 48), width * 0.5, titleY, width * 0.86);
    }
    if (params.subtitleText.trim()) {
      ctx.font = `400 ${Math.round(minDim * 0.028)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillStyle = params.accentHex;
      ctx.shadowBlur = 8;
      ctx.fillText(
        params.subtitleText.trim().slice(0, 64),
        width * 0.5,
        titleY + minDim * 0.055,
        width * 0.82,
      );
    }
    ctx.shadowBlur = 0;
  }

  // 6. Synced .lrc Lyrics Captions
  if (params.lrcLyrics.trim()) {
    const lrcLines = parseLrc(params.lrcLyrics);
    const activeIdx = getActiveLyricIndex(lrcLines, timeSec);
    const activeText = activeIdx >= 0 ? lrcLines[activeIdx]?.text : '';
    if (activeText) {
      const fontSize = Math.round(minDim * 0.044 * params.captionSize);
      ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const wrapped = wrapText(ctx, activeText, width * 0.82);
      const lineH = fontSize * 1.28;
      const baseY =
        params.captionPosition === 'top'
          ? height * 0.25
          : params.captionPosition === 'center'
            ? height * 0.52
            : height * 0.8;

      if (params.captionStyle === 'box') {
        const widest = Math.max(...wrapped.map((l) => ctx.measureText(l).width));
        const boxW = Math.min(width * 0.9, widest + 36);
        const boxH = wrapped.length * lineH + 22;
        ctx.fillStyle = 'rgba(10,10,12,0.74)';
        ctx.beginPath();
        ctx.roundRect((width - boxW) / 2, baseY - boxH / 2, boxW, boxH, 14);
        ctx.fill();
      }

      ctx.fillStyle = params.captionColor;
      if (params.captionStyle === 'glow') {
        ctx.shadowColor = params.accentHex;
        ctx.shadowBlur = 20;
      } else {
        ctx.shadowColor = 'rgba(0,0,0,0.78)';
        ctx.shadowBlur = 10;
      }

      const startY = baseY - ((wrapped.length - 1) * lineH) / 2;
      wrapped.forEach((line, i) => {
        ctx.fillText(line, width * 0.5, startY + i * lineH, width * 0.86);
      });
      ctx.shadowBlur = 0;
    }
  }

  // 7. Subtle watermark
  if (params.watermarkText.trim()) {
    ctx.font = `500 ${Math.round(minDim * 0.021)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(244,244,246,0.48)';
    ctx.fillText(params.watermarkText.trim().slice(0, 32), width * 0.5, height * 0.94);
  }

  // 8. Fade in / Fade out black transition
  let fadeAlpha = 0;
  if (params.fadeInSec > 0.05 && timeSec < params.fadeInSec) {
    fadeAlpha = 1 - timeSec / params.fadeInSec;
  } else if (params.fadeOutSec > 0.05 && totalDurationSec - timeSec < params.fadeOutSec) {
    fadeAlpha = 1 - Math.max(0, totalDurationSec - timeSec) / params.fadeOutSec;
  }
  if (fadeAlpha > 0.005) {
    ctx.fillStyle = `rgba(10,10,12,${Math.min(1, fadeAlpha).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }

  ctx.restore();
}

export function pickBestVideoMimeType(): { mimeType: string; ext: string } {
  const candidates: Array<{ mimeType: string; ext: string }> = [
    { mimeType: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  if (typeof MediaRecorder === 'undefined') return { mimeType: 'video/webm', ext: 'webm' };
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: 'video/webm', ext: 'webm' };
}

export async function exportStudioVideo(opts: {
  params: VideoEditParams;
  durationSec: number;
  image?: HTMLImageElement | null;
  video?: HTMLVideoElement | null;
  audioBuffer?: AudioBuffer | null;
  audioSpeed?: number;
  onProgress: (pct: number) => void;
  abortSignal?: AbortSignal;
}): Promise<{ blob: Blob; ext: string }> {
  const dims = ASPECT_DIMENSIONS[opts.params.aspectRatio];
  const canvas = document.createElement('canvas');
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const canvasStream = canvas.captureStream(30);
  const { mimeType, ext } = pickBestVideoMimeType();

  // Optional audio mixing + analyser for real reactive rings/bars/wave
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let freqData: Uint8Array<ArrayBuffer> | null = null;
  let srcNode: AudioBufferSourceNode | null = null;

  const combined = new MediaStream();
  canvasStream.getVideoTracks().forEach((t) => combined.addTrack(t));

  if (opts.audioBuffer) {
    audioCtx = new AudioCtx();
    const dest = audioCtx.createMediaStreamDestination();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    srcNode = audioCtx.createBufferSource();
    srcNode.buffer = opts.audioBuffer;
    srcNode.playbackRate.value = Math.max(0.5, Math.min(2, opts.audioSpeed ?? 1));
    srcNode.connect(analyser);
    analyser.connect(dest);
    dest.stream.getAudioTracks().forEach((t) => combined.addTrack(t));
  }

  const recorder = new MediaRecorder(combined, {
    mimeType: MediaRecorder.isTypeSupported(mimeType) ? mimeType : undefined,
    videoBitsPerSecond: 3_500_000,
    audioBitsPerSecond: 128_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  if (opts.video) {
    opts.video.currentTime = 0;
    opts.video.muted = true;
    await opts.video.play().catch(() => {});
  }

  const done = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
    recorder.onerror = () => reject(new Error('Video recording failed.'));
  });

  recorder.start(250);
  if (srcNode && audioCtx) {
    await audioCtx.resume().catch(() => {});
    srcNode.start(0);
  }

  const startMs = performance.now();
  const totalMs = Math.max(1000, Math.min(180_000, opts.durationSec * 1000));

  await new Promise<void>((resolve) => {
    let rafId = 0;
    const renderTick = () => {
      if (opts.abortSignal?.aborted) {
        window.cancelAnimationFrame(rafId);
        resolve();
        return;
      }
      const elapsedMs = performance.now() - startMs;
      const elapsedSec = elapsedMs / 1000;

      let energy = 0.25;
      let bands: number[] | undefined;
      if (analyser && freqData) {
        analyser.getByteFrequencyData(freqData);
        let sum = 0;
        const b: number[] = [];
        const step = Math.max(1, Math.floor(freqData.length / 32));
        for (let i = 0; i < 32; i++) {
          let s = 0;
          for (let j = 0; j < step; j++) s += freqData[i * step + j] ?? 0;
          const norm = s / (step * 255);
          b.push(norm);
          sum += norm;
        }
        energy = sum / 32;
        bands = b;
      }

      drawStudioFrame({
        ctx,
        width: dims.width,
        height: dims.height,
        timeSec: elapsedSec,
        totalDurationSec: opts.durationSec,
        params: opts.params,
        image: opts.image,
        video: opts.video,
        energy,
        bands,
      });

      opts.onProgress(Math.min(99, Math.round((elapsedMs / totalMs) * 100)));

      if (elapsedMs >= totalMs) {
        resolve();
        return;
      }
      rafId = window.requestAnimationFrame(renderTick);
    };
    rafId = window.requestAnimationFrame(renderTick);
  });

  if (recorder.state !== 'inactive') {
    recorder.stop();
  }
  if (srcNode) {
    try {
      srcNode.stop();
    } catch {
      // ignore
    }
  }
  if (opts.video) {
    opts.video.pause();
  }

  const blob = await done;
  canvasStream.getTracks().forEach((t) => t.stop());
  if (audioCtx) {
    audioCtx.close().catch(() => {});
  }
  opts.onProgress(100);
  return { blob, ext };
}
