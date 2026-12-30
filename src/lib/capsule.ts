import { AmbientLevels, CapsulePayload, Playlist, Track } from '../types/music';
import { ZERO_AMBIENT } from './ambientEngine';
import { MOOD_MAP } from './moods';

/**
 * Zero-Database Mood Capsule URL encoder/decoder.
 * Encodes compact playlists + ambient mixer levels directly inside #capsule=...
 * so sharing via links or QR codes requires 0 cloud database reads or writes.
 */

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64: string): string {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function buildCapsuleUrl(
  playlist: Playlist,
  tracks: Track[],
  ambientLevels: AmbientLevels,
): string {
  const payload: CapsulePayload = {
    v: 1,
    title: playlist.title.slice(0, 80),
    description: (playlist.description || '').slice(0, 160),
    mood: playlist.mood,
    ambient: {
      rain: Number((ambientLevels.rain ?? 0).toFixed(2)),
      vinyl: Number((ambientLevels.vinyl ?? 0).toFixed(2)),
      wind: Number((ambientLevels.wind ?? 0).toFixed(2)),
      thunder: Number((ambientLevels.thunder ?? 0).toFixed(2)),
      drone: Number((ambientLevels.drone ?? 0).toFixed(2)),
    },
    tracks: tracks.slice(0, 18).map((t) => ({
      title: t.title.slice(0, 80),
      artist: t.artist.slice(0, 80),
      album: (t.album || '').slice(0, 60),
      duration: Math.round(t.duration || 210),
      mood: t.mood,
      sourceType: t.sourceType === 'local' ? 'metadata-only' : t.sourceType,
      audioUrl: t.sourceType === 'url' ? t.audioUrl : undefined,
      starterSynthId: t.sourceType === 'starter' ? t.starterSynthId : undefined,
    })),
  };

  const encoded = toBase64Url(JSON.stringify(payload));
  const origin = window.location.origin;
  const path = window.location.pathname;
  return `${origin}${path}#capsule=${encoded}`;
}

export function decodeCapsuleFromHash(hash: string): CapsulePayload | null {
  if (!hash || !hash.includes('capsule=')) return null;
  try {
    const match = hash.match(/capsule=([A-Za-z0-9\-_]+)/);
    if (!match) return null;
    const raw = fromBase64Url(match[1]);
    const parsed = JSON.parse(raw) as CapsulePayload;
    if (parsed.v !== 1 || !parsed.title || !Array.isArray(parsed.tracks)) return null;
    if (!(parsed.mood in MOOD_MAP)) parsed.mood = 'calm';
    parsed.ambient = { ...ZERO_AMBIENT, ...(parsed.ambient || {}) };
    return parsed;
  } catch {
    return null;
  }
}

export function capsuleToTracksAndPlaylist(capsule: CapsulePayload): {
  tracks: Track[];
  playlist: Playlist;
} {
  const now = Date.now();
  const tracks: Track[] = capsule.tracks.map((ct, idx) => ({
    id: `cap-${now}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
    title: ct.title,
    artist: ct.artist,
    album: ct.album || capsule.title,
    duration: ct.duration || 210,
    mood: ct.mood in MOOD_MAP ? ct.mood : capsule.mood,
    sourceType: ct.sourceType === 'url' && ct.audioUrl ? 'url' : ct.sourceType === 'starter' ? 'starter' : 'metadata-only',
    audioUrl: ct.audioUrl,
    starterSynthId: ct.starterSynthId || ct.mood,
    coverColor: '#1A1A20',
    lrcLyrics: ct.lrcLyrics,
    addedAt: now + idx,
  }));

  const playlist: Playlist = {
    id: `pl-cap-${now}`,
    title: capsule.title,
    description: capsule.description || 'Shared Mood Capsule',
    mood: capsule.mood,
    trackIds: tracks.map((t) => t.id),
    ambientPreset: capsule.ambient,
    createdAt: now,
    updatedAt: now,
  };

  return { tracks, playlist };
}
