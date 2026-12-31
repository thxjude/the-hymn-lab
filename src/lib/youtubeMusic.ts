import { MoodId, Track } from '../types/music';
import { MOOD_MAP } from './moods';

/**
 * Official YouTube / YouTube Music integration using:
 * 1. Official YouTube Data API v3 (optional VITE_YOUTUBE_API_KEY) for Music search
 * 2. Official privacy-enhanced YouTube Embed Player (youtube-nocookie.com/embed/{id})
 * Zero unofficial scraping, zero MP3 ripping — 100% ToS-compliant and static-host friendly.
 */

const YOUTUBE_API_KEY = (import.meta.env.VITE_YOUTUBE_API_KEY as string | undefined)?.trim() || '';

export const isYouTubeConfigured = Boolean(YOUTUBE_API_KEY);

/** Extracts an 11-character YouTube video ID from YouTube Music, YouTube, Shorts, youtu.be, or bare IDs. */
export function extractYouTubeId(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;

  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const seg = u.pathname.split('/').filter(Boolean)[0];
      return seg && /^[a-zA-Z0-9_-]{11}$/.test(seg) ? seg : null;
    }
    if (host.endsWith('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') && parts[1]) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    // not a full URL
  }
  return null;
}

export function createYouTubeTrackFromId(videoId: string, title?: string, artist?: string): Track {
  const mood: MoodId = 'calm';
  return {
    id: `yt-${videoId}`,
    title: (title?.trim() || 'YouTube Music Track').slice(0, 120),
    artist: (artist?.trim() || 'YouTube Music').slice(0, 120),
    album: 'YouTube Music',
    duration: 0,
    mood,
    sourceType: 'url',
    youtubeId: videoId,
    artworkUrl: `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`,
    coverColor: MOOD_MAP[mood].surfaceTint.replace('0.14', '1'),
    provider: 'youtube',
    addedAt: Date.now(),
  };
}

interface YTSearchItem {
  id?: { videoId?: string };
  snippet?: {
    title?: string;
    channelTitle?: string;
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export async function searchYouTubeMusic(
  query: string,
  limit = 16,
  signal?: AbortSignal,
): Promise<Track[]> {
  if (!YOUTUBE_API_KEY) return [];
  const trimmed = query.trim();
  const q = trimmed ? `${trimmed} audio` : 'top music official audio';
  const params = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    videoCategoryId: '10', // Music
    videoEmbeddable: 'true',
    maxResults: String(Math.min(25, limit)),
    q,
    key: YOUTUBE_API_KEY,
  });

  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params.toString()}`, {
    signal,
  });
  if (!res.ok) {
    throw new Error(`YouTube API error (${res.status})`);
  }
  const json = (await res.json()) as { items?: YTSearchItem[] };
  const items = Array.isArray(json.items) ? json.items : [];
  const now = Date.now();

  return items
    .filter((item) => item.id?.videoId && item.snippet?.title)
    .map((item, idx) => {
      const videoId = item.id!.videoId!;
      const title = decodeHtmlEntities(item.snippet!.title!).slice(0, 120);
      const artist = decodeHtmlEntities(item.snippet!.channelTitle || 'YouTube Music').slice(0, 120);
      const thumb =
        item.snippet!.thumbnails?.high?.url ||
        item.snippet!.thumbnails?.medium?.url ||
        item.snippet!.thumbnails?.default?.url;
      return {
        id: `yt-${videoId}`,
        title,
        artist,
        album: 'YouTube Music',
        duration: 0,
        mood: 'calm' as MoodId,
        sourceType: 'url' as const,
        youtubeId: videoId,
        artworkUrl: thumb,
        coverColor: MOOD_MAP.calm.surfaceTint.replace('0.14', '1'),
        provider: 'youtube' as const,
        addedAt: now + idx,
      };
    });
}
