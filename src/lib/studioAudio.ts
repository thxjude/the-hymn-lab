/**
 * Pure client-side Web Audio DSP & OfflineAudioContext Exporter for Studio Lab.
 * Zero server cost — all trimming, splitting, speed/pitch, EQ, reverb, echo, pan,
 * reverse, normalize, and 16-bit PCM WAV rendering happen locally in the browser.
 */

export interface AudioEditParams {
  trimStart: number; // seconds
  trimEnd: number; // seconds (0 = full length)
  cutStart?: number; // optional middle cut start (relative to full buffer)
  cutEnd?: number; // optional middle cut end
  volume: number; // 0 to 2
  speed: number; // 0.5 to 2.0
  fadeInSec: number; // 0 to 10
  fadeOutSec: number; // 0 to 10
  bassDb: number; // -12 to +12
  midDb: number; // -12 to +12
  trebleDb: number; // -12 to +12
  reverbMix: number; // 0 to 1
  echoMix: number; // 0 to 1
  pan: number; // -1 to +1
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
  reverbMix: 0,
  echoMix: 0,
  pan: 0,
  reverse: false,
  normalize: false,
};

export interface AudioPreset {
  id: string;
  label: string;
  params: Partial<AudioEditParams>;
}

export const AUDIO_PRESETS: AudioPreset[] = [
  {
    id: 'clean',
    label: 'Clean',
    params: { ...DEFAULT_AUDIO_EDIT },
  },
  {
    id: 'slowed-reverb',
    label: 'Slowed + Reverb',
    params: { speed: 0.84, reverbMix: 0.48, bassDb: 3.5, trebleDb: -2.5, echoMix: 0.14 },
  },
  {
    id: 'nightcore',
    label: 'Sped Up',
    params: { speed: 1.24, trebleDb: 3, bassDb: 1.5, reverbMix: 0.08, echoMix: 0 },
  },
  {
    id: 'lofi',
    label: 'Lo-Fi Warm',
    params: { speed: 0.94, bassDb: 4, midDb: -1.5, trebleDb: -6, reverbMix: 0.28, normalize: true },
  },
  {
    id: 'deep-bass',
    label: 'Bass Boost',
    params: { bassDb: 8.5, midDb: -1, trebleDb: 1, normalize: true, reverbMix: 0.06 },
  },
  {
    id: 'voice',
    label: 'Voice Crisp',
    params: { bassDb: -3, midDb: 4.5, trebleDb: 3.5, reverbMix: 0.04, normalize: true },
  },
  {
    id: 'dream-echo',
    label: 'Dream Echo',
    params: { reverbMix: 0.52, echoMix: 0.42, trebleDb: -1.5, speed: 0.96 },
  },
  {
    id: 'reverse-fx',
    label: 'Reverse FX',
    params: { reverse: true, reverbMix: 0.35, fadeInSec: 0.8, fadeOutSec: 1.2 },
  },
];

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
  durationSec = 2.4,
  decay = 2.6,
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

/** Slices a source buffer cleanly (applying optional middle cut + reverse). */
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

/**
 * Renders the full DSP chain offline via OfflineAudioContext and outputs a downloadable WAV Blob.
 */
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

  onProgress?.(35);
  const srcNode = ctx.createBufferSource();
  srcNode.buffer = working;
  srcNode.playbackRate.value = speed;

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

  // Stereo Panner
  const panner = ctx.createStereoPanner();
  panner.pan.value = Math.max(-1, Math.min(1, params.pan));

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

  srcNode.connect(bass).connect(mid).connect(treble).connect(panner);

  // Dry bus
  const dryGain = ctx.createGain();
  dryGain.gain.value = Math.max(0.25, 1 - params.reverbMix * 0.45);
  panner.connect(dryGain).connect(master);

  // Reverb bus
  if (params.reverbMix > 0.01) {
    const convolver = ctx.createConvolver();
    convolver.buffer = createImpulseResponse(ctx, 2.5, 2.4);
    const wet = ctx.createGain();
    wet.gain.value = params.reverbMix * 0.85;
    panner.connect(convolver).connect(wet).connect(master);
  }

  // Stereo Feedback Echo bus
  if (params.echoMix > 0.01) {
    const delay = ctx.createDelay(1.5);
    delay.delayTime.value = 0.34;
    const fb = ctx.createGain();
    fb.gain.value = Math.min(0.65, 0.28 + params.echoMix * 0.3);
    const echoGain = ctx.createGain();
    echoGain.gain.value = params.echoMix * 0.55;
    panner.connect(delay);
    delay.connect(fb).connect(delay);
    delay.connect(echoGain).connect(master);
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
