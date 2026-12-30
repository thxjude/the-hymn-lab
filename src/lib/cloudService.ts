import {
  AmbientLevels,
  HearRoom,
  MoodId,
  Playlist,
  ReactionKind,
  RoomListener,
  RoomQueueItem,
  RoomReaction,
  RoomTrackSnapshot,
  Track,
} from '../types/music';
import { getCurrentUser, supabase } from './supabase';

/**
 * Supabase cloud service for the hymn lab ($0 free-tier friendly):
 * - Parameterized PostgREST queries protected by PostgreSQL Row-Level Security
 * - Realtime Postgres Changes ONLY while inside an active Hear Together room
 * - Zero interval progress ticks: host writes strictly on explicit play/pause/seek/track actions
 */

function sanitizeIdSegment(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, '');
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function safeHttpUrl(url?: string): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return url.slice(0, 500);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function toSafeTrackSnapshot(track: Track): RoomTrackSnapshot {
  const safeId = track.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'trk-1';
  const snap: RoomTrackSnapshot = {
    id: safeId,
    title: track.title.slice(0, 120) || 'Untitled',
    artist: track.artist.slice(0, 120) || 'Unknown Artist',
    album: (track.album || '').slice(0, 120),
    duration: Math.max(0, Math.min(86400, Number.isFinite(track.duration) ? Math.round(track.duration) : 210)),
    mood: track.mood,
    sourceType: track.sourceType === 'local' ? 'metadata-only' : track.sourceType,
    coverColor: (track.coverColor || '#1A1A20').slice(0, 40),
  };
  const validUrl = safeHttpUrl(track.audioUrl);
  if (track.sourceType === 'url' && validUrl) {
    snap.audioUrl = validUrl;
  }
  if (track.sourceType === 'starter' && track.starterSynthId) {
    snap.starterSynthId = track.starterSynthId.slice(0, 40);
  }
  return snap;
}

interface RoomRow {
  id: string;
  name: string;
  mood: MoodId;
  host_id: string;
  host_name: string;
  is_live: boolean;
  current_track: RoomTrackSnapshot | null;
  is_playing: boolean;
  position_sec: number;
  anchor_timestamp_ms: number;
}

function mapRoomRow(row: RoomRow): HearRoom {
  return {
    id: row.id,
    name: row.name,
    mood: row.mood,
    hostId: row.host_id,
    hostName: row.host_name,
    isLive: row.is_live,
    currentTrack: row.current_track,
    isPlaying: row.is_playing,
    positionSec: Number(row.position_sec || 0),
    anchorTimestampMs: Number(row.anchor_timestamp_ms || 0),
    listenerCount: 0,
  };
}

// --- Shared Playlists ---

export async function publishPlaylistToCloud(
  playlist: Playlist,
  tracks: Track[],
  ambientLevels: AmbientLevels,
): Promise<string> {
  const user = await getCurrentUser();
  if (!user) throw new Error('Sign in first to publish a cloud playlist link.');

  const playlistId = sanitizeIdSegment('pl');
  const compactTracks = tracks.slice(0, 50).map((t) => {
    const validUrl = safeHttpUrl(t.audioUrl);
    return {
      title: t.title.slice(0, 120),
      artist: t.artist.slice(0, 120),
      album: (t.album || '').slice(0, 120),
      duration: Math.max(0, Math.round(t.duration || 210)),
      mood: t.mood,
      sourceType: t.sourceType === 'local' ? 'metadata-only' : t.sourceType,
      ...(t.sourceType === 'url' && validUrl ? { audioUrl: validUrl } : {}),
      ...(t.sourceType === 'starter' && t.starterSynthId ? { starterSynthId: t.starterSynthId } : {}),
    };
  });

  const { error } = await supabase.from('shared_playlists').insert({
    id: playlistId,
    title: playlist.title.slice(0, 80),
    description: (playlist.description || '').slice(0, 240),
    mood: playlist.mood,
    owner_id: user.uid,
    owner_name: user.displayName.slice(0, 50),
    is_public: true,
    ambient_preset: {
      rain: Number((ambientLevels.rain ?? 0).toFixed(2)),
      vinyl: Number((ambientLevels.vinyl ?? 0).toFixed(2)),
      wind: Number((ambientLevels.wind ?? 0).toFixed(2)),
      thunder: Number((ambientLevels.thunder ?? 0).toFixed(2)),
      drone: Number((ambientLevels.drone ?? 0).toFixed(2)),
    },
    tracks: compactTracks,
  });

  if (error) throw error;
  return playlistId;
}

export async function fetchSharedPlaylist(playlistId: string): Promise<{
  id: string;
  title: string;
  description: string;
  mood: MoodId;
  ownerName: string;
  ambientPreset?: AmbientLevels;
  tracks: Track[];
} | null> {
  const { data, error } = await supabase
    .from('shared_playlists')
    .select('id,title,description,mood,owner_name,ambient_preset,tracks')
    .eq('id', playlistId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const rawTracks = Array.isArray(data.tracks) ? (data.tracks as Array<Record<string, unknown>>) : [];
  const now = Date.now();
  const tracks: Track[] = rawTracks.map((rt, idx) => {
    const validUrl = safeHttpUrl(typeof rt.audioUrl === 'string' ? rt.audioUrl : undefined);
    return {
      id: `cld-${playlistId}-${idx}`,
      title: String(rt.title || 'Untitled'),
      artist: String(rt.artist || 'Unknown Artist'),
      album: String(rt.album || data.title || 'Cloud Playlist'),
      duration: Number(rt.duration || 210),
      mood: (rt.mood as MoodId) || (data.mood as MoodId) || 'calm',
      sourceType:
        rt.sourceType === 'url' && validUrl
          ? 'url'
          : rt.sourceType === 'starter'
            ? 'starter'
            : 'metadata-only',
      audioUrl: validUrl,
      starterSynthId: typeof rt.starterSynthId === 'string' ? rt.starterSynthId : undefined,
      coverColor: '#1A1A20',
      addedAt: now + idx,
    };
  });

  return {
    id: data.id,
    title: String(data.title || 'Shared Playlist'),
    description: String(data.description || ''),
    mood: (data.mood as MoodId) || 'calm',
    ownerName: String(data.owner_name || 'Listener'),
    ambientPreset: data.ambient_preset as AmbientLevels | undefined,
    tracks,
  };
}

export async function fetchPublicPlaylists(): Promise<
  Array<{ id: string; title: string; description: string; mood: MoodId; ownerName: string; trackCount: number }>
> {
  const { data, error } = await supabase
    .from('shared_playlists')
    .select('id,title,description,mood,owner_name,tracks')
    .eq('is_public', true)
    .order('created_at', { ascending: false })
    .limit(12);

  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    title: String(row.title || 'Shared Playlist'),
    description: String(row.description || ''),
    mood: (row.mood as MoodId) || 'calm',
    ownerName: String(row.owner_name || 'Listener'),
    trackCount: Array.isArray(row.tracks) ? row.tracks.length : 0,
  }));
}

// --- Hear Together Live Rooms (Supabase Realtime Postgres Changes) ---

export async function createHearRoom(opts: {
  name: string;
  mood: MoodId;
  hostName: string;
  initialTrack: Track | null;
}): Promise<string> {
  const user = await getCurrentUser();
  if (!user) throw new Error('Sign in first to host a live Hear Together room.');
  const roomId = generateRoomCode();

  const { error } = await supabase.from('rooms').insert({
    id: roomId,
    name: opts.name.trim().slice(0, 80) || 'Quiet Room',
    mood: opts.mood,
    host_id: user.uid,
    host_name: (opts.hostName.trim() || user.displayName).slice(0, 50),
    is_live: true,
    current_track: opts.initialTrack ? toSafeTrackSnapshot(opts.initialTrack) : null,
    is_playing: Boolean(opts.initialTrack),
    position_sec: 0,
    anchor_timestamp_ms: Date.now(),
  });

  if (error) throw error;
  return roomId;
}

export async function fetchLiveRooms(): Promise<HearRoom[]> {
  const { data, error } = await supabase
    .from('rooms')
    .select('id,name,mood,host_id,host_name,is_live,current_track,is_playing,position_sec,anchor_timestamp_ms')
    .eq('is_live', true)
    .order('updated_at', { ascending: false })
    .limit(15);

  if (error) throw error;
  return (data ?? []).map((row) => mapRoomRow(row as RoomRow));
}

export async function syncHostPlaybackDelta(
  roomId: string,
  payload: {
    currentTrack?: Track | null;
    isPlaying: boolean;
    positionSec: number;
    mood?: MoodId;
  },
): Promise<void> {
  const update: Record<string, unknown> = {
    is_playing: payload.isPlaying,
    position_sec: Math.max(0, Math.min(86400, Number(payload.positionSec.toFixed(2)))),
    anchor_timestamp_ms: Date.now(),
    updated_at: new Date().toISOString(),
  };
  if (payload.currentTrack !== undefined) {
    update.current_track = payload.currentTrack ? toSafeTrackSnapshot(payload.currentTrack) : null;
  }
  if (payload.mood) {
    update.mood = payload.mood;
  }

  const { error } = await supabase.from('rooms').update(update).eq('id', roomId);
  if (error) throw error;
}

export async function closeHearRoom(roomId: string): Promise<void> {
  const { error } = await supabase
    .from('rooms')
    .update({
      is_live: false,
      is_playing: false,
      updated_at: new Date().toISOString(),
    })
    .eq('id', roomId);

  if (error) throw error;
}

export async function joinRoomPresence(roomId: string, displayName: string): Promise<void> {
  const user = await getCurrentUser();
  if (!user) return;
  const { error } = await supabase.from('room_listeners').upsert(
    {
      room_id: roomId,
      uid: user.uid,
      display_name: (displayName.trim() || user.displayName).slice(0, 50),
      joined_at: Date.now(),
    },
    { onConflict: 'room_id,uid' },
  );
  if (error) throw error;
}

export async function leaveRoomPresence(roomId: string): Promise<void> {
  const user = await getCurrentUser();
  if (!user) return;
  try {
    await supabase.from('room_listeners').delete().eq('room_id', roomId).eq('uid', user.uid);
  } catch {
    // ignore leave errors if room closed
  }
}

export async function addTrackToRoomQueue(
  roomId: string,
  track: Track,
  displayName: string,
): Promise<void> {
  const user = await getCurrentUser();
  if (!user) throw new Error('Sign in to add songs to the room queue.');
  const itemId = sanitizeIdSegment('q');
  const { error } = await supabase.from('room_queue').insert({
    id: itemId,
    room_id: roomId,
    added_by: user.uid,
    added_by_name: (displayName.trim() || user.displayName).slice(0, 50),
    track: toSafeTrackSnapshot(track),
    added_at_ms: Date.now(),
  });
  if (error) throw error;
}

export async function removeRoomQueueItem(roomId: string, itemId: string): Promise<void> {
  const { error } = await supabase.from('room_queue').delete().eq('room_id', roomId).eq('id', itemId);
  if (error) throw error;
}

export async function sendRoomReaction(
  roomId: string,
  kind: ReactionKind,
  trackTimeSec: number,
  displayName: string,
): Promise<void> {
  const user = await getCurrentUser();
  if (!user) throw new Error('Sign in to send live reactions.');
  const reactionId = sanitizeIdSegment('rx');
  const { error } = await supabase.from('room_reactions').insert({
    id: reactionId,
    room_id: roomId,
    kind,
    sender_id: user.uid,
    sender_name: (displayName.trim() || user.displayName).slice(0, 50),
    track_time_sec: Math.max(0, Math.min(86400, Math.round(trackTimeSec))),
    created_at_ms: Date.now(),
  });
  if (error) throw error;
}

export function subscribeToRoom(
  roomId: string,
  callbacks: {
    onRoom: (room: HearRoom | null) => void;
    onListeners: (listeners: RoomListener[]) => void;
    onQueue: (items: RoomQueueItem[]) => void;
    onReaction: (reaction: RoomReaction) => void;
    onError: (err: unknown) => void;
  },
): () => void {
  let cancelled = false;

  const fetchRoomState = async () => {
    const { data, error } = await supabase
      .from('rooms')
      .select('id,name,mood,host_id,host_name,is_live,current_track,is_playing,position_sec,anchor_timestamp_ms')
      .eq('id', roomId)
      .maybeSingle();
    if (cancelled) return;
    if (error) {
      callbacks.onError(error);
      return;
    }
    callbacks.onRoom(data ? mapRoomRow(data as RoomRow) : null);
  };

  const fetchListeners = async () => {
    const { data, error } = await supabase
      .from('room_listeners')
      .select('uid,display_name,joined_at')
      .eq('room_id', roomId)
      .limit(30);
    if (cancelled) return;
    if (error) {
      callbacks.onError(error);
      return;
    }
    callbacks.onListeners(
      (data ?? []).map((row) => ({
        uid: row.uid,
        displayName: row.display_name,
        joinedAt: Number(row.joined_at || 0),
      })),
    );
  };

  const fetchQueue = async () => {
    const { data, error } = await supabase
      .from('room_queue')
      .select('id,track,added_by,added_by_name,added_at_ms')
      .eq('room_id', roomId)
      .order('added_at_ms', { ascending: true })
      .limit(25);
    if (cancelled) return;
    if (error) {
      callbacks.onError(error);
      return;
    }
    callbacks.onQueue(
      (data ?? []).map((row) => ({
        id: row.id,
        track: row.track as RoomTrackSnapshot,
        addedBy: row.added_by,
        addedByName: row.added_by_name,
        addedAtMs: Number(row.added_at_ms || 0),
      })),
    );
  };

  // Initial snapshot load
  fetchRoomState();
  fetchListeners();
  fetchQueue();

  const channel = supabase
    .channel(`room-${roomId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          callbacks.onRoom(null);
        } else if (payload.new) {
          callbacks.onRoom(mapRoomRow(payload.new as RoomRow));
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'room_listeners', filter: `room_id=eq.${roomId}` },
      () => {
        fetchListeners();
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'room_queue', filter: `room_id=eq.${roomId}` },
      () => {
        fetchQueue();
      },
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'room_reactions', filter: `room_id=eq.${roomId}` },
      (payload) => {
        const row = payload.new as {
          id: string;
          kind: ReactionKind;
          sender_id: string;
          sender_name: string;
          track_time_sec: number;
          created_at_ms: number;
        };
        if (row?.id) {
          callbacks.onReaction({
            id: row.id,
            kind: row.kind,
            senderId: row.sender_id,
            senderName: row.sender_name,
            trackTimeSec: Number(row.track_time_sec || 0),
            createdAtMs: Number(row.created_at_ms || Date.now()),
          });
        }
      },
    )
    .subscribe();

  return () => {
    cancelled = true;
    supabase.removeChannel(channel);
  };
}
