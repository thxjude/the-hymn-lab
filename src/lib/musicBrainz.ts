/**
 * Free, zero-key MusicBrainz + Cover Art Archive metadata & album art enrichment.
 * Enforces a polite ~1.1s client-side request queue so MusicBrainz public rate limits
 * are respected, and degrades silently if the service is temporarily busy.
 */

export interface EnrichedMetadata {
  title?: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  releaseId?: string;
}

const MB_BASE = 'https://musicbrainz.org/ws/2';
const CAA_BASE = 'https://coverartarchive.org';

let lastRequestMs = 0;

async function politeWait() {
  const now = Date.now();
  const waitMs = Math.max(0, 1150 - (now - lastRequestMs));
  if (waitMs > 0) {
    await new Promise((resolve) => window.setTimeout(resolve, waitMs));
  }
  lastRequestMs = Date.now();
}

function cleanQueryPart(value: string): string {
  return value
    .replace(/\.(mp3|flac|wav|ogg|m4a|aac|webm)$/i, '')
    .replace(/[\[\(].*?[\]\)]/g, ' ')
    .replace(/[_]+/g, ' ')
    .replace(/["\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface MBRecording {
  title?: string;
  score?: number;
  'artist-credit'?: Array<{ name?: string }>;
  releases?: Array<{ id?: string; title?: string; status?: string }>;
}

export async function enrichTrackFromMusicBrainz(
  title: string,
  artist?: string,
  signal?: AbortSignal,
): Promise<EnrichedMetadata | null> {
  const cleanTitle = cleanQueryPart(title);
  if (cleanTitle.length < 2) return null;

  const cleanArtist =
    artist && !/^(local upload|untitled|unknown|direct stream|independent artist)$/i.test(artist.trim())
      ? cleanQueryPart(artist)
      : '';

  const luceneParts = [`recording:"${cleanTitle}"`];
  if (cleanArtist.length >= 2) {
    luceneParts.push(`artist:"${cleanArtist}"`);
  }

  try {
    await politeWait();
    const query = encodeURIComponent(luceneParts.join(' AND '));
    const url = `${MB_BASE}/recording/?query=${query}&limit=3&fmt=json`;
    const res = await fetch(url, { signal });
    if (!res.ok) return null;

    const json = (await res.json()) as { recordings?: MBRecording[] };
    const recordings = Array.isArray(json.recordings) ? json.recordings : [];
    const best = recordings.find((r) => (r.score ?? 0) >= 65) ?? recordings[0];
    if (!best) return null;

    const matchedArtist = best['artist-credit']
      ?.map((c) => c.name)
      .filter(Boolean)
      .join(', ');
    const officialRelease =
      best.releases?.find((r) => r.status === 'Official' && r.id) ??
      best.releases?.find((r) => r.id);

    let artworkUrl: string | undefined;
    if (officialRelease?.id) {
      // Use direct Cover Art Archive thumbnail URL (browser follows 307 to archive.org with CORS)
      const thumbUrl = `${CAA_BASE}/release/${encodeURIComponent(officialRelease.id)}/front-250`;
      try {
        const probe = await fetch(thumbUrl, { method: 'HEAD', signal });
        if (probe.ok) {
          artworkUrl = thumbUrl;
        }
      } catch {
        // Skip artwork silently if release has no cover or HEAD is blocked
      }
    }

    return {
      title: best.title?.slice(0, 120),
      artist: matchedArtist?.slice(0, 120),
      album: officialRelease?.title?.slice(0, 120),
      releaseId: officialRelease?.id,
      artworkUrl,
    };
  } catch {
    return null;
  }
}

/** Lightly enrich a batch of uploaded tracks without hammering MusicBrainz. */
export async function enrichBatchFromMusicBrainz(
  tracks: Array<{ id: string; title: string; artist: string }>,
  onEnriched: (trackId: string, meta: EnrichedMetadata) => void,
  maxItems = 8,
): Promise<number> {
  let updated = 0;
  for (const item of tracks.slice(0, maxItems)) {
    const meta = await enrichTrackFromMusicBrainz(item.title, item.artist);
    if (meta && (meta.album || meta.artworkUrl || meta.artist)) {
      onEnriched(item.id, meta);
      updated += 1;
    }
  }
  return updated;
}
