import { AmbientLevels, MoodId, Track } from '../types/music';
import { getAudioBlob } from './audioDb';
import { AmbientSynthEngine, ZERO_AMBIENT } from './ambientEngine';
import { MOOD_MAP } from './moods';
import { resolveArchiveStream } from './musicProviders';

/**
 * Mobile-first Dual-Deck Audio Engine for the hymn lab:
 * - Native HTML5 <audio> decks connect directly to OS audio output (NEVER hijacked into
 *   Web Audio createMediaElementSource), ensuring reliable background & lock-screen
 *   playback on both iOS Safari/PWA and Android Chrome/PWA.
 * - Sets navigator.audioSession.type = 'playback' (iOS 17+) for lock-screen & mute-switch continuity.
 * - Native <audio> 'ended' / 'timeupdate' / 'play' / 'pause' events drive auto-next and
 *   Media Session updates even when requestAnimationFrame is suspended while locked.
 * - Silent looping WAV keep-alive element keeps the OS lock-screen session alive during
 *   procedural Web Audio starter mood synths.
 * - AmbientSynthEngine layers Rain, Vinyl, Wind, Thunder, and Warm Drone via Web Audio.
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
  objectUrl: string | null;
  trackId: string | null;
  level: number; // 0..1 logical crossfade level
  fadeTimer: number | null;
}

/** Generate a tiny ~0.5s silent PCM WAV data URL for iOS/Android synth keep-alive. */
function createSilentWavUrl(): string {
  const sampleRate = 8000;
  const numSamples = 4000;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);
  const blob = new Blob([buffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

function enablePlaybackAudioSession() {
  try {
    const nav = navigator as unknown as { audioSession?: { type: string } };
    if (nav.audioSession && nav.audioSession.type !== 'playback') {
      nav.audioSession.type = 'playback';
    }
  } catch {
    // Not supported on this browser — safe to ignore
  }
}

export class HymnAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private fadeGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private decks: [Deck, Deck];
  private activeDeckIndex: 0 | 1 = 0;
  private synth: SynthSession | null = null;
  private keepAliveAudio: HTMLAudioElement | null = null;
  private keepAliveUrl: string | null = null;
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
  private tickHandle: number | null = null;
  private bgTimerHandle: number | null = null;
  private onUpdate: ((snap: EngineSnapshot) => void) | null = null;
  private onTrackEnded: (() => void) | null = null;
  private onRemoteAction: ((action: 'play' | 'pause' | 'prev' | 'next' | 'seek', value?: number) => void) | null = null;
  private onTrackResolved: ((trackId: string, audioUrl: string, duration: number) => void) | null = null;
  private hasTriggeredAutoNext = false;
  private loadToken = 0;
  private muted = false;
  private mediaSessionRegistered = false;

  constructor() {
    this.decks = [this.createDeck(0), this.createDeck(1)];
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (this.playing) {
          this.syncMediaSessionPlaybackState();
          this.emitState();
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

  private ensureContext(): AudioContext {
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
      this.analyser.fftSize = 256;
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
    const audio = new Audio();
    // NO crossOrigin='anonymous' and NO createMediaElementSource() so Android/iOS
    // keep streaming natively when the screen locks or app moves to background.
    audio.preload = 'auto';
    audio.setAttribute('playsinline', '');
    audio.setAttribute('webkit-playsinline', '');

    const deck: Deck = {
      audio,
      objectUrl: null,
      trackId: null,
      level: 0,
      fadeTimer: null,
    };

    const isActive = () => this.activeDeckIndex === index && this.isNativeTrack(this.currentTrack);

    audio.addEventListener('play', () => {
      if (!isActive()) return;
      this.playing = true;
      this.syncMediaSessionPlaybackState();
      this.emitState();
    });

    audio.addEventListener('playing', () => {
      if (!isActive()) return;
      this.playing = true;
      this.buffering = false;
      this.syncMediaSessionPlaybackState();
      this.emitState();
    });

    audio.addEventListener('pause', () => {
      if (!isActive()) return;
      // Ignore pause fired right as track ends or during deck swap
      if (audio.ended || this.hasTriggeredAutoNext) return;
      this.playing = false;
      this.syncMediaSessionPlaybackState();
      this.emitState();
    });

    audio.addEventListener('waiting', () => {
      if (!isActive()) return;
      this.buffering = true;
      this.emitState();
    });

    audio.addEventListener('timeupdate', () => {
      if (!isActive()) return;
      this.checkAutoAdvance();
      this.updatePositionState();
      if (document.hidden) {
        this.emitState();
      }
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
      if (!audio.src) return;
      this.lastError = 'Could not load this audio stream right now. Try another track or check your connection.';
      this.buffering = false;
      this.playing = false;
      this.syncMediaSessionPlaybackState();
      this.emitState();
    });

    return deck;
  }

  private isNativeTrack(track: Track | null): boolean {
    return Boolean(track && track.sourceType !== 'starter' && track.sourceType !== 'metadata-only');
  }

  private applyDeckVolume(deck: Deck) {
    try {
      const target = this.muted ? 0 : Math.max(0, Math.min(1, deck.level * this.volume * this.sleepMultiplier));
      deck.audio.volume = target;
    } catch {
      // iOS Safari treats HTMLAudioElement.volume as read-only (hardware controlled)
    }
  }

  private rampDeckLevel(deck: Deck, toLevel: number, durationSec: number, onComplete?: () => void) {
    if (deck.fadeTimer !== null) {
      window.clearInterval(deck.fadeTimer);
      deck.fadeTimer = null;
    }
    const clampedTo = Math.max(0, Math.min(1, toLevel));
    if (durationSec <= 0.08) {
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

  private startKeepAlive() {
    try {
      if (!this.keepAliveAudio) {
        this.keepAliveUrl = createSilentWavUrl();
        const a = new Audio(this.keepAliveUrl);
        a.loop = true;
        a.preload = 'auto';
        a.setAttribute('playsinline', '');
        a.setAttribute('webkit-playsinline', '');
        a.volume = 0.01;
        this.keepAliveAudio = a;
      }
      this.keepAliveAudio.play().catch(() => {});
    } catch {
      // Safe to ignore
    }
  }

  private stopKeepAlive() {
    if (this.keepAliveAudio) {
      try {
        this.keepAliveAudio.pause();
      } catch {
        // ignore
      }
    }
  }

  private cleanupDeckUrl(deck: Deck) {
    if (deck.objectUrl) {
      URL.revokeObjectURL(deck.objectUrl);
      deck.objectUrl = null;
    }
  }

  private registerMediaSessionHandlers() {
    if (this.mediaSessionRegistered || !('mediaSession' in navigator)) return;
    this.mediaSessionRegistered = true;
    const setHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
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
      this.syncMediaSessionPlaybackState();
    } catch {
      // ignore
    }
  }

  private updatePositionState() {
    if (!('mediaSession' in navigator)) return;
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

  private startLoop() {
    if (this.tickHandle === null) {
      const step = () => {
        this.emitState();
        this.tickHandle = window.requestAnimationFrame(step);
      };
      this.tickHandle = window.requestAnimationFrame(step);
    }
    if (this.bgTimerHandle === null) {
      // Keeps starter mood synths advancing even when screen locks & rAF freezes
      this.bgTimerHandle = window.setInterval(() => {
        if (this.playing && document.hidden && !this.isNativeTrack(this.currentTrack)) {
          this.checkAutoAdvance();
          this.updatePositionState();
        }
      }, 500);
    }
  }

  private stopLoop() {
    if (this.tickHandle !== null) {
      window.cancelAnimationFrame(this.tickHandle);
      this.tickHandle = null;
    }
    if (this.bgTimerHandle !== null) {
      window.clearInterval(this.bgTimerHandle);
      this.bgTimerHandle = null;
    }
  }

  private checkAutoAdvance(): boolean {
    if (!this.playing || !this.currentTrack || this.hasTriggeredAutoNext) return false;
    const duration = this.getDuration();
    const time = this.getCurrentTime();
    if (duration <= 4) return false;

    // Only trigger early crossfade lead when tab is visible; when locked let native 'ended' trigger cleanly
    const leadSec =
      !document.hidden && this.crossfadeSec > 0
        ? Math.min(this.crossfadeSec, Math.max(0.5, duration * 0.15))
        : !document.hidden && this.gapless
          ? 0.18
          : 0;

    if (leadSec > 0 && duration - time <= leadSec) {
      this.hasTriggeredAutoNext = true;
      this.onTrackEnded?.();
      return true;
    }
    if (time >= duration - 0.15 && !this.isNativeTrack(this.currentTrack)) {
      this.hasTriggeredAutoNext = true;
      this.onTrackEnded?.();
      return true;
    }
    return false;
  }

  private emitState() {
    if (!this.onUpdate) return;
    if (this.checkAutoAdvance()) return;
    this.updatePositionState();

    this.onUpdate({
      currentTime: this.getCurrentTime(),
      duration: this.getDuration(),
      isPlaying: this.playing,
      isBuffering: this.buffering,
      error: this.lastError,
    });
  }

  private startStarterSynth(moodId: MoodId, startOffsetSec = 0) {
    const ctx = this.ensureContext();
    this.stopSynth();
    this.startKeepAlive();

    const mood = MOOD_MAP[moodId] ?? MOOD_MAP.calm;
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    gain.connect(this.masterGain!);

    const masterFilter = ctx.createBiquadFilter();
    masterFilter.type = 'lowpass';
    masterFilter.frequency.value = moodId === 'uplift' ? 1450 : moodId === 'focus' ? 1100 : 780;
    masterFilter.Q.value = 0.7;
    masterFilter.connect(gain);

    const filterLfo = ctx.createOscillator();
    const filterLfoGain = ctx.createGain();
    filterLfo.type = 'sine';
    filterLfo.frequency.value = 0.055;
    filterLfoGain.gain.value = 210;
    filterLfo.connect(filterLfoGain).connect(masterFilter.frequency);
    filterLfo.start();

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
    enablePlaybackAudioSession();
    this.hasTriggeredAutoNext = false;
    this.lastError = null;
    this.buffering = true;
    this.currentTrack = track;
    this.restoreSleepFade();
    this.updateMediaSessionMetadata(track);
    this.emitState();

    const xf = !document.hidden && useCrossfade && this.crossfadeSec > 0 && this.playing ? this.crossfadeSec : 0.15;

    // 1. Starter & metadata-only moods play synthesized atmosphere + silent keep-alive audio
    if (track.sourceType === 'starter' || track.sourceType === 'metadata-only') {
      const currentDeck = this.decks[this.activeDeckIndex];
      this.fadeOutDeck(currentDeck, xf);
      this.startStarterSynth((track.starterSynthId as MoodId) || track.mood, startAtSec);
      this.playing = true;
      this.buffering = false;
      this.syncMediaSessionPlaybackState();
      this.startLoop();
      this.emitState();
      return;
    }

    // 2. Native HTML5 <audio> track (Audius, hearthis.at, Open Archive, local upload, direct URL)
    this.stopKeepAlive();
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
      this.startStarterSynth(track.mood, startAtSec);
      this.playing = true;
      this.buffering = false;
      this.startLoop();
      this.emitState();
      return;
    }

    const prevDeck = this.decks[this.activeDeckIndex];
    // On mobile lock-screen / background, reuse the already-blessed active <audio> element
    // so iOS Safari and Android Chrome keep auto-next playback unlocked across songs.
    const reuseActiveDeck = document.hidden && Boolean(prevDeck.trackId);
    const nextIndex: 0 | 1 = reuseActiveDeck ? this.activeDeckIndex : this.activeDeckIndex === 0 ? 1 : 0;
    const nextDeck = this.decks[nextIndex];

    if (this.synth) this.stopSynth(xf);
    if (!reuseActiveDeck && prevDeck.trackId && !prevDeck.audio.paused) {
      this.fadeOutDeck(prevDeck, xf);
    }

    this.cleanupDeckUrl(nextDeck);
    nextDeck.objectUrl = objectUrl;
    nextDeck.trackId = track.id;
    nextDeck.audio.src = srcUrl;
    nextDeck.level = xf > 0.25 ? 0.05 : 1;
    this.applyDeckVolume(nextDeck);

    // Switch active index BEFORE play() so native events map cleanly
    this.activeDeckIndex = nextIndex;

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
      await nextDeck.audio.play();
      if (token !== this.loadToken) return;
      this.crossfading = xf > 0.25;
      this.rampDeckLevel(nextDeck, 1, Math.max(0.1, xf), () => {
        this.crossfading = false;
      });
      this.playing = true;
      this.buffering = false;
      this.syncMediaSessionPlaybackState();
      this.startLoop();
      this.emitState();
    } catch {
      if (token !== this.loadToken) return;
      this.lastError = 'Tap Play again or check your connection — browser paused audio startup.';
      this.buffering = false;
      this.playing = false;
      this.syncMediaSessionPlaybackState();
      this.emitState();
    }
  }

  private fadeOutDeck(deck: Deck, fadeSec: number) {
    if (!deck.trackId && deck.audio.paused) return;
    if (document.hidden || fadeSec <= 0.1) {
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
    this.stopKeepAlive();
    if (this.synth && !this.synth.paused && this.ctx) {
      this.synth.offsetSec = this.getCurrentTime();
      this.synth.paused = true;
      this.synth.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.12);
    }
    this.decks[this.activeDeckIndex].audio.pause();
    this.syncMediaSessionPlaybackState();
    this.emitState();
  }

  resume() {
    if (!this.currentTrack) return;
    enablePlaybackAudioSession();
    this.restoreSleepFade();
    this.playing = true;
    this.hasTriggeredAutoNext = false;

    if (!this.isNativeTrack(this.currentTrack)) {
      this.ensureContext();
      this.startKeepAlive();
      if (this.synth && this.ctx) {
        this.synth.startTimeMs = performance.now();
        this.synth.paused = false;
        this.synth.gain.gain.setTargetAtTime(0.68, this.ctx.currentTime, 0.25);
      } else {
        this.startStarterSynth(this.currentTrack.mood, this.getCurrentTime());
      }
      this.startLoop();
      this.syncMediaSessionPlaybackState();
      this.emitState();
      return;
    }

    const deck = this.decks[this.activeDeckIndex];
    deck.level = 1;
    this.applyDeckVolume(deck);
    deck.audio.play().catch(() => {
      this.playing = false;
      this.lastError = 'Tap Play again to resume audio.';
      this.syncMediaSessionPlaybackState();
      this.emitState();
    });
    this.startLoop();
    this.syncMediaSessionPlaybackState();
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
    if (this.isNativeTrack(this.currentTrack)) {
      const deck = this.decks[this.activeDeckIndex];
      try {
        deck.audio.currentTime = clamped;
      } catch {
        // ignore if metadata not yet loaded
      }
    }
    this.updatePositionState();
    this.emitState();
  }

  getCurrentTime(): number {
    if (!this.currentTrack) return 0;
    if (!this.isNativeTrack(this.currentTrack)) {
      if (!this.synth) return 0;
      if (this.synth.paused) return this.synth.offsetSec;
      const elapsed = (performance.now() - this.synth.startTimeMs) / 1000;
      return this.synth.offsetSec + elapsed;
    }
    const t = this.decks[this.activeDeckIndex].audio.currentTime;
    return Number.isFinite(t) ? t : 0;
  }

  getDuration(): number {
    if (!this.currentTrack) return 0;
    if (!this.isNativeTrack(this.currentTrack)) {
      return this.currentTrack.duration || 210;
    }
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
      this.ensureContext();
    }
    this.ambient.setLevels(this.ambientLevels);
  }

  /** Smoothly fade master output (both Web Audio + native HTML5 decks) for sleep timer. */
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

  /** Returns normalized frequency energy & 32-band array for the concentric visualizer. */
  sampleSpectrum(): { energy: number; bands: number[] } {
    const anyAmbient = Object.values(this.ambientLevels).some((v) => v > 0.05);
    const hasWebAudioSignal = !this.isNativeTrack(this.currentTrack) || anyAmbient;
    if (!this.analyser || !this.freqData || (!this.playing && !anyAmbient) || !hasWebAudioSignal) {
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
    this.stopKeepAlive();
    if (this.keepAliveUrl) {
      URL.revokeObjectURL(this.keepAliveUrl);
      this.keepAliveUrl = null;
    }
    if (this.sleepFadeTimer !== null) {
      window.clearInterval(this.sleepFadeTimer);
      this.sleepFadeTimer = null;
    }
    this.ambient.dispose();
    this.decks.forEach((d) => {
      if (d.fadeTimer !== null) window.clearInterval(d.fadeTimer);
      d.audio.pause();
      this.cleanupDeckUrl(d);
    });
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export const audioEngine = new HymnAudioEngine();
