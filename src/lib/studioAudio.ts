/**
 * Pure client-side Web Audio DSP & OfflineAudioContext Exporter for Studio Lab v2.
 * Zero server cost — all trimming, splitting, speed/pitch, 3-band EQ, high-pass/low-pass
 * filters, reverb, echo with adjustable delay, soft tape drive, chorus shimmer, tremolo,
 * compressor, 8D auto-pan, built-in ambience layer mixing (rain/vinyl/tape hiss), reverse,
 * normalize, and 16-bit PCM WAV rendering happen locally in the browser.
 */

export type StudioAmbienceKind = 'none' | 'rain' | 'vinyl' | 'tape';

export interface AudioEditParams {
  trimStart: number; // seconds
  trimEnd: number; // seconds (0 = full length)
  cutStart?: number; // optional middle cut start
  cutEnd?: number; // optional middle cut end
  volume: number; // 0 to 2
  speed: number; // 0.5 to 2.0
  fadeInSec: number; // 0 to 10
  fadeOutSec: number; // 0 to 10
  bassDb: number; // -12 to +12
  midDb: number; // -12 to +12
  trebleDb: number; // -12 to +12
  highPassHz: number; // 20 (off) to 2000
  lowPassHz: number; // 400 to 20000 (off)
  reverbMix: number; // 0 to 1
  echoMix: number; // 0 to 1
  echoDelaySec: number; // 0.12 to 0.75
  drive: number; // 0 to 1 (warm tape saturation)
  chorusMix: number; // 0 to 1 (modulated stereo shimmer)
  tremoloDepth: number; // 0 to 1
  tremoloRateHz: number; // 1 to 12
  compressorMix: number; // 0 to 1 (studio loudness punch)
  pan: number; // -1 to +1
  autoPan8d: boolean; // sweeping 8D spatial panning
  ambienceKind: StudioAmbienceKind;
  ambienceLevel: number; // 0 to 0.6
  reverse: boolean;
  normalize: boolean;
}

export const DEFAULT_AUDIO_EDIT: AudioEditParams = {
  trimStart: 0,
  trimEnd: 0,
  volume: 1,
  speed: 1,
  fadeInSec: 0,
  fadeOutSec: 0,
  bassDb: 0,
  midDb: 0,
  trebleDb: 0,
  highPassHz: 20,
  lowPassHz: 20000,
  reverbMix: 0,
  echoMix: 0,
  echoDelaySec: 0.34,
  drive: 0,
  chorusMix: 0,
  tremoloDepth: 0,
  tremoloRateHz: 4.5,
  compressorMix: 0,
  pan: 0,
  autoPan8d: false,
  ambienceKind: 'none',
  ambienceLevel: 0.18,
  reverse: false,
  normalize: false,
};

export interface AudioPreset {
  id: string;
  label: string;
  params: Partial<AudioEditParams>;
}

export const AUDIO_PRESETS: AudioPreset[] = [
  { id: 'clean', label: 'Clean', params: { ...DEFAULT_AUDIO_EDIT } },
  {
    id: 'slowed-reverb',
    label: 'Slowed + Reverb',
    params: { speed: 0.84, reverbMix: 0.52, bassDb: 3.5, trebleDb: -2.5, echoMix: 0.16, chorusMix: 0.2 },
  },
  {
    id: 'nightcore',
    label: 'Sped Up',
    params: { speed: 1.24, trebleDb: 3, bassDb: 2, compressorMix: 0.4, reverbMix: 0.08 },
  },
  {
    id: 'lofi-tape',
    label: 'Lo-Fi Tape',
    params: {
      speed: 0.93,
      bassDb: 4,
      midDb: -1.5,
      trebleDb: -6,
      lowPassHz: 4200,
      drive: 0.24,
      reverbMix: 0.3,
      ambienceKind: 'vinyl',
      ambienceLevel: 0.22,
      normalize: true,
    },
  },
  {
    id: '8d-spatial',
    label: '8D Spatial',
    params: { autoPan8d: true, reverbMix: 0.45, chorusMix: 0.28, bassDb: 2.5, normalize: true },
  },
  {
    id: 'deep-bass',
    label: 'Bass Boost',
    params: { bassDb: 9, midDb: -1.5, trebleDb: 1.5, drive: 0.18, compressorMix: 0.65, normalize: true },
  },
  {
    id: 'cathedral',
    label: 'Cathedral',
    params: { reverbMix: 0.82, echoMix: 0.34, echoDelaySec: 0.48, chorusMix: 0.32, trebleDb: -2 },
  },
  {
    id: 'underwater',
    label: 'Underwater',
    params: { lowPassHz: 780, reverbMix: 0.56, chorusMix: 0.4, bassDb: 5, speed: 0.92 },
  },
  {
    id: 'telephone',
    label: 'Telephone',
    params: { highPassHz: 480, lowPassHz: 2600, midDb: 6, drive: 0.32, compressorMix: 0.7 },
  },
  {
    id: 'dream-echo',
    label: 'Dream Echo',
    params: { reverbMix: 0.52, echoMix: 0.48, echoDelaySec: 0.42, chorusMix: 0.42, speed: 0.96 },
  },
  {
    id: 'warm-rain',
    label: 'Rainy Night',
    params: {
      speed: 0.9,
      reverbMix: 0.38,
      lowPassHz: 7500,
      ambienceKind: 'rain',
      ambienceLevel: 0.28,
      bassDb: 2,
    },
  },
  {
    id: 'radio-vintage',
    label: 'Vintage Radio',
    params: {
      highPassHz: 320,
      lowPassHz: 3600,
      drive: 0.42,
      ambienceKind: 'tape',
      ambienceLevel: 0.16,
      compressorMix: 0.6,
    },
  },
  {
    id: 'voice',
    label: 'Voice Crisp',
    params: { highPassHz: 110, bassDb: -2.5, midDb: 4.5, trebleDb: 3.5, compressorMix: 0.55, normalize: true },
  },
  {
    id: 'reverse-fx',
    label: 'Reverse FX',
    params: { reverse: true, reverbMix: 0.38, chorusMix: 0.22, fadeInSec: 0.8, fadeOutSec: 1.2 },
  },
];

export function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const k = Math.max(0, amount) * 55;
  if (k < 0.01) {
    for (let i = 0; i < samples; i++) {
      curve[i] = (i * 2) / samples - 1;
    }
    return curve;
  }
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

/** Synthesizes a subtle seamless ambience texture buffer (rain, vinyl crackle, or tape hiss). */
export function createAmbienceBuffer(
  ctx: BaseAudioContext,
  kind: StudioAmbienceKind,
  durationSec = 4,
): AudioBuffer | null {
  if (kind === 'none') return null;
  const sr = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sr * durationSec));
  const buffer = ctx.createBuffer(2, length, sr);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (kind === 'rain') {
        // Pink-ish soft rain texture
        lastOut = (lastOut + 0.05 * white) / 1.05;
        data[i] = lastOut * 2.1 + white * 0.06;
      } else if (kind === 'vinyl') {
        // Gentle dust hiss + occasional tiny pops
        const pop = Math.random() < 0.0007 ? (Math.random() * 2 - 1) * 0.85 : 0;
        lastOut = (lastOut + 0.08 * white) / 1.08;
        data[i] = lastOut * 0.45 + pop;
      } else {
        // Analog tape hiss
        lastOut = (lastOut + 0.2 * white) / 1.2;
        data[i] = lastOut * 0.55;
      }
    }
  }
  return buffer;
}

export async function decodeAudioToBuffer(source: File | Blob | ArrayBuffer): Promise<AudioBuffer> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const raw = source instanceof ArrayBuffer ? source.slice(0) : await source.arrayBuffer();
    return await ctx.decodeAudioData(raw);
  } finally {
    ctx.close().catch(() => {});
  }
}

export function extractWaveformPeaks(buffer: AudioBuffer, bars = 120): number[] {
  const channel = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / bars));
  const peaks: number[] = [];
  let maxVal = 0.01;

  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    const end = Math.min(channel.length, start + blockSize);
    let peak = 0;
    for (let j = start; j < end; j += Math.max(1, Math.floor(blockSize / 64))) {
      const abs = Math.abs(channel[j]);
      if (abs > peak) peak = abs;
    }
    peaks.push(peak);
    if (peak > maxVal) maxVal = peak;
  }

  return peaks.map((p) => Math.max(0.06, p / maxVal));
}

export function createImpulseResponse(
  ctx: BaseAudioContext,
  durationSec = 2.6,
  decay = 2.3,
): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return impulse;
}

export function buildWorkingBuffer(
  ctx: BaseAudioContext,
  source: AudioBuffer,
  params: AudioEditParams,
): AudioBuffer {
  const sr = source.sampleRate;
  const startSec = Math.max(0, Math.min(source.duration - 0.1, params.trimStart || 0));
  const endSec =
    params.trimEnd > startSec + 0.1
      ? Math.min(source.duration, params.trimEnd)
      : source.duration;

  const hasCut =
    typeof params.cutStart === 'number' &&
    typeof params.cutEnd === 'number' &&
    params.cutEnd > params.cutStart + 0.05 &&
    params.cutStart > startSec &&
    params.cutEnd < endSec;

  const segments: Array<[number, number]> = hasCut
    ? [
        [startSec, params.cutStart!],
        [params.cutEnd!, endSec],
      ]
    : [[startSec, endSec]];

  const totalFrames = Math.max(
    1,
    segments.reduce((acc, [s, e]) => acc + Math.max(0, Math.floor((e - s) * sr)), 0),
  );

  const out = ctx.createBuffer(source.numberOfChannels, totalFrames, sr);
  for (let ch = 0; ch < source.numberOfChannels; ch++) {
    const src = source.getChannelData(ch);
    const dst = out.getChannelData(ch);
    let writeOffset = 0;
    for (const [segStart, segEnd] of segments) {
      const from = Math.max(0, Math.floor(segStart * sr));
      const to = Math.min(src.length, Math.floor(segEnd * sr));
      const len = Math.max(0, to - from);
      dst.set(src.subarray(from, from + len), writeOffset);
      writeOffset += len;
    }
    if (params.reverse) {
      dst.reverse();
    }
  }

  return out;
}

export function getEffectiveDuration(sourceDuration: number, params: AudioEditParams): number {
  const start = Math.max(0, Math.min(sourceDuration, params.trimStart || 0));
  const end =
    params.trimEnd > start + 0.05 ? Math.min(sourceDuration, params.trimEnd) : sourceDuration;
  let len = Math.max(0.1, end - start);
  if (
    typeof params.cutStart === 'number' &&
    typeof params.cutEnd === 'number' &&
    params.cutEnd > params.cutStart &&
    params.cutStart > start &&
    params.cutEnd < end
  ) {
    len = Math.max(0.1, len - (params.cutEnd - params.cutStart));
  }
  return len / Math.max(0.5, Math.min(2, params.speed || 1));
}

function normalizeAudioBuffer(buffer: AudioBuffer, targetPeak = 0.94): void {
  let peak = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const abs = Math.abs(data[i]);
      if (abs > peak) peak = abs;
    }
  }
  if (peak < 0.001) return;
  const gain = targetPeak / peak;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.max(-1, Math.min(1, data[i] * gain));
    }
  }
}

export function encodeWavFromAudioBuffer(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const byteLength = 44 + length * numChannels * 2;
  const arr = new ArrayBuffer(byteLength);
  const view = new DataView(arr);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, byteLength - 8, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, length * numChannels * 2, true);

  const channels = Array.from({ length: numChannels }, (_, i) => buffer.getChannelData(i));
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arr], { type: 'audio/wav' });
}

export async function renderEditedAudioWav(
  source: AudioBuffer,
  params: AudioEditParams,
  onProgress?: (pct: number) => void,
): Promise<Blob> {
  onProgress?.(10);
  const speed = Math.max(0.5, Math.min(2.0, params.speed || 1));
  const tempCtx = new OfflineAudioContext(
    Math.min(2, source.numberOfChannels),
    1,
    source.sampleRate,
  );
  const working = buildWorkingBuffer(tempCtx, source, params);
  const reverbTail = params.reverbMix > 0.02 || params.echoMix > 0.02 ? 1.8 : 0.05;
  const outputDuration = working.duration / speed + reverbTail;
  const outputFrames = Math.max(1, Math.ceil(outputDuration * source.sampleRate));

  const ctx = new OfflineAudioContext(
    Math.min(2, source.numberOfChannels),
    outputFrames,
    source.sampleRate,
  );

  onProgress?.(30);
  const srcNode = ctx.createBufferSource();
  srcNode.buffer = working;
  srcNode.playbackRate.value = speed;

  // High-pass & Low-pass sweep filters
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = Math.max(20, params.highPassHz);

  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = Math.min(20000, params.lowPassHz);

  // 3-Band EQ
  const bass = ctx.createBiquadFilter();
  bass.type = 'lowshelf';
  bass.frequency.value = 180;
  bass.gain.value = params.bassDb;

  const mid = ctx.createBiquadFilter();
  mid.type = 'peaking';
  mid.frequency.value = 1200;
  mid.Q.value = 1.0;
  mid.gain.value = params.midDb;

  const treble = ctx.createBiquadFilter();
  treble.type = 'highshelf';
  treble.frequency.value = 6000;
  treble.gain.value = params.trebleDb;

  // Soft Drive / Tape Saturation
  const shaper = ctx.createWaveShaper();
  shaper.curve = makeDistortionCurve(params.drive);
  shaper.oversample = '2x';

  // Compressor / Loudness punch
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -24 + (1 - params.compressorMix) * 20;
  comp.ratio.value = 1 + params.compressorMix * 8;
  comp.attack.value = 0.008;
  comp.release.value = 0.16;

  // Tremolo Gain Node
  const tremoloGain = ctx.createGain();
  tremoloGain.gain.value = 1;
  if (params.tremoloDepth > 0.02) {
    const tremLfo = ctx.createOscillator();
    const tremDepthGain = ctx.createGain();
    tremLfo.frequency.value = Math.max(0.5, params.tremoloRateHz);
    tremDepthGain.gain.value = params.tremoloDepth * 0.45;
    tremLfo.connect(tremDepthGain).connect(tremoloGain.gain);
    tremoloGain.gain.value = 1 - params.tremoloDepth * 0.45;
    tremLfo.start(0);
  }

  // Stereo Panner + Optional 8D Auto-Pan
  const panner = ctx.createStereoPanner();
  panner.pan.value = Math.max(-1, Math.min(1, params.pan));
  if (params.autoPan8d) {
    const panLfo = ctx.createOscillator();
    const panDepth = ctx.createGain();
    panLfo.frequency.value = 0.16;
    panDepth.gain.value = 0.92;
    panLfo.connect(panDepth).connect(panner.pan);
    panLfo.start(0);
  }

  // Master envelope gain (fades + volume)
  const master = ctx.createGain();
  const vol = Math.max(0, Math.min(2, params.volume));
  const playDur = working.duration / speed;

  if (params.fadeInSec > 0.05) {
    master.gain.setValueAtTime(0.0001, 0);
    master.gain.linearRampToValueAtTime(vol, Math.min(playDur * 0.8, params.fadeInSec));
  } else {
    master.gain.setValueAtTime(vol, 0);
  }
  if (params.fadeOutSec > 0.05) {
    const fadeStart = Math.max(0, playDur - params.fadeOutSec);
    master.gain.setValueAtTime(vol, fadeStart);
    master.gain.linearRampToValueAtTime(0.0001, playDur);
  }

  srcNode
    .connect(hp)
    .connect(lp)
    .connect(bass)
    .connect(mid)
    .connect(treble)
    .connect(shaper)
    .connect(comp)
    .connect(tremoloGain)
    .connect(panner);

  // Dry bus
  const dryGain = ctx.createGain();
  dryGain.gain.value = Math.max(0.25, 1 - params.reverbMix * 0.42);
  panner.connect(dryGain).connect(master);

  // Reverb bus
  if (params.reverbMix > 0.01) {
    const convolver = ctx.createConvolver();
    convolver.buffer = createImpulseResponse(ctx, 2.8, 2.1);
    const wet = ctx.createGain();
    wet.gain.value = params.reverbMix * 0.9;
    panner.connect(convolver).connect(wet).connect(master);
  }

  // Chorus / Shimmer bus
  if (params.chorusMix > 0.01) {
    const chDelay = ctx.createDelay(0.1);
    chDelay.delayTime.value = 0.022;
    const chLfo = ctx.createOscillator();
    const chDepth = ctx.createGain();
    chLfo.frequency.value = 1.4;
    chDepth.gain.value = 0.006;
    chLfo.connect(chDepth).connect(chDelay.delayTime);
    chLfo.start(0);
    const chGain = ctx.createGain();
    chGain.gain.value = params.chorusMix * 0.55;
    panner.connect(chDelay).connect(chGain).connect(master);
  }

  // Stereo Feedback Echo bus
  if (params.echoMix > 0.01) {
    const delay = ctx.createDelay(1.5);
    delay.delayTime.value = Math.max(0.1, Math.min(0.75, params.echoDelaySec || 0.34));
    const fb = ctx.createGain();
    fb.gain.value = Math.min(0.68, 0.28 + params.echoMix * 0.34);
    const echoGain = ctx.createGain();
    echoGain.gain.value = params.echoMix * 0.58;
    panner.connect(delay);
    delay.connect(fb).connect(delay);
    delay.connect(echoGain).connect(master);
  }

  // Built-in Ambience Layer (rain / vinyl / tape hiss)
  if (params.ambienceKind !== 'none' && params.ambienceLevel > 0.01) {
    const ambBuf = createAmbienceBuffer(ctx, params.ambienceKind, 4);
    if (ambBuf) {
      const ambSrc = ctx.createBufferSource();
      ambSrc.buffer = ambBuf;
      ambSrc.loop = true;
      const ambGain = ctx.createGain();
      ambGain.gain.value = params.ambienceLevel;
      ambSrc.connect(ambGain).connect(master);
      ambSrc.start(0);
    }
  }

  master.connect(ctx.destination);
  srcNode.start(0);

  onProgress?.(65);
  const rendered = await ctx.startRendering();
  if (params.normalize) {
    normalizeAudioBuffer(rendered);
  }
  onProgress?.(90);
  const wav = encodeWavFromAudioBuffer(rendered);
  onProgress?.(100);
  return wav;
}
