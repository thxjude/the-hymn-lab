import { useEffect, useRef, useState } from 'react';
import {
  Collapse,
  Expand,
  OpenNewWindow,
  Play,
  SoundHigh,
  SunLight,
  Xmark,
  Youtube,
} from 'iconoir-react';
import { Track } from '../types/music';
import { searchAudius, searchHearthis } from '../lib/musicProviders';

interface YouTubeEmbedPlayerProps {
  track: Track | null;
  onClose: () => void;
  onPlayAlternative: (track: Track, list: Track[]) => void;
  onNotify?: (msg: string) => void;
}

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

function cleanYouTubeQuery(title: string, artist: string): string {
  const cleanedTitle = title
    .replace(/\([^)]*(official|video|audio|lyrics?|mv|hd|4k|visualizer|remaster|full song)[^)]*\)/gi, '')
    .replace(/\[[^\]]*(official|video|audio|lyrics?|mv|hd|4k|visualizer|remaster|full song)[^\]]*\]/gi, '')
    .replace(/\|.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const baseTitle = cleanedTitle || title.trim();
  const skipArtist = !artist || /youtube/i.test(artist);
  if (skipArtist) return baseTitle;
  const cleanedArtist = artist.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  if (!cleanedArtist || baseTitle.toLowerCase().includes(cleanedArtist.toLowerCase())) {
    return baseTitle;
  }
  return `${baseTitle} ${cleanedArtist}`.trim();
}

export function YouTubeEmbedPlayer({
  track,
  onClose,
  onPlayAlternative,
  onNotify,
}: YouTubeEmbedPlayerProps) {
  const [expanded, setExpanded] = useState(false);
  const [keepAwake, setKeepAwake] = useState(false);
  const [wakeActive, setWakeActive] = useState(false);
  const [searchingAlt, setSearchingAlt] = useState(false);
  const [altMatches, setAltMatches] = useState<Track[]>([]);
  const [altCheckedFor, setAltCheckedFor] = useState<string | null>(null);

  const wakeSentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const wakeSupported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;

  // Reset matches when switching YouTube tracks
  useEffect(() => {
    setAltMatches([]);
    setAltCheckedFor(null);
    setSearchingAlt(false);
  }, [track?.id]);

  // Manage Screen Wake Lock lifecycle
  useEffect(() => {
    if (!track || !keepAwake || !wakeSupported) {
      if (wakeSentinelRef.current && !wakeSentinelRef.current.released) {
        wakeSentinelRef.current.release().catch(() => {});
      }
      wakeSentinelRef.current = null;
      setWakeActive(false);
      return;
    }

    let cancelled = false;
    const requestLock = async () => {
      try {
        const nav = navigator as unknown as NavigatorWithWakeLock;
        if (!nav.wakeLock || cancelled || document.hidden) return;
        const sentinel = await nav.wakeLock.request('screen');
        if (cancelled) {
          sentinel.release().catch(() => {});
          return;
        }
        wakeSentinelRef.current = sentinel;
        setWakeActive(true);
        sentinel.addEventListener?.('release', () => {
          if (!cancelled) setWakeActive(false);
        });
      } catch {
        if (!cancelled) {
          setWakeActive(false);
          setKeepAwake(false);
          onNotify?.('Screen Wake Lock is blocked by your browser or battery saver.');
        }
      }
    };

    void requestLock();

    const onVisibility = () => {
      if (!document.hidden && keepAwake) {
        void requestLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (wakeSentinelRef.current && !wakeSentinelRef.current.released) {
        wakeSentinelRef.current.release().catch(() => {});
      }
      wakeSentinelRef.current = null;
      setWakeActive(false);
    };
  }, [keepAwake, onNotify, track, wakeSupported]);

  if (!track || !track.youtubeId) return null;

  const embedSrc = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(
    track.youtubeId,
  )}?autoplay=1&rel=0&modestbranding=1&playsinline=1`;
  const externalUrl = `https://music.youtube.com/watch?v=${encodeURIComponent(track.youtubeId)}`;

  const handleToggleWake = () => {
    if (!wakeSupported) {
      onNotify?.('Your browser does not support Keep Screen Awake.');
      return;
    }
    setKeepAwake((prev) => {
      const next = !prev;
      onNotify?.(
        next
          ? 'Keeping screen awake while YouTube plays.'
          : 'Screen auto-lock restored.',
      );
      return next;
    });
  };

  const handleFindBackgroundPlayable = async () => {
    const query = cleanYouTubeQuery(track.title, track.artist);
    if (!query) return;
    setSearchingAlt(true);
    setAltCheckedFor(track.id);
    try {
      const [audRes, htRes] = await Promise.allSettled([
        searchAudius(query, 4, 1),
        searchHearthis(query, 4, 1),
      ]);
      const combined: Track[] = [
        ...(audRes.status === 'fulfilled' ? audRes.value : []),
        ...(htRes.status === 'fulfilled' ? htRes.value : []),
      ];
      // Interleave top results from Audius & hearthis.at
      const seen = new Set<string>();
      const unique: Track[] = [];
      for (const item of combined) {
        if (!seen.has(item.id) && item.audioUrl) {
          seen.add(item.id);
          unique.push(item);
        }
      }
      const top = unique.slice(0, 4);
      setAltMatches(top);
      if (top.length === 0) {
        onNotify?.(`No background-playable match found for "${query}".`);
      }
    } catch {
      onNotify?.('Could not search Audius or hearthis.at right now.');
    } finally {
      setSearchingAlt(false);
    }
  };

  return (
    <div
      className={`fixed z-40 rounded-2xl bg-[#121216]/96 backdrop-blur-md border border-white/15 shadow-2xl overflow-hidden transition-all ${
        expanded
          ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-5 right-3 left-3 sm:left-auto sm:right-5 sm:w-[440px]'
          : 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-5 right-3 left-3 sm:left-auto sm:right-5 sm:w-[340px]'
      }`}
    >
      <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-white/8">
        <div className="flex items-center gap-2 min-w-0">
          <Youtube width={16} height={16} className="text-[#E6D5B8] shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-medium text-[#F4F4F6] truncate">{track.title}</div>
            <div className="text-[10px] text-[#9494A0] truncate">{track.artist}</div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <a
            href={externalUrl}
            target="_blank"
            rel="noreferrer"
            title="Open on YouTube Music"
            aria-label="Open on YouTube Music"
            className="h-7 w-7 flex items-center justify-center rounded-md text-[#9494A0] hover:text-[#E6D5B8]"
          >
            <OpenNewWindow width={13} height={13} />
          </a>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Compact player' : 'Expand player'}
            aria-label={expanded ? 'Compact player' : 'Expand player'}
            className="h-7 w-7 flex items-center justify-center rounded-md text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer"
          >
            {expanded ? <Collapse width={13} height={13} /> : <Expand width={13} height={13} />}
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close YouTube player"
            aria-label="Close YouTube player"
            className="h-7 w-7 flex items-center justify-center rounded-md text-[#9494A0] hover:text-rose-300 cursor-pointer"
          >
            <Xmark width={14} height={14} />
          </button>
        </div>
      </div>

      <div className={`w-full bg-black ${expanded ? 'aspect-video' : 'h-[168px]'}`}>
        <iframe
          key={track.youtubeId}
          src={embedSrc}
          title={track.title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          className="w-full h-full border-0"
        />
      </div>

      {/* Hands-free & Background-Playable Helpers */}
      <div className="px-2.5 py-2 border-t border-white/8 flex items-center justify-between gap-2 bg-[#0A0A0C]/70">
        <button
          type="button"
          onClick={handleToggleWake}
          disabled={!wakeSupported}
          aria-pressed={keepAwake}
          title={
            wakeSupported
              ? 'Prevent phone screen from turning off while playing'
              : 'Screen Wake Lock not supported in this browser'
          }
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
            keepAwake && wakeActive
              ? 'bg-[#E6D5B8]/15 border-[#E6D5B8]/50 text-[#E6D5B8]'
              : 'bg-[#121216] border-white/10 text-[#9494A0] hover:text-[#F4F4F6]'
          }`}
        >
          <SunLight width={13} height={13} />
          {keepAwake && wakeActive ? 'Awake On' : 'Keep Awake'}
        </button>

        <button
          type="button"
          onClick={handleFindBackgroundPlayable}
          disabled={searchingAlt}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-white/10 bg-[#121216] text-[#F4F4F6] hover:border-[#E6D5B8]/50 hover:text-[#E6D5B8] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
        >
          <SoundHigh width={13} height={13} />
          {searchingAlt ? 'Searching…' : 'Background Version'}
        </button>
      </div>

      {/* Inline Background-Playable Matches */}
      {altCheckedFor === track.id && !searchingAlt && (
        <div className="border-t border-white/8 bg-[#0A0A0C]/90 max-h-40 overflow-y-auto divide-y divide-white/6">
          {altMatches.length === 0 ? (
            <div className="px-3 py-2.5 flex items-center justify-between gap-2 text-[11px] text-[#9494A0]">
              <span>No Audius / hearthis.at match found.</span>
              <button
                type="button"
                onClick={() => setAltCheckedFor(null)}
                className="text-[#F4F4F6]/70 hover:text-[#F4F4F6] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          ) : (
            altMatches.map((match) => (
              <button
                key={match.id}
                type="button"
                onClick={() => {
                  onPlayAlternative(match, altMatches);
                  onNotify?.(`Switched to ${match.provider === 'hearthis' ? 'hearthis.at' : 'Audius'} for background playback.`);
                }}
                className="w-full px-3 py-2 flex items-center justify-between gap-2.5 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[#F4F4F6] truncate">{match.title}</div>
                  <div className="text-[10px] text-[#9494A0] truncate">
                    {match.artist} · {match.provider === 'hearthis' ? 'hearthis.at' : 'Audius'}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#E6D5B8]/15 text-[#E6D5B8] text-[10px] font-medium shrink-0">
                  <Play width={10} height={10} />
                  Play
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
