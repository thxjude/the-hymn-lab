import { useEffect, useState } from 'react';
import {
  Collapse,
  Expand,
  MusicDoubleNote,
  OpenNewWindow,
  Play,
  SoundHigh,
  Xmark,
} from 'iconoir-react';
import { Track } from '../types/music';
import { searchAudius, searchHearthis } from '../lib/musicProviders';

interface SpotifyEmbedPlayerProps {
  track: Track | null;
  onClose: () => void;
  onPlayAlternative: (track: Track, list: Track[]) => void;
  onNotify?: (msg: string) => void;
}

export function SpotifyEmbedPlayer({
  track,
  onClose,
  onPlayAlternative,
  onNotify,
}: SpotifyEmbedPlayerProps) {
  const [expanded, setExpanded] = useState(false);
  const [searchingAlt, setSearchingAlt] = useState(false);
  const [altMatches, setAltMatches] = useState<Track[]>([]);
  const [altCheckedFor, setAltCheckedFor] = useState<string | null>(null);

  useEffect(() => {
    setAltMatches([]);
    setAltCheckedFor(null);
    setSearchingAlt(false);
  }, [track?.id]);

  if (!track || !track.spotifyId) return null;

  const entityType = track.spotifyType || 'track';
  const embedSrc = `https://open.spotify.com/embed/${entityType}/${encodeURIComponent(
    track.spotifyId,
  )}?utm_source=generator&theme=0`;
  const externalUrl = `https://open.spotify.com/${entityType}/${encodeURIComponent(track.spotifyId)}`;

  const handleFindBackgroundPlayable = async () => {
    const query = [track.title, track.artist && track.artist !== 'Spotify' ? track.artist : '']
      .join(' ')
      .trim();
    if (!query || /spotify (track|album|playlist)/i.test(query)) {
      onNotify?.('Search by song name in Discover to find a background-playable version.');
      return;
    }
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
          ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-5 right-3 left-3 sm:left-auto sm:right-5 sm:w-[420px]'
          : 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-5 right-3 left-3 sm:left-auto sm:right-5 sm:w-[340px]'
      }`}
    >
      <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-white/8">
        <div className="flex items-center gap-2 min-w-0">
          <MusicDoubleNote width={16} height={16} className="text-[#E6D5B8] shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-medium text-[#F4F4F6] truncate">{track.title}</div>
            <div className="text-[10px] text-[#9494A0] truncate">{track.artist} · Spotify</div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <a
            href={externalUrl}
            target="_blank"
            rel="noreferrer"
            title="Open in Spotify app for full background play"
            aria-label="Open in Spotify"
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
            title="Close Spotify player"
            aria-label="Close Spotify player"
            className="h-7 w-7 flex items-center justify-center rounded-md text-[#9494A0] hover:text-rose-300 cursor-pointer"
          >
            <Xmark width={14} height={14} />
          </button>
        </div>
      </div>

      <div className={`w-full bg-[#121216] ${expanded ? 'h-[352px]' : 'h-[152px]'}`}>
        <iframe
          key={`${entityType}-${track.spotifyId}`}
          src={embedSrc}
          title={track.title}
          allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
          loading="lazy"
          className="w-full h-full border-0"
        />
      </div>

      <div className="px-2.5 py-2 border-t border-white/8 flex items-center justify-between gap-2 bg-[#0A0A0C]/70">
        <a
          href={externalUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-white/10 bg-[#121216] text-[#9494A0] hover:text-[#E6D5B8] transition-colors whitespace-nowrap"
        >
          <OpenNewWindow width={12} height={12} />
          Open App
        </a>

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
                  onNotify?.(
                    `Switched to ${match.provider === 'hearthis' ? 'hearthis.at' : 'Audius'} for background playback.`,
                  );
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
