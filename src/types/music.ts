export type MoodId =
  | 'calm'
  | 'focus'
  | 'melancholic'
  | 'nocturne'
  | 'uplift'
  | 'devotion'
  | 'drift';

export interface MoodDefinition {
  id: MoodId;
  label: string;
  subtitle: string;
  accentHex: string;
  surfaceTint: string;
  description: string;
  defaultBpm: number;
  baseChordHz: number[];
  ambientPreset: AmbientLevels;
}

export type TrackSourceType = 'local' | 'url' | 'starter' | 'metadata-only';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // seconds
  mood: MoodId;
  sourceType: TrackSourceType;
  audioUrl?: string;
  localBlobKey?: string;
  starterSynthId?: string;
  coverColor: string;
  artworkUrl?: string;
  provider?: 'audius' | 'hearthis' | 'archive' | 'radio' | 'youtube' | 'spotify';
  youtubeId?: string;
  spotifyId?: string;
  spotifyType?: 'track' | 'album' | 'playlist';
  isLiveStream?: boolean;
  archiveId?: string;
  lrcLyrics?: string;
  bpm?: number;
  addedAt: number;
}

export interface AmbientLevels {
  rain: number; // 0 to 1
  vinyl: number; // 0 to 1
  wind: number; // 0 to 1
  thunder: number; // 0 to 1
  drone: number; // 0 to 1
}

export interface Playlist {
  id: string;
  title: string;
  description: string;
  mood: MoodId;
  trackIds: string[];
  ambientPreset?: AmbientLevels;
  isPublic?: boolean;
  shareCode?: string;
  ownerId?: string;
  ownerName?: string;
  createdAt: number;
  updatedAt: number;
}

export interface LrcLine {
  timeSec: number;
  text: string;
}

export interface CapsulePayload {
  v: 1;
  title: string;
  description: string;
  mood: MoodId;
  ambient: AmbientLevels;
  tracks: Array<{
    title: string;
    artist: string;
    album: string;
    duration: number;
    mood: MoodId;
    sourceType: TrackSourceType;
    audioUrl?: string;
    starterSynthId?: string;
    lrcLyrics?: string;
  }>;
}

export interface RoomTrackSnapshot {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  mood: MoodId;
  sourceType: TrackSourceType;
  audioUrl?: string;
  starterSynthId?: string;
  coverColor: string;
}

export interface HearRoom {
  id: string;
  name: string;
  mood: MoodId;
  hostId: string;
  hostName: string;
  isLive: boolean;
  currentTrack: RoomTrackSnapshot | null;
  isPlaying: boolean;
  positionSec: number;
  anchorTimestampMs: number;
  listenerCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RoomListener {
  uid: string;
  displayName: string;
  joinedAt: number;
}

export type ReactionKind = 'heart' | 'spark' | 'wave' | 'moon' | 'note';

export interface RoomReaction {
  id: string;
  kind: ReactionKind;
  senderId: string;
  senderName: string;
  trackTimeSec: number;
  createdAtMs: number;
}

export interface RoomQueueItem {
  id: string;
  track: RoomTrackSnapshot;
  addedBy: string;
  addedByName: string;
  addedAtMs: number;
}

export type RepeatMode = 'off' | 'all' | 'one';

export type AppView = 'moods' | 'discover' | 'library' | 'studio' | 'together';

export interface PlayerSettings {
  volume: number;
  crossfadeSec: number;
  gaplessEnabled: boolean;
  repeatMode: RepeatMode;
  shuffleEnabled: boolean;
  ambientLevels: AmbientLevels;
  autoAmbientWithMood: boolean;
}
