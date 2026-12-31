/**
 * Pure client-side HTML5 Canvas + MediaRecorder Video Composer & Exporter v2.
 * Supports 9:16, 4:5, 1:1, and 16:9 exports with 14 color filters, hue/warmth/blur/
 * chromatic split/scanlines/letterbox/grain/beat-flash FX, 7 audio-reactive visualizers,
 * toggleable animated elements (dust, snow, sparkles, light leak, grid, HUD frame, progress bar,
 * timecode), custom overlay stickers/badges, kinetic animated captions with font choice,
 * image motion modes, flip horizontal, and synced audio/video export — 100% private in browser.
 */

import { formatTime, getActiveLyricIndex, parseLrc } from './lrc';

export type AspectRatioId = '9:16' | '4:5' | '1:1' | '16:9';
export type VideoFilterPreset =
  | 'none'
  | 'cinema'
  | 'noir'
  | 'warm-gold'
  | 'fade'
  | 'moody'
  | 'dreamy'
  | 'vivid'
  | 'cyberpunk'
  | 'sunset'
  | 'cold-slate'
  | 'vhs'
  | 'sepia'
  | 'matte';

export type VisualizerStyle = 'none' | 'rings' | 'bars' | 'wave' | 'radial' | 'particles' | 'vinyl';
export type CaptionStyle = 'minimal' | 'box' | 'glow' | 'outline';
export type CaptionPosition = 'bottom' | 'center' | 'top';
export type CaptionAnimation = 'static' | 'fade' | 'pop' | 'typewriter';
export type FontStyleId = 'sans' | 'serif' | 'mono' | 'display';
export type MotionMode = 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
export type OverlayElementId =
  | 'dust'
  | 'snow'
  | 'sparkles'
  | 'lightLeak'
  | 'frame'
  | 'grid'
  | 'progressBar'
  | 'timecode';
export type StickerPosition = 'top-left' | 'top-right' | 'center' | 'bottom-left' | 'bottom-right';

export interface StudioSticker {
  id: string;
  text: string;
  position: StickerPosition;
  style: 'pill' | 'plain';
}

export interface VideoEditParams {
  aspectRatio: AspectRatioId;
  filter: VideoFilterPreset;
  brightness: number; // 0.5 to 1.5
  contrast: number; // 0.5 to 1.8
  saturation: number; // 0 to 2.0
  hueRotateDeg: number; // -180 to 180
  warmth: number; // -0.4 (cool) to +0.4 (warm)
  blurPx: number; // 0 to 12
  vignette: number; // 0 to 1
  grain: number; // 0 to 0.35
  chromaticSplit: number; // 0 to 1
  scanlines: number; // 0 to 1
  letterbox: boolean;
  flashPulse: number; // 0 to 1
  motionMode: MotionMode;
  mirrorX: boolean;
  fadeInSec: number; // 0 to 4
  fadeOutSec: number; // 0 to 4
  accentHex: string;
  bgColorTop: string;
  bgColorBottom: string;
  fontStyle: FontStyleId;
  titleText: string;
  subtitleText: string;
  watermarkText: string;
  lrcLyrics: string;
  captionStyle: CaptionStyle;
  captionAnimation: CaptionAnimation;
  captionPosition: CaptionPosition;
  captionSize: number; // 0.7 to 1.4
  captionColor: string;
  visualizerStyle: VisualizerStyle;
  elements: OverlayElementId[];
  stickers: StudioSticker[];
}

export const DEFAULT_VIDEO_EDIT: VideoEditParams = {
  aspectRatio: '9:16',
  filter: 'cinema',
  brightness: 1,
  contrast: 1.05,
  saturation: 1,
  hueRotateDeg: 0,
  warmth: 0,
  blurPx: 0,
  vignette: 0.38,
  grain: 0.04,
  chromaticSplit: 0,
  scanlines: 0,
  letterbox: false,
  flashPulse: 0,
  motionMode: 'zoom-in',
  mirrorX: false,
  fadeInSec: 0.6,
  fadeOutSec: 1.0,
  accentHex: '#E6D5B8',
  bgColorTop: '#16161D',
  bgColorBottom: '#0A0A0C',
  fontStyle: 'sans',
  titleText: '',
  subtitleText: '',
  watermarkText: 'the hymn lab',
  lrcLyrics: '',
  captionStyle: 'minimal',
  captionAnimation: 'fade',
  captionPosition: 'bottom',
  captionSize: 1,
  captionColor: '#F4F4F6',
  visualizerStyle: 'rings',
  elements: ['dust', 'progressBar'],
  stickers: [],
};

export const FILTER_PRESETS: Array<{ id: VideoFilterPreset; label: string; css: string }> = [
  { id: 'none', label: 'Natural', css: '' },
  { id: 'cinema', label: 'Cinema', css: 'contrast(1.12) saturate(0.88) sepia(0.08)' },
  { id: 'noir', label: 'Noir B&W', css: 'grayscale(1) contrast(1.26) brightness(0.95)' },
  { id: 'warm-gold', label: 'Warm Gold', css: 'sepia(0.28) saturate(1.24) brightness(1.04)' },
  { id: 'fade', label: 'Film Fade', css: 'contrast(0.86) brightness(1.06) saturate(0.78)' },
  { id: 'moody', label: 'Moody', css: 'brightness(0.82) contrast(1.18) saturate(0.72)' },
  { id: 'dreamy', label: 'Dreamy', css: 'brightness(1.08) contrast(0.92) saturate(1.16)' },
  { id: 'vivid', label: 'Vivid', css: 'contrast(1.1) saturate(1.4)' },
  { id: 'cyberpunk', label: 'Cyber Neon', css: 'contrast(1.18) saturate(1.55) hue-rotate(-18deg)' },
  { id: 'sunset', label: 'Sunset Glow', css: 'sepia(0.32) saturate(1.32) hue-rotate(-10deg)' },
  { id: 'cold-slate', label: 'Cold Slate', css: 'saturate(0.68) brightness(0.96) hue-rotate(12deg) contrast(1.08)' },
  { id: 'vhs', label: 'VHS Retro', css: 'contrast(0.94) saturate(1.18) sepia(0.16)' },
  { id: 'sepia', label: 'Sepia Classic', css: 'sepia(0.78) contrast(1.06) brightness(0.95)' },
  { id: 'matte', label: 'Matte Dark', css: 'brightness(0.86) contrast(0.94) saturate(0.84)' },
];

export const ASPECT_DIMENSIONS: Record<AspectRatioId, { width: number; height: number; label: string }> = {
  '9:16': { width: 720, height: 1280, label: '9:16 Reel' },
  '4:5': { width: 720, height: 900, label: '4:5 Feed' },
  '1:1': { width: 720, height: 720, label: '1:1 Square' },
  '16:9': { width: 1280, height: 720, label: '16:9 Wide' },
};

const FONT_FAMILIES: Record<FontStyleId, string> = {
  sans: '"Plus Jakarta Sans", system-ui, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"JetBrains Mono", ui-monospace, monospace',
  display: '"Outfit", system-ui, sans-serif',
};

function buildFilterString(params: VideoEditParams): string {
  const preset = FILTER_PRESETS.find((f) => f.id === params.filter)?.css ?? '';
  const parts = [
    preset,
    `brightness(${params.brightness.toFixed(2)})`,
    `contrast(${params.contrast.toFixed(2)})`,
    `saturate(${params.saturation.toFixed(2)})`,
    Math.abs(params.hueRotateDeg) > 0.5 ? `hue-rotate(${Math.round(params.hueRotateDeg)}deg)` : '',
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
  panXRatio = 0,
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
  const dx = (canvasW - drawW) / 2 + panXRatio * (canvasW * 0.06);
  const dy = (canvasH - drawH) / 2;
  ctx.drawImage(media, dx, dy, drawW, drawH);
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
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

function pseudo(seed: number): number {
  return ((Math.sin(seed * 12.9898) * 43758.5453) % 1 + 1) % 1;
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
  energy?: number;
  bands?: number[];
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
  const minDim = Math.min(width, height);
  const progress = totalDurationSec > 0 ? Math.max(0, Math.min(1, timeSec / totalDurationSec)) : 0;
  const pulse = 0.2 + energy * 0.8;
  const fontFamily = FONT_FAMILIES[params.fontStyle] ?? FONT_FAMILIES.sans;

  // 1. Background gradient
  const grad = ctx.createLinearGradient(0, 0, width * 0.4, height);
  grad.addColorStop(0, params.bgColorTop);
  grad.addColorStop(1, params.bgColorBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient radial glow
  const glow = ctx.createRadialGradient(
    width * 0.5,
    height * 0.42,
    width * 0.04,
    width * 0.5,
    height * 0.42,
    Math.max(width, height) * 0.65,
  );
  glow.addColorStop(0, `${params.accentHex}28`);
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // 2. Background Video or Image with Motion, Flip & Color Filters
  let zoom = 1;
  let panX = 0;
  if (params.motionMode === 'zoom-in') zoom = 1 + 0.1 * progress;
  else if (params.motionMode === 'zoom-out') zoom = 1.12 - 0.1 * progress;
  else if (params.motionMode === 'pan-left') {
    zoom = 1.14;
    panX = 0.5 - progress;
  } else if (params.motionMode === 'pan-right') {
    zoom = 1.14;
    panX = progress - 0.5;
  }

  const drawMedia = (offsetX = 0, alpha = 1) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    if (params.mirrorX) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.translate(offsetX, 0);
    if (video && video.readyState >= 2 && video.videoWidth > 0) {
      drawCoverImage(ctx, video, video.videoWidth, video.videoHeight, width, height, Math.max(1, zoom * 0.98), panX);
    } else if (image && image.complete && image.naturalWidth > 0) {
      drawCoverImage(ctx, image, image.naturalWidth, image.naturalHeight, width, height, zoom, panX);
    }
    ctx.restore();
  };

  ctx.save();
  ctx.filter = buildFilterString(params) || 'none';
  drawMedia(0, 1);
  // Chromatic RGB split echo layer
  if (params.chromaticSplit > 0.02 && (image || video)) {
    const shift = params.chromaticSplit * 8 * (0.6 + energy * 0.6);
    ctx.globalCompositeOperation = 'screen';
    drawMedia(shift, 0.22 * params.chromaticSplit);
    drawMedia(-shift, 0.16 * params.chromaticSplit);
  }
  ctx.restore();

  // Warmth / Coolness tint
  if (Math.abs(params.warmth) > 0.01) {
    ctx.fillStyle =
      params.warmth > 0
        ? `rgba(255,172,74,${(params.warmth * 0.38).toFixed(3)})`
        : `rgba(88,162,255,${(-params.warmth * 0.38).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }

  // Beat flash pulse
  if (params.flashPulse > 0.01 && energy > 0.36) {
    ctx.fillStyle = `rgba(255,250,240,${Math.min(0.28, (energy - 0.32) * params.flashPulse * 0.45).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }

  // 3. Soft vignette
  if (params.vignette > 0.01) {
    const vig = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      minDim * 0.24,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.72,
    );
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, `rgba(0,0,0,${(params.vignette * 0.86).toFixed(2)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
  }

  // Scanlines (VHS / CRT)
  if (params.scanlines > 0.02) {
    ctx.fillStyle = `rgba(0,0,0,${(params.scanlines * 0.28).toFixed(3)})`;
    for (let y = 0; y < height; y += 4) {
      ctx.fillRect(0, y, width, 1.5);
    }
  }

  // Film grain
  if (params.grain > 0.01) {
    const dots = Math.floor(params.grain * 240);
    ctx.fillStyle = `rgba(255,255,255,${(params.grain * 0.28).toFixed(3)})`;
    for (let i = 0; i < dots; i++) {
      const rx = pseudo(i * 1.13 + timeSec * 17.3);
      const ry = pseudo(i * 3.71 + timeSec * 13.7 + 9);
      ctx.fillRect(rx * width, ry * height, 1.5, 1.5);
    }
  }

  // 4. Animated Elements Layer
  const hasEl = (id: OverlayElementId) => params.elements.includes(id);

  if (hasEl('lightLeak')) {
    const leakX = width * (0.12 + 0.14 * Math.sin(timeSec * 0.6));
    const leakY = height * (0.2 + 0.08 * Math.cos(timeSec * 0.45));
    const leak = ctx.createRadialGradient(leakX, leakY, 10, leakX, leakY, width * 0.65);
    leak.addColorStop(0, 'rgba(255,152,78,0.28)');
    leak.addColorStop(0.5, 'rgba(230,213,184,0.08)');
    leak.addColorStop(1, 'transparent');
    ctx.fillStyle = leak;
    ctx.fillRect(0, 0, width, height);
  }

  if (hasEl('grid')) {
    ctx.strokeStyle = 'rgba(244,244,246,0.07)';
    ctx.lineWidth = 1;
    const step = Math.round(minDim / 8);
    for (let x = step; x < width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = step; y < height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
  }

  if (hasEl('dust')) {
    ctx.fillStyle = params.accentHex;
    for (let i = 0; i < 28; i++) {
      const px = pseudo(i * 4.21 + 1) * width + Math.sin(timeSec * 0.5 + i) * 14;
      const py = ((pseudo(i * 7.83 + 2) * height - timeSec * (12 + (i % 6) * 4)) % height + height) % height;
      const r = 1 + (i % 3) * 0.9;
      ctx.globalAlpha = 0.16 + 0.25 * Math.abs(Math.sin(timeSec * 1.1 + i));
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  if (hasEl('snow')) {
    ctx.fillStyle = '#FFFFFF';
    for (let i = 0; i < 36; i++) {
      const px = ((pseudo(i * 9.1 + 5) * width + Math.sin(timeSec * 0.9 + i * 0.7) * 20) % width + width) % width;
      const py = (pseudo(i * 3.3 + 4) * height + timeSec * (28 + (i % 5) * 12)) % height;
      const r = 1.2 + (i % 3) * 1.1;
      ctx.globalAlpha = 0.28 + (i % 4) * 0.12;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  if (hasEl('sparkles')) {
    ctx.fillStyle = params.accentHex;
    for (let i = 0; i < 16; i++) {
      const px = pseudo(i * 5.7 + 12) * width;
      const py = pseudo(i * 8.4 + 3) * height;
      const tw = Math.pow(Math.abs(Math.sin(timeSec * 1.9 + i * 1.3)), 4);
      if (tw < 0.2) continue;
      const len = (5 + (i % 3) * 3) * tw;
      ctx.globalAlpha = tw * 0.85;
      ctx.fillRect(px - len, py - 0.8, len * 2, 1.6);
      ctx.fillRect(px - 0.8, py - len, 1.6, len * 2);
    }
    ctx.globalAlpha = 1;
  }

  // 5. Audio-Reactive Visualizer Layer
  const cx = width * 0.5;
  const cy = params.aspectRatio === '9:16' ? height * 0.44 : height * 0.47;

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
      ctx.lineWidth = r === 0 ? 2.6 : 1.5;
      ctx.stroke();
    }
  } else if (params.visualizerStyle === 'bars') {
    const count = 32;
    const totalW = width * 0.74;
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
      ctx.globalAlpha = 0.88;
      ctx.beginPath();
      ctx.roundRect(startX + i * (barW + 3), baseY - h, barW, h, 4);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else if (params.visualizerStyle === 'radial') {
    const spokes = 48;
    const innerR = minDim * 0.16;
    ctx.strokeStyle = params.accentHex;
    ctx.lineCap = 'round';
    ctx.lineWidth = 3;
    for (let i = 0; i < spokes; i++) {
      const angle = (i / spokes) * Math.PI * 2 - Math.PI / 2;
      const bIdx = Math.floor((i / spokes) * 32);
      const val =
        bands && bands[bIdx] !== undefined
          ? bands[bIdx]
          : 0.25 + 0.5 * Math.abs(Math.sin(timeSec * 3.2 + i * 0.4)) * pulse;
      const len = 8 + val * minDim * 0.16;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * innerR, cy + Math.sin(angle) * innerR);
      ctx.lineTo(cx + Math.cos(angle) * (innerR + len), cy + Math.sin(angle) * (innerR + len));
      ctx.globalAlpha = 0.4 + val * 0.6;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else if (params.visualizerStyle === 'particles') {
    const count = 42;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + timeSec * 0.25;
      const dist = minDim * (0.1 + 0.28 * pseudo(i * 2.1 + 7)) * (0.85 + pulse * 0.35);
      const px = cx + Math.cos(angle) * dist;
      const py = cy + Math.sin(angle) * dist;
      ctx.fillStyle = params.accentHex;
      ctx.globalAlpha = 0.28 + pulse * 0.55;
      ctx.beginPath();
      ctx.arc(px, py, 2 + (i % 4) * 1.1 + energy * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else if (params.visualizerStyle === 'vinyl') {
    const discR = minDim * 0.24;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(timeSec * 0.85);
    ctx.beginPath();
    ctx.arc(0, 0, discR, 0, Math.PI * 2);
    ctx.fillStyle = '#0D0D11';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2;
    ctx.stroke();
    // Vinyl grooves
    for (let g = 1; g <= 5; g++) {
      ctx.beginPath();
      ctx.arc(0, 0, discR * (0.45 + g * 0.09), 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    // Inner cover art or accent label
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, discR * 0.38, 0, Math.PI * 2);
    ctx.clip();
    if (image && image.complete && image.naturalWidth > 0) {
      ctx.drawImage(image, -discR * 0.38, -discR * 0.38, discR * 0.76, discR * 0.76);
    } else {
      ctx.fillStyle = params.accentHex;
      ctx.fillRect(-discR * 0.38, -discR * 0.38, discR * 0.76, discR * 0.76);
    }
    ctx.restore();
    // Center spindle
    ctx.beginPath();
    ctx.arc(0, 0, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#0A0A0C';
    ctx.fill();
    ctx.restore();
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

  // 6. Title & Subtitle overlay
  if (params.titleText.trim() || params.subtitleText.trim()) {
    const titleY = params.aspectRatio === '9:16' ? height * 0.14 : height * 0.15;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (params.titleText.trim()) {
      ctx.font = `600 ${Math.round(minDim * 0.056)}px ${fontFamily}`;
      ctx.fillStyle = '#F4F4F6';
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 12;
      ctx.fillText(params.titleText.trim().slice(0, 48), width * 0.5, titleY, width * 0.86);
    }
    if (params.subtitleText.trim()) {
      ctx.font = `400 ${Math.round(minDim * 0.028)}px ${fontFamily}`;
      ctx.fillStyle = params.accentHex;
      ctx.shadowBlur = 8;
      ctx.fillText(params.subtitleText.trim().slice(0, 64), width * 0.5, titleY + minDim * 0.055, width * 0.82);
    }
    ctx.shadowBlur = 0;
  }

  // 7. Stickers / Overlay Badges
  if (params.stickers.length > 0) {
    params.stickers.forEach((st) => {
      if (!st.text.trim()) return;
      const padX = 28;
      const padY = params.letterbox ? Math.round(height * 0.1) : 34;
      let sx = width * 0.5;
      let sy = height * 0.5;
      if (st.position === 'top-left') {
        sx = padX + 54;
        sy = padY + 18;
      } else if (st.position === 'top-right') {
        sx = width - padX - 54;
        sy = padY + 18;
      } else if (st.position === 'bottom-left') {
        sx = padX + 54;
        sy = height - padY - 26;
      } else if (st.position === 'bottom-right') {
        sx = width - padX - 54;
        sy = height - padY - 26;
      }

      ctx.save();
      ctx.font = `600 ${Math.round(minDim * 0.025)}px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = st.text.trim().slice(0, 26);
      if (st.style === 'pill') {
        const w = Math.min(width * 0.45, ctx.measureText(label).width + 26);
        const h = Math.round(minDim * 0.048);
        ctx.fillStyle = 'rgba(10,10,12,0.72)';
        ctx.strokeStyle = `${params.accentHex}70`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.roundRect(sx - w / 2, sy - h / 2, w, h, h / 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.fillStyle = params.accentHex;
      ctx.fillText(label, sx, sy, width * 0.42);
      ctx.restore();
    });
  }

  // 8. Synced .lrc Lyrics Captions with Animation
  if (params.lrcLyrics.trim()) {
    const lrcLines = parseLrc(params.lrcLyrics);
    const activeIdx = getActiveLyricIndex(lrcLines, timeSec);
    const activeLine = activeIdx >= 0 ? lrcLines[activeIdx] : null;
    if (activeLine?.text) {
      const elapsedInLine = Math.max(0, timeSec - activeLine.timeSec);
      let shownText = activeLine.text;
      let capAlpha = 1;
      let offsetY = 0;
      let scale = 1;

      if (params.captionAnimation === 'fade') {
        const t = Math.min(1, elapsedInLine / 0.35);
        capAlpha = t;
        offsetY = (1 - t) * 14;
      } else if (params.captionAnimation === 'pop') {
        const t = Math.min(1, elapsedInLine / 0.22);
        scale = 0.86 + 0.14 * t;
      } else if (params.captionAnimation === 'typewriter') {
        const chars = Math.max(1, Math.floor(elapsedInLine * 22));
        shownText = activeLine.text.slice(0, chars);
      }

      const fontSize = Math.round(minDim * 0.044 * params.captionSize);
      ctx.save();
      ctx.globalAlpha = capAlpha;
      ctx.font = `600 ${fontSize}px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const baseY =
        params.captionPosition === 'top'
          ? height * 0.25
          : params.captionPosition === 'center'
            ? height * 0.52
            : height * 0.79;
      ctx.translate(width * 0.5, baseY + offsetY);
      ctx.scale(scale, scale);

      const wrapped = wrapText(ctx, shownText, width * 0.82);
      const lineH = fontSize * 1.28;

      if (params.captionStyle === 'box') {
        const widest = Math.max(...wrapped.map((l) => ctx.measureText(l).width));
        const boxW = Math.min(width * 0.9, widest + 36);
        const boxH = wrapped.length * lineH + 22;
        ctx.fillStyle = 'rgba(10,10,12,0.78)';
        ctx.beginPath();
        ctx.roundRect(-boxW / 2, -boxH / 2, boxW, boxH, 14);
        ctx.fill();
      }

      if (params.captionStyle === 'glow') {
        ctx.shadowColor = params.accentHex;
        ctx.shadowBlur = 22;
      } else {
        ctx.shadowColor = 'rgba(0,0,0,0.8)';
        ctx.shadowBlur = 10;
      }

      const startY = -((wrapped.length - 1) * lineH) / 2;
      wrapped.forEach((line, i) => {
        if (params.captionStyle === 'outline') {
          ctx.strokeStyle = 'rgba(10,10,12,0.92)';
          ctx.lineWidth = Math.max(3, fontSize * 0.14);
          ctx.lineJoin = 'round';
          ctx.strokeText(line, 0, startY + i * lineH, width * 0.86);
        }
        ctx.fillStyle = params.captionColor;
        ctx.fillText(line, 0, startY + i * lineH, width * 0.86);
      });
      ctx.restore();
    }
  }

  // 9. Cinematic Viewfinder Frame, Progress Bar & Timecode HUD
  if (hasEl('frame')) {
    const pad = Math.round(minDim * 0.045);
    const arm = Math.round(minDim * 0.06);
    ctx.strokeStyle = `${params.accentHex}AA`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(pad, pad + arm); ctx.lineTo(pad, pad); ctx.lineTo(pad + arm, pad);
    // Top-right
    ctx.moveTo(width - pad - arm, pad); ctx.lineTo(width - pad, pad); ctx.lineTo(width - pad, pad + arm);
    // Bottom-left
    ctx.moveTo(pad, height - pad - arm); ctx.lineTo(pad, height - pad); ctx.lineTo(pad + arm, height - pad);
    // Bottom-right
    ctx.moveTo(width - pad - arm, height - pad); ctx.lineTo(width - pad, height - pad); ctx.lineTo(width - pad, height - pad - arm);
    ctx.stroke();
  }

  if (hasEl('timecode')) {
    ctx.font = `500 ${Math.round(minDim * 0.022)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(244,244,246,0.75)';
    ctx.fillText(`${formatTime(timeSec)} / ${formatTime(totalDurationSec)}`, width - 26, height - 32);
  }

  if (hasEl('progressBar')) {
    const barW = width * 0.72;
    const barX = (width - barW) / 2;
    const barY = height * 0.905;
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, 4, 2);
    ctx.fill();
    ctx.fillStyle = params.accentHex;
    ctx.beginPath();
    ctx.roundRect(barX, barY, Math.max(4, barW * progress), 4, 2);
    ctx.fill();
  }

  // Watermark
  if (params.watermarkText.trim()) {
    ctx.font = `500 ${Math.round(minDim * 0.02)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(244,244,246,0.48)';
    ctx.fillText(params.watermarkText.trim().slice(0, 32), width * 0.5, height * 0.945);
  }

  // Letterbox cinema black bars
  if (params.letterbox) {
    const barH = Math.round(height * 0.085);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, barH);
    ctx.fillRect(0, height - barH, width, barH);
  }

  // Fade in / Fade out black transition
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
  videoTrimStartSec?: number;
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
    videoBitsPerSecond: 3_800_000,
    audioBitsPerSecond: 128_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  if (opts.video) {
    opts.video.currentTime = Math.max(0, opts.videoTrimStartSec ?? 0);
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
