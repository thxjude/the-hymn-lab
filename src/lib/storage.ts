import { PlayerSettings, Playlist, Track } from '../types/music';
import { ZERO_AMBIENT } from './ambientEngine';
import { DEFAULT_PLAYLISTS, STARTER_TRACKS } from './moods';

const KEYS = {
  tracks: 'hymnlab_tracks_v1',
  playlists: 'hymnlab_playlists_v1',
  settings: 'hymnlab_settings_v1',
  cachedCloudPlaylists: 'hymnlab_cloud_cache_v1',
  displayName: 'hymnlab_display_name_v1',
};

export const DEFAULT_SETTINGS: PlayerSettings = {
  volume: 0.85,
  crossfadeSec: 3,
  gaplessEnabled: true,
  repeatMode: 'all',
  shuffleEnabled: false,
  ambientLevels: { ...ZERO_AMBIENT },
  autoAmbientWithMood: true,
};

export function loadTracks(): Track[] {
  try {
    const raw = localStorage.getItem(KEYS.tracks);
    if (!raw) return STARTER_TRACKS;
    const parsed = JSON.parse(raw) as Track[];
    if (!Array.isArray(parsed) || parsed.length === 0) return STARTER_TRACKS;
    // Always keep starter tracks available so instant play never disappears
    const existingIds = new Set(parsed.map((t) => t.id));
    const missingStarters = STARTER_TRACKS.filter((s) => !existingIds.has(s.id));
    return [...parsed, ...missingStarters];
  } catch {
    return STARTER_TRACKS;
  }
}

export function saveTracks(tracks: Track[]) {
  try {
    localStorage.setItem(KEYS.tracks, JSON.stringify(tracks));
  } catch {
    // Ignore quota errors on very large metadata lists
  }
}

export function loadPlaylists(): Playlist[] {
  try {
    const raw = localStorage.getItem(KEYS.playlists);
    if (!raw) return DEFAULT_PLAYLISTS;
    const parsed = JSON.parse(raw) as Playlist[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_PLAYLISTS;
  } catch {
    return DEFAULT_PLAYLISTS;
  }
}

export function savePlaylists(playlists: Playlist[]) {
  try {
    localStorage.setItem(KEYS.playlists, JSON.stringify(playlists));
  } catch {
    // Ignore
  }
}

export function loadSettings(): PlayerSettings {
  try {
    const raw = localStorage.getItem(KEYS.settings);
    if (!raw) return DEFAULT_SETTINGS;
    return {
      ...DEFAULT_SETTINGS,
      ...(JSON.parse(raw) as Partial<PlayerSettings>),
      ambientLevels: {
        ...ZERO_AMBIENT,
        ...((JSON.parse(raw) as Partial<PlayerSettings>).ambientLevels ?? {}),
      },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: PlayerSettings) {
  try {
    localStorage.setItem(KEYS.settings, JSON.stringify(settings));
  } catch {
    // Ignore
  }
}

export function loadDisplayName(): string {
  return localStorage.getItem(KEYS.displayName) || '';
}

export function saveDisplayName(name: string) {
  localStorage.setItem(KEYS.displayName, name.trim().slice(0, 40));
}

export function loadCachedCloudPlaylists(): Playlist[] {
  try {
    const raw = localStorage.getItem(KEYS.cachedCloudPlaylists);
    return raw ? (JSON.parse(raw) as Playlist[]) : [];
  } catch {
    return [];
  }
}

export function saveCachedCloudPlaylists(playlists: Playlist[]) {
  try {
    localStorage.setItem(KEYS.cachedCloudPlaylists, JSON.stringify(playlists));
  } catch {
    // Ignore
  }
}
