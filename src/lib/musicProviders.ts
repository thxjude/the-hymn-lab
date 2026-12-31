import { MoodId, Track } from '../types/music';
import { MOOD_MAP } from './moods';
import { isYouTubeConfigured, searchYouTubeMusic } from './youtubeMusic';

/**
 * Free, Zero-API-Key, CORS-Enabled Full-Length Music Providers:
 * 1. Audius Public API — Full-length open MP3 streams (up to 50/page + offset pagination)
 * 2. hearthis.at Public API — Full-length MP3 streams & mixes (20/page + page pagination)
 * 3. Internet Archive Audio — Broad open-license/public-domain MP3 library (24/page + page pagination)
 * 4. Radio Browser Public API — Live 24/7 HTTPS Tamil, English, Lo-Fi & Devotional streams
 * 5. Optional Jamendo v3 API — Enabled automatically if user sets VITE_JAMENDO_CLIENT_ID
 * 6. Optional YouTube Data API v3 — Enabled automatically if user sets VITE_YOUTUBE_API_KEY
 */

const AUDIUS_BASE = 'https://api.audius.co';
const AUDIUS_APP = 'thehymnlab';
const HEARTHIS_BASE = 'https://api-v2.hearthis.at';
const RADIO_BASE = 'https://de1.api.radio-browser.info/json/stations/search';
const JAMENDO_CLIENT_ID = (import.meta.env.VITE_JAMENDO_CLIENT_ID as string | undefined)?.trim() || '';

export const isJamendoConfigured = Boolean(JAMENDO_CLIENT_ID);

export type ProviderFilter = 'all' | 'audius' | 'hearthis' | 'archive' | 'radio' | 'jamendo' | 'youtube';
export type DiscoverPreset =
  | 'trending'
  | 'tamil'
  | 'english'
  | 'lofi'
  | 'pop'
  | 'devotional'
  | 'beats';

export interface SearchSuggestion {
  id: string;
  label: string;
  subtitle: string;
  query: string;
  kind: 'song' | 'artist' | 'mood';
  track?: Track;
}

function mapProviderMood(rawMood?: string | null, rawGenre?: string | null, text = ''): MoodId {
  const hay = `${rawMood ?? ''} ${rawGenre ?? ''} ${text}`.toLowerCase();
  if (/melanchol|sad|brood|sentimental|blue|rain|pain|heartbreak/.test(hay)) return 'melancholic';
  if (/peaceful|calm|chill|ambient|easy|soft|acoustic|sleep|melod/.test(hay)) return 'calm';
  if (/focus|lofi|lo-fi|study|instrumental|piano|cool|sophisticated|jazz/.test(hay)) return 'focus';
  if (/devotion|hymn|sacred|worship|spiritual|gospel|bhajan|classical|christian/.test(hay)) return 'devotion';
  if (/nocturn|night|dark|midnight|deep|electronic|house|techno/.test(hay)) return 'nocturne';
  if (/uplift|energiz|happy|bright|exciting|pop|dance|party|empower|remix|hits/.test(hay)) return 'uplift';
  if (/drift|dream|space|trance|ethereal|synth/.test(hay)) return 'drift';
  return 'calm';
}

interface AudiusTrackRaw {
  id?: string;
  title?: string;
  duration?: number;
  genre?: string | null;
  mood?: string | null;
  bpm?: number | null;
  is_streamable?: boolean;
  is_stream_gated?: boolean;
  artwork?: {
    '150x150'?: string;
    '480x480'?: string;
  } | null;
  user?: {
    name?: string;
  } | null;
}

function mapAudiusTrack(t: AudiusTrackRaw, idx: number, now: number): Track {
  const mood = mapProviderMood(t.mood, t.genre, `${t.title ?? ''} ${t.user?.name ?? ''}`);
  const artwork = t.artwork?.['480x480'] || t.artwork?.['150x150'] || undefined;
  return {
    id: `aud-${t.id}`,
    title: String(t.title).slice(0, 120),
    artist: String(t.user?.name || 'Independent Artist').slice(0, 120),
    album: String(t.genre || 'Audius').slice(0, 120),
    duration: Math.max(0, Math.round(Number(t.duration || 0))),
    mood,
    sourceType: 'url',
    audioUrl: `${AUDIUS_BASE}/v1/tracks/${encodeURIComponent(t.id!)}/stream?app_name=${AUDIUS_APP}`,
    coverColor: MOOD_MAP[mood].surfaceTint.replace('0.14', '1'),
    artworkUrl: artwork,
    provider: 'audius',
    bpm: typeof t.bpm === 'number' && t.bpm > 0 ? Math.round(t.bpm) : undefined,
    addedAt: now + idx,
  };
}

export async function searchAudius(
  query: string,
  limit = 50,
  page = 1,
  signal?: AbortSignal,
): Promise<Track[]> {
  const trimmed = query.trim();
  const offset = Math.max(0, (page - 1) * limit);
  const url = trimmed
    ? `${AUDIUS_BASE}/v1/tracks/search?query=${encodeURIComponent(trimmed)}&limit=${limit}&offset=${offset}&app_name=${AUDIUS_APP}`
    : `${AUDIUS_BASE}/v1/tracks/trending?limit=${limit}&offset=${offset}&app_name=${AUDIUS_APP}`;

  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Audius request failed (${res.status})`);
  const json = (await res.json()) as { data?: AudiusTrackRaw[] };
  const rows = Array.isArray(json.data) ? json.data : [];
  const now = Date.now();

  return rows
    .filter((t) => t.id && t.title && t.is_streamable !== false && !t.is_stream_gated)
    .map((t, idx) => mapAudiusTrack(t, idx, now));
}

interface HearthisTrackRaw {
  id?: string;
  title?: string;
  duration?: string | number;
  genre?: string;
  bpm?: string | number;
  artwork_url?: string;
  artwork_url_retina?: string;
  stream_url?: string;
  private?: string | number;
  user?: {
    username?: string;
  };
}

const EXCLUDED_HEARTHIS_GENRES = /podcast|audiobook|talk|speech|news|comedy|spoken|radio show/i;

export async function searchHearthis(
  query: string,
  count = 20,
  page = 1,
  signal?: AbortSignal,
): Promise<Track[]> {
  const trimmed = query.trim();
  const url = trimmed
    ? `${HEARTHIS_BASE}/search/?t=${encodeURIComponent(trimmed)}&page=${page}&count=${count}`
    : `${HEARTHIS_BASE}/feed/?type=popular&page=${page}&count=${count}`;

  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`hearthis.at request failed (${res.status})`);
  const json = (await res.json()) as unknown;
  const rows = Array.isArray(json) ? (json as HearthisTrackRaw[]) : [];
  const now = Date.now();

  return rows
    .filter(
      (t) =>
        t.id &&
        t.title &&
        t.stream_url &&
        String(t.private ?? '0') !== '1' &&
        !EXCLUDED_HEARTHIS_GENRES.test(t.genre ?? ''),
    )
    .map((t, idx) => {
      const mood = mapProviderMood(undefined, t.genre, `${t.title ?? ''} ${t.user?.username ?? ''}`);
      const dur = Math.max(0, Math.round(Number(t.duration || 0)));
      const bpmVal = Number(t.bpm || 0);
      return {
        id: `ht-${t.id}`,
        title: String(t.title).slice(0, 120),
        artist: String(t.user?.username || 'Independent Artist').slice(0, 120),
        album: String(t.genre || 'hearthis.at').slice(0, 120),
        duration: dur,
        mood,
        sourceType: 'url' as const,
        audioUrl: t.stream_url!,
        artworkUrl: t.artwork_url_retina || t.artwork_url || undefined,
        coverColor: MOOD_MAP[mood].surfaceTint.replace('0.14', '1'),
        provider: 'hearthis' as const,
        bpm: Number.isFinite(bpmVal) && bpmVal > 0 ? Math.round(bpmVal) : undefined,
        addedAt: now + idx,
      };
    });
}

interface ArchiveDocRaw {
  identifier?: string;
  title?: string | string[];
  creator?: string | string[];
  subject?: string | string[];
}

export async function searchArchiveAudio(
  query: string,
  limit = 24,
  page = 1,
  signal?: AbortSignal,
): Promise<Track[]> {
  const cleaned = query.trim().replace(/[^\w\s\-]/g, ' ').trim();
  const qExpr = cleaned
    ? `mediatype:audio AND format:("VBR MP3" OR "MP3") AND (${cleaned}) AND -title:(quran OR recitation OR podcast OR lecture OR sermon OR audiobook OR chapter)`
    : `mediatype:audio AND format:("VBR MP3" OR "MP3") AND (subject:(music) OR subject:(songs) OR subject:(pop) OR subject:(instrumental)) AND -title:(quran OR recitation OR podcast OR lecture OR sermon)`;

  const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(qExpr)}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=subject&sort[]=downloads+desc&rows=${limit}&page=${page}&output=json`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Archive request failed (${res.status})`);
  const json = (await res.json()) as { response?: { docs?: ArchiveDocRaw[] } };
  const docs = Array.isArray(json.response?.docs) ? json.response!.docs : [];
  const now = Date.now();

  return docs
    .filter((d) => d.identifier && d.title)
    .map((d, idx) => {
      const title = Array.isArray(d.title) ? d.title[0] : String(d.title);
      const artist = d.creator
        ? Array.isArray(d.creator)
          ? d.creator[0]
          : String(d.creator)
        : 'Open Archive';
      const mood = mapProviderMood(
        undefined,
        Array.isArray(d.subject) ? d.subject.join(' ') : String(d.subject ?? ''),
        `${title} ${artist}`,
      );
      return {
        id: `arc-${d.identifier}`,
        title: title.slice(0, 120),
        artist: artist.slice(0, 120),
        album: 'Open Archive',
        duration: 0,
        mood,
        sourceType: 'url' as const,
        archiveId: d.identifier!,
        artworkUrl: `https://archive.org/services/img/${encodeURIComponent(d.identifier!)}`,
        coverColor: MOOD_MAP[mood].surfaceTint.replace('0.14', '1'),
        provider: 'archive' as const,
        addedAt: now + idx,
      };
    });
}

interface RadioStationRaw {
  stationuuid?: string;
  name?: string;
  url_resolved?: string;
  url?: string;
  favicon?: string;
  tags?: string;
  language?: string;
  country?: string;
  bitrate?: number;
  hls?: number;
  ssl_error?: number;
}

const EXCLUDED_RADIO_TAGS = /news|talk|sport|podcast|politics|business|weather/i;

export async function searchRadioStations(
  query: string,
  limit = 20,
  page = 1,
  signal?: AbortSignal,
): Promise<Track[]> {
  const trimmed = query.trim();
  const offset = Math.max(0, (page - 1) * limit);
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
    hidebroken: 'true',
    order: 'clickcount',
    reverse: 'true',
  });
  if (trimmed) {
    params.set('name', trimmed);
  } else {
    params.set('tag', 'music');
  }

  const res = await fetch(`${RADIO_BASE}?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`Radio Browser request failed (${res.status})`);
  const rows = (await res.json()) as RadioStationRaw[];
  if (!Array.isArray(rows)) return [];

  const now = Date.now();
  return rows
    .filter((s) => {
      const stream = s.url_resolved || s.url || '';
      return (
        Boolean(s.stationuuid && s.name && stream.startsWith('https://')) &&
        s.hls !== 1 &&
        s.ssl_error !== 1 &&
        !EXCLUDED_RADIO_TAGS.test(s.tags ?? '')
      );
    })
    .map((s, idx) => {
      const stream = (s.url_resolved || s.url)!;
      const mood = mapProviderMood(undefined, s.tags, `${s.name ?? ''} ${s.language ?? ''}`);
      const subParts = [s.country || s.language || 'Live Radio'];
      if (s.bitrate && s.bitrate > 0) subParts.push(`${s.bitrate}kbps`);
      return {
        id: `rad-${s.stationuuid}`,
        title: String(s.name).trim().slice(0, 120),
        artist: subParts.join(' · ').slice(0, 120),
        album: 'Live Radio',
        duration: 0,
        mood,
        sourceType: 'url' as const,
        audioUrl: stream,
        artworkUrl: s.favicon && s.favicon.startsWith('https://') ? s.favicon : undefined,
        coverColor: MOOD_MAP[mood].surfaceTint.replace('0.14', '1'),
        provider: 'radio' as const,
        isLiveStream: true,
        addedAt: now + idx,
      };
    });
}

interface JamendoTrackRaw {
  id?: string;
  name?: string;
  artist_name?: string;
  album_name?: string;
  duration?: number;
  audio?: string;
  image?: string;
}

export async function searchJamendo(
  query: string,
  limit = 20,
  page = 1,
  signal?: AbortSignal,
): Promise<Track[]> {
  if (!JAMENDO_CLIENT_ID) return [];
  const offset = Math.max(0, (page - 1) * limit);
  const params = new URLSearchParams({
    client_id: JAMENDO_CLIENT_ID,
    format: 'json',
    limit: String(limit),
    offset: String(offset),
    audioformat: 'mp32',
    order: query.trim() ? 'relevance' : 'popularity_total',
  });
  if (query.trim()) params.set('search', query.trim());

  const res = await fetch(`https://api.jamendo.com/v3.0/tracks/?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`Jamendo request failed (${res.status})`);
  const json = (await res.json()) as {
    headers?: { status?: string };
    results?: JamendoTrackRaw[];
  };
  if (json.headers?.status !== 'success' || !Array.isArray(json.results)) return [];

  const now = Date.now();
  return json.results
    .filter((t) => t.id && t.name && t.audio)
    .map((t, idx) => {
      const mood = mapProviderMood(undefined, undefined, `${t.name ?? ''} ${t.album_name ?? ''}`);
      return {
        id: `jam-${t.id}`,
        title: String(t.name).slice(0, 120),
        artist: String(t.artist_name || 'Jamendo Artist').slice(0, 120),
        album: String(t.album_name || 'Jamendo').slice(0, 120),
        duration: Math.max(0, Math.round(Number(t.duration || 0))),
        mood,
        sourceType: 'url' as const,
        audioUrl: t.audio!,
        artworkUrl: t.image || undefined,
        coverColor: MOOD_MAP[mood].surfaceTint.replace('0.14', '1'),
        provider: 'jamendo' as const,
        addedAt: now + idx,
      };
    });
}

/** Resolve the first full-length playable MP3 file from an Internet Archive item. */
export async function resolveArchiveStream(
  identifier: string,
): Promise<{ url: string; duration: number } | null> {
  try {
    const res = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}/files`);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      result?: Array<{ name?: string; format?: string; length?: string }>;
    };
    const files = Array.isArray(json.result) ? json.result : [];
    const mp3 =
      files.find((f) => f.name?.toLowerCase().endsWith('.mp3') && /vbr|mp3/i.test(f.format ?? '')) ??
      files.find((f) => f.name?.toLowerCase().endsWith('.mp3'));
    if (!mp3?.name) return null;

    let duration = 0;
    if (mp3.length) {
      const num = Number(mp3.length);
      if (Number.isFinite(num) && num > 0) {
        duration = Math.round(num);
      } else if (mp3.length.includes(':')) {
        const parts = mp3.length.split(':').map((p) => Number(p) || 0);
        if (parts.length === 2) duration = parts[0] * 60 + parts[1];
        if (parts.length === 3) duration = parts[0] * 3600 + parts[1] * 60 + parts[2];
      }
    }

    return {
      url: `https://archive.org/download/${encodeURIComponent(identifier)}/${mp3.name
        .split('/')
        .map(encodeURIComponent)
        .join('/')}`,
      duration,
    };
  } catch {
    return null;
  }
}

export const DISCOVER_PRESETS: Array<{
  id: DiscoverPreset;
  label: string;
  query: string;
  archiveQuery: string;
  radioQuery: string;
}> = [
  { id: 'trending', label: 'Trending', query: '', archiveQuery: 'music', radioQuery: 'hits' },
  { id: 'tamil', label: 'Tamil', query: 'tamil', archiveQuery: 'tamil songs', radioQuery: 'tamil' },
  { id: 'english', label: 'English', query: 'english', archiveQuery: 'english pop', radioQuery: 'english' },
  { id: 'lofi', label: 'Lo-Fi & Calm', query: 'lofi chill', archiveQuery: 'lofi chill', radioQuery: 'lofi' },
  { id: 'pop', label: 'Indie & Pop', query: 'indie pop', archiveQuery: 'indie pop', radioQuery: 'indie' },
  { id: 'devotional', label: 'Hymns & Devotion', query: 'worship hymn', archiveQuery: 'hymn gospel', radioQuery: 'christian' },
  { id: 'beats', label: 'Beats & Electronic', query: 'electronic deep house', archiveQuery: 'electronic music', radioQuery: 'ambient' },
];

export const CURATED_SUGGESTIONS: Array<{
  label: string;
  subtitle: string;
  kind: 'artist' | 'mood';
}> = [
  { label: 'Tamil', subtitle: 'Tamil songs, melodies & live radio', kind: 'mood' },
  { label: 'Anirudh', subtitle: 'Tamil artist & composer', kind: 'artist' },
  { label: 'A.R. Rahman', subtitle: 'Tamil & Indian composer', kind: 'artist' },
  { label: 'Ilaiyaraaja', subtitle: 'Classic Tamil melodies & radio', kind: 'artist' },
  { label: 'Yuvan Shankar Raja', subtitle: 'Tamil composer & mixes', kind: 'artist' },
  { label: 'Harris Jayaraj', subtitle: 'Tamil melodies', kind: 'artist' },
  { label: 'Santhosh Narayanan', subtitle: 'Tamil indie & film', kind: 'artist' },
  { label: 'Tamil lofi', subtitle: 'Slowed & chill Tamil vibes', kind: 'mood' },
  { label: 'Tamil melodies', subtitle: 'Live 24/7 Tamil stations & mixes', kind: 'mood' },
  { label: 'English pop', subtitle: 'Full-length English vocals', kind: 'mood' },
  { label: 'English acoustic', subtitle: 'Warm acoustic songs', kind: 'mood' },
  { label: 'Lofi chill', subtitle: 'Focus & late-night beats', kind: 'mood' },
  { label: 'Ambient piano', subtitle: 'Minimal calm instrumentals', kind: 'mood' },
  { label: 'Worship hymn', subtitle: 'Devotional full-length songs', kind: 'mood' },
  { label: 'Midnight synthwave', subtitle: 'Nocturne atmospheric tracks', kind: 'mood' },
  { label: 'Deep house', subtitle: 'Electronic & nocturnal mixes', kind: 'mood' },
];

export async function fetchSearchSuggestions(
  query: string,
  signal?: AbortSignal,
): Promise<SearchSuggestion[]> {
  const q = query.trim();
  const qLower = q.toLowerCase();

  const localMatches: SearchSuggestion[] = CURATED_SUGGESTIONS.filter(
    (s) => !q || s.label.toLowerCase().includes(qLower) || s.subtitle.toLowerCase().includes(qLower),
  )
    .slice(0, q ? 3 : 6)
    .map((s) => ({
      id: `sug-${s.label}`,
      label: s.label,
      subtitle: s.subtitle,
      query: s.label,
      kind: s.kind,
    }));

  if (q.length < 2) return localMatches;

  const [audRes, htRes, radRes] = await Promise.allSettled([
    searchAudius(q, 3, 1, signal),
    searchHearthis(q, 2, 1, signal),
    searchRadioStations(q, 2, 1, signal),
  ]);

  const liveTracks: Track[] = [
    ...(audRes.status === 'fulfilled' ? audRes.value : []),
    ...(htRes.status === 'fulfilled' ? htRes.value : []),
    ...(radRes.status === 'fulfilled' ? radRes.value : []),
  ];

  const liveSuggestions: SearchSuggestion[] = liveTracks.slice(0, 6).map((t) => ({
    id: `live-${t.id}`,
    label: t.title,
    subtitle: `${t.artist} · ${
      t.provider === 'radio'
        ? 'Live Radio'
        : t.provider === 'hearthis'
          ? 'hearthis.at'
          : 'Audius'
    }`,
    query: t.title,
    kind: 'song',
    track: t,
  }));

  return [...liveSuggestions, ...localMatches].slice(0, 8);
}

export async function discoverFullTracks(opts: {
  query: string;
  archiveQuery?: string;
  radioQuery?: string;
  provider: ProviderFilter;
  page?: number;
  signal?: AbortSignal;
}): Promise<{ tracks: Track[]; hasMore: boolean; partialError: string | null }> {
  const page = opts.page ?? 1;
  const tasks: Array<Promise<Track[]>> = [];
  const names: string[] = [];

  if (opts.provider === 'all' || opts.provider === 'audius') {
    tasks.push(searchAudius(opts.query, 40, page, opts.signal));
    names.push('Audius');
  }
  if (opts.provider === 'all' || opts.provider === 'hearthis') {
    tasks.push(searchHearthis(opts.query, 20, page, opts.signal));
    names.push('hearthis.at');
  }
  if (opts.provider === 'all' || opts.provider === 'radio') {
    tasks.push(searchRadioStations(opts.radioQuery ?? opts.query, 18, page, opts.signal));
    names.push('Live Radio');
  }
  if (opts.provider === 'all' || opts.provider === 'archive') {
    tasks.push(searchArchiveAudio(opts.archiveQuery ?? opts.query, 20, page, opts.signal));
    names.push('Open Archive');
  }
  if (isJamendoConfigured && (opts.provider === 'all' || opts.provider === 'jamendo')) {
    tasks.push(searchJamendo(opts.query, 20, page, opts.signal));
    names.push('Jamendo');
  }
  if (isYouTubeConfigured && page === 1 && (opts.provider === 'all' || opts.provider === 'youtube')) {
    tasks.push(searchYouTubeMusic(opts.query, 16, opts.signal));
    names.push('YouTube Music');
  }

  const settled = await Promise.allSettled(tasks);
  const failed: string[] = [];
  const lists: Track[][] = [];
  let hasMore = false;

  settled.forEach((res, idx) => {
    if (res.status === 'fulfilled') {
      lists.push(res.value);
      if (res.value.length >= 10) hasMore = true;
    } else if (!(res.reason instanceof DOMException && res.reason.name === 'AbortError')) {
      failed.push(names[idx]);
      lists.push([]);
    }
  });

  // Interleave results across sources for rich variety and deduplicate by ID
  const merged: Track[] = [];
  const seen = new Set<string>();
  const maxLen = lists.reduce((acc, arr) => Math.max(acc, arr.length), 0);

  for (let i = 0; i < maxLen; i++) {
    for (let s = 0; s < lists.length; s++) {
      const item = lists[s][i];
      if (item && !seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
  }

  return {
    tracks: merged,
    hasMore,
    partialError: failed.length > 0 ? `${failed.join(' & ')} temporarily unreachable.` : null,
  };
}
