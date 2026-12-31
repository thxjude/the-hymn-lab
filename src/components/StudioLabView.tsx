import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Download,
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
  buildWorkingBuffer,
  createImpulseResponse,
  decodeAudioToBuffer,
  extractWaveformPeaks,
  getEffectiveDuration,
  renderEditedAudioWav,
} from '../lib/studioAudio';
import {
  ASPECT_DIMENSIONS,
  AspectRatioId,
  CaptionPosition,
  CaptionStyle,
  DEFAULT_VIDEO_EDIT,
  FILTER_PRESETS,
  VideoEditParams,
  VisualizerStyle,
  drawStudioFrame,
  exportStudioVideo,
  pickBestVideoMimeType,
} from '../lib/studioVideo';

type StudioMode = 'video' | 'audio';
type InspectorTab = 'media' | 'audio' | 'filters' | 'captions' | 'visual';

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
];
const CAPTION_COLORS = ['#F4F4F6', '#E6D5B8', '#FFFFFF', '#A9D6E5', '#F7C59F'];

function cloneSnapshot(s: StudioSnapshot): StudioSnapshot {
  return { audio: { ...s.audio }, video: { ...s.video } };
}

function isAudioDirty(p: AudioEditParams): boolean {
  return (
    Math.abs(p.speed - 1) > 0.005 ||
    Math.abs(p.volume - 1) > 0.005 ||
    Math.abs(p.bassDb) > 0.1 ||
    Math.abs(p.midDb) > 0.1 ||
    Math.abs(p.trebleDb) > 0.1 ||
    p.reverbMix > 0.01 ||
    p.echoMix > 0.01 ||
    Math.abs(p.pan) > 0.01 ||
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

  // Edit parameters with Undo / Redo history
  const [audioParams, setAudioParams] = useState<AudioEditParams>({ ...DEFAULT_AUDIO_EDIT });
  const [videoParams, setVideoParams] = useState<VideoEditParams>({
    ...DEFAULT_VIDEO_EDIT,
    titleText: currentTrack?.title ?? '',
    subtitleText: currentTrack?.artist ?? '',
    lrcLyrics: currentTrack?.lrcLyrics ?? '',
  });
  const historyRef = useRef<StudioSnapshot[]>([
    {
      audio: { ...DEFAULT_AUDIO_EDIT },
      video: {
        ...DEFAULT_VIDEO_EDIT,
        titleText: currentTrack?.title ?? '',
        subtitleText: currentTrack?.artist ?? '',
        lrcLyrics: currentTrack?.lrcLyrics ?? '',
      },
    },
  ]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const audioParamsRef = useRef(audioParams);
  const videoParamsRef = useRef(videoParams);
  audioParamsRef.current = audioParams;
  videoParamsRef.current = videoParams;

  // Media assets
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [audioLabel, setAudioLabel] = useState<string>('');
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
  const playheadRef = useRef(0);
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;

  // Live audio graph refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const bassNodeRef = useRef<BiquadFilterNode | null>(null);
  const midNodeRef = useRef<BiquadFilterNode | null>(null);
  const trebleNodeRef = useRef<BiquadFilterNode | null>(null);
  const pannerNodeRef = useRef<StereoPannerNode | null>(null);
  const dryGainRef = useRef<GainNode | null>(null);
  const reverbGainRef = useRef<GainNode | null>(null);
  const echoGainRef = useRef<GainNode | null>(null);
  const echoFeedbackRef = useRef<GainNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const startWallMsRef = useRef(0);
  const startOffsetRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  // Canvas & Object URL tracking
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const objectUrlsRef = useRef<string[]>([]);

  // Export state
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatus, setExportStatus] = useState('');
  const abortControllerRef = useRef<AbortController | null>(null);

  // API Search states
  const [soundQuery, setSoundQuery] = useState('');
  const [soundResults, setSoundResults] = useState<Track[]>([]);
  const [searchingSound, setSearchingSound] = useState(false);

  const [lyricQuery, setLyricQuery] = useState(currentTrack?.title ?? '');
  const [lyricResults, setLyricResults] = useState<LyricSearchResult[]>([]);
  const [searchingLyrics, setSearchingLyrics] = useState(false);

  const [fetchingCover, setFetchingCover] = useState(false);
  const [middleCutEnabled, setMiddleCutEnabled] = useState(false);

  // Refs for file inputs
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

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

  // Push history helper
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
    const nextVideo = {
      ...DEFAULT_VIDEO_EDIT,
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

  // Load cover image safely (with CORS anonymous so canvas export stays untainted)
  const loadCoverImageUrl = useCallback(
    (url: string, label: string, isBlob = false) => {
      const tryLoad = (withCors: boolean) => {
        const img = new Image();
        if (withCors && !isBlob) {
          img.crossOrigin = 'anonymous';
        }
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
          if (withCors && !isBlob) {
            tryLoad(false);
          } else {
            onNotify('Could not load that image.');
          }
        };
        img.src = url;
      };
      tryLoad(true);
    },
    [onNotify, videoEl],
  );

  // Stop live Web Audio playback
  const stopLiveAudio = useCallback(() => {
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.onended = null;
        sourceNodeRef.current.stop();
        sourceNodeRef.current.disconnect();
      } catch {
        // already stopped
      }
      sourceNodeRef.current = null;
    }
    if (videoEl) {
      videoEl.pause();
    }
    isPlayingRef.current = false;
    setIsPlaying(false);
  }, [videoEl]);

  // Ensure AudioContext + DSP chain exist
  const ensureAudioGraph = useCallback(() => {
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      return audioCtxRef.current;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();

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

    const panner = ctx.createStereoPanner();
    const dryGain = ctx.createGain();

    const convolver = ctx.createConvolver();
    convolver.buffer = createImpulseResponse(ctx, 2.5, 2.4);
    const reverbGain = ctx.createGain();

    const delay = ctx.createDelay(1.5);
    delay.delayTime.value = 0.34;
    const echoFb = ctx.createGain();
    const echoGain = ctx.createGain();

    const master = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;

    bass.connect(mid).connect(treble).connect(panner);
    panner.connect(dryGain).connect(master);
    panner.connect(convolver).connect(reverbGain).connect(master);
    panner.connect(delay);
    delay.connect(echoFb).connect(delay);
    delay.connect(echoGain).connect(master);
    master.connect(analyser).connect(ctx.destination);

    audioCtxRef.current = ctx;
    bassNodeRef.current = bass;
    midNodeRef.current = mid;
    trebleNodeRef.current = treble;
    pannerNodeRef.current = panner;
    dryGainRef.current = dryGain;
    reverbGainRef.current = reverbGain;
    echoGainRef.current = echoGain;
    echoFeedbackRef.current = echoFb;
    masterGainRef.current = master;
    analyserRef.current = analyser;
    freqDataRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    return ctx;
  }, []);

  // Push live DSP slider changes immediately into active Web Audio nodes
  useEffect(() => {
    const ctx = audioCtxRef.current;
    if (!ctx || ctx.state === 'closed') return;
    const t = ctx.currentTime;
    bassNodeRef.current?.gain.setTargetAtTime(audioParams.bassDb, t, 0.03);
    midNodeRef.current?.gain.setTargetAtTime(audioParams.midDb, t, 0.03);
    trebleNodeRef.current?.gain.setTargetAtTime(audioParams.trebleDb, t, 0.03);
    pannerNodeRef.current?.pan.setTargetAtTime(Math.max(-1, Math.min(1, audioParams.pan)), t, 0.03);
    dryGainRef.current?.gain.setTargetAtTime(Math.max(0.25, 1 - audioParams.reverbMix * 0.45), t, 0.03);
    reverbGainRef.current?.gain.setTargetAtTime(audioParams.reverbMix * 0.85, t, 0.03);
    echoGainRef.current?.gain.setTargetAtTime(audioParams.echoMix * 0.55, t, 0.03);
    echoFeedbackRef.current?.gain.setTargetAtTime(Math.min(0.65, 0.28 + audioParams.echoMix * 0.3), t, 0.03);
    masterGainRef.current?.gain.setTargetAtTime(Math.max(0, Math.min(2, audioParams.volume)), t, 0.03);
    if (sourceNodeRef.current) {
      sourceNodeRef.current.playbackRate.setTargetAtTime(
        Math.max(0.5, Math.min(2, audioParams.speed)),
        t,
        0.04,
      );
    }
  }, [audioParams]);

  // Start preview playback from given offset
  const startPreviewFrom = useCallback(
    async (offsetSec: number) => {
      // Pause main player so both don't overlap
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
        src.connect(bassNodeRef.current!);
        src.onended = () => {
          if (sourceNodeRef.current === src) {
            sourceNodeRef.current = null;
            isPlayingRef.current = false;
            setIsPlaying(false);
            playheadRef.current = 0;
            setPlayheadSec(0);
            if (videoEl) videoEl.pause();
          }
        };
        sourceNodeRef.current = src;
        startWallMsRef.current = performance.now();
        isPlayingRef.current = true;
        setIsPlaying(true);
        src.start(0, bufOffset);
      } else {
        startWallMsRef.current = performance.now();
        isPlayingRef.current = true;
        setIsPlaying(true);
      }
    },
    [audioBuffer, ensureAudioGraph, stopLiveAudio, videoEl],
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

  // Single-frame render helper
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

  // Continuous animation loop while playing
  useEffect(() => {
    let lastUiSyncMs = 0;
    const tick = (now: number) => {
      if (isPlayingRef.current) {
        const elapsedSec = (now - startWallMsRef.current) / 1000;
        const nextPos = Math.min(effectiveDurationRef.current, startOffsetRef.current + elapsedSec);
        playheadRef.current = nextPos;
        if (now - lastUiSyncMs > 120) {
          setPlayheadSec(nextPos);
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

    if (isPlaying) {
      rafRef.current = window.requestAnimationFrame(tick);
    } else {
      renderCanvasAt(playheadRef.current);
    }

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [audioBuffer, isPlaying, renderCanvasAt, stopLiveAudio]);

  // Redraw immediately when params or media change while paused
  useEffect(() => {
    if (!isPlaying) {
      renderCanvasAt(playheadRef.current);
    }
  }, [isPlaying, renderCanvasAt, videoParams, audioParams, imageEl, videoEl]);

  // Draw crisp waveform timeline canvas
  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const peaks = waveformPeaks.length > 0 ? waveformPeaks : Array.from({ length: 100 }, (_, i) => 0.16 + 0.14 * Math.abs(Math.sin(i * 0.35)));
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

      if (inCut) {
        ctx.fillStyle = 'rgba(244,63,94,0.35)';
      } else if (inTrim) {
        ctx.fillStyle = waveformPeaks.length > 0 ? videoParams.accentHex : 'rgba(230,213,184,0.28)';
      } else {
        ctx.fillStyle = 'rgba(148,148,160,0.2)';
      }
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, 2);
      ctx.fill();
    }
  }, [audioParams.cutEnd, audioParams.cutStart, audioParams.trimEnd, audioParams.trimStart, baseDurationSec, middleCutEnabled, videoParams.accentHex, waveformPeaks]);

  // Cleanup on unmount
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (sourceNodeRef.current) {
        try {
          sourceNodeRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
      abortControllerRef.current?.abort();
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  // Load audio from File/Blob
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

  // Load audio from a Library Track
  const handleLoadLibraryTrack = useCallback(
    async (track: Track) => {
      setProjectTitle(`${track.title} (Edit)`);
      setSelectedMood(track.mood);
      setLyricQuery(track.title);
      updateVideo({
        titleText: track.title,
        subtitleText: track.artist,
        lrcLyrics: track.lrcLyrics ?? videoParamsRef.current.lrcLyrics,
      }, true);
      if (track.artworkUrl) {
        loadCoverImageUrl(track.artworkUrl, `${track.title} cover`);
      }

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
          onNotify('This remote stream blocks direct audio editing — upload an MP3/WAV or pick an Audius track.');
        } finally {
          setLoadingAudio(false);
        }
        return;
      }
      onNotify('Upload a local MP3/WAV or select a Device Vault/Audius track to edit audio.');
    },
    [loadAudioBlob, loadCoverImageUrl, onNotify, updateVideo],
  );

  // Load initial cover artwork from current track if available
  useEffect(() => {
    if (currentTrack?.artworkUrl && !imageEl && !videoEl) {
      loadCoverImageUrl(currentTrack.artworkUrl, `${currentTrack.title} cover`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // File upload handlers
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

  // Live Free Soundtrack Search (Audius + hearthis.at)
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

  // Live Synced Lyrics Auto-Captions Search (LRCLIB)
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

  // Fetch Official Album Cover (MusicBrainz + Cover Art Archive)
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

  // Toggle CapCut-style middle cut segment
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
    const cStart = Math.round((start + span * 0.35) * 10) / 10;
    const cEnd = Math.round((start + span * 0.65) * 10) / 10;
    setMiddleCutEnabled(true);
    updateAudio({ cutStart: cStart, cutEnd: cEnd }, true);
    onNotify('Split active — adjust Cut Start / Cut End to remove a middle section.');
  };

  // Trigger file download helper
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

  // Export Audio WAV (download or save to Device Vault)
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
      const wavBlob = await renderEditedAudioWav(audioBuffer, audioParams, (pct) => {
        setExportProgress(pct);
      });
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

  // Export Video (Canvas + mixed FX AudioBuffer → MediaRecorder MP4/WebM)
  const handleExportVideo = async () => {
    stopLiveAudio();
    const ac = new AbortController();
    abortControllerRef.current = ac;
    setExporting(true);
    setExportProgress(0);
    setExportStatus('Preparing studio video render…');

    try {
      let processedAudio: AudioBuffer | null = audioBuffer;
      if (audioBuffer && (isAudioDirty(audioParams) || audioParams.trimStart > 0.05 || (audioParams.trimEnd > 0 && audioParams.trimEnd < audioBuffer.duration - 0.1) || middleCutEnabled)) {
        setExportStatus('Applying audio FX & trim…');
        const wavBlob = await renderEditedAudioWav(audioBuffer, audioParams, (p) => {
          setExportProgress(Math.round(p * 0.25));
        });
        if (ac.signal.aborted) return;
        processedAudio = await decodeAudioToBuffer(wavBlob);
      }

      const exportDur = processedAudio
        ? Math.min(180, processedAudio.duration)
        : Math.min(180, effectiveDurationSec);
      const videoInfo = pickBestVideoMimeType();
      setExportStatus(`Recording ${videoInfo.ext.toUpperCase()} (${Math.round(exportDur)}s)…`);

      const { blob, ext } = await exportStudioVideo({
        params: videoParams,
        durationSec: exportDur,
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
      onNotify(`Exported ${ext.toUpperCase()} video (${Math.round(blob.size / 1024 / 1024 * 10) / 10} MB).`);
    } catch (err) {
      const msg = err instanceof Error && /tainted|security/i.test(err.message)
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
    { id: 'captions', label: 'Captions', icon: Text },
    { id: 'visual', label: 'Visual', icon: Sparks },
  ];

  return (
    <div className="space-y-4">
      {/* Hidden File Inputs */}
      <input ref={audioInputRef} type="file" accept="audio/*" onChange={handleAudioFile} className="hidden" />
      <input ref={imageInputRef} type="file" accept="image/*" onChange={handleImageFile} className="hidden" />
      <input ref={videoInputRef} type="file" accept="video/*" onChange={handleVideoFile} className="hidden" />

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
            title="Undo"
            aria-label="Undo"
            className="h-9 w-9 flex items-center justify-center rounded-lg bg-[#121216] border border-white/10 text-[#9494A0] hover:text-[#F4F4F6] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
          >
            <Undo width={15} height={15} />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={historyIndex >= historyRef.current.length - 1}
            title="Redo"
            aria-label="Redo"
            className="h-9 w-9 flex items-center justify-center rounded-lg bg-[#121216] border border-white/10 text-[#9494A0] hover:text-[#F4F4F6] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
          >
            <Redo width={15} height={15} />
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
              Save to Vault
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
              <div
                className="h-full bg-[#E6D5B8] transition-[width] duration-200"
                style={{ width: `${exportProgress}%` }}
              />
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
          {/* Canvas Stage */}
          <div className="rounded-2xl bg-[#121216] border border-white/8 p-3 sm:p-4 flex flex-col items-center gap-3">
            {/* Stage Top Quick Controls */}
            <div className="w-full flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(['9:16', '1:1', '16:9'] as AspectRatioId[]).map((ratio) => (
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
                {loadingAudio
                  ? 'Decoding audio…'
                  : audioLabel || videoLabel || 'Drop audio, photo, or video in Media'}
              </div>
            </div>

            {/* Responsive Preview Frame */}
            <div className="w-full flex items-center justify-center rounded-xl bg-[#0A0A0C] border border-white/6 py-3 px-2 min-h-[260px] sm:min-h-[340px]">
              <canvas
                ref={previewCanvasRef}
                width={dims.width}
                height={dims.height}
                onClick={handleTogglePlay}
                className={`rounded-lg shadow-2xl cursor-pointer object-contain ${
                  videoParams.aspectRatio === '9:16'
                    ? 'max-h-[360px] sm:max-h-[420px] w-auto'
                    : videoParams.aspectRatio === '1:1'
                      ? 'max-h-[320px] sm:max-h-[360px] w-auto'
                      : 'w-full max-w-[640px] h-auto'
                }`}
              />
            </div>

            {/* Transport Controls */}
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
            </div>
          </div>

          {/* Interactive Timeline Deck */}
          <div className="rounded-2xl bg-[#121216] border border-white/8 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-xs font-medium text-[#F4F4F6]">
                <Crop width={14} height={14} className="text-[#E6D5B8]" />
                Timeline
                <span className="font-mono text-[11px] text-[#9494A0] font-normal">
                  {formatTime(effectiveDurationSec)} out · {audioParams.speed.toFixed(2)}x
                </span>
              </div>
              <div className="flex items-center gap-1.5">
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
            </div>

            {/* Waveform + Stacked Layer Strips */}
            <div className="relative rounded-xl bg-[#0A0A0C] border border-white/6 p-2.5 space-y-1.5 overflow-hidden">
              {/* Playhead vertical marker */}
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-[#E6D5B8] z-10 opacity-85"
                style={{ left: `calc(10px + (100% - 20px) * ${playheadPct / 100})` }}
              />

              {/* Visual Track Strip */}
              <div className="h-5 rounded bg-[#1A1A20]/90 px-2 flex items-center justify-between text-[10px] text-[#9494A0]">
                <span className="truncate">
                  {videoLabel ? `Video · ${videoLabel}` : imageLabel ? `Image · ${imageLabel}` : `Canvas · ${videoParams.filter}`}
                </span>
                <span className="font-mono text-[#E6D5B8]/80">{videoParams.aspectRatio}</span>
              </div>

              {/* Waveform Audio Strip */}
              <div
                className="relative h-14 w-full cursor-pointer"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  handleSeek(ratio * effectiveDurationSec);
                }}
              >
                <canvas
                  ref={waveformCanvasRef}
                  width={680}
                  height={56}
                  className="w-full h-full block"
                />
              </div>

              {/* Captions Track Strip */}
              <div className="h-5 rounded bg-[#1A1A20]/65 px-2 flex items-center justify-between text-[10px] text-[#9494A0]">
                <span className="truncate">
                  {videoParams.lrcLyrics.trim()
                    ? `Captions · ${videoParams.lrcLyrics.split('\n').filter((l) => l.trim()).length} synced lines`
                    : 'Captions · Empty (auto-fetch in Captions tab)'}
                </span>
                <span className="font-mono">{videoParams.captionStyle}</span>
              </div>
            </div>

            {/* Trim Range Sliders */}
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

            {/* Optional Middle Cut Controls */}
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

        {/* RIGHT: Minimal Inspector Panel */}
        <aside className="lg:col-span-5 xl:col-span-4 rounded-2xl bg-[#121216] border border-white/8 overflow-hidden">
          {/* Inspector Tabs */}
          <div className="flex items-center overflow-x-auto no-scrollbar border-b border-white/8 px-1.5 py-1.5 gap-1">
            {inspectorTabs.map((tab) => {
              const Icon = tab.icon;
              const active = inspectorTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInspectorTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1A1A20] text-[#E6D5B8]'
                      : 'text-[#9494A0] hover:text-[#F4F4F6]'
                  }`}
                >
                  <Icon width={14} height={14} />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="p-4 space-y-5 max-h-[60vh] lg:max-h-[640px] overflow-y-auto">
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

                {/* Quick clear active media */}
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

                {/* Load from Library / Device Vault */}
                {vaultEditableTracks.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-white/6">
                    <div className="text-xs font-medium text-[#F4F4F6]">From Library / Vault</div>
                    <div className="max-h-36 overflow-y-auto divide-y divide-white/6 rounded-xl bg-[#0A0A0C] border border-white/8">
                      {vaultEditableTracks.slice(0, 16).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => handleLoadLibraryTrack(t)}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[#1A1A20] transition-colors cursor-pointer"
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

                {/* Free Soundtrack API Search (Audius + hearthis.at) */}
                <div className="space-y-2 pt-2 border-t border-white/6">
                  <div className="text-xs font-medium text-[#F4F4F6]">Search Free Soundtracks</div>
                  <p className="text-[11px] text-[#9494A0]">
                    Powered by open Audius &amp; hearthis.at streams.
                  </p>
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
                    <div className="max-h-44 overflow-y-auto divide-y divide-white/6 rounded-xl bg-[#0A0A0C] border border-white/8">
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

                {/* Fetch Official Cover Art (MusicBrainz + Cover Art Archive) */}
                <div className="space-y-2 pt-2 border-t border-white/6">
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
              </div>
            )}

            {/* TAB: AUDIO FX */}
            {inspectorTab === 'audio' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#F4F4F6]">One-Tap Presets</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {AUDIO_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          const next = { ...DEFAULT_AUDIO_EDIT, trimStart: audioParams.trimStart, trimEnd: audioParams.trimEnd, cutStart: audioParams.cutStart, cutEnd: audioParams.cutEnd, ...preset.params };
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

                <div className="space-y-3 pt-2 border-t border-white/6">
                  <SliderRow label="Speed / Pitch" value={audioParams.speed} min={0.5} max={2.0} step={0.02} unit="x" onChange={(v) => updateAudio({ speed: v })} />
                  <SliderRow label="Volume" value={audioParams.volume} min={0} max={2} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateAudio({ volume: v })} />
                  <SliderRow label="Bass (180Hz)" value={audioParams.bassDb} min={-12} max={12} step={0.5} unit=" dB" onChange={(v) => updateAudio({ bassDb: v })} />
                  <SliderRow label="Mid (1.2kHz)" value={audioParams.midDb} min={-12} max={12} step={0.5} unit=" dB" onChange={(v) => updateAudio({ midDb: v })} />
                  <SliderRow label="Treble (6kHz)" value={audioParams.trebleDb} min={-12} max={12} step={0.5} unit=" dB" onChange={(v) => updateAudio({ trebleDb: v })} />
                  <SliderRow label="Reverb Space" value={audioParams.reverbMix} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateAudio({ reverbMix: v })} />
                  <SliderRow label="Dream Echo" value={audioParams.echoMix} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateAudio({ echoMix: v })} />
                  <SliderRow label="Stereo Pan" value={audioParams.pan} min={-1} max={1} step={0.05} format={(v) => (v === 0 ? 'Center' : v < 0 ? `L ${Math.round(-v * 100)}%` : `R ${Math.round(v * 100)}%`)} onChange={(v) => updateAudio({ pan: v })} />
                  <SliderRow label="Fade In" value={audioParams.fadeInSec} min={0} max={8} step={0.2} unit="s" onChange={(v) => updateAudio({ fadeInSec: v })} />
                  <SliderRow label="Fade Out" value={audioParams.fadeOutSec} min={0} max={8} step={0.2} unit="s" onChange={(v) => updateAudio({ fadeOutSec: v })} />
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/6">
                  <ToggleChip
                    label="Reverse Audio"
                    active={audioParams.reverse}
                    onClick={() => updateAudio({ reverse: !audioParams.reverse }, true)}
                  />
                  <ToggleChip
                    label="Normalize Peak"
                    active={audioParams.normalize}
                    onClick={() => updateAudio({ normalize: !audioParams.normalize }, true)}
                  />
                </div>
              </div>
            )}

            {/* TAB: FILTERS */}
            {inspectorTab === 'filters' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#F4F4F6]">Color Look</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {FILTER_PRESETS.map((f) => {
                      const active = videoParams.filter === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => updateVideo({ filter: f.id }, true)}
                          className={`px-2.5 py-2 rounded-lg text-[11px] font-medium border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#E6D5B8]/16 border-[#E6D5B8]/45 text-[#E6D5B8]'
                              : 'bg-[#0A0A0C] border-white/8 text-[#F4F4F6] hover:border-white/25'
                          }`}
                        >
                          {f.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-3 pt-2 border-t border-white/6">
                  <SliderRow label="Brightness" value={videoParams.brightness} min={0.5} max={1.5} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateVideo({ brightness: v })} />
                  <SliderRow label="Contrast" value={videoParams.contrast} min={0.5} max={1.8} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateVideo({ contrast: v })} />
                  <SliderRow label="Saturation" value={videoParams.saturation} min={0} max={2} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateVideo({ saturation: v })} />
                  <SliderRow label="Background Blur" value={videoParams.blurPx} min={0} max={12} step={0.5} unit="px" onChange={(v) => updateVideo({ blurPx: v })} />
                  <SliderRow label="Vignette" value={videoParams.vignette} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateVideo({ vignette: v })} />
                  <SliderRow label="Film Grain" value={videoParams.grain} min={0} max={0.35} step={0.01} format={(v) => `${Math.round((v / 0.35) * 100)}%`} onChange={(v) => updateVideo({ grain: v })} />
                  <SliderRow label="Video Fade In" value={videoParams.fadeInSec} min={0} max={4} step={0.1} unit="s" onChange={(v) => updateVideo({ fadeInSec: v })} />
                  <SliderRow label="Video Fade Out" value={videoParams.fadeOutSec} min={0} max={4} step={0.1} unit="s" onChange={(v) => updateVideo({ fadeOutSec: v })} />
                </div>

                <div className="space-y-2 pt-2 border-t border-white/6">
                  <ToggleChip
                    label="Ken Burns Slow Zoom"
                    active={videoParams.kenBurns}
                    onClick={() => updateVideo({ kenBurns: !videoParams.kenBurns }, true)}
                  />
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

            {/* TAB: CAPTIONS */}
            {inspectorTab === 'captions' && (
              <div className="space-y-4">
                {/* Auto-Fetch Synced Lyrics via LRCLIB */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#F4F4F6]">Auto-Fetch Synced Lyrics</div>
                  <p className="text-[11px] text-[#9494A0]">Free live captions from LRCLIB.</p>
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
                    <div className="max-h-40 overflow-y-auto divide-y divide-white/6 rounded-xl bg-[#0A0A0C] border border-white/8">
                      {lyricResults.map((row) => (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => {
                            const lrc =
                              row.syncedLyrics?.trim() ||
                              (row.plainLyrics
                                ? plainLyricsToTimedLrc(row.plainLyrics, effectiveDurationSec)
                                : '');
                            updateVideo({ lrcLyrics: lrc, titleText: videoParams.titleText || row.title, subtitleText: videoParams.subtitleText || row.artist }, true);
                            onNotify(
                              row.syncedLyrics
                                ? `Imported time-synced lyrics for "${row.title}".`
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

                {/* Title, Subtitle, Watermark */}
                <div className="space-y-2.5 pt-2 border-t border-white/6">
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

                {/* Style & Position */}
                <div className="space-y-2.5 pt-2 border-t border-white/6">
                  <div className="text-[11px] text-[#9494A0]">Caption Style</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['minimal', 'box', 'glow'] as CaptionStyle[]).map((style) => (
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

                {/* LRC Lyrics Editor */}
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

            {/* TAB: VISUAL & EXPORT */}
            {inspectorTab === 'visual' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#F4F4F6]">Audio-Reactive Visualizer</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['rings', 'bars', 'wave', 'none'] as VisualizerStyle[]).map((style) => (
                      <button
                        key={style}
                        type="button"
                        onClick={() => updateVideo({ visualizerStyle: style }, true)}
                        className={`py-2 rounded-lg text-xs capitalize border cursor-pointer ${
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
                  <p className="pt-1 text-[10px] leading-relaxed text-[#9494A0]/80">
                    All audio DSP and video rendering run privately inside your browser — zero uploads, zero server cost.
                  </p>
                </div>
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
      className={`w-full py-2 px-2.5 rounded-lg text-[11px] font-medium border flex items-center justify-between transition-colors cursor-pointer ${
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
