import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Crop,
  Download,
  Flip,
  FloppyDisk,
  Folder,
  MagicWand,
  MediaImage,
  MusicNote,
  Pause,
  Play,
  Plus,
  Redo,
  Refresh,
  Scissor,
  Search,
  SoundHigh,
  Sparks,
  Star,
  Text,
  Trash,
  Undo,
  Upload,
  VideoCamera,
  Xmark,
} from 'iconoir-react';
import { MoodId, Track } from '../types/music';
import { getAudioBlob } from '../lib/audioDb';
import { audioEngine } from '../lib/audioEngine';
import { formatTime } from '../lib/lrc';
import { searchAudius, searchHearthis } from '../lib/musicProviders';
import { enrichTrackFromMusicBrainz } from '../lib/musicBrainz';
import { LyricSearchResult, plainLyricsToTimedLrc, searchSyncedLyrics } from '../lib/studioApis';
import {
  AUDIO_PRESETS,
  AudioEditParams,
  DEFAULT_AUDIO_EDIT,
  StudioAmbienceKind,
  buildWorkingBuffer,
  createAmbienceBuffer,
  createImpulseResponse,
  decodeAudioToBuffer,
  extractWaveformPeaks,
  getEffectiveDuration,
  makeDistortionCurve,
  renderEditedAudioWav,
} from '../lib/studioAudio';
import {
  ASPECT_DIMENSIONS,
  AspectRatioId,
  CaptionAnimation,
  CaptionPosition,
  CaptionStyle,
  DEFAULT_VIDEO_EDIT,
  FILTER_PRESETS,
  FontStyleId,
  MotionMode,
  OverlayElementId,
  StickerPosition,
  StudioSticker,
  VideoEditParams,
  VisualizerStyle,
  drawStudioFrame,
  exportStudioVideo,
  pickBestVideoMimeType,
} from '../lib/studioVideo';

type StudioMode = 'video' | 'audio';
type InspectorTab = 'media' | 'audio' | 'filters' | 'elements' | 'captions' | 'export';

interface StudioSnapshot {
  audio: AudioEditParams;
  video: VideoEditParams;
}

interface StudioLabViewProps {
  libraryTracks: Track[];
  currentTrack: Track | null;
  isOnline: boolean;
  onSaveEditedAudio: (blob: Blob, title: string, mood: MoodId) => Promise<void>;
  onNotify: (msg: string) => void;
}

const ACCENT_SWATCHES = ['#E6D5B8', '#F4F4F6', '#9CC2C9', '#D69F87', '#A9B89D', '#B6A6D6', '#E88B8B'];
const BG_PAIR_PRESETS: Array<{ label: string; top: string; bottom: string }> = [
  { label: 'Obsidian', top: '#16161D', bottom: '#0A0A0C' },
  { label: 'Midnight', top: '#111827', bottom: '#07090F' },
  { label: 'Espresso', top: '#211815', bottom: '#0B0807' },
  { label: 'Forest', top: '#101D18', bottom: '#060B09' },
  { label: 'Plum', top: '#1D1322', bottom: '#09060C' },
  { label: 'Charcoal', top: '#1F1F24', bottom: '#0D0D10' },
];
const CAPTION_COLORS = ['#F4F4F6', '#E6D5B8', '#FFFFFF', '#A9D6E5', '#F7C59F'];
const ELEMENT_OPTIONS: Array<{ id: OverlayElementId; label: string }> = [
  { id: 'dust', label: 'Dust Motes' },
  { id: 'snow', label: 'Falling Snow' },
  { id: 'sparkles', label: 'Sparkles' },
  { id: 'lightLeak', label: 'Light Leak' },
  { id: 'frame', label: 'Viewfinder' },
  { id: 'grid', label: 'Studio Grid' },
  { id: 'progressBar', label: 'Progress Bar' },
  { id: 'timecode', label: 'Timecode HUD' },
];
const QUICK_STICKERS = ['NOW PLAYING', 'SLOWED + REVERB', 'NEW RELEASE', 'LOOP', 'LIVE SESSION', '✦ MOOD ✦'];

function cloneSnapshot(s: StudioSnapshot): StudioSnapshot {
  return {
    audio: { ...s.audio },
    video: {
      ...s.video,
      elements: [...s.video.elements],
      stickers: s.video.stickers.map((st) => ({ ...st })),
    },
  };
}

function isAudioDirty(p: AudioEditParams): boolean {
  return (
    Math.abs(p.speed - 1) > 0.005 ||
    Math.abs(p.volume - 1) > 0.005 ||
    Math.abs(p.bassDb) > 0.1 ||
    Math.abs(p.midDb) > 0.1 ||
    Math.abs(p.trebleDb) > 0.1 ||
    p.highPassHz > 25 ||
    p.lowPassHz < 19500 ||
    p.reverbMix > 0.01 ||
    p.echoMix > 0.01 ||
    p.drive > 0.01 ||
    p.chorusMix > 0.01 ||
    p.tremoloDepth > 0.01 ||
    p.compressorMix > 0.01 ||
    Math.abs(p.pan) > 0.01 ||
    p.autoPan8d ||
    p.ambienceKind !== 'none' ||
    p.fadeInSec > 0.05 ||
    p.fadeOutSec > 0.05 ||
    p.reverse ||
    p.normalize
  );
}

function sanitizeFileName(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'hymn-lab-studio'
  );
}

export function StudioLabView({
  libraryTracks,
  currentTrack,
  isOnline,
  onSaveEditedAudio,
  onNotify,
}: StudioLabViewProps) {
  const [mode, setMode] = useState<StudioMode>('video');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('media');
  const [projectTitle, setProjectTitle] = useState(() =>
    currentTrack ? `${currentTrack.title} (Edit)` : 'Untitled Studio Edit',
  );
  const [selectedMood, setSelectedMood] = useState<MoodId>(currentTrack?.mood ?? 'calm');

  const initialVideo: VideoEditParams = {
    ...DEFAULT_VIDEO_EDIT,
    elements: [...DEFAULT_VIDEO_EDIT.elements],
    stickers: [],
    titleText: currentTrack?.title ?? '',
    subtitleText: currentTrack?.artist ?? '',
    lrcLyrics: currentTrack?.lrcLyrics ?? '',
  };

  const [audioParams, setAudioParams] = useState<AudioEditParams>({ ...DEFAULT_AUDIO_EDIT });
  const [videoParams, setVideoParams] = useState<VideoEditParams>(initialVideo);
  const historyRef = useRef<StudioSnapshot[]>([
    cloneSnapshot({ audio: DEFAULT_AUDIO_EDIT, video: initialVideo }),
  ]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const audioParamsRef = useRef(audioParams);
  const videoParamsRef = useRef(videoParams);
  audioParamsRef.current = audioParams;
  videoParamsRef.current = videoParams;

  // Media assets
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [audioLabel, setAudioLabel] = useState('');
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [loadingAudio, setLoadingAudio] = useState(false);

  const [imageEl, setImageEl] = useState<HTMLImageElement | null>(null);
  const [imageLabel, setImageLabel] = useState('');
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const [videoLabel, setVideoLabel] = useState('');
  const [videoDuration, setVideoDuration] = useState(0);

  // Playback / preview state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [peakLevel, setPeakLevel] = useState(0);
  const playheadRef = useRef(0);
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;

  // Live audio DSP graph refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const ambSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const ambKindLoadedRef = useRef<StudioAmbienceKind>('none');
  const ambGainRef = useRef<GainNode | null>(null);
  const hpNodeRef = useRef<BiquadFilterNode | null>(null);
  const lpNodeRef = useRef<BiquadFilterNode | null>(null);
  const bassNodeRef = useRef<BiquadFilterNode | null>(null);
  const midNodeRef = useRef<BiquadFilterNode | null>(null);
  const trebleNodeRef = useRef<BiquadFilterNode | null>(null);
  const shaperNodeRef = useRef<WaveShaperNode | null>(null);
  const compNodeRef = useRef<DynamicsCompressorNode | null>(null);
  const tremGainRef = useRef<GainNode | null>(null);
  const tremLfoRef = useRef<OscillatorNode | null>(null);
  const tremDepthRef = useRef<GainNode | null>(null);
  const pannerNodeRef = useRef<StereoPannerNode | null>(null);
  const panLfoDepthRef = useRef<GainNode | null>(null);
  const dryGainRef = useRef<GainNode | null>(null);
  const reverbGainRef = useRef<GainNode | null>(null);
  const chorusGainRef = useRef<GainNode | null>(null);
  const echoDelayRef = useRef<DelayNode | null>(null);
  const echoGainRef = useRef<GainNode | null>(null);
  const echoFeedbackRef = useRef<GainNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const timeDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const startWallMsRef = useRef(0);
  const startOffsetRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  // Canvas & URL refs
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const objectUrlsRef = useRef<string[]>([]);

  // Export state
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatus, setExportStatus] = useState('');
  const abortControllerRef = useRef<AbortController | null>(null);

  // API Search & Stickers
  const [soundQuery, setSoundQuery] = useState('');
  const [soundResults, setSoundResults] = useState<Track[]>([]);
  const [searchingSound, setSearchingSound] = useState(false);
  const [lyricQuery, setLyricQuery] = useState(currentTrack?.title ?? '');
  const [lyricResults, setLyricResults] = useState<LyricSearchResult[]>([]);
  const [searchingLyrics, setSearchingLyrics] = useState(false);
  const [fetchingCover, setFetchingCover] = useState(false);
  const [middleCutEnabled, setMiddleCutEnabled] = useState(false);
  const [stickerDraft, setStickerDraft] = useState('');
  const [stickerPos, setStickerPos] = useState<StickerPosition>('top-right');

  // File input refs
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const projectImportRef = useRef<HTMLInputElement | null>(null);

  const baseDurationSec = useMemo(() => {
    if (audioBuffer) return audioBuffer.duration;
    if (videoDuration > 0) return videoDuration;
    return 15;
  }, [audioBuffer, videoDuration]);

  const effectiveDurationSec = useMemo(() => {
    if (audioBuffer) return getEffectiveDuration(audioBuffer.duration, audioParams);
    if (videoDuration > 0) {
      const start = Math.max(0, Math.min(videoDuration, audioParams.trimStart || 0));
      const end =
        audioParams.trimEnd > start + 0.1
          ? Math.min(videoDuration, audioParams.trimEnd)
          : videoDuration;
      return Math.max(0.5, (end - start) / Math.max(0.5, Math.min(2, audioParams.speed || 1)));
    }
    return 15;
  }, [audioBuffer, audioParams, videoDuration]);

  const effectiveDurationRef = useRef(effectiveDurationSec);
  effectiveDurationRef.current = effectiveDurationSec;

  const trackObjectUrl = useCallback((url: string) => {
    objectUrlsRef.current.push(url);
    return url;
  }, []);

  const pushHistory = useCallback(
    (nextAudio: AudioEditParams, nextVideo: VideoEditParams) => {
      const sliced = historyRef.current.slice(0, historyIndex + 1);
      sliced.push(cloneSnapshot({ audio: nextAudio, video: nextVideo }));
      if (sliced.length > 40) sliced.shift();
      historyRef.current = sliced;
      setHistoryIndex(sliced.length - 1);
    },
    [historyIndex],
  );

  const updateAudio = useCallback(
    (patch: Partial<AudioEditParams>, commit = false) => {
      setAudioParams((prev) => {
        const next = { ...prev, ...patch };
        if (commit) pushHistory(next, videoParamsRef.current);
        return next;
      });
    },
    [pushHistory],
  );

  const updateVideo = useCallback(
    (patch: Partial<VideoEditParams>, commit = false) => {
      setVideoParams((prev) => {
        const next = { ...prev, ...patch };
        if (commit) pushHistory(audioParamsRef.current, next);
        return next;
      });
    },
    [pushHistory],
  );

  const handleUndo = useCallback(() => {
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    const snap = cloneSnapshot(historyRef.current[nextIdx]);
    setHistoryIndex(nextIdx);
    setAudioParams(snap.audio);
    setVideoParams(snap.video);
  }, [historyIndex]);

  const handleRedo = useCallback(() => {
    if (historyIndex >= historyRef.current.length - 1) return;
    const nextIdx = historyIndex + 1;
    const snap = cloneSnapshot(historyRef.current[nextIdx]);
    setHistoryIndex(nextIdx);
    setAudioParams(snap.audio);
    setVideoParams(snap.video);
  }, [historyIndex]);

  const handleResetEdits = useCallback(() => {
    const nextAudio = { ...DEFAULT_AUDIO_EDIT };
    const nextVideo: VideoEditParams = {
      ...DEFAULT_VIDEO_EDIT,
      elements: [...DEFAULT_VIDEO_EDIT.elements],
      stickers: [],
      titleText: videoParamsRef.current.titleText,
      subtitleText: videoParamsRef.current.subtitleText,
      lrcLyrics: videoParamsRef.current.lrcLyrics,
    };
    setMiddleCutEnabled(false);
    setAudioParams(nextAudio);
    setVideoParams(nextVideo);
    pushHistory(nextAudio, nextVideo);
    onNotify('Reset Studio edits to clean defaults.');
  }, [onNotify, pushHistory]);

  const loadCoverImageUrl = useCallback(
    (url: string, label: string, isBlob = false) => {
      const tryLoad = (withCors: boolean) => {
        const img = new Image();
        if (withCors && !isBlob) img.crossOrigin = 'anonymous';
        img.onload = () => {
          setImageEl(img);
          setImageLabel(label);
          if (videoEl) {
            videoEl.pause();
            setVideoEl(null);
            setVideoLabel('');
            setVideoDuration(0);
          }
          if (!withCors && !isBlob) {
            onNotify('Image loaded for preview (source restricts direct video export).');
          }
        };
        img.onerror = () => {
          if (withCors && !isBlob) tryLoad(false);
          else onNotify('Could not load that image.');
        };
        img.src = url;
      };
      tryLoad(true);
    },
    [onNotify, videoEl],
  );

  const stopAmbience = useCallback(() => {
    if (ambSourceRef.current) {
      try {
        ambSourceRef.current.stop();
        ambSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      ambSourceRef.current = null;
      ambKindLoadedRef.current = 'none';
    }
  }, []);

  const stopLiveAudio = useCallback(() => {
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.onended = null;
        sourceNodeRef.current.stop();
        sourceNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      sourceNodeRef.current = null;
    }
    stopAmbience();
    if (videoEl) videoEl.pause();
    isPlayingRef.current = false;
    setIsPlaying(false);
    setPeakLevel(0);
  }, [stopAmbience, videoEl]);

  const ensureAudioGraph = useCallback(() => {
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      return audioCtxRef.current;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 20;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 20000;

    const bass = ctx.createBiquadFilter();
    bass.type = 'lowshelf';
    bass.frequency.value = 180;

    const mid = ctx.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = 1200;
    mid.Q.value = 1.0;

    const treble = ctx.createBiquadFilter();
    treble.type = 'highshelf';
    treble.frequency.value = 6000;

    const shaper = ctx.createWaveShaper();
    shaper.curve = makeDistortionCurve(0);
    shaper.oversample = '2x';

    const comp = ctx.createDynamicsCompressor();

    const tremGain = ctx.createGain();
    tremGain.gain.value = 1;
    const tremLfo = ctx.createOscillator();
    const tremDepth = ctx.createGain();
    tremLfo.frequency.value = 4.5;
    tremDepth.gain.value = 0;
    tremLfo.connect(tremDepth).connect(tremGain.gain);
    tremLfo.start();

    const panner = ctx.createStereoPanner();
    const panLfo = ctx.createOscillator();
    const panLfoDepth = ctx.createGain();
    panLfo.frequency.value = 0.16;
    panLfoDepth.gain.value = 0;
    panLfo.connect(panLfoDepth).connect(panner.pan);
    panLfo.start();

    const dryGain = ctx.createGain();

    const convolver = ctx.createConvolver();
    convolver.buffer = createImpulseResponse(ctx, 2.8, 2.1);
    const reverbGain = ctx.createGain();

    const chorusDelay = ctx.createDelay(0.1);
    chorusDelay.delayTime.value = 0.022;
    const chLfo = ctx.createOscillator();
    const chDepth = ctx.createGain();
    chLfo.frequency.value = 1.4;
    chDepth.gain.value = 0.006;
    chLfo.connect(chDepth).connect(chorusDelay.delayTime);
    chLfo.start();
    const chorusGain = ctx.createGain();
    chorusGain.gain.value = 0;

    const echoDelay = ctx.createDelay(1.5);
    echoDelay.delayTime.value = 0.34;
    const echoFb = ctx.createGain();
    const echoGain = ctx.createGain();

    const ambGain = ctx.createGain();
    ambGain.gain.value = 0;

    const master = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;

    hp.connect(lp)
      .connect(bass)
      .connect(mid)
      .connect(treble)
      .connect(shaper)
      .connect(comp)
      .connect(tremGain)
      .connect(panner);
    panner.connect(dryGain).connect(master);
    panner.connect(convolver).connect(reverbGain).connect(master);
    panner.connect(chorusDelay).connect(chorusGain).connect(master);
    panner.connect(echoDelay);
    echoDelay.connect(echoFb).connect(echoDelay);
    echoDelay.connect(echoGain).connect(master);
    ambGain.connect(master);
    master.connect(analyser).connect(ctx.destination);

    audioCtxRef.current = ctx;
    hpNodeRef.current = hp;
    lpNodeRef.current = lp;
    bassNodeRef.current = bass;
    midNodeRef.current = mid;
    trebleNodeRef.current = treble;
    shaperNodeRef.current = shaper;
    compNodeRef.current = comp;
    tremGainRef.current = tremGain;
    tremLfoRef.current = tremLfo;
    tremDepthRef.current = tremDepth;
    pannerNodeRef.current = panner;
    panLfoDepthRef.current = panLfoDepth;
    dryGainRef.current = dryGain;
    reverbGainRef.current = reverbGain;
    chorusGainRef.current = chorusGain;
    echoDelayRef.current = echoDelay;
    echoGainRef.current = echoGain;
    echoFeedbackRef.current = echoFb;
    ambGainRef.current = ambGain;
    masterGainRef.current = master;
    analyserRef.current = analyser;
    freqDataRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    timeDataRef.current = new Uint8Array(new ArrayBuffer(analyser.fftSize));
    return ctx;
  }, []);

  const syncAmbienceSource = useCallback(
    (ctx: AudioContext, kind: StudioAmbienceKind, level: number) => {
      if (!ambGainRef.current) return;
      if (kind === 'none' || !isPlayingRef.current) {
        stopAmbience();
        ambGainRef.current.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
        return;
      }
      if (ambKindLoadedRef.current !== kind) {
        stopAmbience();
        const buf = createAmbienceBuffer(ctx, kind, 4);
        if (buf) {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.loop = true;
          src.connect(ambGainRef.current);
          src.start();
          ambSourceRef.current = src;
          ambKindLoadedRef.current = kind;
        }
      }
      ambGainRef.current.gain.setTargetAtTime(level, ctx.currentTime, 0.06);
    },
    [stopAmbience],
  );

  // Sync every DSP slider live into Web Audio nodes
  useEffect(() => {
    const ctx = audioCtxRef.current;
    if (!ctx || ctx.state === 'closed') return;
    const t = ctx.currentTime;
    hpNodeRef.current?.frequency.setTargetAtTime(Math.max(20, audioParams.highPassHz), t, 0.04);
    lpNodeRef.current?.frequency.setTargetAtTime(Math.min(20000, audioParams.lowPassHz), t, 0.04);
    bassNodeRef.current?.gain.setTargetAtTime(audioParams.bassDb, t, 0.03);
    midNodeRef.current?.gain.setTargetAtTime(audioParams.midDb, t, 0.03);
    trebleNodeRef.current?.gain.setTargetAtTime(audioParams.trebleDb, t, 0.03);
    if (shaperNodeRef.current) {
      shaperNodeRef.current.curve = makeDistortionCurve(audioParams.drive);
    }
    if (compNodeRef.current) {
      compNodeRef.current.threshold.setTargetAtTime(-24 + (1 - audioParams.compressorMix) * 20, t, 0.05);
      compNodeRef.current.ratio.setTargetAtTime(1 + audioParams.compressorMix * 8, t, 0.05);
    }
    tremLfoRef.current?.frequency.setTargetAtTime(Math.max(0.5, audioParams.tremoloRateHz), t, 0.05);
    tremDepthRef.current?.gain.setTargetAtTime(audioParams.tremoloDepth * 0.45, t, 0.05);
    tremGainRef.current?.gain.setTargetAtTime(1 - audioParams.tremoloDepth * 0.45, t, 0.05);

    pannerNodeRef.current?.pan.setTargetAtTime(Math.max(-1, Math.min(1, audioParams.pan)), t, 0.04);
    panLfoDepthRef.current?.gain.setTargetAtTime(audioParams.autoPan8d ? 0.9 : 0, t, 0.08);

    dryGainRef.current?.gain.setTargetAtTime(Math.max(0.25, 1 - audioParams.reverbMix * 0.42), t, 0.03);
    reverbGainRef.current?.gain.setTargetAtTime(audioParams.reverbMix * 0.9, t, 0.03);
    chorusGainRef.current?.gain.setTargetAtTime(audioParams.chorusMix * 0.55, t, 0.04);
    echoDelayRef.current?.delayTime.setTargetAtTime(Math.max(0.1, Math.min(0.75, audioParams.echoDelaySec)), t, 0.05);
    echoGainRef.current?.gain.setTargetAtTime(audioParams.echoMix * 0.58, t, 0.03);
    echoFeedbackRef.current?.gain.setTargetAtTime(Math.min(0.68, 0.28 + audioParams.echoMix * 0.34), t, 0.03);
    masterGainRef.current?.gain.setTargetAtTime(Math.max(0, Math.min(2, audioParams.volume)), t, 0.03);
    if (sourceNodeRef.current) {
      sourceNodeRef.current.playbackRate.setTargetAtTime(Math.max(0.5, Math.min(2, audioParams.speed)), t, 0.04);
    }
    syncAmbienceSource(ctx, audioParams.ambienceKind, audioParams.ambienceLevel);
  }, [audioParams, syncAmbienceSource]);

  const startPreviewFrom = useCallback(
    async (offsetSec: number) => {
      audioEngine.pause();
      const dur = effectiveDurationRef.current;
      const clamped = Math.max(0, Math.min(Math.max(0, dur - 0.05), offsetSec));
      startOffsetRef.current = clamped;
      playheadRef.current = clamped;
      setPlayheadSec(clamped);

      if (videoEl) {
        try {
          const trimStart = Math.max(0, audioParamsRef.current.trimStart || 0);
          videoEl.currentTime = Math.min(videoEl.duration || dur, trimStart + clamped * audioParamsRef.current.speed);
          videoEl.muted = Boolean(audioBuffer);
          await videoEl.play().catch(() => {});
        } catch {
          // ignore
        }
      }

      if (audioBuffer) {
        stopLiveAudio();
        const ctx = ensureAudioGraph();
        await ctx.resume().catch(() => {});
        const working = buildWorkingBuffer(ctx, audioBuffer, audioParamsRef.current);
        const speed = Math.max(0.5, Math.min(2, audioParamsRef.current.speed || 1));
        const bufOffset = Math.min(Math.max(0, working.duration - 0.02), clamped * speed);

        const src = ctx.createBufferSource();
        src.buffer = working;
        src.playbackRate.value = speed;
        src.connect(hpNodeRef.current!);
        src.onended = () => {
          if (sourceNodeRef.current === src) {
            sourceNodeRef.current = null;
            stopAmbience();
            isPlayingRef.current = false;
            setIsPlaying(false);
            setPeakLevel(0);
            playheadRef.current = 0;
            setPlayheadSec(0);
            if (videoEl) videoEl.pause();
          }
        };
        sourceNodeRef.current = src;
        startWallMsRef.current = performance.now();
        isPlayingRef.current = true;
        setIsPlaying(true);
        syncAmbienceSource(ctx, audioParamsRef.current.ambienceKind, audioParamsRef.current.ambienceLevel);
        src.start(0, bufOffset);
      } else {
        startWallMsRef.current = performance.now();
        isPlayingRef.current = true;
        setIsPlaying(true);
      }
    },
    [audioBuffer, ensureAudioGraph, stopAmbience, stopLiveAudio, syncAmbienceSource, videoEl],
  );

  const handleTogglePlay = useCallback(() => {
    if (isPlayingRef.current) {
      stopLiveAudio();
    } else {
      const startAt = playheadRef.current >= effectiveDurationRef.current - 0.1 ? 0 : playheadRef.current;
      void startPreviewFrom(startAt);
    }
  }, [startPreviewFrom, stopLiveAudio]);

  const handleSeek = useCallback(
    (sec: number) => {
      const clamped = Math.max(0, Math.min(effectiveDurationRef.current, sec));
      playheadRef.current = clamped;
      setPlayheadSec(clamped);
      if (isPlayingRef.current) {
        void startPreviewFrom(clamped);
      } else if (videoEl) {
        const trimStart = Math.max(0, audioParamsRef.current.trimStart || 0);
        videoEl.currentTime = Math.min(videoEl.duration || clamped, trimStart + clamped);
      }
    },
    [startPreviewFrom, videoEl],
  );

  // Keyboard shortcuts (Space, Ctrl/Cmd+Z, Ctrl/Cmd+Y, Home)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Home') {
        handleSeek(0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRedo, handleSeek, handleTogglePlay, handleUndo]);

  const renderCanvasAt = useCallback(
    (timeSec: number) => {
      const canvas = previewCanvasRef.current;
      if (!canvas) return;
      const dims = ASPECT_DIMENSIONS[videoParamsRef.current.aspectRatio];
      if (canvas.width !== dims.width || canvas.height !== dims.height) {
        canvas.width = dims.width;
        canvas.height = dims.height;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      let energy = isPlayingRef.current ? 0.35 : 0.22;
      let bands: number[] | undefined;
      if (isPlayingRef.current && analyserRef.current && freqDataRef.current) {
        analyserRef.current.getByteFrequencyData(freqDataRef.current);
        let sum = 0;
        const b: number[] = [];
        const step = Math.max(1, Math.floor(freqDataRef.current.length / 32));
        for (let i = 0; i < 32; i++) {
          let s = 0;
          for (let j = 0; j < step; j++) s += freqDataRef.current[i * step + j] ?? 0;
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
        timeSec,
        totalDurationSec: effectiveDurationRef.current,
        params: videoParamsRef.current,
        image: imageEl,
        video: videoEl,
        energy,
        bands,
      });
    },
    [imageEl, videoEl],
  );

  useEffect(() => {
    let lastUiSyncMs = 0;
    const tick = (now: number) => {
      if (isPlayingRef.current) {
        const elapsedSec = (now - startWallMsRef.current) / 1000;
        const nextPos = Math.min(effectiveDurationRef.current, startOffsetRef.current + elapsedSec);
        playheadRef.current = nextPos;
        if (now - lastUiSyncMs > 120) {
          setPlayheadSec(nextPos);
          if (analyserRef.current && timeDataRef.current) {
            analyserRef.current.getByteTimeDomainData(timeDataRef.current);
            let peak = 0;
            for (let i = 0; i < timeDataRef.current.length; i++) {
              const v = Math.abs(timeDataRef.current[i] - 128) / 128;
              if (v > peak) peak = v;
            }
            setPeakLevel(Math.min(1, peak * 1.4));
          }
          lastUiSyncMs = now;
        }
        if (nextPos >= effectiveDurationRef.current && !audioBuffer) {
          stopLiveAudio();
          playheadRef.current = 0;
          setPlayheadSec(0);
        }
      }
      renderCanvasAt(playheadRef.current);
      if (isPlayingRef.current) {
        rafRef.current = window.requestAnimationFrame(tick);
      }
    };

    if (isPlaying) rafRef.current = window.requestAnimationFrame(tick);
    else renderCanvasAt(playheadRef.current);

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [audioBuffer, isPlaying, renderCanvasAt, stopLiveAudio]);

  useEffect(() => {
    if (!isPlaying) renderCanvasAt(playheadRef.current);
  }, [isPlaying, renderCanvasAt, videoParams, audioParams, imageEl, videoEl]);

  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const peaks =
      waveformPeaks.length > 0
        ? waveformPeaks
        : Array.from({ length: 108 }, (_, i) => 0.16 + 0.14 * Math.abs(Math.sin(i * 0.35)));
    const count = peaks.length;
    const slotW = w / count;
    const barW = Math.max(2, slotW - 2);
    const dur = Math.max(0.1, baseDurationSec);
    const trimStartRatio = Math.max(0, Math.min(1, (audioParams.trimStart || 0) / dur));
    const trimEndRatio =
      audioParams.trimEnd > (audioParams.trimStart || 0) + 0.05
        ? Math.min(1, audioParams.trimEnd / dur)
        : 1;
    const hasCut =
      middleCutEnabled &&
      typeof audioParams.cutStart === 'number' &&
      typeof audioParams.cutEnd === 'number' &&
      audioParams.cutEnd > audioParams.cutStart;
    const cutStartRatio = hasCut ? audioParams.cutStart! / dur : -1;
    const cutEndRatio = hasCut ? audioParams.cutEnd! / dur : -1;

    for (let i = 0; i < count; i++) {
      const ratio = i / count;
      const inTrim = ratio >= trimStartRatio && ratio <= trimEndRatio;
      const inCut = hasCut && ratio >= cutStartRatio && ratio <= cutEndRatio;
      const barH = Math.max(6, peaks[i] * (h - 16));
      const x = i * slotW + 1;
      const y = (h - barH) / 2;

      if (inCut) ctx.fillStyle = 'rgba(244,63,94,0.38)';
      else if (inTrim) ctx.fillStyle = waveformPeaks.length > 0 ? videoParams.accentHex : 'rgba(230,213,184,0.28)';
      else ctx.fillStyle = 'rgba(148,148,160,0.2)';

      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, 2);
      ctx.fill();
    }
  }, [audioParams.cutEnd, audioParams.cutStart, audioParams.trimEnd, audioParams.trimStart, baseDurationSec, middleCutEnabled, videoParams.accentHex, waveformPeaks]);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      try {
        sourceNodeRef.current?.stop();
        ambSourceRef.current?.stop();
      } catch {
        // ignore
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
      abortControllerRef.current?.abort();
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const loadAudioBlob = useCallback(
    async (blob: Blob, label: string, suggestedMood?: MoodId) => {
      setLoadingAudio(true);
      stopLiveAudio();
      try {
        const buffer = await decodeAudioToBuffer(blob);
        setAudioBuffer(buffer);
        setAudioLabel(label);
        setWaveformPeaks(extractWaveformPeaks(buffer, 108));
        setMiddleCutEnabled(false);
        setAudioParams((prev) => ({
          ...prev,
          trimStart: 0,
          trimEnd: Math.round(buffer.duration * 10) / 10,
          cutStart: undefined,
          cutEnd: undefined,
        }));
        playheadRef.current = 0;
        setPlayheadSec(0);
        if (suggestedMood) setSelectedMood(suggestedMood);
        onNotify(`Loaded audio "${label}" (${formatTime(buffer.duration)}).`);
      } catch {
        onNotify('Could not decode that audio file. Try MP3, WAV, M4A, or OGG.');
      } finally {
        setLoadingAudio(false);
      }
    },
    [onNotify, stopLiveAudio],
  );

  const handleLoadLibraryTrack = useCallback(
    async (track: Track) => {
      setProjectTitle(`${track.title} (Edit)`);
      setSelectedMood(track.mood);
      setLyricQuery(track.title);
      updateVideo(
        {
          titleText: track.title,
          subtitleText: track.artist,
          lrcLyrics: track.lrcLyrics ?? videoParamsRef.current.lrcLyrics,
        },
        true,
      );
      if (track.artworkUrl) loadCoverImageUrl(track.artworkUrl, `${track.title} cover`);

      if (track.localBlobKey) {
        const blob = await getAudioBlob(track.localBlobKey);
        if (blob) {
          await loadAudioBlob(blob, track.title, track.mood);
          return;
        }
      }
      if (track.audioUrl) {
        setLoadingAudio(true);
        try {
          const res = await fetch(track.audioUrl);
          if (!res.ok) throw new Error('fetch failed');
          const blob = await res.blob();
          await loadAudioBlob(blob, track.title, track.mood);
        } catch {
          onNotify('This stream restricts direct editing — upload an MP3/WAV or pick an Audius track.');
        } finally {
          setLoadingAudio(false);
        }
        return;
      }
      onNotify('Upload a local MP3/WAV or select a Device Vault/Audius track to edit audio.');
    },
    [loadAudioBlob, loadCoverImageUrl, onNotify, updateVideo],
  );

  useEffect(() => {
    if (currentTrack?.artworkUrl && !imageEl && !videoEl) {
      loadCoverImageUrl(currentTrack.artworkUrl, `${currentTrack.title} cover`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAudioFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const baseName = file.name.replace(/\.[^.]+$/, '');
    setProjectTitle(`${baseName} (Edit)`);
    setLyricQuery(baseName);
    if (!videoParams.titleText) updateVideo({ titleText: baseName });
    void loadAudioBlob(file, file.name);
  };

  const handleImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const url = trackObjectUrl(URL.createObjectURL(file));
    loadCoverImageUrl(url, file.name, true);
    onNotify(`Loaded image "${file.name}".`);
  };

  const handleVideoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    stopLiveAudio();
    const url = trackObjectUrl(URL.createObjectURL(file));
    const vid = document.createElement('video');
    vid.src = url;
    vid.playsInline = true;
    vid.preload = 'auto';
    vid.muted = Boolean(audioBuffer);
    vid.onloadedmetadata = () => {
      setVideoEl(vid);
      setVideoLabel(file.name);
      setVideoDuration(Number.isFinite(vid.duration) ? vid.duration : 0);
      setImageEl(null);
      setImageLabel('');
      if (!audioBuffer) {
        setAudioParams((prev) => ({
          ...prev,
          trimStart: 0,
          trimEnd: Math.round((vid.duration || 15) * 10) / 10,
        }));
      }
      onNotify(`Loaded video "${file.name}" (${formatTime(vid.duration || 0)}).`);
    };
    vid.onerror = () => onNotify('Could not load that video file.');
  };

  const handleSearchSoundtracks = async () => {
    const q = soundQuery.trim();
    if (!isOnline) {
      onNotify('Connect to the internet to search free soundtracks.');
      return;
    }
    setSearchingSound(true);
    try {
      const [aud, ht] = await Promise.allSettled([
        searchAudius(q, 8, 1),
        searchHearthis(q, 6, 1),
      ]);
      const merged: Track[] = [
        ...(aud.status === 'fulfilled' ? aud.value : []),
        ...(ht.status === 'fulfilled' ? ht.value : []),
      ];
      setSoundResults(merged.slice(0, 12));
      if (merged.length === 0) onNotify('No free soundtracks matched that search.');
    } catch {
      onNotify('Soundtrack search unavailable right now.');
    } finally {
      setSearchingSound(false);
    }
  };

  const handleSearchLyrics = async () => {
    const q = lyricQuery.trim();
    if (q.length < 2) {
      onNotify('Enter a song title or artist to find synced lyrics.');
      return;
    }
    if (!isOnline) {
      onNotify('Connect to the internet to fetch synced lyrics.');
      return;
    }
    setSearchingLyrics(true);
    try {
      const rows = await searchSyncedLyrics(q);
      setLyricResults(rows);
      if (rows.length === 0) onNotify('No lyrics found on LRCLIB for that query.');
    } catch {
      onNotify('Could not reach LRCLIB lyrics API right now.');
    } finally {
      setSearchingLyrics(false);
    }
  };

  const handleFetchCover = async () => {
    const title = videoParams.titleText.trim() || projectTitle.replace(/\(edit\)/i, '').trim();
    if (!title) {
      onNotify('Enter a track title first to fetch album cover art.');
      return;
    }
    if (!isOnline) {
      onNotify('Connect to the internet to fetch album art.');
      return;
    }
    setFetchingCover(true);
    try {
      const meta = await enrichTrackFromMusicBrainz(title, videoParams.subtitleText.trim());
      if (meta?.artworkUrl) {
        loadCoverImageUrl(meta.artworkUrl, `${meta.title || title} cover`);
        onNotify(`Loaded official cover art for "${meta.title || title}".`);
      } else {
        onNotify('No official album cover found — try adding an artist subtitle or upload an image.');
      }
    } finally {
      setFetchingCover(false);
    }
  };

  const handleToggleMiddleCut = () => {
    if (!audioBuffer && videoDuration <= 1) {
      onNotify('Load an audio or video clip first to split & cut.');
      return;
    }
    if (middleCutEnabled) {
      setMiddleCutEnabled(false);
      updateAudio({ cutStart: undefined, cutEnd: undefined }, true);
      onNotify('Removed middle cut.');
      return;
    }
    const start = Math.max(0, audioParams.trimStart || 0);
    const end =
      audioParams.trimEnd > start + 0.5 ? Math.min(baseDurationSec, audioParams.trimEnd) : baseDurationSec;
    const span = end - start;
    if (span < 1.5) {
      onNotify('Trim range is too short to split a middle section.');
      return;
    }
    setMiddleCutEnabled(true);
    updateAudio(
      {
        cutStart: Math.round((start + span * 0.35) * 10) / 10,
        cutEnd: Math.round((start + span * 0.65) * 10) / 10,
      },
      true,
    );
    onNotify('Split active — adjust Cut Start / Cut End to remove a middle section.');
  };

  const toggleElement = (elId: OverlayElementId) => {
    const exists = videoParams.elements.includes(elId);
    const next = exists
      ? videoParams.elements.filter((x) => x !== elId)
      : [...videoParams.elements, elId];
    updateVideo({ elements: next }, true);
  };

  const addSticker = (text: string, style: 'pill' | 'plain' = 'pill') => {
    const cleaned = text.trim().slice(0, 26);
    if (!cleaned) return;
    if (videoParams.stickers.length >= 6) {
      onNotify('Up to 6 stickers per scene — remove one first.');
      return;
    }
    const next: StudioSticker[] = [
      ...videoParams.stickers,
      { id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, text: cleaned, position: stickerPos, style },
    ];
    updateVideo({ stickers: next }, true);
    setStickerDraft('');
  };

  const removeSticker = (id: string) => {
    updateVideo({ stickers: videoParams.stickers.filter((s) => s.id !== id) }, true);
  };

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const handleCaptureSnapshot = () => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          onNotify('Could not capture snapshot frame.');
          return;
        }
        triggerDownload(blob, `${sanitizeFileName(projectTitle)}-frame.png`);
        onNotify('Saved PNG thumbnail frame!');
      }, 'image/png');
    } catch {
      onNotify('External image restricts PNG capture — upload a local image instead.');
    }
  };

  const handleSaveProjectJson = () => {
    const payload = {
      app: 'the-hymn-lab-studio',
      version: 2,
      title: projectTitle,
      mood: selectedMood,
      audio: audioParams,
      video: videoParams,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    triggerDownload(blob, `${sanitizeFileName(projectTitle)}.hymnstudio.json`);
    onNotify('Saved Studio project JSON.');
  };

  const handleImportProjectJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as {
        title?: string;
        mood?: MoodId;
        audio?: Partial<AudioEditParams>;
        video?: Partial<VideoEditParams>;
      };
      if (parsed.title) setProjectTitle(String(parsed.title).slice(0, 80));
      if (parsed.mood) setSelectedMood(parsed.mood);
      const nextAudio = { ...DEFAULT_AUDIO_EDIT, ...(parsed.audio ?? {}) };
      const nextVideo = {
        ...DEFAULT_VIDEO_EDIT,
        ...(parsed.video ?? {}),
        elements: Array.isArray(parsed.video?.elements) ? parsed.video!.elements : [...DEFAULT_VIDEO_EDIT.elements],
        stickers: Array.isArray(parsed.video?.stickers) ? parsed.video!.stickers : [],
      };
      setAudioParams(nextAudio);
      setVideoParams(nextVideo);
      pushHistory(nextAudio, nextVideo);
      onNotify('Loaded Studio project preset!');
    } catch {
      onNotify('Invalid Studio project JSON file.');
    }
  };

  const handleExportAudio = async (saveToVault: boolean) => {
    if (!audioBuffer) {
      onNotify('Load an audio file or soundtrack first.');
      return;
    }
    stopLiveAudio();
    setExporting(true);
    setExportProgress(5);
    setExportStatus('Rendering studio audio locally…');
    try {
      const wavBlob = await renderEditedAudioWav(audioBuffer, audioParams, (pct) => setExportProgress(pct));
      if (saveToVault) {
        await onSaveEditedAudio(wavBlob, projectTitle.trim() || 'Studio Edit', selectedMood);
      } else {
        triggerDownload(wavBlob, `${sanitizeFileName(projectTitle)}.wav`);
        onNotify('Downloaded edited 16-bit WAV audio.');
      }
    } catch {
      onNotify('Audio render failed — try a shorter trim range.');
    } finally {
      setExporting(false);
      setExportProgress(0);
      setExportStatus('');
    }
  };

  const handleExportVideo = async () => {
    stopLiveAudio();
    const ac = new AbortController();
    abortControllerRef.current = ac;
    setExporting(true);
    setExportProgress(0);
    setExportStatus('Preparing studio video render…');

    try {
      let processedAudio: AudioBuffer | null = audioBuffer;
      if (
        audioBuffer &&
        (isAudioDirty(audioParams) ||
          audioParams.trimStart > 0.05 ||
          (audioParams.trimEnd > 0 && audioParams.trimEnd < audioBuffer.duration - 0.1) ||
          middleCutEnabled)
      ) {
        setExportStatus('Applying audio FX & ambience…');
        const wavBlob = await renderEditedAudioWav(audioBuffer, audioParams, (p) => {
          setExportProgress(Math.round(p * 0.25));
        });
        if (ac.signal.aborted) return;
        processedAudio = await decodeAudioToBuffer(wavBlob);
      }

      const exportDur = processedAudio ? Math.min(180, processedAudio.duration) : Math.min(180, effectiveDurationSec);
      const videoInfo = pickBestVideoMimeType();
      setExportStatus(`Recording ${videoInfo.ext.toUpperCase()} (${Math.round(exportDur)}s)…`);

      const { blob, ext } = await exportStudioVideo({
        params: videoParams,
        durationSec: exportDur,
        videoTrimStartSec: audioParams.trimStart || 0,
        image: imageEl,
        video: videoEl,
        audioBuffer: processedAudio,
        audioSpeed: 1,
        onProgress: (pct) => {
          setExportProgress(audioBuffer ? 25 + Math.round(pct * 0.75) : pct);
        },
        abortSignal: ac.signal,
      });

      if (ac.signal.aborted) {
        onNotify('Video export cancelled.');
        return;
      }

      triggerDownload(blob, `${sanitizeFileName(projectTitle)}.${ext}`);
      onNotify(`Exported ${ext.toUpperCase()} video (${Math.round((blob.size / 1024 / 1024) * 10) / 10} MB).`);
    } catch (err) {
      const msg =
        err instanceof Error && /tainted|security/i.test(err.message)
          ? 'External image blocks export — upload an image from your device.'
          : 'Video export failed on this browser. Try Chrome or Edge.';
      onNotify(msg);
    } finally {
      setExporting(false);
      setExportProgress(0);
      setExportStatus('');
      abortControllerRef.current = null;
    }
  };

  const dims = ASPECT_DIMENSIONS[videoParams.aspectRatio];
  const exportFormat = pickBestVideoMimeType().ext.toUpperCase();
  const playheadPct = effectiveDurationSec > 0 ? Math.min(100, (playheadSec / effectiveDurationSec) * 100) : 0;
  const vaultEditableTracks = useMemo(
    () => libraryTracks.filter((t) => Boolean(t.localBlobKey || t.provider === 'audius' || t.provider === 'hearthis')),
    [libraryTracks],
  );

  const inspectorTabs: Array<{ id: InspectorTab; label: string; icon: typeof MediaImage }> = [
    { id: 'media', label: 'Media', icon: MediaImage },
    { id: 'audio', label: 'Audio FX', icon: SoundHigh },
    { id: 'filters', label: 'Filters', icon: MagicWand },
    { id: 'elements', label: 'Elements', icon: Star },
    { id: 'captions', label: 'Captions', icon: Text },
    { id: 'export', label: 'Export', icon: Download },
  ];

  return (
    <div className="space-y-4">
      {/* Hidden File Inputs */}
      <input ref={audioInputRef} type="file" accept="audio/*" onChange={handleAudioFile} className="hidden" />
      <input ref={imageInputRef} type="file" accept="image/*" onChange={handleImageFile} className="hidden" />
      <input ref={videoInputRef} type="file" accept="video/*" onChange={handleVideoFile} className="hidden" />
      <input ref={projectImportRef} type="file" accept="application/json,.json" onChange={handleImportProjectJson} className="hidden" />

      {/* Minimal Top Studio Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-white/8">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="inline-flex rounded-lg bg-[#121216] border border-white/10 p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setMode('video')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'video' ? 'bg-[#E6D5B8] text-[#0A0A0C]' : 'text-[#9494A0] hover:text-[#F4F4F6]'
              }`}
            >
              <VideoCamera width={14} height={14} />
              Video Studio
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('audio');
                setInspectorTab('audio');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'audio' ? 'bg-[#E6D5B8] text-[#0A0A0C]' : 'text-[#9494A0] hover:text-[#F4F4F6]'
              }`}
            >
              <SoundHigh width={14} height={14} />
              Audio Editor
            </button>
          </div>

          <input
            type="text"
            value={projectTitle}
            onChange={(e) => setProjectTitle(e.target.value)}
            aria-label="Project title"
            placeholder="Project title"
            className="min-w-0 flex-1 sm:flex-none sm:w-52 px-3 py-1.5 rounded-lg bg-[#121216] border border-white/10 text-xs text-[#F4F4F6] focus:outline-none focus:border-[#E6D5B8]"
          />
        </div>

        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          <button
            type="button"
            onClick={handleUndo}
            disabled={historyIndex <= 0}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="h-9 w-9 flex items-center justify-center rounded-lg bg-[#121216] border border-white/10 text-[#9494A0] hover:text-[#F4F4F6] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
          >
            <Undo width={15} height={15} />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={historyIndex >= historyRef.current.length - 1}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="h-9 w-9 flex items-center justify-center rounded-lg bg-[#121216] border border-white/10 text-[#9494A0] hover:text-[#F4F4F6] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
          >
            <Redo width={15} height={15} />
          </button>
          <button
            type="button"
            onClick={handleCaptureSnapshot}
            title="Save Snapshot Frame (PNG)"
            aria-label="Save Snapshot Frame"
            className="h-9 w-9 flex items-center justify-center rounded-lg bg-[#121216] border border-white/10 text-[#9494A0] hover:text-[#E6D5B8] cursor-pointer"
          >
            <Camera width={15} height={15} />
          </button>
          <button
            type="button"
            onClick={handleResetEdits}
            title="Reset edits"
            aria-label="Reset edits"
            className="h-9 px-2.5 inline-flex items-center gap-1 rounded-lg bg-[#121216] border border-white/10 text-xs text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer"
          >
            <Refresh width={14} height={14} />
            <span className="hidden sm:inline">Reset</span>
          </button>
          {audioBuffer && (
            <button
              type="button"
              disabled={exporting}
              onClick={() => handleExportAudio(true)}
              className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-[#1A1A20] border border-white/12 text-xs font-medium text-[#F4F4F6] hover:border-[#E6D5B8]/60 disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              <Plus width={14} height={14} />
              Save Vault
            </button>
          )}
          <button
            type="button"
            disabled={exporting || (mode === 'audio' && !audioBuffer)}
            onClick={() => (mode === 'audio' ? handleExportAudio(false) : handleExportVideo())}
            className="h-9 px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-semibold hover:bg-[#f0e3cb] disabled:opacity-45 cursor-pointer whitespace-nowrap"
          >
            <Download width={14} height={14} strokeWidth={2} />
            {mode === 'audio' ? 'Export WAV' : `Export ${exportFormat}`}
          </button>
        </div>
      </div>

      {/* Export Progress Banner */}
      {exporting && (
        <div className="rounded-xl bg-[#121216] border border-[#E6D5B8]/30 p-3.5 flex items-center gap-3">
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#F4F4F6] truncate">{exportStatus || 'Exporting locally…'}</span>
              <span className="font-mono tabular-nums text-[#E6D5B8]">{exportProgress}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full bg-[#E6D5B8] transition-[width] duration-200" style={{ width: `${exportProgress}%` }} />
            </div>
          </div>
          {mode === 'video' && (
            <button
              type="button"
              onClick={() => abortControllerRef.current?.abort()}
              className="h-8 px-2.5 rounded-lg border border-white/15 text-xs text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>
      )}

      {/* Main Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT: Preview Stage + Timeline */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-3 min-w-0">
          <div className="rounded-2xl bg-[#121216] border border-white/8 p-3 sm:p-4 flex flex-col items-center gap-3">
            {/* Aspect Ratio Strip */}
            <div className="w-full flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                {(['9:16', '4:5', '1:1', '16:9'] as AspectRatioId[]).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => updateVideo({ aspectRatio: ratio }, true)}
                    className={`px-2.5 py-1 rounded-md font-mono text-[11px] transition-colors cursor-pointer ${
                      videoParams.aspectRatio === ratio
                        ? 'bg-[#E6D5B8]/18 text-[#E6D5B8] border border-[#E6D5B8]/40'
                        : 'text-[#9494A0] border border-white/8 hover:text-[#F4F4F6]'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
              <div className="text-[11px] text-[#9494A0] truncate max-w-[55%]">
                {loadingAudio ? 'Decoding audio…' : audioLabel || videoLabel || 'Space to play · Ctrl+Z undo'}
              </div>
            </div>

            {/* Canvas Preview */}
            <div className="w-full flex items-center justify-center rounded-xl bg-[#0A0A0C] border border-white/6 py-3 px-2 min-h-[260px] sm:min-h-[340px]">
              <canvas
                ref={previewCanvasRef}
                width={dims.width}
                height={dims.height}
                onClick={handleTogglePlay}
                className={`rounded-lg shadow-2xl cursor-pointer object-contain ${
                  videoParams.aspectRatio === '9:16'
                    ? 'max-h-[360px] sm:max-h-[430px] w-auto'
                    : videoParams.aspectRatio === '4:5'
                      ? 'max-h-[350px] sm:max-h-[400px] w-auto'
                      : videoParams.aspectRatio === '1:1'
                        ? 'max-h-[320px] sm:max-h-[360px] w-auto'
                        : 'w-full max-w-[640px] h-auto'
                }`}
              />
            </div>

            {/* Transport + Live Level Meter */}
            <div className="w-full flex items-center gap-3">
              <button
                type="button"
                onClick={handleTogglePlay}
                aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
                className="h-9 w-9 shrink-0 rounded-full bg-[#E6D5B8] text-[#0A0A0C] flex items-center justify-center hover:bg-[#f0e3cb] active:scale-95 transition-all cursor-pointer"
              >
                {isPlaying ? <Pause width={16} height={16} strokeWidth={2} /> : <Play width={16} height={16} strokeWidth={2} />}
              </button>
              <button
                type="button"
                onClick={() => handleSeek(0)}
                aria-label="Restart preview"
                className="h-8 w-8 shrink-0 rounded-lg border border-white/10 text-[#9494A0] hover:text-[#F4F4F6] flex items-center justify-center cursor-pointer"
              >
                <Refresh width={14} height={14} />
              </button>
              <span className="font-mono tabular-nums text-[11px] text-[#9494A0] shrink-0">
                {formatTime(playheadSec)}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0.5, effectiveDurationSec)}
                step={0.05}
                value={Math.min(playheadSec, effectiveDurationSec)}
                onChange={(e) => handleSeek(parseFloat(e.target.value))}
                aria-label="Preview playhead"
                className="hymn-slider flex-1"
              />
              <span className="font-mono tabular-nums text-[11px] text-[#9494A0] shrink-0">
                {formatTime(effectiveDurationSec)}
              </span>
              <div className="hidden sm:flex items-center w-14 h-2 rounded-full bg-white/10 overflow-hidden shrink-0" title="Live Peak Meter">
                <div
                  className={`h-full transition-[width] duration-75 ${peakLevel > 0.88 ? 'bg-rose-400' : 'bg-[#E6D5B8]'}`}
                  style={{ width: `${Math.round(peakLevel * 100)}%` }}
                />
              </div>
            </div>
          </div>

          {/* Interactive Timeline Deck */}
          <div className="rounded-2xl bg-[#121216] border border-white/8 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-xs font-medium text-[#F4F4F6]">
                <Crop width={14} height={14} className="text-[#E6D5B8]" />
                Timeline
                <span className="font-mono text-[11px] text-[#9494A0] font-normal">
                  {formatTime(effectiveDurationSec)} · {audioParams.speed.toFixed(2)}x
                  {audioParams.autoPan8d ? ' · 8D' : ''}
                  {audioParams.ambienceKind !== 'none' ? ` · ${audioParams.ambienceKind}` : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={handleToggleMiddleCut}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] border transition-colors cursor-pointer ${
                  middleCutEnabled
                    ? 'bg-rose-500/15 border-rose-400/40 text-rose-200'
                    : 'bg-[#1A1A20] border-white/10 text-[#9494A0] hover:text-[#F4F4F6]'
                }`}
              >
                <Scissor width={13} height={13} />
                {middleCutEnabled ? 'Cut Active' : 'Split / Cut Middle'}
              </button>
            </div>

            <div className="relative rounded-xl bg-[#0A0A0C] border border-white/6 p-2.5 space-y-1.5 overflow-hidden">
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-[#E6D5B8] z-10 opacity-85"
                style={{ left: `calc(10px + (100% - 20px) * ${playheadPct / 100})` }}
              />
              <div className="h-5 rounded bg-[#1A1A20]/90 px-2 flex items-center justify-between text-[10px] text-[#9494A0]">
                <span className="truncate">
                  {videoLabel ? `Video · ${videoLabel}` : imageLabel ? `Image · ${imageLabel}` : `Canvas · ${videoParams.filter}`}
                </span>
                <span className="font-mono text-[#E6D5B8]/80">
                  {videoParams.elements.length} fx · {videoParams.stickers.length} badges
                </span>
              </div>
              <div
                className="relative h-14 w-full cursor-pointer"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  handleSeek(ratio * effectiveDurationSec);
                }}
              >
                <canvas ref={waveformCanvasRef} width={680} height={56} className="w-full h-full block" />
              </div>
              <div className="h-5 rounded bg-[#1A1A20]/65 px-2 flex items-center justify-between text-[10px] text-[#9494A0]">
                <span className="truncate">
                  {videoParams.lrcLyrics.trim()
                    ? `Captions · ${videoParams.lrcLyrics.split('\n').filter((l) => l.trim()).length} synced lines`
                    : 'Captions · Empty (auto-fetch in Captions tab)'}
                </span>
                <span className="font-mono">{videoParams.captionAnimation}</span>
              </div>
            </div>

            {/* Trim Range */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <label className="space-y-1">
                <div className="flex justify-between text-[11px] text-[#9494A0]">
                  <span>Trim Start</span>
                  <span className="font-mono tabular-nums text-[#F4F4F6]">{formatTime(audioParams.trimStart)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.5, baseDurationSec - 0.5)}
                  step={0.1}
                  value={Math.min(audioParams.trimStart, Math.max(0, baseDurationSec - 0.5))}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    const end = audioParams.trimEnd > 0 ? audioParams.trimEnd : baseDurationSec;
                    updateAudio({ trimStart: Math.min(v, end - 0.4) });
                  }}
                  onMouseUp={() => pushHistory(audioParamsRef.current, videoParamsRef.current)}
                  onTouchEnd={() => pushHistory(audioParamsRef.current, videoParamsRef.current)}
                  className="hymn-slider w-full"
                />
              </label>
              <label className="space-y-1">
                <div className="flex justify-between text-[11px] text-[#9494A0]">
                  <span>Trim End</span>
                  <span className="font-mono tabular-nums text-[#F4F4F6]">
                    {formatTime(audioParams.trimEnd > 0 ? audioParams.trimEnd : baseDurationSec)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={Math.max(1, baseDurationSec)}
                  step={0.1}
                  value={audioParams.trimEnd > 0 ? Math.min(audioParams.trimEnd, baseDurationSec) : baseDurationSec}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    updateAudio({ trimEnd: Math.max(v, audioParams.trimStart + 0.4) });
                  }}
                  onMouseUp={() => pushHistory(audioParamsRef.current, videoParamsRef.current)}
                  onTouchEnd={() => pushHistory(audioParamsRef.current, videoParamsRef.current)}
                  className="hymn-slider w-full"
                />
              </label>
            </div>

            {middleCutEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/6">
                <label className="space-y-1">
                  <div className="flex justify-between text-[11px] text-rose-200/90">
                    <span>Cut Start</span>
                    <span className="font-mono tabular-nums">{formatTime(audioParams.cutStart ?? 0)}</span>
                  </div>
                  <input
                    type="range"
                    min={audioParams.trimStart + 0.2}
                    max={Math.max(audioParams.trimStart + 0.4, (audioParams.cutEnd ?? baseDurationSec) - 0.2)}
                    step={0.1}
                    value={audioParams.cutStart ?? audioParams.trimStart + 0.2}
                    onChange={(e) => updateAudio({ cutStart: parseFloat(e.target.value) })}
                    className="hymn-slider w-full"
                  />
                </label>
                <label className="space-y-1">
                  <div className="flex justify-between text-[11px] text-rose-200/90">
                    <span>Cut End</span>
                    <span className="font-mono tabular-nums">{formatTime(audioParams.cutEnd ?? 0)}</span>
                  </div>
                  <input
                    type="range"
                    min={(audioParams.cutStart ?? 0) + 0.2}
                    max={Math.max(
                      (audioParams.cutStart ?? 0) + 0.4,
                      (audioParams.trimEnd > 0 ? audioParams.trimEnd : baseDurationSec) - 0.2,
                    )}
                    step={0.1}
                    value={audioParams.cutEnd ?? baseDurationSec * 0.6}
                    onChange={(e) => updateAudio({ cutEnd: parseFloat(e.target.value) })}
                    className="hymn-slider w-full"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT: 6-Tab Minimal Inspector */}
        <aside className="lg:col-span-5 xl:col-span-4 rounded-2xl bg-[#121216] border border-white/8 overflow-hidden">
          <div className="flex items-center overflow-x-auto no-scrollbar border-b border-white/8 px-1.5 py-1.5 gap-1">
            {inspectorTabs.map((tab) => {
              const Icon = tab.icon;
              const active = inspectorTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInspectorTab(tab.id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active ? 'bg-[#1A1A20] text-[#E6D5B8]' : 'text-[#9494A0] hover:text-[#F4F4F6]'
                  }`}
                >
                  <Icon width={13} height={13} />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="p-4 space-y-5 max-h-[60vh] lg:max-h-[660px] overflow-y-auto">
            {/* TAB: MEDIA */}
            {inspectorTab === 'media' && (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => videoInputRef.current?.click()}
                    className="flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl bg-[#0A0A0C] border border-white/8 hover:border-[#E6D5B8]/40 text-xs text-[#F4F4F6] cursor-pointer"
                  >
                    <VideoCamera width={18} height={18} className="text-[#E6D5B8]" />
                    <span>Video</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    className="flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl bg-[#0A0A0C] border border-white/8 hover:border-[#E6D5B8]/40 text-xs text-[#F4F4F6] cursor-pointer"
                  >
                    <MediaImage width={18} height={18} className="text-[#E6D5B8]" />
                    <span>Image</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => audioInputRef.current?.click()}
                    className="flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl bg-[#0A0A0C] border border-white/8 hover:border-[#E6D5B8]/40 text-xs text-[#F4F4F6] cursor-pointer"
                  >
                    <Upload width={18} height={18} className="text-[#E6D5B8]" />
                    <span>Audio</span>
                  </button>
                </div>

                {/* Motion & Flip Controls */}
                <div className="space-y-2 pt-2 border-t border-white/6">
                  <div className="text-[11px] text-[#9494A0]">Camera Motion</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([
                      ['none', 'Static'],
                      ['zoom-in', 'Zoom In'],
                      ['zoom-out', 'Zoom Out'],
                      ['pan-left', 'Pan Left'],
                      ['pan-right', 'Pan Right'],
                    ] as Array<[MotionMode, string]>).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => updateVideo({ motionMode: m }, true)}
                        className={`py-1.5 rounded-lg text-[11px] border cursor-pointer ${
                          videoParams.motionMode === m
                            ? 'bg-[#E6D5B8]/16 border-[#E6D5B8]/45 text-[#E6D5B8]'
                            : 'bg-[#0A0A0C] border-white/8 text-[#9494A0]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => updateVideo({ mirrorX: !videoParams.mirrorX }, true)}
                      className={`py-1.5 rounded-lg text-[11px] border inline-flex items-center justify-center gap-1 cursor-pointer ${
                        videoParams.mirrorX
                          ? 'bg-[#E6D5B8]/16 border-[#E6D5B8]/45 text-[#E6D5B8]'
                          : 'bg-[#0A0A0C] border-white/8 text-[#9494A0]'
                      }`}
                    >
                      <Flip width={12} height={12} /> Flip
                    </button>
                  </div>
                </div>

                {(imageEl || videoEl || audioBuffer) && (
                  <div className="flex flex-wrap gap-1.5">
                    {imageEl && (
                      <button
                        type="button"
                        onClick={() => {
                          setImageEl(null);
                          setImageLabel('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1A1A20] text-[11px] text-[#9494A0] hover:text-rose-200 cursor-pointer"
                      >
                        <Xmark width={12} height={12} /> Clear Image
                      </button>
                    )}
                    {videoEl && (
                      <button
                        type="button"
                        onClick={() => {
                          videoEl.pause();
                          setVideoEl(null);
                          setVideoLabel('');
                          setVideoDuration(0);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1A1A20] text-[11px] text-[#9494A0] hover:text-rose-200 cursor-pointer"
                      >
                        <Xmark width={12} height={12} /> Clear Video
                      </button>
                    )}
                    {audioBuffer && (
                      <button
                        type="button"
                        onClick={() => {
                          stopLiveAudio();
                          setAudioBuffer(null);
                          setAudioLabel('');
                          setWaveformPeaks([]);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1A1A20] text-[11px] text-[#9494A0] hover:text-rose-200 cursor-pointer"
                      >
                        <Trash width={12} height={12} /> Clear Audio
                      </button>
                    )}
                  </div>
                )}

                {vaultEditableTracks.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-white/6">
                    <div className="text-xs font-medium text-[#F4F4F6]">From Library / Vault</div>
                    <div className="max-h-36 overflow-y-auto divide-y divide-white/6 rounded-xl bg-[#0A0A0C] border border-white/8">
                      {vaultEditableTracks.slice(0, 16).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => handleLoadLibraryTrack(t)}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[#1A1A20] cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-xs text-[#F4F4F6] truncate">{t.title}</div>
                            <div className="text-[10px] text-[#9494A0] truncate">{t.artist}</div>
                          </div>
                          <MusicNote width={13} height={13} className="text-[#E6D5B8] shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-2 pt-2 border-t border-white/6">
                  <div className="text-xs font-medium text-[#F4F4F6]">Search Free Soundtracks</div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={soundQuery}
                      onChange={(e) => setSoundQuery(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleSearchSoundtracks()}
                      placeholder="Lo-fi, ambient, Tamil beats…"
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#0A0A0C] border border-white/10 text-xs text-[#F4F4F6] focus:outline-none focus:border-[#E6D5B8]"
                    />
                    <button
                      type="button"
                      disabled={searchingSound}
                      onClick={handleSearchSoundtracks}
                      className="px-3 py-2 rounded-lg bg-[#1A1A20] border border-white/10 text-xs text-[#F4F4F6] hover:border-[#E6D5B8]/50 cursor-pointer disabled:opacity-50"
                    >
                      {searchingSound ? '…' : <Search width={15} height={15} />}
                    </button>
                  </div>
                  {soundResults.length > 0 && (
                    <div className="max-h-40 overflow-y-auto divide-y divide-white/6 rounded-xl bg-[#0A0A0C] border border-white/8">
                      {soundResults.map((track) => (
                        <button
                          key={track.id}
                          type="button"
                          onClick={() => handleLoadLibraryTrack(track)}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[#1A1A20] cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-xs text-[#F4F4F6] truncate">{track.title}</div>
                            <div className="text-[10px] text-[#9494A0] truncate">
                              {track.artist} · {track.provider === 'hearthis' ? 'hearthis.at' : 'Audius'}
                            </div>
                          </div>
                          <span className="text-[10px] text-[#E6D5B8] shrink-0">Use</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={fetchingCover}
                  onClick={handleFetchCover}
                  className="w-full py-2.5 px-3 rounded-xl bg-[#0A0A0C] border border-white/10 hover:border-[#E6D5B8]/50 inline-flex items-center justify-center gap-2 text-xs text-[#F4F4F6] cursor-pointer disabled:opacity-50"
                >
                  <Sparks width={14} height={14} className="text-[#E6D5B8]" />
                  {fetchingCover ? 'Searching MusicBrainz…' : 'Fetch Official Cover Art'}
                </button>
              </div>
            )}

            {/* TAB: AUDIO FX */}
            {inspectorTab === 'audio' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#F4F4F6]">14 Studio Presets</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {AUDIO_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          const next: AudioEditParams = {
                            ...DEFAULT_AUDIO_EDIT,
                            trimStart: audioParams.trimStart,
                            trimEnd: audioParams.trimEnd,
                            cutStart: audioParams.cutStart,
                            cutEnd: audioParams.cutEnd,
                            ...preset.params,
                          };
                          setAudioParams(next);
                          pushHistory(next, videoParamsRef.current);
                          onNotify(`Applied "${preset.label}" audio preset.`);
                        }}
                        className="px-2.5 py-2 rounded-lg bg-[#0A0A0C] border border-white/8 hover:border-[#E6D5B8]/50 text-left text-[11px] font-medium text-[#F4F4F6] cursor-pointer truncate"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-white/6">
                  <div className="text-[11px] font-medium text-[#E6D5B8]">Core &amp; EQ</div>
                  <SliderRow label="Speed / Pitch" value={audioParams.speed} min={0.5} max={2} step={0.02} unit="x" onChange={(v) => updateAudio({ speed: v })} />
                  <SliderRow label="Volume" value={audioParams.volume} min={0} max={2} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateAudio({ volume: v })} />
                  <SliderRow label="Bass (180Hz)" value={audioParams.bassDb} min={-12} max={12} step={0.5} unit=" dB" onChange={(v) => updateAudio({ bassDb: v })} />
                  <SliderRow label="Mid (1.2kHz)" value={audioParams.midDb} min={-12} max={12} step={0.5} unit=" dB" onChange={(v) => updateAudio({ midDb: v })} />
                  <SliderRow label="Treble (6kHz)" value={audioParams.trebleDb} min={-12} max={12} step={0.5} unit=" dB" onChange={(v) => updateAudio({ trebleDb: v })} />
                  <SliderRow label="High-Pass Filter" value={audioParams.highPassHz} min={20} max={2000} step={20} format={(v) => (v <= 25 ? 'Off' : `${Math.round(v)}Hz`)} onChange={(v) => updateAudio({ highPassHz: v })} />
                  <SliderRow label="Low-Pass Filter" value={audioParams.lowPassHz} min={400} max={20000} step={100} format={(v) => (v >= 19500 ? 'Off' : `${Math.round(v)}Hz`)} onChange={(v) => updateAudio({ lowPassHz: v })} />
                </div>

                <div className="space-y-2.5 pt-2 border-t border-white/6">
                  <div className="text-[11px] font-medium text-[#E6D5B8]">Creative Space &amp; Texture</div>
                  <SliderRow label="Reverb Space" value={audioParams.reverbMix} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateAudio({ reverbMix: v })} />
                  <SliderRow label="Echo Mix" value={audioParams.echoMix} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateAudio({ echoMix: v })} />
                  <SliderRow label="Echo Time" value={audioParams.echoDelaySec} min={0.12} max={0.75} step={0.02} unit="s" onChange={(v) => updateAudio({ echoDelaySec: v })} />
                  <SliderRow label="Chorus Shimmer" value={audioParams.chorusMix} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateAudio({ chorusMix: v })} />
                  <SliderRow label="Tape Drive / Warmth" value={audioParams.drive} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateAudio({ drive: v })} />
                  <SliderRow label="Compressor Punch" value={audioParams.compressorMix} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateAudio({ compressorMix: v })} />
                  <SliderRow label="Tremolo Pulse" value={audioParams.tremoloDepth} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateAudio({ tremoloDepth: v })} />
                  <SliderRow label="Tremolo Rate" value={audioParams.tremoloRateHz} min={1} max={12} step={0.2} unit="Hz" onChange={(v) => updateAudio({ tremoloRateHz: v })} />
                  <SliderRow label="Stereo Pan" value={audioParams.pan} min={-1} max={1} step={0.05} format={(v) => (v === 0 ? 'Center' : v < 0 ? `L ${Math.round(-v * 100)}%` : `R ${Math.round(v * 100)}%`)} onChange={(v) => updateAudio({ pan: v })} />
                  <SliderRow label="Fade In" value={audioParams.fadeInSec} min={0} max={8} step={0.2} unit="s" onChange={(v) => updateAudio({ fadeInSec: v })} />
                  <SliderRow label="Fade Out" value={audioParams.fadeOutSec} min={0} max={8} step={0.2} unit="s" onChange={(v) => updateAudio({ fadeOutSec: v })} />
                </div>

                {/* Built-in Ambience Texture Mixer */}
                <div className="space-y-2 pt-2 border-t border-white/6">
                  <div className="text-[11px] font-medium text-[#E6D5B8]">Ambience Layer (Baked into Export)</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['none', 'rain', 'vinyl', 'tape'] as StudioAmbienceKind[]).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => updateAudio({ ambienceKind: k }, true)}
                        className={`py-1.5 rounded-lg text-[11px] capitalize border cursor-pointer ${
                          audioParams.ambienceKind === k
                            ? 'bg-[#E6D5B8]/16 border-[#E6D5B8]/45 text-[#E6D5B8]'
                            : 'bg-[#0A0A0C] border-white/8 text-[#9494A0]'
                        }`}
                      >
                        {k === 'none' ? 'Off' : k}
                      </button>
                    ))}
                  </div>
                  {audioParams.ambienceKind !== 'none' && (
                    <SliderRow label="Texture Level" value={audioParams.ambienceLevel} min={0.02} max={0.6} step={0.02} format={(v) => `${Math.round((v / 0.6) * 100)}%`} onChange={(v) => updateAudio({ ambienceLevel: v })} />
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-white/6">
                  <ToggleChip label="8D Auto-Pan" active={audioParams.autoPan8d} onClick={() => updateAudio({ autoPan8d: !audioParams.autoPan8d }, true)} />
                  <ToggleChip label="Reverse Audio" active={audioParams.reverse} onClick={() => updateAudio({ reverse: !audioParams.reverse }, true)} />
                  <ToggleChip label="Normalize Peak" active={audioParams.normalize} onClick={() => updateAudio({ normalize: !audioParams.normalize }, true)} />
                </div>
              </div>
            )}

            {/* TAB: FILTERS */}
            {inspectorTab === 'filters' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#F4F4F6]">14 Cinema &amp; Film Filters</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {FILTER_PRESETS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => updateVideo({ filter: f.id }, true)}
                        className={`px-2.5 py-2 rounded-lg text-[11px] font-medium border text-left cursor-pointer truncate ${
                          videoParams.filter === f.id
                            ? 'bg-[#E6D5B8]/16 border-[#E6D5B8]/45 text-[#E6D5B8]'
                            : 'bg-[#0A0A0C] border-white/8 text-[#F4F4F6] hover:border-white/25'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-white/6">
                  <SliderRow label="Brightness" value={videoParams.brightness} min={0.5} max={1.5} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateVideo({ brightness: v })} />
                  <SliderRow label="Contrast" value={videoParams.contrast} min={0.5} max={1.8} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateVideo({ contrast: v })} />
                  <SliderRow label="Saturation" value={videoParams.saturation} min={0} max={2} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateVideo({ saturation: v })} />
                  <SliderRow label="Hue Shift" value={videoParams.hueRotateDeg} min={-180} max={180} step={2} format={(v) => `${Math.round(v)}°`} onChange={(v) => updateVideo({ hueRotateDeg: v })} />
                  <SliderRow label="Temperature" value={videoParams.warmth} min={-0.4} max={0.4} step={0.02} format={(v) => (v === 0 ? 'Neutral' : v > 0 ? `Warm +${Math.round(v * 100)}` : `Cool ${Math.round(v * 100)}`)} onChange={(v) => updateVideo({ warmth: v })} />
                  <SliderRow label="Blur" value={videoParams.blurPx} min={0} max={12} step={0.5} unit="px" onChange={(v) => updateVideo({ blurPx: v })} />
                  <SliderRow label="Vignette" value={videoParams.vignette} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateVideo({ vignette: v })} />
                  <SliderRow label="Film Grain" value={videoParams.grain} min={0} max={0.35} step={0.01} format={(v) => `${Math.round((v / 0.35) * 100)}%`} onChange={(v) => updateVideo({ grain: v })} />
                  <SliderRow label="RGB Split Glitch" value={videoParams.chromaticSplit} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateVideo({ chromaticSplit: v })} />
                  <SliderRow label="VHS Scanlines" value={videoParams.scanlines} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateVideo({ scanlines: v })} />
                  <SliderRow label="Beat Flash Pulse" value={videoParams.flashPulse} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateVideo({ flashPulse: v })} />
                  <SliderRow label="Fade In" value={videoParams.fadeInSec} min={0} max={4} step={0.1} unit="s" onChange={(v) => updateVideo({ fadeInSec: v })} />
                  <SliderRow label="Fade Out" value={videoParams.fadeOutSec} min={0} max={4} step={0.1} unit="s" onChange={(v) => updateVideo({ fadeOutSec: v })} />
                </div>

                <div className="space-y-2 pt-2 border-t border-white/6">
                  <ToggleChip label="Cinema Letterbox Bars" active={videoParams.letterbox} onClick={() => updateVideo({ letterbox: !videoParams.letterbox }, true)} />
                  <div className="text-[11px] text-[#9494A0] pt-1">Accent Color</div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {ACCENT_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Accent ${hex}`}
                        onClick={() => updateVideo({ accentHex: hex }, true)}
                        className={`w-6 h-6 rounded-full border cursor-pointer transition-transform ${
                          videoParams.accentHex === hex ? 'border-white scale-110' : 'border-white/15'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB: ELEMENTS & STICKERS */}
            {inspectorTab === 'elements' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#F4F4F6]">Audio-Reactive Visualizer</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['rings', 'bars', 'wave', 'radial', 'particles', 'vinyl', 'none'] as VisualizerStyle[]).map((style) => (
                      <button
                        key={style}
                        type="button"
                        onClick={() => updateVideo({ visualizerStyle: style }, true)}
                        className={`py-2 rounded-lg text-[11px] font-medium capitalize border cursor-pointer ${
                          videoParams.visualizerStyle === style
                            ? 'bg-[#E6D5B8]/16 border-[#E6D5B8]/45 text-[#E6D5B8]'
                            : 'bg-[#0A0A0C] border-white/8 text-[#9494A0]'
                        }`}
                      >
                        {style === 'none' ? 'Off' : style}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-white/6">
                  <div className="text-xs font-medium text-[#F4F4F6]">Animated Overlay Elements</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {ELEMENT_OPTIONS.map((el) => (
                      <ToggleChip
                        key={el.id}
                        label={el.label}
                        active={videoParams.elements.includes(el.id)}
                        onClick={() => toggleElement(el.id)}
                      />
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-white/6">
                  <div className="text-xs font-medium text-[#F4F4F6]">Stickers &amp; Badges</div>
                  <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                    {(['top-left', 'top-right', 'center', 'bottom-left', 'bottom-right'] as StickerPosition[]).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => setStickerPos(pos)}
                        className={`px-2 py-1 rounded-md text-[10px] capitalize whitespace-nowrap border cursor-pointer ${
                          stickerPos === pos
                            ? 'bg-[#E6D5B8]/16 border-[#E6D5B8]/45 text-[#E6D5B8]'
                            : 'bg-[#0A0A0C] border-white/8 text-[#9494A0]'
                        }`}
                      >
                        {pos.replace('-', ' ')}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={stickerDraft}
                      onChange={(e) => setStickerDraft(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && addSticker(stickerDraft)}
                      placeholder="Custom badge text…"
                      className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-xs text-[#F4F4F6] focus:outline-none focus:border-[#E6D5B8]"
                    />
                    <button
                      type="button"
                      onClick={() => addSticker(stickerDraft)}
                      className="px-3 py-1.5 rounded-lg bg-[#1A1A20] border border-white/10 text-xs text-[#E6D5B8] cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_STICKERS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => addSticker(s)}
                        className="px-2 py-1 rounded-md bg-[#0A0A0C] border border-white/10 text-[10px] text-[#9494A0] hover:text-[#E6D5B8] cursor-pointer"
                      >
                        + {s}
                      </button>
                    ))}
                  </div>
                  {videoParams.stickers.length > 0 && (
                    <div className="space-y-1">
                      {videoParams.stickers.map((st) => (
                        <div
                          key={st.id}
                          className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#0A0A0C] border border-white/8 text-[11px]"
                        >
                          <span className="truncate text-[#F4F4F6]">
                            {st.text} <span className="text-[#9494A0]">· {st.position}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => removeSticker(st.id)}
                            className="text-[#9494A0] hover:text-rose-300 cursor-pointer"
                          >
                            <Xmark width={13} height={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2 pt-2 border-t border-white/6">
                  <div className="text-xs font-medium text-[#F4F4F6]">Canvas Backdrop</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {BG_PAIR_PRESETS.map((bg) => (
                      <button
                        key={bg.label}
                        type="button"
                        onClick={() => updateVideo({ bgColorTop: bg.top, bgColorBottom: bg.bottom }, true)}
                        className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-[#0A0A0C] border border-white/8 hover:border-white/25 text-xs text-[#F4F4F6] cursor-pointer"
                      >
                        <span
                          className="w-4 h-4 rounded-full border border-white/20 shrink-0"
                          style={{ background: `linear-gradient(135deg, ${bg.top}, ${bg.bottom})` }}
                        />
                        {bg.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB: CAPTIONS */}
            {inspectorTab === 'captions' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#F4F4F6]">Auto-Fetch Synced Lyrics (LRCLIB)</div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={lyricQuery}
                      onChange={(e) => setLyricQuery(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleSearchLyrics()}
                      placeholder="Song title or artist…"
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#0A0A0C] border border-white/10 text-xs text-[#F4F4F6] focus:outline-none focus:border-[#E6D5B8]"
                    />
                    <button
                      type="button"
                      disabled={searchingLyrics}
                      onClick={handleSearchLyrics}
                      className="px-3 py-2 rounded-lg bg-[#1A1A20] border border-white/10 text-xs text-[#F4F4F6] hover:border-[#E6D5B8]/50 cursor-pointer disabled:opacity-50"
                    >
                      {searchingLyrics ? '…' : <Search width={15} height={15} />}
                    </button>
                  </div>
                  {lyricResults.length > 0 && (
                    <div className="max-h-36 overflow-y-auto divide-y divide-white/6 rounded-xl bg-[#0A0A0C] border border-white/8">
                      {lyricResults.map((row) => (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => {
                            const lrc =
                              row.syncedLyrics?.trim() ||
                              (row.plainLyrics ? plainLyricsToTimedLrc(row.plainLyrics, effectiveDurationSec) : '');
                            updateVideo(
                              {
                                lrcLyrics: lrc,
                                titleText: videoParams.titleText || row.title,
                                subtitleText: videoParams.subtitleText || row.artist,
                              },
                              true,
                            );
                            onNotify(
                              row.syncedLyrics
                                ? `Imported synced lyrics for "${row.title}".`
                                : `Auto-timed plain lyrics for "${row.title}".`,
                            );
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-[#1A1A20] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-xs text-[#F4F4F6] truncate">{row.title}</div>
                            <div className="text-[10px] text-[#9494A0] truncate">
                              {row.artist} · {row.syncedLyrics ? 'Synced LRC' : 'Auto-Timed'}
                            </div>
                          </div>
                          <Check width={14} height={14} className="text-[#E6D5B8] shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2 pt-2 border-t border-white/6">
                  <input
                    type="text"
                    value={videoParams.titleText}
                    onChange={(e) => updateVideo({ titleText: e.target.value })}
                    placeholder="Overlay Title"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0C] border border-white/10 text-xs text-[#F4F4F6] focus:outline-none focus:border-[#E6D5B8]"
                  />
                  <input
                    type="text"
                    value={videoParams.subtitleText}
                    onChange={(e) => updateVideo({ subtitleText: e.target.value })}
                    placeholder="Artist / Subtitle"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0C] border border-white/10 text-xs text-[#F4F4F6] focus:outline-none focus:border-[#E6D5B8]"
                  />
                  <input
                    type="text"
                    value={videoParams.watermarkText}
                    onChange={(e) => updateVideo({ watermarkText: e.target.value })}
                    placeholder="Watermark (leave blank to hide)"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0C] border border-white/10 text-xs text-[#F4F4F6] focus:outline-none focus:border-[#E6D5B8]"
                  />
                </div>

                <div className="space-y-2.5 pt-2 border-t border-white/6">
                  <div className="text-[11px] text-[#9494A0]">Font Style</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['sans', 'serif', 'mono', 'display'] as FontStyleId[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => updateVideo({ fontStyle: f }, true)}
                        className={`py-1.5 rounded-lg text-[11px] capitalize border cursor-pointer ${
                          videoParams.fontStyle === f
                            ? 'bg-[#E6D5B8]/16 border-[#E6D5B8]/45 text-[#E6D5B8]'
                            : 'bg-[#0A0A0C] border-white/8 text-[#9494A0]'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                  <div className="text-[11px] text-[#9494A0]">Caption Style</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['minimal', 'box', 'glow', 'outline'] as CaptionStyle[]).map((style) => (
                      <button
                        key={style}
                        type="button"
                        onClick={() => updateVideo({ captionStyle: style }, true)}
                        className={`py-1.5 rounded-lg text-[11px] capitalize border cursor-pointer ${
                          videoParams.captionStyle === style
                            ? 'bg-[#E6D5B8]/16 border-[#E6D5B8]/45 text-[#E6D5B8]'
                            : 'bg-[#0A0A0C] border-white/8 text-[#9494A0]'
                        }`}
                      >
                        {style}
                      </button>
                    ))}
                  </div>
                  <div className="text-[11px] text-[#9494A0]">Caption Animation</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['static', 'fade', 'pop', 'typewriter'] as CaptionAnimation[]).map((anim) => (
                      <button
                        key={anim}
                        type="button"
                        onClick={() => updateVideo({ captionAnimation: anim }, true)}
                        className={`py-1.5 rounded-lg text-[10px] capitalize border cursor-pointer ${
                          videoParams.captionAnimation === anim
                            ? 'bg-[#E6D5B8]/16 border-[#E6D5B8]/45 text-[#E6D5B8]'
                            : 'bg-[#0A0A0C] border-white/8 text-[#9494A0]'
                        }`}
                      >
                        {anim === 'typewriter' ? 'Type' : anim}
                      </button>
                    ))}
                  </div>
                  <div className="text-[11px] text-[#9494A0]">Position</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['top', 'center', 'bottom'] as CaptionPosition[]).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => updateVideo({ captionPosition: pos }, true)}
                        className={`py-1.5 rounded-lg text-[11px] capitalize border cursor-pointer ${
                          videoParams.captionPosition === pos
                            ? 'bg-[#E6D5B8]/16 border-[#E6D5B8]/45 text-[#E6D5B8]'
                            : 'bg-[#0A0A0C] border-white/8 text-[#9494A0]'
                        }`}
                      >
                        {pos}
                      </button>
                    ))}
                  </div>
                  <SliderRow label="Caption Size" value={videoParams.captionSize} min={0.7} max={1.4} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateVideo({ captionSize: v })} />
                  <div className="flex items-center gap-2">
                    {CAPTION_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Caption color ${hex}`}
                        onClick={() => updateVideo({ captionColor: hex }, true)}
                        className={`w-6 h-6 rounded-full border cursor-pointer ${
                          videoParams.captionColor === hex ? 'border-white scale-110' : 'border-white/15'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-white/6">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-[#9494A0]">Timed .LRC Script</span>
                    {videoParams.lrcLyrics && (
                      <button
                        type="button"
                        onClick={() => updateVideo({ lrcLyrics: '' }, true)}
                        className="text-[10px] text-[#9494A0] hover:text-rose-200 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={5}
                    value={videoParams.lrcLyrics}
                    onChange={(e) => updateVideo({ lrcLyrics: e.target.value })}
                    placeholder="[00:00.50] Paste timed LRC lyrics or fetch above…"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0C] border border-white/10 font-mono text-[11px] text-[#F4F4F6] leading-relaxed focus:outline-none focus:border-[#E6D5B8]"
                  />
                </div>
              </div>
            )}

            {/* TAB: EXPORT & PROJECT TOOLS */}
            {inspectorTab === 'export' && (
              <div className="space-y-4">
                <div className="rounded-xl bg-[#0A0A0C] border border-white/8 p-3.5 space-y-2 text-[11px] text-[#9494A0]">
                  <div className="flex justify-between">
                    <span>Output Resolution</span>
                    <span className="font-mono text-[#F4F4F6]">{dims.width}×{dims.height}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Frame Rate</span>
                    <span className="font-mono text-[#F4F4F6]">30 fps</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Video Format</span>
                    <span className="font-mono text-[#F4F4F6]">{exportFormat}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Audio Format</span>
                    <span className="font-mono text-[#F4F4F6]">16-bit PCM WAV</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Active Elements</span>
                    <span className="font-mono text-[#F4F4F6]">
                      {videoParams.elements.length} FX · {videoParams.stickers.length} Badges
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2">
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={handleExportVideo}
                    className="w-full py-2.5 rounded-xl bg-[#E6D5B8] text-[#0A0A0C] text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-[#f0e3cb] disabled:opacity-45 cursor-pointer"
                  >
                    <VideoCamera width={15} height={15} />
                    Export {exportFormat} Video
                  </button>
                  <button
                    type="button"
                    disabled={exporting || !audioBuffer}
                    onClick={() => handleExportAudio(false)}
                    className="w-full py-2.5 rounded-xl bg-[#1A1A20] border border-white/12 text-[#F4F4F6] text-xs font-medium inline-flex items-center justify-center gap-2 hover:border-[#E6D5B8]/50 disabled:opacity-45 cursor-pointer"
                  >
                    <SoundHigh width={15} height={15} />
                    Export Edited WAV
                  </button>
                  <button
                    type="button"
                    onClick={handleCaptureSnapshot}
                    className="w-full py-2.5 rounded-xl bg-[#0A0A0C] border border-white/10 text-[#F4F4F6] text-xs inline-flex items-center justify-center gap-2 hover:border-[#E6D5B8]/50 cursor-pointer"
                  >
                    <Camera width={15} height={15} className="text-[#E6D5B8]" />
                    Capture PNG Thumbnail
                  </button>
                </div>

                <div className="space-y-2 pt-2 border-t border-white/6">
                  <div className="text-xs font-medium text-[#F4F4F6]">Project Preset Backup</div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleSaveProjectJson}
                      className="py-2 rounded-lg bg-[#0A0A0C] border border-white/10 text-xs text-[#F4F4F6] inline-flex items-center justify-center gap-1.5 hover:border-white/25 cursor-pointer"
                    >
                      <FloppyDisk width={14} height={14} className="text-[#E6D5B8]" />
                      Save JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => projectImportRef.current?.click()}
                      className="py-2 rounded-lg bg-[#0A0A0C] border border-white/10 text-xs text-[#F4F4F6] inline-flex items-center justify-center gap-1.5 hover:border-white/25 cursor-pointer"
                    >
                      <Folder width={14} height={14} className="text-[#E6D5B8]" />
                      Load JSON
                    </button>
                  </div>
                </div>
                <p className="text-[10px] leading-relaxed text-[#9494A0]/80">
                  100% private local processing — all audio DSP, ambience mixing, filters, stickers, and video encoding run inside your browser.
                </p>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  unit = '',
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  format?: (val: number) => string;
  onChange: (val: number) => void;
}) {
  const display = format ? format(value) : `${value.toFixed(step < 0.1 ? 2 : 1)}${unit}`;
  return (
    <label className="block space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[#9494A0]">{label}</span>
        <span className="font-mono tabular-nums text-[#F4F4F6]">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="hymn-slider w-full"
      />
    </label>
  );
}

function ToggleChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full py-2 px-2.5 rounded-lg text-[11px] font-medium border flex items-center justify-between gap-1.5 transition-colors cursor-pointer ${
        active
          ? 'bg-[#E6D5B8]/16 border-[#E6D5B8]/45 text-[#E6D5B8]'
          : 'bg-[#0A0A0C] border-white/8 text-[#9494A0] hover:text-[#F4F4F6]'
      }`}
    >
      <span className="truncate">{label}</span>
      <span className={`w-2 h-2 rounded-full shrink-0 ${active ? 'bg-[#E6D5B8]' : 'bg-white/20'}`} />
    </button>
  );
}
