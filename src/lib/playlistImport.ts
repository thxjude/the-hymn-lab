import { MoodId, Playlist, Track } from '../types/music';
import { MOOD_MAP } from './moods';

/**
 * 100% client-side multi-format playlist importer & exporter ($0 API cost).
 * Supports M3U/M3U8, CSV (Spotify Exportify, Apple Music, generic), JSON, and Open Vault backup.
 */

export interface ImportedTrackDraft {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  mood: MoodId;
  audioUrl?: string;
}

function makeId(prefix = 'imp') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function sanitizeUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return undefined;
}

function guessMood(text: string, fallback: MoodId): MoodId {
  const lower = text.toLowerCase();
  if (/rain|sad|blue|grey|alone|tears|miss/.test(lower)) return 'melancholic';
  if (/night|midnight|moon|dark|sleep|nocturn/.test(lower)) return 'nocturne';
  if (/study|focus|work|code|desk|instrumental|piano/.test(lower)) return 'focus';
  if (/hymn|grace|prayer|psalm|sacred|amen|vesper|worship/.test(lower)) return 'devotion';
  if (/sun|dawn|morning|rise|light|hope|gold/.test(lower)) return 'uplift';
  if (/drift|ocean|wave|cloud|float|ambient|air/.test(lower)) return 'drift';
  return fallback;
}

/** Parse RFC-4180 CSV rows safely supporting quoted commas and escaped quotes. */
function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && next === '\n') i++;
        row.push(cell.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

export function parseM3u(text: string, defaultMood: MoodId = 'calm'): ImportedTrackDraft[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const results: ImportedTrackDraft[] = [];
  let pendingMeta: { title: string; artist: string; duration: number } | null = null;

  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) {
      const rest = line.slice('#EXTINF:'.length);
      const commaIdx = rest.indexOf(',');
      const durStr = commaIdx >= 0 ? rest.slice(0, commaIdx) : '0';
      const label = commaIdx >= 0 ? rest.slice(commaIdx + 1).trim() : 'Untitled Track';
      const dashParts = label.split(' - ');
      const artist = dashParts.length >= 2 ? dashParts[0].trim() : 'Unknown Artist';
      const title = dashParts.length >= 2 ? dashParts.slice(1).join(' - ').trim() : label;
      const duration = Math.max(0, parseInt(durStr, 10) || 0);
      pendingMeta = { title, artist, duration };
    } else if (!line.startsWith('#')) {
      const audioUrl = sanitizeUrl(line);
      if (pendingMeta) {
        results.push({
          id: makeId('m3u'),
          title: pendingMeta.title,
          artist: pendingMeta.artist,
          album: 'Imported M3U',
          duration: pendingMeta.duration || 210,
          mood: guessMood(`${pendingMeta.title} ${pendingMeta.artist}`, defaultMood),
          audioUrl,
        });
        pendingMeta = null;
      } else {
        const cleanName = line.split('/').pop()?.replace(/\.(mp3|flac|wav|ogg|m4a)$/i, '') || 'Untitled';
        results.push({
          id: makeId('m3u'),
          title: decodeURIComponent(cleanName),
          artist: 'Unknown Artist',
          album: 'Imported M3U',
          duration: 210,
          mood: guessMood(cleanName, defaultMood),
          audioUrl,
        });
      }
    }
  }

  return results;
}

export function parseCsvPlaylist(text: string, defaultMood: MoodId = 'calm'): ImportedTrackDraft[] {
  const rows = parseCsvRows(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.toLowerCase());

  const findCol = (patterns: RegExp[]) =>
    header.findIndex((h) => patterns.some((p) => p.test(h)));

  const titleIdx = findCol([/track name/, /^title$/, /^name$/, /^song/]);
  const artistIdx = findCol([/artist/, /performer/, /author/]);
  const albumIdx = findCol([/album/, /release/]);
  const durMsIdx = findCol([/duration.*ms/, /track duration/]);
  const durSecIdx = findCol([/^duration$/, /length/, /seconds/]);
  const urlIdx = findCol([/audio.*url/, /stream/, /^url$/]);

  const results: ImportedTrackDraft[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const title = (titleIdx >= 0 ? r[titleIdx] : r[0]) || '';
    if (!title.trim()) continue;
    const artist = (artistIdx >= 0 ? r[artistIdx] : r[1]) || 'Unknown Artist';
    const album = (albumIdx >= 0 ? r[albumIdx] : 'Imported CSV') || 'Imported CSV';

    let duration = 210;
    if (durMsIdx >= 0 && r[durMsIdx]) {
      const val = Number(r[durMsIdx]);
      if (Number.isFinite(val) && val > 1000) duration = Math.round(val / 1000);
    } else if (durSecIdx >= 0 && r[durSecIdx]) {
      const val = Number(r[durSecIdx]);
      if (Number.isFinite(val) && val > 0) duration = Math.round(val > 1000 ? val / 1000 : val);
    }

    const audioUrl = urlIdx >= 0 ? sanitizeUrl(r[urlIdx]) : undefined;
    results.push({
      id: makeId('csv'),
      title: title.slice(0, 120),
      artist: artist.slice(0, 120),
      album: album.slice(0, 120),
      duration,
      mood: guessMood(`${title} ${artist} ${album}`, defaultMood),
      audioUrl,
    });
  }

  return results;
}

export function parseJsonPlaylist(text: string, defaultMood: MoodId = 'calm'): {
  playlistTitle?: string;
  tracks: ImportedTrackDraft[];
} {
  const parsed = JSON.parse(text) as unknown;
  let items: Array<Record<string, unknown>> = [];
  let playlistTitle: string | undefined;

  if (Array.isArray(parsed)) {
    items = parsed as Array<Record<string, unknown>>;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.title === 'string') playlistTitle = obj.title;
    if (typeof obj.name === 'string' && !playlistTitle) playlistTitle = obj.name;
    if (Array.isArray(obj.tracks)) {
      items = obj.tracks as Array<Record<string, unknown>>;
    } else if (Array.isArray(obj.items)) {
      items = obj.items as Array<Record<string, unknown>>;
    }
  }

  const tracks: ImportedTrackDraft[] = [];
  for (const item of items) {
    const inner = (item.track && typeof item.track === 'object' ? item.track : item) as Record<string, unknown>;
    const rawTitle = inner.title ?? inner.name ?? inner.trackName;
    if (typeof rawTitle !== 'string' || !rawTitle.trim()) continue;
    const rawArtist = inner.artist ?? inner.artistName ?? (Array.isArray(inner.artists) ? (inner.artists[0] as { name?: string })?.name : undefined);
    const rawAlbum = inner.album ?? inner.albumName;
    const rawDur = Number(inner.duration ?? inner.duration_ms ?? 210);
    const duration = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur > 1000 ? rawDur / 1000 : rawDur) : 210;
    const rawMood = typeof inner.mood === 'string' && inner.mood in MOOD_MAP ? (inner.mood as MoodId) : undefined;
    const urlStr = typeof inner.audioUrl === 'string' ? inner.audioUrl : typeof inner.url === 'string' ? inner.url : undefined;

    tracks.push({
      id: makeId('json'),
      title: rawTitle.slice(0, 120),
      artist: typeof rawArtist === 'string' && rawArtist.trim() ? rawArtist.slice(0, 120) : 'Unknown Artist',
      album: typeof rawAlbum === 'string' && rawAlbum.trim() ? rawAlbum.slice(0, 120) : 'Imported JSON',
      duration,
      mood: rawMood ?? guessMood(`${rawTitle} ${rawArtist ?? ''}`, defaultMood),
      audioUrl: sanitizeUrl(urlStr),
    });
  }

  return { playlistTitle, tracks };
}

export function draftsToTracks(drafts: ImportedTrackDraft[]): Track[] {
  const now = Date.now();
  return drafts.map((d, idx) => ({
    id: d.id,
    title: d.title,
    artist: d.artist,
    album: d.album,
    duration: d.duration || 210,
    mood: d.mood,
    sourceType: d.audioUrl ? 'url' : 'metadata-only',
    audioUrl: d.audioUrl,
    coverColor: MOOD_MAP[d.mood].surfaceTint.replace('0.14', '1'),
    addedAt: now + idx,
  }));
}

export function exportPlaylistAsM3u(playlist: Playlist, allTracks: Track[]): string {
  const trackMap = new Map(allTracks.map((t) => [t.id, t]));
  const lines = ['#EXTM3U', `#PLAYLIST:${playlist.title}`];
  for (const id of playlist.trackIds) {
    const t = trackMap.get(id);
    if (!t) continue;
    lines.push(`#EXTINF:${Math.round(t.duration || 0)},${t.artist} - ${t.title}`);
    lines.push(t.audioUrl || `hymnlab://mood/${t.mood}/${encodeURIComponent(t.title)}`);
  }
  return lines.join('\n');
}

export function exportVaultJson(tracks: Track[], playlists: Playlist[]): string {
  return JSON.stringify(
    {
      app: 'the hymn lab',
      developer: 'thxjude',
      version: 1,
      exportedAt: new Date().toISOString(),
      tracks: tracks.map(({ localBlobKey: _omit, ...rest }) => rest),
      playlists,
    },
    null,
    2,
  );
}

export function triggerFileDownload(filename: string, content: string, mime = 'application/json') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
