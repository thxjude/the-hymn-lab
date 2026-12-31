/**
 * Free, zero-API-key, CORS-enabled creative APIs connected to Studio Lab:
 * - LRCLIB (https://lrclib.net): Real time-synced .lrc lyrics for auto-captions
 * - Audius / hearthis.at (via musicProviders.ts): Free full-length background soundtracks
 * - MusicBrainz / Cover Art Archive (via musicBrainz.ts): Official cover artwork lookup
 */

export interface LyricSearchResult {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  syncedLyrics: string | null;
  plainLyrics: string | null;
}

interface LrcLibItemRaw {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

export async function searchSyncedLyrics(
  query: string,
  signal?: AbortSignal,
): Promise<LyricSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const url = `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Lyrics API error (${res.status})`);

  const rows = (await res.json()) as LrcLibItemRaw[];
  if (!Array.isArray(rows)) return [];

  return rows
    .filter((item) => item.trackName && (item.syncedLyrics || item.plainLyrics))
    .slice(0, 12)
    .map((item, idx) => ({
      id: item.id ?? idx,
      title: String(item.trackName).slice(0, 120),
      artist: String(item.artistName || 'Unknown Artist').slice(0, 120),
      album: String(item.albumName || '').slice(0, 120),
      duration: Math.round(Number(item.duration || 0)),
      syncedLyrics: item.syncedLyrics ?? null,
      plainLyrics: item.plainLyrics ?? null,
    }));
}

/** Converts plain untimed lyrics lines into evenly spaced .lrc captions over a target duration. */
export function plainLyricsToTimedLrc(plain: string, totalDurationSec: number): string {
  const lines = plain
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('['));
  if (lines.length === 0) return '';

  const span = Math.max(8, totalDurationSec - 2);
  const step = span / lines.length;

  return lines
    .map((line, i) => {
      const sec = Math.max(0, i * step + 0.5);
      const mins = Math.floor(sec / 60);
      const rem = sec % 60;
      const whole = Math.floor(rem);
      const hundredths = Math.floor((rem - whole) * 100);
      const ts = `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(
        hundredths,
      ).padStart(2, '0')}`;
      return `[${ts}] ${line}`;
    })
    .join('\n');
}
