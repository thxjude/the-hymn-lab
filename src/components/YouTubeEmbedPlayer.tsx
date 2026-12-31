import { useState } from 'react';
import { Collapse, Expand, OpenNewWindow, Xmark, Youtube } from 'iconoir-react';
import { Track } from '../types/music';

interface YouTubeEmbedPlayerProps {
  track: Track | null;
  onClose: () => void;
}

export function YouTubeEmbedPlayer({ track, onClose }: YouTubeEmbedPlayerProps) {
  const [expanded, setExpanded] = useState(false);

  if (!track || !track.youtubeId) return null;

  const embedSrc = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(
    track.youtubeId,
  )}?autoplay=1&rel=0&modestbranding=1&playsinline=1`;
  const externalUrl = `https://music.youtube.com/watch?v=${encodeURIComponent(track.youtubeId)}`;

  return (
    <div
      className={`fixed z-40 rounded-2xl bg-[#121216]/96 backdrop-blur-md border border-white/15 shadow-2xl overflow-hidden transition-all ${
        expanded
          ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-5 right-3 left-3 sm:left-auto sm:right-5 sm:w-[440px]'
          : 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-5 right-3 left-3 sm:left-auto sm:right-5 sm:w-[330px]'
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
    </div>
  );
}
