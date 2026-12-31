import { AmbientLevels, Track } from '../types/music';
import { getAudioBlob } from './audioDb';
import { AmbientSynthEngine, ZERO_AMBIENT } from './ambientEngine';
import { resolveArchiveStream } from './musicProviders';

/**
 * Rock-Solid Mobile-First Audio Engine for the hymn lab:
 * - ALL tracks — Audius, hearthis.at, Open Archive, Live Radio, local uploads,
 *   and direct stream URLs — play through real DOM-mounted HTML5 <audio> elements
 *   connected directly to OS audio output (NEVER routed through
 *   AudioContext.createMediaElementSource). This keeps background and lock-screen
 *   playback active on Android Chrome/Edge/Brave and iOS Safari/PWA.
 * - Sets navigator.audioSession.type = 'playback' (iOS 17+) for lock-screen continuity.
 * - Uses a single persistent active deck on mobile/background with zero unnecessary
 *   await gaps so the OS media session stays blessed across auto-advancing tracks.
 * - Emits throttled UI updates (~4 Hz) ONLY while playing.
 */

export interface EngineSnapshot {
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  isBuffering: boolean;
  error: string | null;
}

interface Deck {
  audio: HTMLAudioElement;
  objectUrl: string | null;
  trackId: string | null;
  isBlobUrlReusable: boolean;
  level: number;
  fadeTimer: number | null;
}


function enablePlaybackAudioSession() {
  try {
    const nav = navigator as unknown as { audioSession?: { type: string } };
    if (nav.audioSession && nav.audioSession.type !== 'playback') {
      nav.audioSession.type = 'playback';
    }
  } catch {
    // Safe to ignore on browsers without AudioSession API
  }
}

function isLikelyMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

/**
 * Mounts an <audio> element directly into document.body (visually hidden, never display:none)
 * so mobile WebKit/Chromium treat it as a real media element eligible for lock-screen playback.
 */
function createDomAudioElement(id: string): HTMLAudioElement {
  const audio = document.createElement('audio');
  audio.id = id;
  audio.preload = 'auto';
  audio.controls = false;
  audio.setAttribute('playsinline', '');
  audio.setAttribute('webkit-playsinline', '');
  audio.setAttribute('aria-hidden', 'true');
  audio.className = 'sr-only';
  if (typeof document !== 'undefined' && document.body) {
    document.body.appendChild(audio);
  }
  return audio;
}

export class HymnAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private fadeGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private decks: [Deck, Deck];
  private activeDeckIndex: 0 | 1 = 0;
  private ambient = new AmbientSynthEngine();

  private currentTrack: Track | null = null;
  private playing = false;
  private buffering = false;
  private lastError: string | null = null;
  private volume = 0.85;
  private sleepMultiplier = 1;
  private sleepFadeTimer: number | null = null;
  private crossfadeSec = 3;
  private gapless = true;
  private crossfading = false;
  private ambientLevels: AmbientLevels = { ...ZERO_AMBIENT };
  private tickTimer: number | null = null;
  private onUpdate: ((snap: EngineSnapshot) => void) | null = null;
  private onTrackEnded: (() => void) | null = null;
  private onRemoteAction: ((action: 'play' | 'pause' | 'prev' | 'next' | 'seek', value?: number) => void) | null = null;
  private onTrackResolved: ((trackId: string, audioUrl: string, duration: number) => void) | null = null;
  private hasTriggeredAutoNext = false;
  private swappingSource = false;
  private loadToken = 0;
  private muted = false;
  private mediaSessionRegistered = false;
  private lastPositionSyncMs = 0;

  constructor() {
    this.decks = [this.createDeck(0), this.createDeck(1)];
    if (typeof document !== 'undefined') {
      // Ensure audio elements are attached if constructor ran before body existed
      if (!this.decks[0].audio.isConnected && document.body) {
        document.body.appendChild(this.decks[0].audio);
      }
      if (!this.decks[1].audio.isConnected && document.body) {
        document.body.appendChild(this.decks[1].audio);
      }
      document.addEventListener('visibilitychange', () => {
        if (this.playing) {
          this.syncMediaSessionPlaybackState();
          this.updatePositionState(true);
          if (!document.hidden) {
            this.startLoop();
            this.emitState();
          }
        }
      });
    }
  }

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
    this.registerMediaSessionHandlers();
  }

  /** Lazily initialize Web Audio ONLY when user turns on an ambient mixer slider. */
  private ensureAmbientContext(): AudioContext {
    enablePlaybackAudioSession();
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;

      this.fadeGain = this.ctx.createGain();
      this.fadeGain.gain.value = this.sleepMultiplier;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.82;
      this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

      this.masterGain.connect(this.fadeGain);
      this.fadeGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      this.ambient.attach(this.ctx, this.fadeGain);
      this.ambient.setLevels(this.ambientLevels);
      this.ambient.setMuted(this.muted);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private createDeck(index: 0 | 1): Deck {
    const audio = createDomAudioElement(`hymn-lab-audio-${index}`);

    const deck: Deck = {
      audio,
      objectUrl: null,
      trackId: null,
      isBlobUrlReusable: false,
      level: 0,
      fadeTimer: null,
    };

    const isActive = () => this.activeDeckIndex === index && Boolean(this.currentTrack);

    audio.addEventListener('play', () => {
      if (!isActive()) return;
      this.playing = true;
      this.syncMediaSessionPlaybackState();
      this.startLoop();
      this.emitState();
    });

    audio.addEventListener('playing', () => {
      if (!isActive()) return;
      this.playing = true;
      this.buffering = false;
      this.lastError = null;
      this.syncMediaSessionPlaybackState();
      this.startLoop();
      this.emitState();
    });

    audio.addEventListener('pause', () => {
      if (!isActive()) return;
      // Ignore synthetic pause events fired while swapping src, loading, or right at track end
      if (this.swappingSource || audio.ended || this.hasTriggeredAutoNext) return;
      if (audio.readyState < 2 && this.buffering) return;
      this.playing = false;
      this.stopLoop();
      this.syncMediaSessionPlaybackState();
      this.emitState();
    });

    audio.addEventListener('waiting', () => {
      if (!isActive()) return;
      this.buffering = true;
      this.emitState();
    });

    audio.addEventListener('canplay', () => {
      if (!isActive()) return;
      if (this.buffering) {
        this.buffering = false;
        this.emitState();
      }
    });

    audio.addEventListener('timeupdate', () => {
      if (!isActive()) return;
      this.checkAutoAdvance();
      this.updatePositionState(false);
    });

    audio.addEventListener('ended', () => {
      if (!isActive()) return;
      if (!this.hasTriggeredAutoNext) {
        this.hasTriggeredAutoNext = true;
        this.onTrackEnded?.();
      }
    });

    audio.addEventListener('error', () => {
      if (!isActive()) return;
      if (!audio.getAttribute('src') || this.swappingSource) return;
      this.lastError = 'Could not load this audio stream right now. Try another track or check your connection.';
      this.buffering = false;
      this.playing = false;
      this.stopLoop();
      this.syncMediaSessionPlaybackState();
      this.emitState();
    });

    return deck;
  }

  private applyDeckVolume(deck: Deck) {
    try {
      const target = this.muted ? 0 : Math.max(0, Math.min(1, deck.level * this.volume * this.sleepMultiplier));
      deck.audio.volume = target;
    } catch {
      // iOS Safari keeps volume hardware-controlled (read-only)
    }
  }

  private rampDeckLevel(deck: Deck, toLevel: number, durationSec: number, onComplete?: () => void) {
    if (deck.fadeTimer !== null) {
      window.clearInterval(deck.fadeTimer);
      deck.fadeTimer = null;
    }
    const clampedTo = Math.max(0, Math.min(1, toLevel));
    if (durationSec <= 0.08 || document.hidden || isLikelyMobile()) {
      deck.level = clampedTo;
      this.applyDeckVolume(deck);
      onComplete?.();
      return;
    }
    const startLevel = deck.level;
    const startMs = performance.now();
    const totalMs = durationSec * 1000;
    deck.fadeTimer = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - startMs) / totalMs);
      deck.level = startLevel + (clampedTo - startLevel) * progress;
      this.applyDeckVolume(deck);
      if (progress >= 1) {
        if (deck.fadeTimer !== null) {
          window.clearInterval(deck.fadeTimer);
          deck.fadeTimer = null;
        }
        onComplete?.();
      }
    }, 50);
  }

  private cleanupDeckUrl(deck: Deck) {
    if (deck.objectUrl && !deck.isBlobUrlReusable) {
      URL.revokeObjectURL(deck.objectUrl);
    }
    deck.objectUrl = null;
    deck.isBlobUrlReusable = false;
  }

  private registerMediaSessionHandlers() {
    if (this.mediaSessionRegistered || !('mediaSession' in navigator)) return;
    this.mediaSessionRegistered = true;
    const setHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Unsupported action on older mobile browsers
      }
    };
    setHandler('play', () => {
      if (this.onRemoteAction) this.onRemoteAction('play');
      else this.resume();
    });
    setHandler('pause', () => {
      if (this.onRemoteAction) this.onRemoteAction('pause');
      else this.pause();
    });
    setHandler('stop', () => {
      this.pause();
    });
    setHandler('previoustrack', () => this.onRemoteAction?.('prev'));
    setHandler('nexttrack', () => this.onRemoteAction?.('next'));
    setHandler('seekbackward', (details) => {
      const target = Math.max(0, this.getCurrentTime() - (details.seekOffset ?? 10));
      if (this.onRemoteAction) this.onRemoteAction('seek', target);
      else this.seek(target);
    });
    setHandler('seekforward', (details) => {
      const target = this.getCurrentTime() + (details.seekOffset ?? 10);
      if (this.onRemoteAction) this.onRemoteAction('seek', target);
      else this.seek(target);
    });
    setHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        if (this.onRemoteAction) this.onRemoteAction('seek', details.seekTime);
        else this.seek(details.seekTime);
      }
    });
  }

  private syncMediaSessionPlaybackState() {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = this.playing ? 'playing' : 'paused';
    } catch {
      // ignore
    }
  }

  private updateMediaSessionMetadata(track: Track) {
    if (!('mediaSession' in navigator)) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album || 'the hymn lab',
      artwork: track.artworkUrl
        ? [
            { src: track.artworkUrl, sizes: '480x480', type: 'image/jpeg' },
            { src: `${origin}/pwa-192x192.png`, sizes: '192x192', type: 'image/png' },
            { src: `${origin}/pwa-512x512.png`, sizes: '512x512', type: 'image/png' },
          ]
        : [
            { src: `${origin}/pwa-192x192.png`, sizes: '192x192', type: 'image/png' },
            { src: `${origin}/pwa-512x512.png`, sizes: '512x512', type: 'image/png' },
          ],
      });
      this.syncMediaSessionPlaybackState();
    } catch {
      // ignore
    }
  }

  private updatePositionState(force: boolean) {
    if (!('mediaSession' in navigator) || this.currentTrack?.isLiveStream) return;
    const now = performance.now();
    if (!force && now - this.lastPositionSyncMs < 1000) return;
    this.lastPositionSyncMs = now;

    const duration = this.getDuration();
    const time = this.getCurrentTime();
    if (duration > 0 && Number.isFinite(duration)) {
      try {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate: 1,
          position: Math.min(Math.max(0, time), duration),
        });
      } catch {
        // ignore invalid state
      }
    }
  }

  /**
   * 250ms interval ONLY while playing — avoids 60fps full React tree re-renders
   * so scrolling, sheets, and sliders feel razor-smooth on mobile phones.
   */
  private startLoop() {
    if (this.tickTimer !== null) return;
    this.tickTimer = window.setInterval(() => {
      if (!this.playing) {
        this.stopLoop();
        return;
      }
      if (!document.hidden) {
        this.emitState();
      }
    }, 250);
  }

  private stopLoop() {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private checkAutoAdvance(): boolean {
    if (
      !this.playing ||
      !this.currentTrack ||
      this.hasTriggeredAutoNext ||
      this.currentTrack.isLiveStream
    ) {
      return false;
    }
    const duration = this.getDuration();
    const time = this.getCurrentTime();
    if (duration <= 4) return false;

    // On mobile/hidden tabs, let native <audio> 'ended' drive transitions cleanly
    if (document.hidden || isLikelyMobile()) return false;

    const leadSec =
      this.crossfadeSec > 0
        ? Math.min(this.crossfadeSec, Math.max(0.5, duration * 0.15))
        : this.gapless
          ? 0.18
          : 0;

    if (leadSec > 0 && duration - time <= leadSec) {
      this.hasTriggeredAutoNext = true;
      this.onTrackEnded?.();
      return true;
    }
    return false;
  }

  private emitState() {
    if (!this.onUpdate) return;
    if (this.checkAutoAdvance()) return;

    this.onUpdate({
      currentTime: this.getCurrentTime(),
      duration: this.getDuration(),
      isPlaying: this.playing,
      isBuffering: this.buffering,
      error: this.lastError,
    });
  }

  async playTrack(track: Track, startAtSec = 0, useCrossfade = true) {
    const token = ++this.loadToken;
    enablePlaybackAudioSession();
    this.hasTriggeredAutoNext = false;
    this.lastError = null;
    this.buffering = true;
    this.currentTrack = track;
    this.restoreSleepFade();
    this.updateMediaSessionMetadata(track);
    this.emitState();

    // Fast synchronous path when audioUrl is already known — preserves active OS
    // media session during background / lock-screen track auto-advance.
    let srcUrl = track.audioUrl ?? '';
    let objectUrl: string | null = null;

    if (!srcUrl && track.sourceType === 'local' && track.localBlobKey) {
      try {
        const blob = await getAudioBlob(track.localBlobKey);
        if (token !== this.loadToken) return;
        if (!blob) {
          this.lastError = 'Local audio file not found on this device. Attach it again to play.';
          this.buffering = false;
          this.playing = false;
          this.stopLoop();
          this.emitState();
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        srcUrl = objectUrl;
      } catch {
        this.lastError = 'Unable to read local audio file from browser vault.';
        this.buffering = false;
        this.playing = false;
        this.stopLoop();
        this.emitState();
        return;
      }
    } else if (!srcUrl && track.provider === 'archive' && track.archiveId) {
      const resolved = await resolveArchiveStream(track.archiveId);
      if (token !== this.loadToken) return;
      if (!resolved) {
        this.lastError = 'Could not locate a playable full-length MP3 for this Open Archive track.';
        this.buffering = false;
        this.playing = false;
        this.stopLoop();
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
      this.lastError = 'This track has no playable audio source attached. Upload the audio file or add a direct stream URL.';
      this.buffering = false;
      this.playing = false;
      this.stopLoop();
      this.syncMediaSessionPlaybackState();
      this.emitState();
      return;
    }

    const mobile = isLikelyMobile();
    const xf =
      !mobile && !document.hidden && useCrossfade && this.crossfadeSec > 0 && this.playing
        ? this.crossfadeSec
        : 0;

    const prevDeck = this.decks[this.activeDeckIndex];
    // Reuse the single blessed DOM <audio> element on mobile/background so OS lock-screen
    // playback stays active continuously across track switches.
    const reuseActiveDeck = mobile || document.hidden;
    const nextIndex: 0 | 1 = reuseActiveDeck ? this.activeDeckIndex : this.activeDeckIndex === 0 ? 1 : 0;
    const nextDeck = this.decks[nextIndex];

    if (!reuseActiveDeck && prevDeck.trackId && !prevDeck.audio.paused) {
      this.fadeOutDeck(prevDeck, xf);
    }

    this.swappingSource = true;
    this.cleanupDeckUrl(nextDeck);
    nextDeck.objectUrl = objectUrl;
    nextDeck.isBlobUrlReusable = false;
    nextDeck.trackId = track.id;
    nextDeck.audio.loop = false;
    nextDeck.audio.src = srcUrl;
    nextDeck.audio.load();
    nextDeck.level = xf > 0.25 ? 0.05 : 1;
    this.applyDeckVolume(nextDeck);
    this.activeDeckIndex = nextIndex;
    this.swappingSource = false;

    if (startAtSec > 0.2) {
      const onMeta = () => {
        try {
          nextDeck.audio.currentTime = Math.max(0, startAtSec);
        } catch {
          // ignore
        }
        nextDeck.audio.removeEventListener('loadedmetadata', onMeta);
      };
      nextDeck.audio.addEventListener('loadedmetadata', onMeta);
    }

    try {
      const playPromise = nextDeck.audio.play();
      if (playPromise) await playPromise;
      if (token !== this.loadToken) return;
      if (xf > 0.25) {
        this.crossfading = true;
        this.rampDeckLevel(nextDeck, 1, xf, () => {
          this.crossfading = false;
        });
      }
      this.playing = true;
      this.buffering = false;
      this.updateMediaSessionMetadata(track);
      this.updatePositionState(true);
      this.startLoop();
      this.emitState();
    } catch {
      if (token !== this.loadToken) return;
      this.lastError = 'Tap Play again to start audio.';
      this.buffering = false;
      this.playing = false;
      this.stopLoop();
      this.syncMediaSessionPlaybackState();
      this.emitState();
    }
  }

  private fadeOutDeck(deck: Deck, fadeSec: number) {
    if (!deck.trackId && deck.audio.paused) return;
    if (document.hidden || isLikelyMobile() || fadeSec <= 0.1) {
      deck.audio.pause();
      try {
        deck.audio.currentTime = 0;
      } catch {
        // ignore
      }
      deck.level = 0;
      return;
    }
    this.rampDeckLevel(deck, 0, fadeSec, () => {
      deck.audio.pause();
      try {
        deck.audio.currentTime = 0;
      } catch {
        // ignore
      }
    });
  }

  pause() {
    this.playing = false;
    this.stopLoop();
    this.decks[this.activeDeckIndex].audio.pause();
    this.syncMediaSessionPlaybackState();
    this.emitState();
  }

  resume() {
    if (!this.currentTrack) return;
    enablePlaybackAudioSession();
    this.restoreSleepFade();
    this.hasTriggeredAutoNext = false;

    const deck = this.decks[this.activeDeckIndex];
    if (!deck.audio.getAttribute('src')) {
      void this.playTrack(this.currentTrack, 0, false);
      return;
    }

    deck.level = 1;
    this.applyDeckVolume(deck);
    this.playing = true;
    deck.audio.play().catch(() => {
      this.playing = false;
      this.lastError = 'Tap Play again to resume audio.';
      this.stopLoop();
      this.syncMediaSessionPlaybackState();
      this.emitState();
    });
    this.syncMediaSessionPlaybackState();
    this.startLoop();
    this.emitState();
  }

  seek(timeSec: number) {
    const dur = this.getDuration();
    const clamped = Math.max(0, dur > 0 ? Math.min(dur, timeSec) : timeSec);
    this.hasTriggeredAutoNext = false;

    const deck = this.decks[this.activeDeckIndex];
    try {
      deck.audio.currentTime = clamped;
    } catch {
      // ignore if metadata not yet loaded
    }
    this.updatePositionState(true);
    this.emitState();
  }

  getCurrentTime(): number {
    if (!this.currentTrack) return 0;
    const t = this.decks[this.activeDeckIndex].audio.currentTime;
    return Number.isFinite(t) ? t : 0;
  }

  getDuration(): number {
    if (!this.currentTrack) return 0;
    const d = this.decks[this.activeDeckIndex].audio.duration;
    if (Number.isFinite(d) && d > 0) return d;
    return this.currentTrack.duration || 0;
  }

  setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
    }
    this.decks.forEach((d) => this.applyDeckVolume(d));
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
    }
    this.decks.forEach((d) => this.applyDeckVolume(d));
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
      this.ensureAmbientContext();
    }
    this.ambient.setLevels(this.ambientLevels);
  }

  /** Smoothly fade master output (native HTML5 decks + optional ambient layers) for sleep timer. */
  fadeOutForSleep(durationSec = 8) {
    if (this.fadeGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.fadeGain.gain.cancelScheduledValues(now);
      this.fadeGain.gain.setValueAtTime(this.fadeGain.gain.value, now);
      this.fadeGain.gain.linearRampToValueAtTime(0.0001, now + durationSec);
    }
    if (this.sleepFadeTimer !== null) {
      window.clearInterval(this.sleepFadeTimer);
    }
    const startMs = performance.now();
    const totalMs = Math.max(500, durationSec * 1000);
    this.sleepFadeTimer = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - startMs) / totalMs);
      this.sleepMultiplier = Math.max(0, 1 - progress);
      this.applyDeckVolume(this.decks[this.activeDeckIndex]);
      if (progress >= 1) {
        if (this.sleepFadeTimer !== null) {
          window.clearInterval(this.sleepFadeTimer);
          this.sleepFadeTimer = null;
        }
        this.pause();
        this.restoreSleepFade();
      }
    }, 100);
  }

  restoreSleepFade() {
    if (this.sleepFadeTimer !== null) {
      window.clearInterval(this.sleepFadeTimer);
      this.sleepFadeTimer = null;
    }
    this.sleepMultiplier = 1;
    this.applyDeckVolume(this.decks[this.activeDeckIndex]);
    if (this.fadeGain && this.ctx) {
      this.fadeGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.fadeGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.2);
    }
  }

  /** Returns normalized frequency energy & 32-band array when ambient synth is active. */
  sampleSpectrum(): { energy: number; bands: number[] } {
    const anyAmbient = Object.values(this.ambientLevels).some((v) => v > 0.05);
    if (!this.analyser || !this.freqData || !anyAmbient) {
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
    if (this.sleepFadeTimer !== null) {
      window.clearInterval(this.sleepFadeTimer);
      this.sleepFadeTimer = null;
    }
    this.ambient.dispose();
    this.decks.forEach((d) => {
      if (d.fadeTimer !== null) window.clearInterval(d.fadeTimer);
      d.audio.pause();
      this.cleanupDeckUrl(d);
      if (d.audio.parentNode) {
        d.audio.parentNode.removeChild(d.audio);
      }
    });
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export const audioEngine = new HymnAudioEngine();
