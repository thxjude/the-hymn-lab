import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CompactDisc,
  Globe,
  Group,
  HomeSimple,
  MusicDoubleNote,
  Pause,
  Play,
  Plus,
  QrCode,
  Rain,
  Scissor,
  Search,
  SkipNext,
  SkipPrev,
  SoundHigh,
  SoundOff,
  Sparks,
  Trash,
  Upload,
} from 'iconoir-react';
import {
  AmbientLevels,
  AppView,
  HearRoom,
  MoodId,
  PlayerSettings,
  Playlist,
  ReactionKind,
  RoomListener,
  RoomQueueItem,
  RoomReaction,
  Track,
} from './types/music';
import { MOODS, MOOD_MAP } from './lib/moods';
import { ZERO_AMBIENT } from './lib/ambientEngine';
import { audioEngine } from './lib/audioEngine';
import { deleteAudioBlob, getVaultUsageBytes, probeAudioDuration, saveAudioBlob } from './lib/audioDb';
import { capsuleToTracksAndPlaylist, decodeCapsuleFromHash } from './lib/capsule';
import { formatTime } from './lib/lrc';
import { resolveArchiveStream, searchAudius } from './lib/musicProviders';
import { enrichBatchFromMusicBrainz, enrichTrackFromMusicBrainz } from './lib/musicBrainz';
import {
  loadPlaylists,
  loadSettings,
  loadTracks,
  savePlaylists,
  saveSettings,
  saveTracks,
} from './lib/storage';
import {
  AppUser,
  getCurrentUser,
  isQuotaError,
  isSchemaMissingError,
  signInAsGuest,
  signInWithGoogle,
  signOutUser,
  subscribeToAuth,
} from './lib/supabase';
import {
  addTrackToRoomQueue,
  closeHearRoom,
  createHearRoom,
  fetchSharedPlaylist,
  joinRoomPresence,
  leaveRoomPresence,
  removeRoomQueueItem,
  sendRoomReaction,
  subscribeToRoom,
  syncHostPlaybackDelta,
} from './lib/cloudService';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { AmbientMixerSheet } from './components/AmbientMixerSheet';
import { ImportShareModal } from './components/ImportShareModal';
import { QRShareModal } from './components/QRShareModal';
import { NowPlayingOverlay } from './components/NowPlayingOverlay';
import { HearTogetherView } from './components/HearTogetherView';
import { DiscoverView } from './components/DiscoverView';
import { StudioLabView } from './components/StudioLabView';
import { YouTubeEmbedPlayer } from './components/YouTubeEmbedPlayer';
import { SpotifyEmbedPlayer } from './components/SpotifyEmbedPlayer';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface MusicAppProps {
  onBackToWebsite: () => void;
  initialView?: AppView;
}

export function MusicApp({ onBackToWebsite, initialView = 'moods' }: MusicAppProps) {
  const isOnline = useOnlineStatus();

  // Persistent local library state
  const [tracks, setTracks] = useState<Track[]>(() => loadTracks());
  const [playlists, setPlaylists] = useState<Playlist[]>(() => loadPlaylists());
  const [settings, setSettings] = useState<PlayerSettings>(() => loadSettings());
  const [vaultBytes, setVaultBytes] = useState(0);

  // Navigation & filtering
  const [view, setView] = useState<AppView>(initialView);
  useEffect(() => {
    setView(initialView);
  }, [initialView]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'local' | 'url'>('all');
  const [moodFilter, setMoodFilter] = useState<MoodId | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Playback state
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(tracks[0]?.id ?? null);
  const [queueIds, setQueueIds] = useState<string[]>(() => tracks.map((t) => t.id));
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(tracks[0]?.duration ?? 0);
  const [muted, setMuted] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  // Sleep timer state
  const [sleepMode, setSleepMode] = useState<'off' | 'track' | 'timer'>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const sleepTimerRef = useRef<number | null>(null);

  // Modals / Sheets
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [mixerOpen, setMixerOpen] = useState(false);
  const [activeYouTubeTrack, setActiveYouTubeTrack] = useState<Track | null>(null);
  const [activeSpotifyTrack, setActiveSpotifyTrack] = useState<Track | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [qrState, setQrState] = useState<{
    open: boolean;
    title: string;
    subtitle?: string;
    directUrl?: string;
    playlist?: Playlist;
  }>({ open: false, title: '' });
  const [newPlaylistTitle, setNewPlaylistTitle] = useState('');
  const [showNewPlaylistInput, setShowNewPlaylistInput] = useState(false);

  // Toast feedback
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Auth & Hear Together Live Room state
  const [user, setUser] = useState<AppUser | null>(null);
  const userRef = useRef<AppUser | null>(null);
  userRef.current = user;
  const [activeRoom, setActiveRoom] = useState<HearRoom | null>(null);
  const [roomListeners, setRoomListeners] = useState<RoomListener[]>([]);
  const [roomQueue, setRoomQueue] = useState<RoomQueueItem[]>([]);
  const [recentReactions, setRecentReactions] = useState<RoomReaction[]>([]);
  const [floatingReactions, setFloatingReactions] = useState<RoomReaction[]>([]);
  const lastReactionMsRef = useRef(0);
  const lastSyncedAnchorRef = useRef(0);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Ephemeral streaming tracks from Discover (keeps Library uncluttered until user clicks Save)
  const [discoverCache, setDiscoverCache] = useState<Map<string, Track>>(() => new Map());

  // Derived data
  const trackMap = useMemo(() => {
    const map = new Map<string, Track>();
    discoverCache.forEach((t, id) => map.set(id, t));
    tracks.forEach((t) => map.set(t.id, t));
    return map;
  }, [discoverCache, tracks]);
  const savedTrackIds = useMemo(() => new Set(tracks.map((t) => t.id)), [tracks]);
  const currentTrack = useMemo(
    () => (currentTrackId ? trackMap.get(currentTrackId) ?? null : null),
    [currentTrackId, trackMap],
  );
  const activeMood = currentTrack ? MOOD_MAP[currentTrack.mood] : MOOD_MAP.focus;
  const activeAmbientCount = useMemo(
    () => Object.values(settings.ambientLevels).filter((v) => v > 0.02).length,
    [settings.ambientLevels],
  );

  // Persist local state
  useEffect(() => {
    saveTracks(tracks);
  }, [tracks]);

  useEffect(() => {
    savePlaylists(playlists);
  }, [playlists]);

  useEffect(() => {
    saveSettings(settings);
    audioEngine.setVolume(settings.volume);
    audioEngine.setCrossfadeSec(settings.crossfadeSec);
    audioEngine.setGapless(settings.gaplessEnabled);
    audioEngine.setAmbientLevels(settings.ambientLevels);
  }, [settings]);

  // Measure IndexedDB usage
  const refreshVaultUsage = useCallback(() => {
    getVaultUsageBytes().then(setVaultBytes).catch(() => {});
  }, []);

  useEffect(() => {
    refreshVaultUsage();
  }, [tracks.length, refreshVaultUsage]);

  // Auth listener
  useEffect(() => {
    return subscribeToAuth((u) => setUser(u));
  }, []);

  // Sync URL deep links (#capsule=, ?playlist=, ?room=)
  useEffect(() => {
    const capsule = decodeCapsuleFromHash(window.location.hash);
    if (capsule) {
      const { tracks: capTracks, playlist: capPlaylist } = capsuleToTracksAndPlaylist(capsule);
      setTracks((prev) => [...capTracks, ...prev]);
      setPlaylists((prev) => [capPlaylist, ...prev]);
      setSettings((prev) => ({ ...prev, ambientLevels: capsule.ambient }));
      setSelectedPlaylistId(capPlaylist.id);
      setView('library');
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      notify(`Loaded Mood Capsule "${capPlaylist.title}" (${capTracks.length} tracks).`);
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const playlistId = params.get('playlist');
    const roomCode = params.get('room');

    if (playlistId && isOnline) {
      fetchSharedPlaylist(playlistId)
        .then((res) => {
          if (!res) {
            notify('Shared playlist not found.');
            return;
          }
          const pl: Playlist = {
            id: `cloud-${res.id}`,
            title: res.title,
            description: res.description,
            mood: res.mood,
            trackIds: res.tracks.map((t) => t.id),
            ambientPreset: res.ambientPreset,
            ownerName: res.ownerName,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          setTracks((prev) => [...res.tracks, ...prev]);
          setPlaylists((prev) => [pl, ...prev]);
          if (res.ambientPreset) {
            setSettings((prev) => ({ ...prev, ambientLevels: res.ambientPreset! }));
          }
          setSelectedPlaylistId(pl.id);
          setView('library');
          notify(`Opened shared playlist "${res.title}".`);
        })
        .catch(() => notify('Could not load shared playlist right now.'));
    }

    if (roomCode) {
      setView('together');
      handleJoinRoom(roomCode.toUpperCase());
    }
  }, []);

  // Playback helpers
  const playTrackNow = useCallback(
    async (
      track: Track,
      options?: { startAt?: number; nextQueueIds?: string[]; skipHostSync?: boolean; applyMoodAmbient?: boolean },
    ) => {
      setCurrentTrackId(track.id);
      if (options?.nextQueueIds) {
        setQueueIds(options.nextQueueIds);
      }
      if (track.youtubeId) {
        audioEngine.pause();
        setActiveSpotifyTrack(null);
        setPlaybackError(null);
        setActiveYouTubeTrack(track);
        return;
      }
      if (track.spotifyId) {
        audioEngine.pause();
        setActiveYouTubeTrack(null);
        setPlaybackError(null);
        setActiveSpotifyTrack(track);
        return;
      }
      setActiveYouTubeTrack(null);
      setActiveSpotifyTrack(null);
      if (options?.applyMoodAmbient && settings.autoAmbientWithMood) {
        const preset = MOOD_MAP[track.mood]?.ambientPreset;
        if (preset) {
          setSettings((prev) => ({ ...prev, ambientLevels: preset }));
        }
      }
      setPlaybackError(null);
      await audioEngine.playTrack(track, options?.startAt ?? 0, true);

      if (activeRoom && user?.uid === activeRoom.hostId && !options?.skipHostSync) {
        syncHostPlaybackDelta(activeRoom.id, {
          currentTrack: track,
          isPlaying: true,
          positionSec: options?.startAt ?? 0,
          mood: track.mood,
        }).catch(() => {});
      }
    },
    [activeRoom, settings.autoAmbientWithMood, user?.uid],
  );

  const handleTogglePlay = useCallback(() => {
    if (!currentTrack) {
      if (tracks.length > 0) playTrackNow(tracks[0]);
      return;
    }
    if (isPlaying) {
      const pos = audioEngine.getCurrentTime();
      audioEngine.pause();
      if (activeRoom && user?.uid === activeRoom.hostId) {
        syncHostPlaybackDelta(activeRoom.id, { isPlaying: false, positionSec: pos }).catch(() => {});
      }
    } else {
      const pos = audioEngine.getCurrentTime();
      audioEngine.resume();
      if (activeRoom && user?.uid === activeRoom.hostId) {
        syncHostPlaybackDelta(activeRoom.id, { isPlaying: true, positionSec: pos }).catch(() => {});
      }
    }
  }, [activeRoom, currentTrack, isPlaying, playTrackNow, tracks, user?.uid]);

  const handleNext = useCallback(() => {
    if (queueIds.length === 0) return;
    if (sleepMode === 'track') {
      audioEngine.fadeOutForSleep(4);
      setSleepMode('off');
      setSleepRemainingSec(null);
      notify('Sleep timer finished — playback paused.');
      return;
    }
    if (settings.repeatMode === 'one' && currentTrack) {
      playTrackNow(currentTrack, { startAt: 0 });
      return;
    }
    const idx = currentTrackId ? queueIds.indexOf(currentTrackId) : -1;
    let nextIdx = idx + 1;
    if (settings.shuffleEnabled && queueIds.length > 1) {
      do {
        nextIdx = Math.floor(Math.random() * queueIds.length);
      } while (nextIdx === idx);
    } else if (nextIdx >= queueIds.length) {
      if (settings.repeatMode === 'all') nextIdx = 0;
      else {
        audioEngine.pause();
        return;
      }
    }
    const nextTrack = trackMap.get(queueIds[nextIdx]);
    if (nextTrack) playTrackNow(nextTrack);
  }, [currentTrack, currentTrackId, notify, playTrackNow, queueIds, settings.repeatMode, settings.shuffleEnabled, sleepMode, trackMap]);

  const handlePrev = useCallback(() => {
    if (audioEngine.getCurrentTime() > 4) {
      audioEngine.seek(0);
      return;
    }
    if (queueIds.length === 0) return;
    const idx = currentTrackId ? queueIds.indexOf(currentTrackId) : 0;
    const prevIdx = idx <= 0 ? queueIds.length - 1 : idx - 1;
    const prevTrack = trackMap.get(queueIds[prevIdx]);
    if (prevTrack) playTrackNow(prevTrack);
  }, [currentTrackId, playTrackNow, queueIds, trackMap]);

  const handleSeek = useCallback(
    (sec: number) => {
      audioEngine.seek(sec);
      setCurrentTime(sec);
      if (activeRoom && user?.uid === activeRoom.hostId) {
        syncHostPlaybackDelta(activeRoom.id, { isPlaying, positionSec: sec }).catch(() => {});
      }
    },
    [activeRoom, isPlaying, user?.uid],
  );

  // Connect audio engine callbacks (always latest closure via refs)
  const nextRef = useRef(handleNext);
  const prevRef = useRef(handlePrev);
  const toggleRef = useRef(handleTogglePlay);
  const seekRef = useRef(handleSeek);
  nextRef.current = handleNext;
  prevRef.current = handlePrev;
  toggleRef.current = handleTogglePlay;
  seekRef.current = handleSeek;

  useEffect(() => {
    audioEngine.setCallbacks({
      onUpdate: (snap) => {
        setCurrentTime(snap.currentTime);
        if (snap.duration > 0) setDuration(snap.duration);
        setIsPlaying(snap.isPlaying);
        setIsBuffering(snap.isBuffering);
        if (snap.error) setPlaybackError(snap.error);
      },
      onTrackEnded: () => nextRef.current(),
      onMediaAction: (action, value) => {
        if (action === 'play') audioEngine.resume();
        if (action === 'pause') audioEngine.pause();
        if (action === 'next') nextRef.current();
        if (action === 'prev') prevRef.current();
        if (action === 'seek' && typeof value === 'number') seekRef.current(value);
      },
      onTrackResolved: (trackId, audioUrl, resolvedDuration) => {
        setDiscoverCache((prev) => {
          const existing = prev.get(trackId);
          if (!existing) return prev;
          const next = new Map(prev);
          next.set(trackId, {
            ...existing,
            audioUrl,
            duration: resolvedDuration > 0 ? resolvedDuration : existing.duration,
          });
          return next;
        });
        setTracks((prev) =>
          prev.map((t) =>
            t.id === trackId
              ? {
                  ...t,
                  audioUrl,
                  duration: resolvedDuration > 0 ? resolvedDuration : t.duration,
                }
              : t,
          ),
        );
      },
    });
  }, []);

  // Sleep timer countdown
  const handleSetSleepTimer = useCallback(
    (choice: number | 'track' | 'off') => {
      if (sleepTimerRef.current) {
        window.clearInterval(sleepTimerRef.current);
        sleepTimerRef.current = null;
      }
      if (choice === 'off') {
        setSleepMode('off');
        setSleepRemainingSec(null);
        audioEngine.restoreSleepFade();
        return;
      }
      if (choice === 'track') {
        setSleepMode('track');
        setSleepRemainingSec(null);
        notify('Sleep timer set for the end of this track.');
        return;
      }
      setSleepMode('timer');
      let secs = choice * 60;
      setSleepRemainingSec(secs);
      notify(`Sleep timer set for ${choice} minutes.`);
      sleepTimerRef.current = window.setInterval(() => {
        secs -= 1;
        setSleepRemainingSec(Math.max(0, secs));
        if (secs === 8) {
          audioEngine.fadeOutForSleep(8);
        }
        if (secs <= 0) {
          if (sleepTimerRef.current) window.clearInterval(sleepTimerRef.current);
          sleepTimerRef.current = null;
          setSleepMode('off');
          setSleepRemainingSec(null);
        }
      }, 1000);
    },
    [notify],
  );

  // --- Hear Together Room Actions ---
  const activeRoomId = activeRoom?.id ?? null;

  useEffect(() => {
    if (!activeRoomId) return;
    const unsub = subscribeToRoom(activeRoomId, {
      onRoom: (room) => {
        if (!room || !room.isLive) {
          notify('This Hear Together room has ended.');
          setActiveRoom(null);
          return;
        }
        setActiveRoom(room);

        // Drift-compensated listener sync (ignores own host writes)
        const activeUser = userRef.current;
        const isHost = Boolean(activeUser && activeUser.uid === room.hostId);
        if (!isHost && room.anchorTimestampMs !== lastSyncedAnchorRef.current) {
          lastSyncedAnchorRef.current = room.anchorTimestampMs;
          const driftSec = room.isPlaying ? Math.max(0, (Date.now() - room.anchorTimestampMs) / 1000) : 0;
          const expectedPos = room.positionSec + driftSec;

          if (room.currentTrack) {
            const localTrack: Track = {
              id: room.currentTrack.id,
              title: room.currentTrack.title,
              artist: room.currentTrack.artist,
              album: room.currentTrack.album,
              duration: room.currentTrack.duration,
              mood: room.currentTrack.mood,
              sourceType:
                room.currentTrack.sourceType === 'url' && room.currentTrack.audioUrl
                  ? 'url'
                  : room.currentTrack.sourceType === 'starter'
                    ? 'starter'
                    : 'metadata-only',
              audioUrl: room.currentTrack.audioUrl,
              starterSynthId: room.currentTrack.starterSynthId,
              coverColor: room.currentTrack.coverColor,
              addedAt: Date.now(),
            };
            setTracks((prev) => (prev.some((t) => t.id === localTrack.id) ? prev : [localTrack, ...prev]));
            setCurrentTrackId(localTrack.id);
            if (room.isPlaying) {
              audioEngine.playTrack(localTrack, expectedPos, false);
            } else {
              audioEngine.pause();
            }
          }
        }
      },
      onListeners: setRoomListeners,
      onQueue: setRoomQueue,
      onReaction: (rx) => {
        setRecentReactions((prev) => [rx, ...prev].slice(0, 10));
        setFloatingReactions((prev) => [...prev, rx].slice(-6));
        window.setTimeout(() => {
          setFloatingReactions((prev) => prev.filter((item) => item.id !== rx.id));
        }, 2500);
      },
      onError: (err) => {
        if (isSchemaMissingError(err)) {
          notify('Run supabase_schema.sql in your Supabase SQL Editor first.');
        } else if (isQuotaError(err)) {
          notify('Free cloud room limit reached. Switching to Local Mode.');
        }
      },
    });

    if (userRef.current) {
      joinRoomPresence(activeRoomId, userRef.current.displayName || 'Listener').catch(() => {});
    }

    return () => {
      unsub();
      if (userRef.current) {
        leaveRoomPresence(activeRoomId).catch(() => {});
      }
    };
  }, [activeRoomId, notify]);

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
    } catch {
      notify('Google sign-in isn’t configured on Supabase yet — use Join as Guest.');
    }
  };

  const handleSignInGuest = async (displayName: string) => {
    try {
      const signedIn = await signInAsGuest(displayName);
      setUser(signedIn);
      notify(`Joined as ${signedIn.displayName}.`);
    } catch {
      notify('Enable Anonymous Sign-Ins in Supabase Auth → Providers first.');
    }
  };

  const handleSignOut = async () => {
    await signOutUser().catch(() => {});
    setUser(null);
    notify('Signed out.');
  };

  const handleCreateRoom = async (name: string, mood: MoodId) => {
    let activeUser = await getCurrentUser();
    if (!activeUser) {
      try {
        activeUser = await signInAsGuest('Host');
        setUser(activeUser);
      } catch {
        notify('Enable Anonymous Sign-Ins in Supabase Auth → Providers or sign in first.');
        return;
      }
    }
    try {
      const roomId = await createHearRoom({
        name,
        mood,
        hostName: activeUser.displayName || 'Host',
        initialTrack: currentTrack,
      });
      setActiveRoom({
        id: roomId,
        name,
        mood,
        hostId: activeUser.uid,
        hostName: activeUser.displayName || 'Host',
        isLive: true,
        currentTrack: currentTrack
          ? {
              id: currentTrack.id,
              title: currentTrack.title,
              artist: currentTrack.artist,
              album: currentTrack.album,
              duration: currentTrack.duration,
              mood: currentTrack.mood,
              sourceType: currentTrack.sourceType,
              audioUrl: currentTrack.audioUrl,
              starterSynthId: currentTrack.starterSynthId,
              coverColor: currentTrack.coverColor,
            }
          : null,
        isPlaying: Boolean(currentTrack && isPlaying),
        positionSec: audioEngine.getCurrentTime(),
        anchorTimestampMs: Date.now(),
        listenerCount: 1,
      });
      notify(`Room ${roomId} is live. Share the Invite QR to listen together.`);
    } catch (err) {
      if (isSchemaMissingError(err)) {
        notify('Run supabase_schema.sql in your Supabase SQL Editor first.');
      } else if (isQuotaError(err)) {
        notify('Free cloud limit reached. Share a Zero-DB Capsule instead.');
      } else {
        notify('Could not create live room right now.');
      }
    }
  };

  async function handleJoinRoom(roomId: string) {
    setActiveRoom({
      id: roomId,
      name: 'Joining room…',
      mood: 'calm',
      hostId: '',
      hostName: 'Host',
      isLive: true,
      currentTrack: null,
      isPlaying: false,
      positionSec: 0,
      anchorTimestampMs: 0,
      listenerCount: 1,
    });
    lastSyncedAnchorRef.current = 0;
  }

  const handleLeaveRoom = async () => {
    if (activeRoom) await leaveRoomPresence(activeRoom.id);
    setActiveRoom(null);
    setRoomListeners([]);
    setRoomQueue([]);
    setRecentReactions([]);
    notify('Left Hear Together room.');
  };

  const handleCloseRoom = async () => {
    if (activeRoom) {
      await closeHearRoom(activeRoom.id).catch(() => {});
    }
    setActiveRoom(null);
    notify('Closed Hear Together room.');
  };

  const handleSendReaction = async (kind: ReactionKind) => {
    if (!activeRoom) return;
    if (!user) {
      notify('Join as Guest or sign in first to send live reactions.');
      return;
    }
    const now = Date.now();
    if (now - lastReactionMsRef.current < 900) return; // Quota-safe cooldown
    lastReactionMsRef.current = now;
    try {
      await sendRoomReaction(activeRoom.id, kind, audioEngine.getCurrentTime(), user.displayName || 'Listener');
    } catch {
      // ignore throttled errors
    }
  };

  // --- Library Mutations ---
  const handleAddTracks = (
    newTracks: Track[],
    targetPlaylistTitle?: string,
    mood?: MoodId,
    autoTagUploaded = false,
  ) => {
    setTracks((prev) => [...newTracks, ...prev]);
    if (targetPlaylistTitle) {
      const pl: Playlist = {
        id: `pl-${Date.now()}`,
        title: targetPlaylistTitle,
        description: `Imported ${newTracks.length} tracks`,
        mood: mood ?? 'calm',
        trackIds: newTracks.map((t) => t.id),
        ambientPreset: settings.ambientLevels,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      setPlaylists((prev) => [pl, ...prev]);
      setSelectedPlaylistId(pl.id);
    }
    setQueueIds((prev) => [...newTracks.map((t) => t.id), ...prev]);
    setView('library');
    refreshVaultUsage();

    if (autoTagUploaded && isOnline) {
      const candidates = newTracks
        .filter((t) => t.sourceType === 'local')
        .map((t) => ({ id: t.id, title: t.title, artist: t.artist }));
      if (candidates.length > 0) {
        void enrichBatchFromMusicBrainz(candidates, (trackId, meta) => {
          setTracks((prev) =>
            prev.map((t) =>
              t.id === trackId
                ? {
                    ...t,
                    title: meta.title || t.title,
                    artist:
                      t.artist === 'Local Upload' && meta.artist ? meta.artist : t.artist,
                    album: meta.album || t.album,
                    artworkUrl: meta.artworkUrl || t.artworkUrl,
                  }
                : t,
            ),
          );
        }).then((count) => {
          if (count > 0) {
            notify(`Auto-tagged ${count} track${count > 1 ? 's' : ''} with MusicBrainz metadata & artwork.`);
          }
        });
      }
    }
  };

  const handleAutoTagTrack = async (track: Track) => {
    if (!isOnline) {
      notify('Connect to the internet to fetch MusicBrainz tags & cover art.');
      return;
    }
    notify(`Looking up "${track.title}" on MusicBrainz…`);
    const meta = await enrichTrackFromMusicBrainz(track.title, track.artist);
    if (!meta || (!meta.album && !meta.artworkUrl && !meta.artist)) {
      notify('No match found on MusicBrainz yet — try renaming as "Artist - Title".');
      return;
    }
    setTracks((prev) =>
      prev.map((t) =>
        t.id === track.id
          ? {
              ...t,
              title: meta.title || t.title,
              artist: meta.artist || t.artist,
              album: meta.album || t.album,
              artworkUrl: meta.artworkUrl || t.artworkUrl,
            }
          : t,
      ),
    );
    notify(`Updated "${meta.title || track.title}"${meta.artworkUrl ? ' with album cover.' : '.'}`);
  };

  const handleDeleteTrack = async (track: Track) => {
    if (track.localBlobKey) {
      await deleteAudioBlob(track.localBlobKey).catch(() => {});
      refreshVaultUsage();
    }
    setTracks((prev) => prev.filter((t) => t.id !== track.id));
    setPlaylists((prev) =>
      prev.map((pl) => ({ ...pl, trackIds: pl.trackIds.filter((id) => id !== track.id) })),
    );
    notify(`Removed "${track.title}".`);
  };

  const handleCreatePlaylist = () => {
    if (!newPlaylistTitle.trim()) return;
    const pl: Playlist = {
      id: `pl-${Date.now()}`,
      title: newPlaylistTitle.trim().slice(0, 80),
      description: 'Personal Mood Capsule',
      mood: moodFilter === 'all' ? 'calm' : moodFilter,
      trackIds: currentTrack ? [currentTrack.id] : [],
      ambientPreset: settings.ambientLevels,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setPlaylists((prev) => [pl, ...prev]);
    setNewPlaylistTitle('');
    setShowNewPlaylistInput(false);
    setSelectedPlaylistId(pl.id);
    notify(`Created playlist "${pl.title}".`);
  };

  const handleSaveLyrics = (trackId: string, lrc: string) => {
    setTracks((prev) => prev.map((t) => (t.id === trackId ? { ...t, lrcLyrics: lrc } : t)));
    notify('Saved synced lyrics.');
  };

  const handleSaveEditedAudio = async (blob: Blob, title: string, mood: MoodId) => {
    const id = `studio-${Date.now()}`;
    const blobKey = `blob-${id}`;
    await saveAudioBlob(blobKey, blob);
    const dur = await probeAudioDuration(blob);
    const newTrack: Track = {
      id,
      title: title.slice(0, 120),
      artist: 'Studio Lab Edit',
      album: 'the hymn lab Studio',
      duration: dur,
      mood,
      sourceType: 'local',
      localBlobKey: blobKey,
      coverColor: MOOD_MAP[mood].surfaceTint.replace('0.14', '1'),
      addedAt: Date.now(),
    };
    setTracks((prev) => [newTrack, ...prev]);
    setQueueIds((prev) => [newTrack.id, ...prev]);
    refreshVaultUsage();
    notify(`Saved "${newTrack.title}" to your Device Audio Vault.`);
  };

  const handleAmbientChange = (next: AmbientLevels) => {
    setSettings((prev) => ({ ...prev, ambientLevels: next }));
  };

  const playMoodSession = async (moodId: MoodId) => {
    const moodDef = MOOD_MAP[moodId];
    const matching = tracks.filter((t) => t.mood === moodId && (t.audioUrl || t.localBlobKey));
    if (matching.length > 0) {
      playTrackNow(matching[0], { nextQueueIds: matching.map((t) => t.id), applyMoodAmbient: true });
      notify(`Playing ${moodDef.label} from your Library.`);
      return;
    }
    if (!isOnline) {
      notify(`No offline ${moodDef.label} tracks saved yet. Upload audio to listen offline.`);
      return;
    }
    notify(`Loading live ${moodDef.label} tracks…`);
    try {
      const liveTracks = await searchAudius(`${moodDef.label} music`, 20, 1);
      if (liveTracks.length > 0) {
        setTracks((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          const fresh = liveTracks.filter((x) => !seen.has(x.id));
          return [...prev, ...fresh];
        });
        playTrackNow(liveTracks[0], { nextQueueIds: liveTracks.map((t) => t.id), applyMoodAmbient: true });
        notify(`Streaming ${moodDef.label} via Audius.`);
        return;
      }
    } catch {
      // fall through to Discover view
    }
    setView('discover');
    notify(`No tracks found right now — search ${moodDef.label} in Discover.`);
  };

  const playPlaylist = (pl: Playlist) => {
    const plTracks = pl.trackIds.map((id) => trackMap.get(id)).filter((t): t is Track => Boolean(t));
    if (plTracks.length === 0) {
      notify('Add tracks to this playlist first.');
      return;
    }
    if (pl.ambientPreset) {
      setSettings((prev) => ({ ...prev, ambientLevels: pl.ambientPreset! }));
    }
    playTrackNow(plTracks[0], { nextQueueIds: plTracks.map((t) => t.id) });
  };

  const selectedPlaylist = useMemo(
    () => (selectedPlaylistId ? playlists.find((p) => p.id === selectedPlaylistId) ?? null : null),
    [playlists, selectedPlaylistId],
  );

  const visibleTracks = useMemo(() => {
    let base = selectedPlaylist
      ? selectedPlaylist.trackIds.map((id) => trackMap.get(id)).filter((t): t is Track => Boolean(t))
      : tracks;

    if (libraryFilter !== 'all') {
      base = base.filter((t) => t.sourceType === libraryFilter);
    }
    if (moodFilter !== 'all') {
      base = base.filter((t) => t.mood === moodFilter);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      base = base.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q),
      );
    }
    return base;
  }, [libraryFilter, moodFilter, searchQuery, selectedPlaylist, trackMap, tracks]);

  return (
    <div className="min-h-[100dvh] bg-[#0A0A0C] text-[#F4F4F6] flex flex-col">
      {/* Strict 3-Zone Top Bar — Pure Player App */}
      <header className="sticky top-0 z-30 min-h-[64px] px-3.5 sm:px-6 md:px-8 border-b border-white/8 bg-[#0A0A0C]/92 backdrop-blur-md flex items-center justify-between gap-2 sm:gap-6 pt-safe">
        {/* Zone 1: Single-line brand mark */}
        <button
          type="button"
          onClick={() => {
            setView('moods');
            setSelectedPlaylistId(null);
          }}
          className="inline-flex items-center gap-2 text-base sm:text-lg font-display font-semibold tracking-tight text-[#F4F4F6] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <img
            src="/logo-mark.png"
            alt="the hymn lab"
            className="w-7 h-7 object-contain shrink-0"
          />
          <span>the hymn lab</span>
        </button>

        {/* Zone 2: 5 concise single-line tabs (desktop) */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#9494A0]">
          {([
            ['moods', 'Moods'],
            ['discover', 'Discover'],
            ['studio', 'Studio'],
            ['library', 'Library'],
            ['together', 'Together'],
          ] as Array<[AppView, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                view === id ? 'text-[#F4F4F6]' : 'text-[#9494A0] hover:text-[#F4F4F6]'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Quiet Website Link + Primary Action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onBackToWebsite}
            title="Website, Install & Terms"
            aria-label="Open website, install guide, and terms"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-white/10 text-[#9494A0] hover:text-[#F4F4F6] hover:border-white/25 active:scale-95 transition-all cursor-pointer"
          >
            <Globe width={16} height={16} />
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 sm:px-3.5 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium hover:bg-[#f0e3cb] active:scale-95 transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus width={15} height={15} strokeWidth={2} />
            <span className="hidden sm:inline">Add Music</span>
            <span className="sm:hidden">Add</span>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main
        className={`flex-1 w-full ${view === 'studio' ? 'max-w-7xl' : 'max-w-6xl'} mx-auto px-4 md:px-8 pt-6 md:pt-8 ${
          currentTrack && view !== 'studio'
            ? 'pb-[calc(9.75rem+env(safe-area-inset-bottom))] md:pb-28'
            : 'pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-12'
        }`}
      >
        {!isOnline && (
          <div className="mb-6 rounded-xl border border-amber-400/20 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100">
            Offline mode active — playing from your device vault and cached shell.
          </div>
        )}

        {/* --- VIEW: MOODS --- */}
        {view === 'moods' && (
          <div className="space-y-12">
            {/* Minimal Listening Header */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center pb-8 border-b border-white/8">
              <div className="lg:col-span-8 space-y-4">
                <div className="text-xs text-[#E6D5B8]">MOODS OF LIFE.</div>
                <h1 className="text-4xl md:text-5xl font-semibold tracking-tight leading-[1.08] text-[#F4F4F6] max-w-2xl">
                  Press play on the mood you live inside.
                </h1>
                <p className="text-sm md:text-base text-[#9494A0] max-w-xl leading-relaxed">
                  Stream full-length Tamil &amp; English open-license tracks, upload private audio files, layer rain and vinyl warmth, and listen together live.
                </p>
                <div className="pt-2 flex items-center gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setView('discover')}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-sm font-medium hover:bg-[#f0e3cb] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Search width={17} height={17} strokeWidth={2} />
                    Discover Full Songs
                  </button>
                  <button
                    type="button"
                    onClick={() => playMoodSession('focus')}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#121216] border border-white/10 text-sm font-medium text-[#F4F4F6] hover:border-white/25 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Play width={17} height={17} strokeWidth={1.8} />
                    Play Mood
                  </button>
                  <button
                    type="button"
                    onClick={() => setMixerOpen(true)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#121216] border border-white/10 text-sm font-medium text-[#F4F4F6] hover:border-white/25 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Rain width={17} height={17} />
                    Ambient Mixer
                  </button>
                </div>
              </div>
              <div className="hidden lg:flex lg:col-span-4 justify-center">
                <div className="relative flex items-center justify-center w-48 h-48 rounded-full bg-[#121216] border border-white/8">
                  <img
                    src="/logo-mark.png"
                    alt="the hymn lab concentric logo"
                    className="w-28 h-28 object-contain opacity-95"
                  />
                </div>
              </div>
            </section>

            {/* 7 Moods Grid */}
            <section className="space-y-4">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <h2 className="text-xl font-semibold text-[#F4F4F6]">Explore by Mood</h2>
                  <p className="mt-1 text-xs text-[#9494A0]">
                    Tap any mood to play matching tracks from your library or stream live via Audius.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {MOODS.map((m) => {
                  const isActiveMood = currentTrack?.mood === m.id && isPlaying;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => playMoodSession(m.id)}
                      className={`group text-left rounded-2xl p-5 border transition-colors cursor-pointer ${
                        isActiveMood
                          ? 'bg-[#1A1A20] border-[#E6D5B8]/40'
                          : 'bg-[#121216] border-white/8 hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span
                          className="text-base font-semibold tracking-tight"
                          style={{ color: isActiveMood ? m.accentHex : '#F4F4F6' }}
                        >
                          {m.label}
                        </span>
                        <span className="text-[#9494A0] group-hover:text-[#E6D5B8] transition-colors">
                          {isActiveMood ? <Pause width={17} height={17} /> : <Play width={17} height={17} />}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs text-[#9494A0] leading-relaxed">{m.subtitle}</p>
                      <div className="mt-4 font-mono tabular-nums text-[11px] text-[#9494A0]/75">
                        {m.defaultBpm} BPM · {tracks.filter((t) => t.mood === m.id).length} tracks
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Featured Mood Capsules */}
            <section className="space-y-4">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <h2 className="text-xl font-semibold text-[#F4F4F6]">Mood Capsules</h2>
                  <p className="mt-1 text-xs text-[#9494A0]">
                    Playlists bundled with ambient mixer levels—shareable forever as Zero-DB QR codes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setView('library')}
                  className="text-xs text-[#E6D5B8] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Open Library
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {playlists.slice(0, 6).map((pl) => (
                  <div
                    key={pl.id}
                    className="rounded-2xl bg-[#121216] border border-white/8 p-5 flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="text-xs text-[#9494A0]">
                        {MOOD_MAP[pl.mood]?.label || 'Calm'} · {pl.trackIds.length} tracks
                      </div>
                      <h3 className="mt-1.5 text-lg font-semibold text-[#F4F4F6] truncate">{pl.title}</h3>
                      <p className="mt-1 text-xs text-[#9494A0] leading-relaxed line-clamp-2">
                        {pl.description}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 pt-2 border-t border-white/6">
                      <button
                        type="button"
                        onClick={() => playPlaylist(pl)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1A1A20] text-xs font-medium text-[#F4F4F6] hover:bg-[#E6D5B8] hover:text-[#0A0A0C] transition-colors cursor-pointer"
                      >
                        <Play width={13} height={13} />
                        Play
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setQrState({
                            open: true,
                            title: pl.title,
                            subtitle: `${pl.trackIds.length} tracks · Zero-DB Mood Capsule`,
                            playlist: pl,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-[#9494A0] hover:text-[#E6D5B8] transition-colors cursor-pointer"
                      >
                        <QrCode width={14} height={14} />
                        Share QR
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* --- VIEW: DISCOVER (FULL-LENGTH OPEN MUSIC APIs WITH AUTOFILL) --- */}
        {view === 'discover' && (
          <DiscoverView
            isOnline={isOnline}
            currentTrackId={currentTrackId}
            isPlaying={isPlaying}
            isBuffering={isBuffering}
            savedTrackIds={savedTrackIds}
            onTogglePlay={handleTogglePlay}
            onPlayTrack={(track, list) => {
              setDiscoverCache((prev) => {
                const next = new Map(prev);
                list.forEach((item) => next.set(item.id, item));
                return next;
              });
              playTrackNow(track, { nextQueueIds: list.map((item) => item.id) });
            }}
            onSaveTrack={(track) => {
              if (savedTrackIds.has(track.id)) {
                notify(`"${track.title}" is already in your Library.`);
                return;
              }
              const cached = discoverCache.get(track.id) ?? track;
              setTracks((prev) => [cached, ...prev]);
              notify(`Saved "${cached.title}" to your Library.`);
            }}
          />
        )}

        {/* --- VIEW: STUDIO LAB (AUDIO & VIDEO EDITOR) --- */}
        {view === 'studio' && (
          <StudioLabView
            libraryTracks={tracks}
            currentTrack={currentTrack}
            isOnline={isOnline}
            onSaveEditedAudio={handleSaveEditedAudio}
            onNotify={notify}
          />
        )}

        {/* --- VIEW: LIBRARY --- */}
        {view === 'library' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* Playlists Sidebar */}
            <aside className="lg:col-span-4 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-[#F4F4F6]">Playlists</h2>
                <button
                  type="button"
                  onClick={() => setShowNewPlaylistInput((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-[#E6D5B8] hover:underline cursor-pointer"
                >
                  <Plus width={14} height={14} />
                  New
                </button>
              </div>

              {showNewPlaylistInput && (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newPlaylistTitle}
                    onChange={(e) => setNewPlaylistTitle(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleCreatePlaylist()}
                    placeholder="Playlist title"
                    className="flex-1 px-3 py-2 rounded-lg bg-[#121216] border border-white/10 text-xs text-[#F4F4F6] focus:outline-none focus:border-[#E6D5B8]"
                  />
                  <button
                    type="button"
                    onClick={handleCreatePlaylist}
                    className="px-3 py-2 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium cursor-pointer"
                  >
                    Create
                  </button>
                </div>
              )}

              <div className="divide-y divide-white/6 border-y border-white/8">
                <button
                  type="button"
                  onClick={() => setSelectedPlaylistId(null)}
                  className={`w-full py-3 px-2 flex items-center justify-between text-left text-sm transition-colors cursor-pointer ${
                    selectedPlaylistId === null ? 'text-[#E6D5B8] font-medium' : 'text-[#F4F4F6] hover:text-[#E6D5B8]'
                  }`}
                >
                  <span>All Tracks</span>
                  <span className="font-mono tabular-nums text-xs text-[#9494A0]">{tracks.length}</span>
                </button>
                {playlists.map((pl) => (
                  <div
                    key={pl.id}
                    className="py-2.5 px-2 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedPlaylistId(pl.id)}
                      className={`min-w-0 flex-1 text-left cursor-pointer ${
                        selectedPlaylistId === pl.id ? 'text-[#E6D5B8] font-medium' : 'text-[#F4F4F6] hover:text-[#E6D5B8]'
                      }`}
                    >
                      <div className="text-sm truncate">{pl.title}</div>
                      <div className="text-[11px] text-[#9494A0]">
                        {MOOD_MAP[pl.mood]?.label} · {pl.trackIds.length} tracks
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setQrState({
                          open: true,
                          title: pl.title,
                          playlist: pl,
                        })
                      }
                      aria-label={`Share ${pl.title}`}
                      className="p-1.5 text-[#9494A0] hover:text-[#E6D5B8] cursor-pointer"
                    >
                      <QrCode width={15} height={15} />
                    </button>
                  </div>
                ))}
              </div>

              <div className="rounded-xl bg-[#121216] border border-white/8 p-4 text-xs text-[#9494A0] space-y-2">
                <div className="flex items-center justify-between">
                  <span>Device Audio Vault</span>
                  <span className="font-mono tabular-nums text-[#F4F4F6]">{formatBytes(vaultBytes)}</span>
                </div>
                <p className="leading-relaxed">
                  Uploaded audio files stay strictly inside this browser’s IndexedDB storage.
                </p>
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="inline-flex items-center gap-1.5 text-[#E6D5B8] hover:underline pt-1 cursor-pointer"
                >
                  <Upload width={13} height={13} />
                  Upload audio or import M3U / CSV / JSON
                </button>
              </div>
            </aside>

            {/* Track List */}
            <section className="lg:col-span-8 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <h1 className="text-2xl md:text-3xl font-semibold text-[#F4F4F6]">
                    {selectedPlaylist ? selectedPlaylist.title : 'Your Library'}
                  </h1>
                  <p className="mt-1 text-xs text-[#9494A0]">
                    {selectedPlaylist
                      ? selectedPlaylist.description
                      : 'Your uploaded audio files, saved streams, and imported playlists.'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {selectedPlaylist && (
                    <button
                      type="button"
                      onClick={() => playPlaylist(selectedPlaylist)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Play width={14} height={14} />
                      Play All
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#121216] border border-white/10 text-xs font-medium text-[#F4F4F6] hover:border-white/25 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Upload width={14} height={14} />
                    Import
                  </button>
                </div>
              </div>

              {/* Search & Segmented Filters */}
              <div className="flex flex-col md:flex-row gap-3">
                <div className="relative flex-1">
                  <Search
                    width={15}
                    height={15}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9494A0]"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search title, artist, or album"
                    className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#121216] border border-white/10 text-xs text-[#F4F4F6] placeholder:text-[#9494A0]/60 focus:outline-none focus:border-[#E6D5B8]"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-[#121216] border border-white/8 overflow-x-auto no-scrollbar">
                  {([
                    ['all', 'All'],
                    ['local', 'Uploaded'],
                    ['url', 'Streams'],
                  ] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setLibraryFilter(id)}
                      className={`px-3 py-1.5 rounded-md text-xs whitespace-nowrap shrink-0 cursor-pointer ${
                        libraryFilter === id ? 'bg-[#1A1A20] text-[#F4F4F6] font-medium' : 'text-[#9494A0] hover:text-[#F4F4F6]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Mood Filter Row */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                <button
                  type="button"
                  onClick={() => setMoodFilter('all')}
                  className={`px-2.5 py-1 rounded-md text-xs whitespace-nowrap shrink-0 cursor-pointer ${
                    moodFilter === 'all' ? 'bg-[#E6D5B8] text-[#0A0A0C] font-medium' : 'text-[#9494A0] hover:text-[#F4F4F6]'
                  }`}
                >
                  All Moods
                </button>
                {MOODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMoodFilter(m.id)}
                    className={`px-2.5 py-1 rounded-md text-xs whitespace-nowrap shrink-0 cursor-pointer ${
                      moodFilter === m.id ? 'bg-[#E6D5B8] text-[#0A0A0C] font-medium' : 'text-[#9494A0] hover:text-[#F4F4F6]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {/* Track Table */}
              {visibleTracks.length === 0 ? (
                <div className="rounded-xl border border-white/8 bg-[#121216]/50 p-10 text-center space-y-3">
                  <MusicDoubleNote width={26} height={26} className="mx-auto text-[#9494A0]" />
                  <p className="text-sm text-[#9494A0]">No tracks in this view yet.</p>
                  <div className="flex items-center justify-center gap-2.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setView('discover')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium cursor-pointer"
                    >
                      Discover Songs
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportOpen(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#121216] border border-white/10 text-[#F4F4F6] text-xs font-medium cursor-pointer"
                    >
                      Upload Audio
                    </button>
                  </div>
                </div>
              ) : (
                <div className="divide-y divide-white/6 border-y border-white/8">
                  {visibleTracks.map((t) => {
                    const active = currentTrackId === t.id;
                    return (
                      <div
                        key={t.id}
                        className="group py-3 px-2 flex items-center justify-between gap-4 hover:bg-white/[0.03] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            active
                              ? handleTogglePlay()
                              : playTrackNow(t, { nextQueueIds: visibleTracks.map((x) => x.id) })
                          }
                          className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <span
                            className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 border ${
                              active
                                ? 'bg-[#E6D5B8] text-[#0A0A0C] border-[#E6D5B8]'
                                : 'bg-[#121216] text-[#9494A0] border-white/8 group-hover:text-[#F4F4F6]'
                            }`}
                          >
                            {active && isPlaying ? <Pause width={15} height={15} /> : <Play width={15} height={15} />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div
                              className={`text-sm font-medium truncate ${
                                active ? 'text-[#E6D5B8]' : 'text-[#F4F4F6]'
                              }`}
                            >
                              {t.title}
                            </div>
                            <div className="text-xs text-[#9494A0] truncate">
                              {t.artist} · {MOOD_MAP[t.mood]?.label || t.mood}
                              {t.sourceType === 'local'
                                ? ' · Device'
                                : t.sourceType === 'url'
                                    ? t.provider === 'archive'
                                      ? ' · Open Archive'
                                      : t.provider === 'youtube'
                                        ? ' · YouTube Music'
                                        : t.provider === 'spotify'
                                          ? ' · Spotify'
                                          : t.provider === 'radio'
                                            ? ' · Live Radio'
                                            : t.provider === 'hearthis'
                                              ? ' · hearthis.at'
                                              : t.provider === 'audius'
                                                ? ' · Audius'
                                                : ' · Stream'
                                    : t.sourceType === 'metadata-only'
                                      ? ' · Needs audio'
                                      : ''}
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                          <span
                            className={`font-mono tabular-nums text-[11px] sm:text-xs ${
                              t.isLiveStream ? 'text-[#E6D5B8]' : 'text-[#9494A0]'
                            }`}
                          >
                            {t.isLiveStream ? 'LIVE' : t.duration > 0 ? formatTime(t.duration) : 'Full'}
                          </span>
                          {t.sourceType === 'local' && (
                            <button
                              type="button"
                              onClick={() => handleAutoTagTrack(t)}
                              title="Fetch metadata & cover art from MusicBrainz"
                              aria-label={`Auto-tag ${t.title} with MusicBrainz`}
                              className="p-1.5 text-[#9494A0]/80 hover:text-[#E6D5B8] cursor-pointer"
                            >
                              <Sparks width={15} height={15} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteTrack(t)}
                            aria-label={`Remove ${t.title}`}
                            className="p-1.5 text-[#9494A0]/70 hover:text-rose-300 cursor-pointer"
                          >
                            <Trash width={15} height={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {/* --- VIEW: HEAR TOGETHER --- */}
        {view === 'together' && (
          <HearTogetherView
            user={user}
            onSignIn={handleSignIn}
            onSignInGuest={handleSignInGuest}
            onSignOut={handleSignOut}
            activeRoom={activeRoom}
            listeners={roomListeners}
            queue={roomQueue}
            reactions={recentReactions}
            libraryTracks={tracks}
            currentTrack={currentTrack}
            isOnline={isOnline}
            onCreateRoom={handleCreateRoom}
            onJoinRoom={handleJoinRoom}
            onLeaveRoom={handleLeaveRoom}
            onCloseRoom={handleCloseRoom}
            onAddToQueue={async (track) => {
              if (!activeRoom) return;
              if (!user) {
                notify('Join as Guest or sign in first to add songs to the room queue.');
                return;
              }
              try {
                let playable = track;
                if (track.provider === 'archive' && track.archiveId && !track.audioUrl) {
                  const resolved = await resolveArchiveStream(track.archiveId);
                  if (resolved) {
                    playable = {
                      ...track,
                      audioUrl: resolved.url,
                      duration: resolved.duration > 0 ? resolved.duration : track.duration,
                    };
                  }
                }
                await addTrackToRoomQueue(activeRoom.id, playable, user.displayName || 'Listener');
                notify(`Queued "${track.title}".`);
              } catch {
                notify('Could not queue track right now.');
              }
            }}
            onRemoveQueueItem={async (itemId) => {
              if (!activeRoom) return;
              await removeRoomQueueItem(activeRoom.id, itemId).catch(() => {});
            }}
            onPlayQueueItem={async (item) => {
              const localTrack: Track = {
                id: item.track.id,
                title: item.track.title,
                artist: item.track.artist,
                album: item.track.album,
                duration: item.track.duration,
                mood: item.track.mood,
                sourceType:
                  item.track.sourceType === 'url' && item.track.audioUrl
                    ? 'url'
                    : item.track.sourceType === 'starter'
                      ? 'starter'
                      : 'metadata-only',
                audioUrl: item.track.audioUrl,
                starterSynthId: item.track.starterSynthId,
                coverColor: item.track.coverColor,
                addedAt: Date.now(),
              };
              setTracks((prev) => (prev.some((t) => t.id === localTrack.id) ? prev : [localTrack, ...prev]));
              await playTrackNow(localTrack);
              if (activeRoom) {
                await removeRoomQueueItem(activeRoom.id, item.id).catch(() => {});
              }
            }}
            onSendReaction={handleSendReaction}
            onShareRoom={(roomId, roomName) =>
              setQrState({
                open: true,
                title: roomName,
                subtitle: `Room Code: ${roomId}`,
                directUrl: `${window.location.origin}/app?room=${roomId}`,
              })
            }
          />
        )}
      </main>

      {/* Docked Player Bar (Hidden in Studio Lab so editor gets full vertical workspace) */}
      {currentTrack && view !== 'studio' && (
        <div className="fixed left-0 right-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] md:bottom-0 z-30 bg-[#121216]/96 backdrop-blur-md border-t border-white/10">
          {playbackError && (
            <div className="px-4 py-1.5 text-[11px] text-rose-200 bg-rose-500/15 border-b border-rose-500/20 text-center">
              {playbackError}
            </div>
          )}
          {/* Thin top progress strip on mobile */}
          <div className="h-[2px] w-full bg-white/8 md:hidden">
            <div
              className="h-full bg-[#E6D5B8] transition-[width] duration-200"
              style={{ width: `${Math.min(100, (currentTime / Math.max(1, duration)) * 100)}%` }}
            />
          </div>

          <div className="max-w-7xl mx-auto h-16 md:h-20 px-3.5 sm:px-4 md:px-6 flex items-center justify-between gap-3 md:gap-4">
            {/* Track Info (tap to expand full Now Playing sanctuary) */}
            <button
              type="button"
              onClick={() => setNowPlayingOpen(true)}
              className="flex items-center gap-3 min-w-0 flex-1 md:flex-initial md:w-72 text-left cursor-pointer"
            >
              <div
                className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0 border border-white/10 overflow-hidden"
                style={{ backgroundColor: activeMood.surfaceTint }}
              >
                {currentTrack.artworkUrl ? (
                  <img
                    src={currentTrack.artworkUrl}
                    alt={`${currentTrack.title} cover`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <img
                    src="/logo-mark.png"
                    alt=""
                    className="w-5 h-5 object-contain opacity-90"
                  />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium text-[#F4F4F6] truncate">{currentTrack.title}</div>
                <div className="text-xs text-[#9494A0] truncate">
                  {currentTrack.artist}
                  {activeRoom && ` · Room ${activeRoom.id}`}
                </div>
              </div>
            </button>

            {/* Center Transport + Seek (Desktop) */}
            <div className="hidden md:flex flex-col items-center gap-1.5 flex-1 max-w-xl">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={handlePrev}
                  aria-label="Previous track"
                  className="p-1.5 text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer"
                >
                  <SkipPrev width={19} height={19} />
                </button>
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className={`w-10 h-10 rounded-full bg-[#E6D5B8] text-[#0A0A0C] flex items-center justify-center hover:bg-[#f0e3cb] active:scale-95 transition-all cursor-pointer ${
                    isBuffering ? 'opacity-80 animate-pulse' : ''
                  }`}
                >
                  {isPlaying ? <Pause width={17} height={17} strokeWidth={2} /> : <Play width={17} height={17} strokeWidth={2} />}
                </button>
                <button
                  type="button"
                  onClick={handleNext}
                  aria-label="Next track"
                  className="p-1.5 text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer"
                >
                  <SkipNext width={19} height={19} />
                </button>
              </div>
              <div className="w-full flex items-center gap-2.5">
                <span className="font-mono tabular-nums text-[11px] text-[#9494A0] w-9 text-right">
                  {formatTime(currentTime)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, duration || 210)}
                  step={0.2}
                  value={Math.min(currentTime, duration || 210)}
                  onChange={(e) => handleSeek(parseFloat(e.target.value))}
                  aria-label="Seek track"
                  className="hymn-slider flex-1"
                />
                <span className="font-mono tabular-nums text-[11px] text-[#9494A0] w-9">
                  {formatTime(duration)}
                </span>
              </div>
            </div>

            {/* Right Controls */}
            <div className="flex items-center gap-2 md:gap-3 shrink-0 md:w-72 md:justify-end">
              <button
                type="button"
                onClick={() => setMixerOpen(true)}
                aria-label="Open ambient mixer"
                className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  activeAmbientCount > 0 ? 'text-[#E6D5B8]' : 'text-[#9494A0] hover:text-[#F4F4F6]'
                }`}
              >
                <Rain width={18} height={18} />
              </button>
              <button
                type="button"
                onClick={() => setNowPlayingOpen(true)}
                aria-label="Expand visualizer and lyrics"
                className="hidden md:flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer"
              >
                <CompactDisc width={18} height={18} />
              </button>
              <div className="hidden md:flex items-center gap-2 w-28">
                <button
                  type="button"
                  onClick={() => {
                    const next = !muted;
                    setMuted(next);
                    audioEngine.setMuted(next);
                  }}
                  aria-label="Toggle mute"
                  className="text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer"
                >
                  {muted || settings.volume === 0 ? <SoundOff width={17} height={17} /> : <SoundHigh width={17} height={17} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={muted ? 0 : settings.volume}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    setMuted(v === 0);
                    audioEngine.setMuted(v === 0);
                    setSettings((prev) => ({ ...prev, volume: v }));
                  }}
                  aria-label="Master volume"
                  className="hymn-slider w-full"
                />
              </div>

              {/* Mobile Play/Pause + Next */}
              <button
                type="button"
                onClick={handleTogglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className={`md:hidden min-h-[42px] min-w-[42px] flex items-center justify-center rounded-full bg-[#E6D5B8] text-[#0A0A0C] active:scale-95 transition-all cursor-pointer ${
                  isBuffering ? 'opacity-80 animate-pulse' : ''
                }`}
              >
                {isPlaying ? <Pause width={17} height={17} strokeWidth={2} /> : <Play width={17} height={17} strokeWidth={2} />}
              </button>
              <button
                type="button"
                onClick={handleNext}
                aria-label="Next track"
                className="md:hidden min-h-[42px] min-w-[42px] flex items-center justify-center text-[#9494A0] hover:text-[#F4F4F6] active:scale-95 transition-all cursor-pointer"
              >
                <SkipNext width={18} height={18} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Tab Bar — 5 concise tabs */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-[calc(4rem+env(safe-area-inset-bottom))] pb-[env(safe-area-inset-bottom)] bg-[#0A0A0C]/96 backdrop-blur-md border-t border-white/8 grid grid-cols-5 items-center">
        {([
          ['moods', 'Moods', HomeSimple],
          ['discover', 'Discover', Search],
          ['studio', 'Studio', Scissor],
          ['library', 'Library', MusicDoubleNote],
          ['together', 'Together', Group],
        ] as Array<[AppView, string, typeof HomeSimple]>).map(([id, label, Icon]) => {
          const active = view === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`h-full flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-all cursor-pointer ${
                active ? 'text-[#E6D5B8]' : 'text-[#9494A0]'
              }`}
            >
              <Icon width={20} height={20} strokeWidth={active ? 2 : 1.5} />
              <span className="text-[10px] font-medium tracking-tight">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Modals & Full-Screen Sheets */}
      <NowPlayingOverlay
        open={nowPlayingOpen}
        onClose={() => setNowPlayingOpen(false)}
        track={currentTrack}
        isPlaying={isPlaying}
        isBuffering={isBuffering}
        currentTime={currentTime}
        duration={duration}
        settings={settings}
        sleepRemainingSec={sleepRemainingSec}
        sleepMode={sleepMode}
        onSetSleepTimer={handleSetSleepTimer}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={handleSeek}
        onUpdateSettings={(partial) => setSettings((prev) => ({ ...prev, ...partial }))}
        onOpenMixer={() => setMixerOpen(true)}
        onSaveLyrics={handleSaveLyrics}
        activeAmbientCount={activeAmbientCount}
        inRoom={Boolean(activeRoom)}
        roomName={activeRoom?.name}
        floatingReactions={floatingReactions}
        onSendReaction={handleSendReaction}
      />

      <AmbientMixerSheet
        open={mixerOpen}
        onClose={() => setMixerOpen(false)}
        levels={settings.ambientLevels ?? ZERO_AMBIENT}
        onChange={handleAmbientChange}
      />

      <ImportShareModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        allTracks={tracks}
        allPlaylists={playlists}
        onAddTracks={handleAddTracks}
        onImportVault={(newTracks, newPlaylists) => {
          setTracks(newTracks);
          setPlaylists(newPlaylists);
        }}
        onNotify={notify}
      />

      <QRShareModal
        open={qrState.open}
        onClose={() => setQrState((prev) => ({ ...prev, open: false }))}
        title={qrState.title}
        subtitle={qrState.subtitle}
        directUrl={qrState.directUrl}
        playlist={qrState.playlist}
        playlistTracks={
          qrState.playlist
            ? qrState.playlist.trackIds
                .map((id) => trackMap.get(id))
                .filter((t): t is Track => Boolean(t))
            : []
        }
        ambientLevels={qrState.playlist?.ambientPreset ?? settings.ambientLevels}
        isSignedIn={Boolean(user)}
        onSignIn={handleSignIn}
        onNotify={notify}
      />

      {/* Official YouTube Music Embed Player */}
      <YouTubeEmbedPlayer
        track={activeYouTubeTrack}
        onClose={() => setActiveYouTubeTrack(null)}
        onPlayAlternative={(match, list) => {
          setTracks((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            const fresh = list.filter((x) => !seen.has(x.id));
            return [...prev, ...fresh];
          });
          playTrackNow(match, { nextQueueIds: list.map((x) => x.id) });
        }}
        onNotify={notify}
      />

      {/* Official Spotify Embed Player */}
      <SpotifyEmbedPlayer
        track={activeSpotifyTrack}
        onClose={() => setActiveSpotifyTrack(null)}
        onPlayAlternative={(match, list) => {
          setTracks((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            const fresh = list.filter((x) => !seen.has(x.id));
            return [...prev, ...fresh];
          });
          playTrackNow(match, { nextQueueIds: list.map((x) => x.id) });
        }}
        onNotify={notify}
      />

      {/* Quiet Toast Notification (non-blocking, safe-area aware) */}
      {toast && (
        <div
          role="status"
          className="pointer-events-none fixed top-[calc(4.5rem+env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-[60] max-w-[90vw] rounded-xl bg-[#1A1A20]/95 backdrop-blur-md border border-white/15 px-4 py-2.5 text-xs font-medium text-[#F4F4F6] shadow-xl text-center"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
