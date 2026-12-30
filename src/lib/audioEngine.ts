import { AmbientLevels, MoodId, Track } from '../types/music';
import { getAudioBlob } from './audioDb';
import { AmbientSynthEngine, ZERO_AMBIENT } from './ambientEngine';
import { MOOD_MAP } from './moods';
import { resolveArchiveStream } from './musicProviders';

/**
 * Dual-deck audio engine for the hymn lab:
 * - Deck A / Deck B HTML5 Audio nodes routed through Web Audio GainNodes for real crossfade & gapless handoff
 * - Built-in procedural Web Audio synthesizer for starter mood soundscapes (zero external MP3s, instant play)
 * - Shared AnalyserNode driving the minimal concentric-ring visualizer
 * - Integrated AmbientSynthEngine (Rain, Vinyl, Wind, Thunder, Warm Drone)
 * - Native Media Session API for Android/iOS lock-screen & background controls
 */

export interface EngineSnapshot {
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  isBuffering: boolean;
  error: string | null;
}

interface SynthSession {
  gain: GainNode;
  cleanup: () => void;
  startTimeMs: number;
  offsetSec: number;
  paused: boolean;
}

interface Deck {
  audio: HTMLAudioElement;
  gain: GainNode;
  source: MediaElementAudioSourceNode | null;
  objectUrl: string | null;
  trackId: string | null;
}

export class HymnAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private fadeGain: GainNode | null = null; // For sleep-timer smooth fade-out
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private decks: [Deck, Deck] | null = null;
  private activeDeckIndex: 0 | 1 = 0;
  private synth: SynthSession | null = null;
  private ambient = new AmbientSynthEngine();

  private currentTrack: Track | null = null;
  private playing = false;
  private buffering = false;
  private lastError: string | null = null;
  private volume = 0.85;
  private crossfadeSec = 3;
  private gapless = true;
  private crossfading = false;
  private ambientLevels: AmbientLevels = { ...ZERO_AMBIENT };
  private tickHandle: number | null = null;
  private onUpdate: ((snap: EngineSnapshot) => void) | null = null;
  private onTrackEnded: (() => void) | null = null;
  private onRemoteAction: ((action: 'play' | 'pause' | 'prev' | 'next' | 'seek', value?: number) => void) | null = null;
  private onTrackResolved: ((trackId: string, audioUrl: string, duration: number) => void) | null = null;
  private hasTriggeredAutoNext = false;
  private loadToken = 0;
  private muted = false;

  setCallbacks(opts: {
    onUpdate: (snap: EngineSnapshot) => void;
    onTrackEnded: () => void;
    onMediaAction?: (action: 'play' | 'pause' | 'prev' | 'next' | 'seek', value?: number) => void;
    onTrackResolved?: (trackId: string, audioUrl: string, duration: number) => void;
  }) {
    this.onUpdate = opts.onUpdate;
    this.onTrackEnded = opts.onTrackEnded;
    this.onRemoteAction = opts.onMediaAction ?? null;
    this.onTrackResolved = opts.onTrackResolved ?? null;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;

      this.fadeGain = this.ctx.createGain();
      this.fadeGain.gain.value = 1;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.82;
      this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

      this.masterGain.connect(this.fadeGain);
      this.fadeGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      this.ambient.attach(this.ctx, this.fadeGain);
      this.ambient.setLevels(this.ambientLevels);
      this.ambient.setMuted(this.muted);

      this.decks = [this.createDeck(this.ctx, this.masterGain), this.createDeck(this.ctx, this.masterGain)];
      this.registerMediaSessionHandlers();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private createDeck(ctx: AudioContext, dest: AudioNode): Deck {
    const audio = new Audio();
    audio.crossOrigin = 'anonymous';
    audio.preload = 'auto';
    audio.setAttribute('playsinline', '');
    const gain = ctx.createGain();
    gain.gain.value = 0;
    let source: MediaElementAudioSourceNode | null = null;
    try {
      source = ctx.createMediaElementSource(audio);
      source.connect(gain);
      gain.connect(dest);
    } catch {
      // Fallback if browser restricts MediaElementSource
    }
    return { audio, gain, source, objectUrl: null, trackId: null };
  }

  private cleanupDeckUrl(deck: Deck) {
    if (deck.objectUrl) {
      URL.revokeObjectURL(deck.objectUrl);
      deck.objectUrl = null;
    }
  }

  private registerMediaSessionHandlers() {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', () => {
        if (this.onRemoteAction) this.onRemoteAction('play');
        else this.resume();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (this.onRemoteAction) this.onRemoteAction('pause');
        else this.pause();
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        this.onRemoteAction?.('prev');
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        this.onRemoteAction?.('next');
      });
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') {
          if (this.onRemoteAction) this.onRemoteAction('seek', details.seekTime);
          else this.seek(details.seekTime);
        }
      });
    } catch {
      // Ignore unsupported handlers on older mobile browsers
    }
  }

  private updateMediaSessionMetadata(track: Track) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album || 'the hymn lab',
        artwork: track.artworkUrl
          ? [
              { src: track.artworkUrl, sizes: '480x480', type: 'image/jpeg' },
              { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
            ]
          : [
              { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
              { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
            ],
      });
      navigator.mediaSession.playbackState = this.playing ? 'playing' : 'paused';
    } catch {
      // Ignore
    }
  }

  private startLoop() {
    if (this.tickHandle !== null) return;
    const step = () => {
      this.emitState();
      this.tickHandle = window.requestAnimationFrame(step);
    };
    this.tickHandle = window.requestAnimationFrame(step);
  }

  private stopLoop() {
    if (this.tickHandle !== null) {
      window.cancelAnimationFrame(this.tickHandle);
      this.tickHandle = null;
    }
  }

  private emitState() {
    if (!this.onUpdate) return;
    const time = this.getCurrentTime();
    const duration = this.getDuration();

    if (
      this.playing &&
      duration > 4 &&
      !this.hasTriggeredAutoNext &&
      this.currentTrack
    ) {
      const leadSec = this.crossfadeSec > 0 ? Math.min(this.crossfadeSec, Math.max(0.5, duration * 0.15)) : this.gapless ? 0.18 : 0;
      if (leadSec > 0 && duration - time <= leadSec) {
        this.hasTriggeredAutoNext = true;
        this.onTrackEnded?.();
        return;
      }
      if (time >= duration - 0.05) {
        this.hasTriggeredAutoNext = true;
        this.onTrackEnded?.();
        return;
      }
    }

    if ('mediaSession' in navigator && duration > 0 && Number.isFinite(duration)) {
      try {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate: 1,
          position: Math.min(Math.max(0, time), duration),
        });
      } catch {
        // Safe to ignore invalid states
      }
    }

    this.onUpdate({
      currentTime: time,
      duration,
      isPlaying: this.playing,
      isBuffering: this.buffering,
      error: this.lastError,
    });
  }

  private startStarterSynth(moodId: MoodId, startOffsetSec = 0) {
    const ctx = this.ensureContext();
    this.stopSynth();

    const mood = MOOD_MAP[moodId] ?? MOOD_MAP.calm;
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    gain.connect(this.masterGain!);

    const masterFilter = ctx.createBiquadFilter();
    masterFilter.type = 'lowpass';
    masterFilter.frequency.value = moodId === 'uplift' ? 1450 : moodId === 'focus' ? 1100 : 780;
    masterFilter.Q.value = 0.7;
    masterFilter.connect(gain);

    // Subtle slow filter breathing LFO
    const filterLfo = ctx.createOscillator();
    const filterLfoGain = ctx.createGain();
    filterLfo.type = 'sine';
    filterLfo.frequency.value = 0.055;
    filterLfoGain.gain.value = 210;
    filterLfo.connect(filterLfoGain).connect(masterFilter.frequency);
    filterLfo.start();

    // Lush slow-evolving chord pad voices
    const oscs: OscillatorNode[] = [];
    const subGains: GainNode[] = [];
    mood.baseChordHz.forEach((hz, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.value = hz * (idx === 0 ? 0.5 : 1);
      osc.detune.value = (idx - 1.5) * 4.5;

      const voiceGain = ctx.createGain();
      voiceGain.gain.value = idx === 0 ? 0.24 : 0.12;
      osc.connect(voiceGain).connect(masterFilter);
      osc.start();
      oscs.push(osc);
      subGains.push(voiceGain);
    });

    // Gentle melodic chime interval pulsing softly on the mood's tempo
    const beatMs = Math.max(2200, Math.round((60 / mood.defaultBpm) * 4000));
    let stepIdx = 0;
    const chimeTimer = window.setInterval(() => {
      if (!this.ctx || !this.synth || this.synth.paused) return;
      const now = this.ctx.currentTime;
      const noteHz = mood.baseChordHz[stepIdx % mood.baseChordHz.length] * (stepIdx % 3 === 0 ? 2 : 1);
      stepIdx++;

      const bell = this.ctx.createOscillator();
      const bellGain = this.ctx.createGain();
      bell.type = 'sine';
      bell.frequency.setValueAtTime(noteHz, now);
      bellGain.gain.setValueAtTime(0.0001, now);
      bellGain.gain.exponentialRampToValueAtTime(0.09, now + 0.14);
      bellGain.gain.exponentialRampToValueAtTime(0.0001, now + 3.4);
      bell.connect(bellGain).connect(masterFilter);
      bell.start(now);
      bell.stop(now + 3.6);
    }, beatMs);

    const fadeInTime = Math.max(0.4, Math.min(2.2, this.crossfadeSec > 0 ? this.crossfadeSec * 0.6 : 0.8));
    gain.gain.linearRampToValueAtTime(0.68, ctx.currentTime + fadeInTime);

    this.synth = {
      gain,
      startTimeMs: performance.now(),
      offsetSec: startOffsetSec,
      paused: false,
      cleanup: () => {
        window.clearInterval(chimeTimer);
        filterLfo.stop();
        filterLfo.disconnect();
        oscs.forEach((o) => {
          try {
            o.stop();
          } catch {
            // already stopped
          }
          o.disconnect();
        });
        subGains.forEach((g) => g.disconnect());
        masterFilter.disconnect();
        gain.disconnect();
      },
    };
  }

  private stopSynth(fadeSec = 0.25) {
    if (!this.synth || !this.ctx) return;
    const old = this.synth;
    this.synth = null;
    try {
      const now = this.ctx.currentTime;
      old.gain.gain.cancelScheduledValues(now);
      old.gain.gain.setValueAtTime(Math.max(0.0001, old.gain.gain.value), now);
      old.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
    } catch {
      // ignore
    }
    window.setTimeout(() => old.cleanup(), Math.ceil(fadeSec * 1000) + 120);
  }

  async playTrack(track: Track, startAtSec = 0, useCrossfade = true) {
    const token = ++this.loadToken;
    this.ensureContext();
    this.hasTriggeredAutoNext = false;
    this.lastError = null;
    this.buffering = true;
    this.currentTrack = track;
    this.restoreSleepFade();
    this.updateMediaSessionMetadata(track);
    this.emitState();

    const xf = useCrossfade && this.crossfadeSec > 0 && this.playing ? this.crossfadeSec : 0.2;

    // 1. Metadata-only imported tracks play using their mood's synthesized atmosphere
    //    so users can immediately hear the mood of imported Spotify/Apple playlists.
    if (track.sourceType === 'starter' || track.sourceType === 'metadata-only') {
      if (this.decks) {
        const currentDeck = this.decks[this.activeDeckIndex];
        this.fadeOutDeck(currentDeck, xf);
      }
      this.startStarterSynth((track.starterSynthId as MoodId) || track.mood, startAtSec);
      this.playing = true;
      this.buffering = false;
      this.startLoop();
      this.emitState();
      return;
    }

    // 2. Real audio file (local IndexedDB blob or direct HTTPS URL)
    let srcUrl = track.audioUrl ?? '';
    let objectUrl: string | null = null;

    if (track.sourceType === 'local' && track.localBlobKey) {
      try {
        const blob = await getAudioBlob(track.localBlobKey);
        if (token !== this.loadToken) return;
        if (!blob) {
          this.lastError = 'Local audio file not found on this device. Attach it again to play.';
          this.buffering = false;
          this.playing = false;
          this.emitState();
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        srcUrl = objectUrl;
      } catch {
        this.lastError = 'Unable to read local audio file from browser vault.';
        this.buffering = false;
        this.playing = false;
        this.emitState();
        return;
      }
    }

    if (track.provider === 'archive' && track.archiveId && !srcUrl) {
      const resolved = await resolveArchiveStream(track.archiveId);
      if (token !== this.loadToken) return;
      if (!resolved) {
        this.lastError = 'Could not locate a playable full-length MP3 for this Open Archive track.';
        this.buffering = false;
        this.playing = false;
        this.emitState();
        return;
      }
      srcUrl = resolved.url;
      track.audioUrl = resolved.url;
      if (resolved.duration > 0) {
        track.duration = resolved.duration;
      }
      this.onTrackResolved?.(track.id, resolved.url, resolved.duration);
    }

    if (!srcUrl) {
      // Fallback smoothly to mood atmosphere if stream URL missing
      this.startStarterSynth(track.mood, startAtSec);
      this.playing = true;
      this.buffering = false;
      this.startLoop();
      this.emitState();
      return;
    }

    if (!this.decks || !this.ctx) return;

    const prevDeck = this.decks[this.activeDeckIndex];
    const nextIndex: 0 | 1 = this.activeDeckIndex === 0 ? 1 : 0;
    const nextDeck = this.decks[nextIndex];

    // Fade out any running synth & previous deck
    if (this.synth) this.stopSynth(xf);
    if (prevDeck.trackId && !prevDeck.audio.paused) {
      this.fadeOutDeck(prevDeck, xf);
    }

    this.cleanupDeckUrl(nextDeck);
    nextDeck.objectUrl = objectUrl;
    nextDeck.trackId = track.id;
    nextDeck.audio.src = srcUrl;
    nextDeck.audio.currentTime = Math.max(0, startAtSec);
    nextDeck.gain.gain.cancelScheduledValues(this.ctx.currentTime);
    nextDeck.gain.gain.setValueAtTime(0.0001, this.ctx.currentTime);

    try {
      await nextDeck.audio.play();
      if (token !== this.loadToken) return;
      this.activeDeckIndex = nextIndex;
      this.crossfading = true;
      nextDeck.gain.gain.linearRampToValueAtTime(1, this.ctx.currentTime + Math.max(0.15, xf));
      window.setTimeout(() => {
        this.crossfading = false;
      }, Math.ceil(xf * 1000) + 100);
      this.playing = true;
      this.buffering = false;
      this.startLoop();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
      this.emitState();
    } catch {
      if (token !== this.loadToken) return;
      this.lastError = 'Browser blocked playback or the audio stream URL could not be loaded (CORS/offline).';
      this.buffering = false;
      this.playing = false;
      this.emitState();
    }
  }

  private fadeOutDeck(deck: Deck, fadeSec: number) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    try {
      deck.gain.gain.cancelScheduledValues(now);
      deck.gain.gain.setValueAtTime(Math.max(0.0001, deck.gain.gain.value), now);
      deck.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
    } catch {
      // ignore
    }
    window.setTimeout(() => {
      deck.audio.pause();
      deck.audio.currentTime = 0;
    }, Math.ceil(fadeSec * 1000) + 80);
  }

  pause() {
    this.playing = false;
    if (this.synth && !this.synth.paused && this.ctx) {
      this.synth.offsetSec = this.getCurrentTime();
      this.synth.paused = true;
      this.synth.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.12);
    }
    if (this.decks) {
      this.decks[this.activeDeckIndex].audio.pause();
    }
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    this.emitState();
  }

  resume() {
    if (!this.currentTrack) return;
    this.ensureContext();
    this.restoreSleepFade();
    this.playing = true;
    this.hasTriggeredAutoNext = false;

    if (this.currentTrack.sourceType === 'starter' || this.currentTrack.sourceType === 'metadata-only') {
      if (this.synth && this.ctx) {
        this.synth.startTimeMs = performance.now();
        this.synth.paused = false;
        this.synth.gain.gain.setTargetAtTime(0.68, this.ctx.currentTime, 0.25);
      } else {
        this.startStarterSynth(this.currentTrack.mood, this.getCurrentTime());
      }
      this.startLoop();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
      this.emitState();
      return;
    }

    if (this.decks && this.ctx) {
      const deck = this.decks[this.activeDeckIndex];
      deck.gain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.1);
      deck.audio.play().catch(() => {
        this.playing = false;
        this.lastError = 'Tap Play again to resume audio.';
        this.emitState();
      });
    }
    this.startLoop();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    this.emitState();
  }

  seek(timeSec: number) {
    const dur = this.getDuration();
    const clamped = Math.max(0, dur > 0 ? Math.min(dur, timeSec) : timeSec);
    this.hasTriggeredAutoNext = false;

    if (this.synth) {
      this.synth.offsetSec = clamped;
      this.synth.startTimeMs = performance.now();
    }
    if (this.decks && this.currentTrack && (this.currentTrack.sourceType === 'local' || this.currentTrack.sourceType === 'url')) {
      const deck = this.decks[this.activeDeckIndex];
      try {
        deck.audio.currentTime = clamped;
      } catch {
        // ignore if metadata not yet loaded
      }
    }
    this.emitState();
  }

  getCurrentTime(): number {
    if (!this.currentTrack) return 0;
    if (this.currentTrack.sourceType === 'starter' || this.currentTrack.sourceType === 'metadata-only') {
      if (!this.synth) return 0;
      if (this.synth.paused) return this.synth.offsetSec;
      const elapsed = (performance.now() - this.synth.startTimeMs) / 1000;
      return this.synth.offsetSec + elapsed;
    }
    if (this.decks) {
      const t = this.decks[this.activeDeckIndex].audio.currentTime;
      return Number.isFinite(t) ? t : 0;
    }
    return 0;
  }

  getDuration(): number {
    if (!this.currentTrack) return 0;
    if (this.currentTrack.sourceType === 'starter' || this.currentTrack.sourceType === 'metadata-only') {
      return this.currentTrack.duration || 210;
    }
    if (this.decks) {
      const d = this.decks[this.activeDeckIndex].audio.duration;
      if (Number.isFinite(d) && d > 0) return d;
    }
    return this.currentTrack.duration || 0;
  }

  setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
    }
    this.ambient.setMuted(muted);
  }

  setCrossfadeSec(sec: number) {
    this.crossfadeSec = Math.max(0, Math.min(12, sec));
  }

  setGapless(enabled: boolean) {
    this.gapless = enabled;
  }

  setAmbientLevels(levels: AmbientLevels) {
    this.ambientLevels = { ...levels };
    const anyActive = Object.values(levels).some((v) => v > 0.01);
    if (anyActive) {
      this.ensureContext();
    }
    this.ambient.setLevels(this.ambientLevels);
  }

  /** Smoothly fade master output to silence for sleep timer completion. */
  fadeOutForSleep(durationSec = 8) {
    if (!this.fadeGain || !this.ctx) {
      this.pause();
      return;
    }
    const now = this.ctx.currentTime;
    this.fadeGain.gain.cancelScheduledValues(now);
    this.fadeGain.gain.setValueAtTime(this.fadeGain.gain.value, now);
    this.fadeGain.gain.linearRampToValueAtTime(0.0001, now + durationSec);
    window.setTimeout(() => {
      this.pause();
      this.restoreSleepFade();
    }, durationSec * 1000 + 80);
  }

  restoreSleepFade() {
    if (this.fadeGain && this.ctx) {
      this.fadeGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.fadeGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.2);
    }
  }

  /** Returns normalized frequency energy & 32-band array for the concentric visualizer. */
  sampleSpectrum(): { energy: number; bands: number[] } {
    if (!this.analyser || !this.freqData || (!this.playing && !Object.values(this.ambientLevels).some((v) => v > 0.05))) {
      return { energy: 0, bands: new Array(32).fill(0) };
    }
    this.analyser.getByteFrequencyData(this.freqData);
    let sum = 0;
    const bands: number[] = [];
    const binStep = Math.max(1, Math.floor(this.freqData.length / 32));
    for (let i = 0; i < 32; i++) {
      let bandSum = 0;
      for (let j = 0; j < binStep; j++) {
        bandSum += this.freqData[i * binStep + j] ?? 0;
      }
      const norm = bandSum / (binStep * 255);
      bands.push(norm);
      sum += norm;
    }
    return { energy: sum / 32, bands };
  }

  isCrossfading() {
    return this.crossfading;
  }

  dispose() {
    this.stopLoop();
    this.stopSynth(0.05);
    this.ambient.dispose();
    if (this.decks) {
      this.decks.forEach((d) => {
        d.audio.pause();
        this.cleanupDeckUrl(d);
      });
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export const audioEngine = new HymnAudioEngine();
