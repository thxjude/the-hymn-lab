import { PlayerSettings, Playlist, Track } from '../types/music';
import { ZERO_AMBIENT } from './ambientEngine';

const KEYS = {
  tracks: 'hymnlab_tracks_v1',
  playlists: 'hymnlab_playlists_v1',
  settings: 'hymnlab_settings_v1',
  displayName: 'hymnlab_display_name_v1',
};

const LEGACY_MOCK_PLAYLIST_IDS = new Set(['pl-late-night', 'pl-deep-focus', 'pl-vespers']);

export const DEFAULT_SETTINGS: PlayerSettings = {
  volume: 0.85,
  crossfadeSec: 3,
  gaplessEnabled: true,
  repeatMode: 'all',
  shuffleEnabled: false,
  ambientLevels: { ...ZERO_AMBIENT },
  autoAmbientWithMood: false,
};

export function loadTracks(): Track[] {
  try {
    const raw = localStorage.getItem(KEYS.tracks);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Track[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((t) => t && !t.id.startsWith('starter-') && t.sourceType !== 'starter');
  } catch {
    return [];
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
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Playlist[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && !LEGACY_MOCK_PLAYLIST_IDS.has(p.id))
      .map((p) => ({
        ...p,
        trackIds: Array.isArray(p.trackIds)
          ? p.trackIds.filter((id) => typeof id === 'string' && !id.startsWith('starter-'))
          : [],
      }));
  } catch {
    return [];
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
