import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  EditPencil,
  Heart,
  HalfMoon,
  MusicNote,
  NavArrowDown,
  Pause,
  Play,
  Rain,
  Repeat,
  RepeatOnce,
  Shuffle,
  SkipNext,
  SkipPrev,
  Sparks,
  SeaWaves,
} from 'iconoir-react';
import {
  PlayerSettings,
  ReactionKind,
  RepeatMode,
  RoomReaction,
  Track,
} from '../types/music';
import { MOOD_MAP } from '../lib/moods';
import { formatTime, getActiveLyricIndex, parseLrc } from '../lib/lrc';
import { ConcentricVisualizer } from './ConcentricVisualizer';

interface Props {
  open: boolean;
  onClose: () => void;
  track: Track | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  currentTime: number;
  duration: number;
  settings: PlayerSettings;
  sleepRemainingSec: number | null;
  sleepMode: 'off' | 'track' | 'timer';
  onSetSleepTimer: (minutes: number | 'track' | 'off') => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (sec: number) => void;
  onUpdateSettings: (partial: Partial<PlayerSettings>) => void;
  onOpenMixer: () => void;
  onSaveLyrics: (trackId: string, lrc: string) => void;
  activeAmbientCount: number;
  inRoom: boolean;
  roomName?: string;
  floatingReactions: RoomReaction[];
  onSendReaction?: (kind: ReactionKind) => void;
}

const REACTION_BUTTONS: Array<{ kind: ReactionKind; label: string; Icon: typeof Heart }> = [
  { kind: 'heart', label: 'Heart', Icon: Heart },
  { kind: 'moon', label: 'Peace', Icon: HalfMoon },
  { kind: 'spark', label: 'Glow', Icon: Sparks },
  { kind: 'wave', label: 'Resonate', Icon: SeaWaves },
  { kind: 'note', label: 'Hymn', Icon: MusicNote },
];

const SLEEP_OPTIONS: Array<{ value: number | 'track' | 'off'; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 5, label: '5m' },
  { value: 15, label: '15m' },
  { value: 30, label: '30m' },
  { value: 45, label: '45m' },
  { value: 60, label: '60m' },
  { value: 'track', label: 'Track End' },
];

export function NowPlayingOverlay({
  open,
  onClose,
  track,
  isPlaying,
  isBuffering = false,
  currentTime,
  duration,
  settings,
  sleepRemainingSec,
  sleepMode,
  onSetSleepTimer,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onUpdateSettings,
  onOpenMixer,
  onSaveLyrics,
  activeAmbientCount,
  inRoom,
  roomName,
  floatingReactions,
  onSendReaction,
}: Props) {
  const [mobileTab, setMobileTab] = useState<'player' | 'lyrics' | 'audio'>('player');
  const [desktopTab, setDesktopTab] = useState<'lyrics' | 'audio'>('lyrics');
  const [editingLyrics, setEditingLyrics] = useState(false);
  const [draftLrc, setDraftLrc] = useState('');
  const [vizSize, setVizSize] = useState(260);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);

  const lrcLines = useMemo(() => parseLrc(track?.lrcLyrics), [track?.lrcLyrics]);
  const activeIndex = useMemo(() => getActiveLyricIndex(lrcLines, currentTime), [lrcLines, currentTime]);

  useEffect(() => {
    const updateSize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w < 380 || h < 660) setVizSize(196);
      else if (w < 768) setVizSize(236);
      else setVizSize(284);
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  useEffect(() => {
    if (activeLineRef.current && !editingLyrics && (desktopTab === 'lyrics' || mobileTab === 'lyrics')) {
      activeLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeIndex, desktopTab, mobileTab, editingLyrics]);

  useEffect(() => {
    setEditingLyrics(false);
    setDraftLrc(track?.lrcLyrics ?? '');
  }, [track?.id]);

  // Prevent background body scroll when full-screen overlay is open
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open || !track) return null;

  const mood = MOOD_MAP[track.mood] ?? MOOD_MAP.calm;
  const cycleRepeat = (): RepeatMode =>
    settings.repeatMode === 'off' ? 'all' : settings.repeatMode === 'all' ? 'one' : 'off';

  const sourceLabel =
    track.provider === 'audius'
      ? 'Audius'
      : track.provider === 'youtube'
        ? 'YouTube Music'
        : track.provider === 'spotify'
          ? 'Spotify'
          : track.provider === 'radio'
            ? 'Live Radio'
            : track.provider === 'hearthis'
              ? 'hearthis.at'
              : track.provider === 'archive'
                ? 'Open Archive'
                : track.sourceType === 'local'
                  ? 'Device Vault'
                  : null;

  const lyricsContent = editingLyrics ? (
    <div className="space-y-3 flex-1 flex flex-col min-h-0">
      <textarea
        value={draftLrc}
        onChange={(e) => setDraftLrc(e.target.value)}
        rows={10}
        placeholder="[00:00.00] Line one&#10;[00:12.50] Line two"
        className="w-full flex-1 rounded-xl bg-[#121216] border border-white/10 p-4 text-xs font-mono text-[#F4F4F6] focus:outline-none focus:border-[#E6D5B8] leading-relaxed"
      />
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setEditingLyrics(false)}
          className="px-4 py-2 rounded-lg text-xs text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => {
            onSaveLyrics(track.id, draftLrc);
            setEditingLyrics(false);
          }}
          className="px-5 py-2 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium hover:bg-[#f0e3cb] cursor-pointer"
        >
          Save Lyrics
        </button>
      </div>
    </div>
  ) : lrcLines.length > 0 ? (
    <div className="overflow-y-auto flex-1 space-y-4 pr-2 py-3">
      {lrcLines.map((line, idx) => {
        const isActive = idx === activeIndex;
        return (
          <button
            key={`${line.timeSec}-${idx}`}
            ref={isActive ? activeLineRef : null}
            type="button"
            onClick={() => onSeek(line.timeSec)}
            className={`block w-full text-left transition-all duration-200 cursor-pointer ${
              isActive
                ? 'text-xl md:text-2xl font-medium text-[#F4F4F6]'
                : idx < activeIndex
                  ? 'text-base md:text-lg text-[#9494A0]/50 hover:text-[#F4F4F6]/80'
                  : 'text-base md:text-lg text-[#9494A0]/75 hover:text-[#F4F4F6]'
            }`}
          >
            {line.text}
          </button>
        );
      })}
    </div>
  ) : (
    <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-4">
      <p className="text-sm text-[#9494A0]">No synced lyrics attached to this track yet.</p>
      <button
        type="button"
        onClick={() => {
          setDraftLrc(track.lrcLyrics ?? '');
          setEditingLyrics(true);
        }}
        className="mt-4 px-4 py-2.5 rounded-lg bg-[#1A1A20] border border-white/10 text-xs font-medium text-[#F4F4F6] hover:border-[#E6D5B8]/40 cursor-pointer"
      >
        Paste .lrc Lyrics
      </button>
    </div>
  );

  const audioSettingsContent = (
    <div className="space-y-6 overflow-y-auto flex-1 pr-1 py-1">
      <div className="space-y-2">
        <div className="flex items-center justify-between text-sm">
          <span>Crossfade</span>
          <span className="font-mono tabular-nums text-xs text-[#E6D5B8]">
            {settings.crossfadeSec === 0 ? 'Off' : `${settings.crossfadeSec}s`}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={12}
          step={1}
          value={settings.crossfadeSec}
          onChange={(e) => onUpdateSettings({ crossfadeSec: Number(e.target.value) })}
          className="hymn-slider w-full"
        />
        <p className="text-xs text-[#9494A0]">
          Smoothly blends tracks on desktop. Mobile uses a single native deck for uninterrupted lock-screen audio.
        </p>
      </div>

      <label className="flex items-center justify-between gap-4 py-3 border-y border-white/8 cursor-pointer">
        <div>
          <div className="text-sm font-medium text-[#F4F4F6]">Gapless Playback</div>
          <div className="text-xs text-[#9494A0]">Eliminates silent gaps between consecutive tracks.</div>
        </div>
        <input
          type="checkbox"
          checked={settings.gaplessEnabled}
          onChange={(e) => onUpdateSettings({ gaplessEnabled: e.target.checked })}
          className="accent-[#E6D5B8] h-5 w-5 cursor-pointer shrink-0"
        />
      </label>

      <label className="flex items-center justify-between gap-4 pb-3 border-b border-white/8 cursor-pointer">
        <div>
          <div className="text-sm font-medium text-[#F4F4F6]">Auto-Match Ambient Mood</div>
          <div className="text-xs text-[#9494A0]">Applies gentle atmospheric layers when starting a mood.</div>
        </div>
        <input
          type="checkbox"
          checked={settings.autoAmbientWithMood}
          onChange={(e) => onUpdateSettings({ autoAmbientWithMood: e.target.checked })}
          className="accent-[#E6D5B8] h-5 w-5 cursor-pointer shrink-0"
        />
      </label>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="inline-flex items-center gap-2 text-sm font-medium text-[#F4F4F6]">
            <Clock width={17} height={17} className="text-[#E6D5B8]" />
            Sleep Timer
          </div>
          {sleepMode !== 'off' && (
            <span className="font-mono tabular-nums text-xs text-[#E6D5B8]">
              {sleepMode === 'track'
                ? 'Fades at track end'
                : sleepRemainingSec !== null
                  ? formatTime(sleepRemainingSec)
                  : ''}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {SLEEP_OPTIONS.map((opt) => {
            const active =
              (opt.value === 'off' && sleepMode === 'off') ||
              (opt.value === 'track' && sleepMode === 'track') ||
              (typeof opt.value === 'number' &&
                sleepMode === 'timer' &&
                sleepRemainingSec !== null &&
                Math.ceil(sleepRemainingSec / 60) === opt.value);
            return (
              <button
                key={String(opt.value)}
                type="button"
                onClick={() => onSetSleepTimer(opt.value)}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#E6D5B8] text-[#0A0A0C] border-[#E6D5B8]'
                    : 'bg-[#121216] text-[#9494A0] border-white/10 hover:text-[#F4F4F6]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-[#9494A0]">
          Gradually fades audio to silence over 8 seconds before pausing.
        </p>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 h-[100dvh] bg-[#0A0A0C] text-[#F4F4F6] flex flex-col overflow-hidden">
      {/* Subtle mood ambient gradient */}
      <div
        className="pointer-events-none fixed inset-0 opacity-45"
        style={{
          background: `radial-gradient(circle at 28% 28%, ${mood.accentHex}24 0%, transparent 52%), radial-gradient(circle at 75% 80%, ${mood.accentHex}14 0%, transparent 45%)`,
        }}
      />

      {/* Floating live Hear Together reactions */}
      <div className="pointer-events-none fixed bottom-28 right-6 md:right-16 z-50 flex flex-col items-end gap-2">
        {floatingReactions.map((rx) => {
          const def = REACTION_BUTTONS.find((b) => b.kind === rx.kind);
          if (!def) return null;
          const RxIcon = def.Icon;
          return (
            <div
              key={rx.id}
              className="animate-float-reaction flex items-center gap-1.5 text-xs text-[#E6D5B8]"
            >
              <RxIcon width={18} height={18} strokeWidth={1.8} />
              <span className="text-[#F4F4F6]/70">{rx.senderName}</span>
            </div>
          );
        })}
      </div>

      {/* Header */}
      <header className="relative z-10 flex items-center justify-between px-4 md:px-10 min-h-[60px] border-b border-white/6 pt-safe shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 text-xs text-[#9494A0] hover:text-[#F4F4F6] min-h-[44px] pr-3 cursor-pointer"
        >
          <NavArrowDown width={20} height={20} />
          Back
        </button>

        <div className="text-center min-w-0 px-2">
          <div className="text-xs text-[#9494A0] truncate">
            {inRoom && roomName ? `Room · ${roomName}` : `Mood · ${mood.label}`}
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenMixer}
          className="inline-flex items-center gap-1.5 text-xs text-[#9494A0] hover:text-[#E6D5B8] min-h-[44px] pl-3 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Rain width={17} height={17} />
          Mixer{activeAmbientCount > 0 ? ` (${activeAmbientCount})` : ''}
        </button>
      </header>

      {/* Mobile Tab Switcher */}
      <div className="relative z-10 lg:hidden px-4 pt-3 pb-2 shrink-0">
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#121216] border border-white/8">
          {([
            ['player', 'Player'],
            ['lyrics', 'Lyrics'],
            ['audio', 'Audio & Timer'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMobileTab(id)}
              className={`py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mobileTab === id
                  ? 'bg-[#1A1A20] text-[#F4F4F6]'
                  : 'text-[#9494A0]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Content */}
      <div className="relative z-10 flex-1 min-h-0 overflow-y-auto px-5 md:px-12 py-4 lg:py-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="max-w-6xl mx-auto h-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Left: Visualizer + Track Info + Transport */}
          <div
            className={`lg:col-span-6 flex-col items-center justify-center text-center h-full ${
              mobileTab === 'player' ? 'flex' : 'hidden lg:flex'
            }`}
          >
            <ConcentricVisualizer
              accentHex={mood.accentHex}
              isPlaying={isPlaying}
              artworkUrl={track.artworkUrl}
              size={vizSize}
            />

            <div className="mt-5 max-w-md w-full px-1">
              <h1 className="text-xl sm:text-2xl md:text-3xl font-semibold tracking-tight text-[#F4F4F6] truncate">
                {track.title}
              </h1>
              <p className="mt-1 text-sm text-[#9494A0] truncate">
                {track.artist}
                {sourceLabel && (
                  <>
                    <span aria-hidden="true"> · </span>
                    {sourceLabel}
                  </>
                )}
              </p>
            </div>

            {/* Seek Bar */}
            <div className="mt-5 w-full max-w-md space-y-1">
              <input
                type="range"
                min={0}
                max={Math.max(1, duration || 12)}
                step={0.1}
                value={Math.min(currentTime, duration || 12)}
                onChange={(e) => onSeek(parseFloat(e.target.value))}
                aria-label="Playback position"
                className="hymn-slider w-full"
              />
              <div className="flex items-center justify-between font-mono tabular-nums text-[11px] text-[#9494A0]">
                <span>{formatTime(currentTime)}</span>
                <span>{formatTime(duration)}</span>
              </div>
            </div>

            {/* Transport */}
            <div className="mt-4 flex items-center justify-center gap-3 sm:gap-5">
              <button
                type="button"
                onClick={() => onUpdateSettings({ shuffleEnabled: !settings.shuffleEnabled })}
                className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                  settings.shuffleEnabled ? 'text-[#E6D5B8]' : 'text-[#9494A0] hover:text-[#F4F4F6]'
                }`}
                aria-label="Toggle shuffle"
              >
                <Shuffle width={19} height={19} />
              </button>
              <button
                type="button"
                onClick={onPrev}
                className="min-h-[48px] min-w-[48px] flex items-center justify-center rounded-full text-[#F4F4F6] hover:bg-white/5 active:scale-95 transition-transform cursor-pointer"
                aria-label="Previous track"
              >
                <SkipPrev width={25} height={25} />
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                className={`h-16 w-16 flex items-center justify-center rounded-full bg-[#E6D5B8] text-[#0A0A0C] hover:bg-[#f0e3cb] active:scale-95 transition-all cursor-pointer ${
                  isBuffering ? 'opacity-80 animate-pulse' : ''
                }`}
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause width={26} height={26} strokeWidth={2} /> : <Play width={26} height={26} strokeWidth={2} />}
              </button>
              <button
                type="button"
                onClick={onNext}
                className="min-h-[48px] min-w-[48px] flex items-center justify-center rounded-full text-[#F4F4F6] hover:bg-white/5 active:scale-95 transition-transform cursor-pointer"
                aria-label="Next track"
              >
                <SkipNext width={25} height={25} />
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ repeatMode: cycleRepeat() })}
                className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                  settings.repeatMode !== 'off' ? 'text-[#E6D5B8]' : 'text-[#9494A0] hover:text-[#F4F4F6]'
                }`}
                aria-label="Cycle repeat mode"
              >
                {settings.repeatMode === 'one' ? <RepeatOnce width={19} height={19} /> : <Repeat width={19} height={19} />}
              </button>
            </div>

            {isBuffering && (
              <div className="mt-2 text-[11px] text-[#E6D5B8]">Loading audio…</div>
            )}

            {/* Live Room Reaction Bar */}
            {inRoom && onSendReaction && (
              <div className="mt-5 pt-4 border-t border-white/8 flex items-center justify-center gap-2.5">
                {REACTION_BUTTONS.map(({ kind, label, Icon }) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => onSendReaction(kind)}
                    title={`Send ${label}`}
                    className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-full border border-white/10 bg-[#121216] text-[#9494A0] hover:text-[#E6D5B8] hover:border-[#E6D5B8]/40 active:scale-95 transition-all cursor-pointer"
                  >
                    <Icon width={17} height={17} />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Mobile Lyrics View */}
          <div className={`lg:hidden flex-col h-full min-h-0 ${mobileTab === 'lyrics' ? 'flex' : 'hidden'}`}>
            <div className="flex items-center justify-between border-b border-white/8 pb-3 mb-2 shrink-0">
              <div className="text-sm font-medium text-[#F4F4F6] truncate pr-2">{track.title}</div>
              <button
                type="button"
                onClick={() => {
                  setDraftLrc(track.lrcLyrics ?? '');
                  setEditingLyrics((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 text-xs text-[#9494A0] hover:text-[#E6D5B8] min-h-[36px] shrink-0 cursor-pointer"
              >
                <EditPencil width={14} height={14} />
                {editingLyrics ? 'Done' : 'Edit .lrc'}
              </button>
            </div>
            {lyricsContent}
          </div>

          {/* Mobile Audio & Sleep Timer View */}
          <div className={`lg:hidden flex-col h-full min-h-0 ${mobileTab === 'audio' ? 'flex' : 'hidden'}`}>
            {audioSettingsContent}
          </div>

          {/* Desktop Right Column: Synced Lyrics & Playback Tuning */}
          <div className="hidden lg:flex lg:col-span-6 flex-col max-h-[68vh] min-h-0">
            <div className="flex items-center justify-between border-b border-white/8 pb-3 mb-4 shrink-0">
              <div className="flex items-center gap-5">
                <button
                  type="button"
                  onClick={() => setDesktopTab('lyrics')}
                  className={`text-sm font-medium transition-colors cursor-pointer ${
                    desktopTab === 'lyrics' ? 'text-[#F4F4F6]' : 'text-[#9494A0] hover:text-[#F4F4F6]'
                  }`}
                >
                  Synced Lyrics
                </button>
                <button
                  type="button"
                  onClick={() => setDesktopTab('audio')}
                  className={`text-sm font-medium transition-colors cursor-pointer ${
                    desktopTab === 'audio' ? 'text-[#F4F4F6]' : 'text-[#9494A0] hover:text-[#F4F4F6]'
                  }`}
                >
                  Crossfade &amp; Timer
                </button>
              </div>
              {desktopTab === 'lyrics' && (
                <button
                  type="button"
                  onClick={() => {
                    setDraftLrc(track.lrcLyrics ?? '');
                    setEditingLyrics((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs text-[#9494A0] hover:text-[#E6D5B8] cursor-pointer"
                >
                  <EditPencil width={14} height={14} />
                  {editingLyrics ? 'Cancel' : 'Edit .lrc'}
                </button>
              )}
            </div>

            {desktopTab === 'lyrics' ? lyricsContent : audioSettingsContent}
          </div>
        </div>
      </div>
    </div>
  );
}
