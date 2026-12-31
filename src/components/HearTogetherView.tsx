import React, { useEffect, useState } from 'react';
import { AppUser, isQuotaError, isSchemaMissingError } from '../lib/supabase';
import {
  Group,
  Heart,
  HalfMoon,
  LogOut,
  MusicNote,
  Play,
  Plus,
  QrCode,
  Refresh,
  Sparks,
  Trash,
  SeaWaves,
} from 'iconoir-react';
import {
  HearRoom,
  MoodId,
  ReactionKind,
  RoomListener,
  RoomQueueItem,
  RoomReaction,
  Track,
} from '../types/music';
import { MOODS, MOOD_MAP } from '../lib/moods';
import { fetchLiveRooms } from '../lib/cloudService';
import { formatTime } from '../lib/lrc';

interface Props {
  user: AppUser | null;
  onSignIn: () => Promise<void>;
  onSignInGuest: (displayName: string) => Promise<void>;
  onSignOut: () => Promise<void>;
  activeRoom: HearRoom | null;
  listeners: RoomListener[];
  queue: RoomQueueItem[];
  reactions: RoomReaction[];
  libraryTracks: Track[];
  currentTrack: Track | null;
  isOnline: boolean;
  onCreateRoom: (name: string, mood: MoodId) => Promise<void>;
  onJoinRoom: (roomId: string) => Promise<void>;
  onLeaveRoom: () => Promise<void>;
  onCloseRoom: () => Promise<void>;
  onAddToQueue: (track: Track) => Promise<void>;
  onRemoveQueueItem: (itemId: string) => Promise<void>;
  onPlayQueueItem: (item: RoomQueueItem) => Promise<void>;
  onSendReaction: (kind: ReactionKind) => Promise<void>;
  onShareRoom: (roomId: string, roomName: string) => void;
}

const RX_DEFS: Array<{ kind: ReactionKind; Icon: typeof Heart; label: string }> = [
  { kind: 'heart', Icon: Heart, label: 'Heart' },
  { kind: 'moon', Icon: HalfMoon, label: 'Calm' },
  { kind: 'spark', Icon: Sparks, label: 'Glow' },
  { kind: 'wave', Icon: SeaWaves, label: 'Vibe' },
  { kind: 'note', Icon: MusicNote, label: 'Note' },
];

export function HearTogetherView({
  user,
  onSignIn,
  onSignInGuest,
  onSignOut,
  activeRoom,
  listeners,
  queue,
  reactions,
  libraryTracks,
  currentTrack,
  isOnline,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onCloseRoom,
  onAddToQueue,
  onRemoveQueueItem,
  onPlayQueueItem,
  onSendReaction,
  onShareRoom,
}: Props) {
  const [rooms, setRooms] = useState<HearRoom[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [quotaHit, setQuotaHit] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomMood, setNewRoomMood] = useState<MoodId>('nocturne');
  const [joinCode, setJoinCode] = useState('');
  const [guestName, setGuestName] = useState('');
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [creating, setCreating] = useState(false);

  const loadRooms = async () => {
    if (!isOnline) return;
    setLoadingRooms(true);
    try {
      const list = await fetchLiveRooms();
      setRooms(list);
      setQuotaHit(false);
      setSchemaMissing(false);
    } catch (err) {
      if (isSchemaMissingError(err)) setSchemaMissing(true);
      else if (isQuotaError(err)) setQuotaHit(true);
    } finally {
      setLoadingRooms(false);
    }
  };

  useEffect(() => {
    if (!activeRoom) {
      loadRooms();
    }
  }, [activeRoom?.id, isOnline]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await onCreateRoom(newRoomName.trim() || `${MOOD_MAP[newRoomMood].label} Room`, newRoomMood);
      setNewRoomName('');
    } finally {
      setCreating(false);
    }
  };

  const handleJoinCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned) return;
    await onJoinRoom(cleaned);
    setJoinCode('');
  };

  // --- Active Room Console ---
  if (activeRoom) {
    const isHost = Boolean(user && user.uid === activeRoom.hostId);
    const mood = MOOD_MAP[activeRoom.mood] ?? MOOD_MAP.calm;

    return (
      <div className="space-y-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/8 pb-6">
          <div>
            <div className="text-xs text-[#E6D5B8]">
              Live Room · Code <span className="font-mono">{activeRoom.id}</span> · {mood.label}
            </div>
            <h1 className="mt-1.5 text-3xl font-semibold text-[#F4F4F6] tracking-tight">
              {activeRoom.name}
            </h1>
            <p className="mt-1 text-sm text-[#9494A0]">
              Hosted by {activeRoom.hostName}
              <span aria-hidden="true"> · </span>
              {isHost ? 'You control playback for everyone here' : 'Playback synced to host'}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => onShareRoom(activeRoom.id, activeRoom.name)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium hover:bg-[#f0e3cb] cursor-pointer whitespace-nowrap shrink-0"
            >
              <QrCode width={15} height={15} />
              Invite QR
            </button>
            {isHost ? (
              <button
                type="button"
                onClick={onCloseRoom}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1A1A20] border border-white/10 text-xs font-medium text-rose-300 hover:bg-rose-500/10 cursor-pointer whitespace-nowrap shrink-0"
              >
                End Room
              </button>
            ) : (
              <button
                type="button"
                onClick={onLeaveRoom}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1A1A20] border border-white/10 text-xs font-medium text-[#F4F4F6] hover:bg-white/10 cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogOut width={15} height={15} />
                Leave
              </button>
            )}
          </div>
        </div>

        {/* Now Playing Sync + Reactions */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 space-y-6">
            <div className="rounded-2xl bg-[#121216] border border-white/8 p-6">
              <div className="text-xs text-[#9494A0]">Currently Synced</div>
              <h2 className="mt-2 text-xl font-semibold text-[#F4F4F6]">
                {activeRoom.currentTrack?.title || currentTrack?.title || 'Waiting for host to press play'}
              </h2>
              <p className="mt-1 text-sm text-[#9494A0]">
                {activeRoom.currentTrack?.artist || currentTrack?.artist || 'Select a track from your library or queue below'}
              </p>

              {/* Reactions toolbar */}
              <div className="mt-5 pt-4 border-t border-white/8 flex items-center justify-between gap-4 flex-wrap">
                <span className="text-xs text-[#9494A0]">Send a quiet reaction</span>
                <div className="flex items-center gap-2">
                  {RX_DEFS.map(({ kind, Icon, label }) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => onSendReaction(kind)}
                      aria-label={`Send ${label} reaction`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-[#1A1A20] border border-white/10 text-[#9494A0] hover:text-[#E6D5B8] hover:border-[#E6D5B8]/40 transition-colors cursor-pointer"
                    >
                      <Icon width={17} height={17} />
                    </button>
                  ))}
                </div>
              </div>

              {reactions.length > 0 && (
                <div className="mt-4 space-y-1.5 text-xs text-[#9494A0]">
                  {reactions.slice(0, 4).map((rx) => (
                    <div key={rx.id} className="flex items-center justify-between">
                      <span>
                        <span className="text-[#F4F4F6]">{rx.senderName}</span> sent a {rx.kind}
                      </span>
                      <span className="font-mono tabular-nums">{formatTime(rx.trackTimeSec)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Room Queue */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-[#F4F4F6]">Shared Queue</h3>
                <span className="text-xs font-mono tabular-nums text-[#9494A0]">{queue.length} queued</span>
              </div>

              {queue.length === 0 ? (
                <div className="rounded-xl border border-white/8 bg-[#121216]/60 p-6 text-center text-xs text-[#9494A0]">
                  Queue is empty. Add any starter mood or direct stream track from the right panel.
                </div>
              ) : (
                <div className="divide-y divide-white/6 border-y border-white/8">
                  {queue.map((item) => (
                    <div
                      key={item.id}
                      className="py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#F4F4F6] truncate">{item.track.title}</div>
                        <div className="text-xs text-[#9494A0] truncate">
                          {item.track.artist} · added by {item.addedByName}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {isHost && (
                          <button
                            type="button"
                            onClick={() => onPlayQueueItem(item)}
                            className="p-2 rounded-lg text-[#E6D5B8] hover:bg-white/5 cursor-pointer"
                            aria-label="Play queued track"
                          >
                            <Play width={16} height={16} />
                          </button>
                        )}
                        {(isHost || user?.uid === item.addedBy) && (
                          <button
                            type="button"
                            onClick={() => onRemoveQueueItem(item.id)}
                            className="p-2 rounded-lg text-[#9494A0] hover:text-rose-300 hover:bg-white/5 cursor-pointer"
                            aria-label="Remove from queue"
                          >
                            <Trash width={15} height={15} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Listeners & Quick Add */}
          <div className="lg:col-span-5 space-y-6">
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F4F4F6]">
                <Group width={17} height={17} className="text-[#E6D5B8]" />
                Listening Now ({Math.max(1, listeners.length)})
              </div>
              <div className="divide-y divide-white/6 border-y border-white/8 text-sm">
                {listeners.length === 0 ? (
                  <div className="py-3 text-xs text-[#9494A0]">{activeRoom.hostName} · Host</div>
                ) : (
                  listeners.map((l) => (
                    <div key={l.uid} className="py-2.5 flex items-center justify-between text-xs">
                      <span className="text-[#F4F4F6]">{l.displayName}</span>
                      <span className="text-[#9494A0]">
                        {l.uid === activeRoom.hostId ? 'Host' : 'Listener'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-[#F4F4F6]">Add to Queue</h3>
              <div className="max-h-64 overflow-y-auto divide-y divide-white/6 border-y border-white/8">
                {libraryTracks.slice(0, 12).map((t) => (
                  <div key={t.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#F4F4F6] truncate">{t.title}</div>
                      <div className="text-[11px] text-[#9494A0] truncate">{t.artist}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onAddToQueue(t)}
                      className="p-1.5 rounded-lg text-[#E6D5B8] hover:bg-white/5 shrink-0 cursor-pointer"
                      aria-label={`Queue ${t.title}`}
                    >
                      <Plus width={16} height={16} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // --- Room Lobby ---
  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-[#F4F4F6]">Hear Together</h1>
          <p className="mt-1.5 text-sm text-[#9494A0] max-w-xl">
            Host a synchronized listening room with friends—event-driven free-tier sync with zero polling and instant QR invites.
          </p>
        </div>
        {user ? (
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs text-[#9494A0] truncate max-w-[140px]">
              {user.displayName}
            </span>
            <button
              type="button"
              onClick={onSignOut}
              className="px-3 py-1.5 rounded-lg bg-[#121216] border border-white/10 text-xs text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer whitespace-nowrap shrink-0"
            >
              Sign out
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto shrink-0">
            <input
              type="text"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="Your name"
              aria-label="Your listener name"
              className="flex-1 min-w-[130px] md:w-36 px-3 py-2.5 rounded-lg bg-[#121216] border border-white/10 text-xs text-[#F4F4F6] placeholder:text-[#9494A0]/50 focus:outline-none focus:border-[#E6D5B8]"
            />
            <button
              type="button"
              onClick={() => onSignInGuest(guestName.trim() || 'Listener')}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium hover:bg-[#f0e3cb] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Join as Guest
            </button>
            <button
              type="button"
              onClick={onSignIn}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#121216] border border-white/10 text-xs text-[#9494A0] hover:text-[#F4F4F6] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Google
            </button>
          </div>
        )}
      </div>

      {schemaMissing && (
        <div className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-100 leading-relaxed">
          Database tables aren&rsquo;t created yet. Open your Supabase Dashboard &rarr; <strong>SQL Editor</strong>, paste and run <span className="font-mono">supabase_schema.sql</span>, and enable <strong>Anonymous Sign-Ins</strong> under Authentication &rarr; Providers.
        </div>
      )}

      {(!isOnline || quotaHit) && (
        <div className="rounded-xl border border-amber-400/20 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
          {!isOnline
            ? 'You are offline. Local playback, ambient mixer, and Zero-DB QR capsules remain fully available.'
            : 'Free cloud limit reached right now. Local listening and Zero-DB QR capsules continue working uninterrupted.'}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Create Room */}
        <form
          onSubmit={handleCreate}
          className="lg:col-span-6 rounded-2xl bg-[#121216] border border-white/8 p-6 space-y-4"
        >
          <h2 className="text-lg font-semibold text-[#F4F4F6]">Start a Room</h2>
          <label className="block space-y-1.5">
            <span className="text-xs text-[#9494A0]">Room Name</span>
            <input
              type="text"
              value={newRoomName}
              onChange={(e) => setNewRoomName(e.target.value)}
              placeholder="Midnight Vinyl Session"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-[#F4F4F6] placeholder:text-[#9494A0]/50 focus:outline-none focus:border-[#E6D5B8]"
            />
          </label>
          <div className="space-y-1.5">
            <span className="text-xs text-[#9494A0]">Opening Mood</span>
            <div className="flex flex-wrap gap-1.5">
              {MOODS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setNewRoomMood(m.id)}
                  className={`px-2.5 py-1 rounded-md text-xs transition-colors cursor-pointer ${
                    newRoomMood === m.id
                      ? 'bg-[#E6D5B8] text-[#0A0A0C] font-medium'
                      : 'bg-[#1A1A20] text-[#9494A0] hover:text-[#F4F4F6]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <button
            type="submit"
            disabled={creating || !isOnline}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium hover:bg-[#f0e3cb] transition-colors cursor-pointer disabled:opacity-50"
          >
            <Plus width={15} height={15} />
            {user ? (creating ? 'Creating…' : 'Create Live Room') : 'Sign In & Create Room'}
          </button>
        </form>

        {/* Join by Code */}
        <form
          onSubmit={handleJoinCode}
          className="lg:col-span-6 rounded-2xl bg-[#121216] border border-white/8 p-6 flex flex-col justify-between gap-4"
        >
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-[#F4F4F6]">Join by Room Code</h2>
            <p className="text-xs text-[#9494A0]">
              Enter the 6-character code shared by a friend or scan their Invite QR code to jump right in.
            </p>
            <input
              type="text"
              maxLength={8}
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="A7K9P2"
              className="w-full px-4 py-3 rounded-lg bg-[#0A0A0C] border border-white/10 text-lg font-mono tracking-[0.25em] text-[#F4F4F6] placeholder:text-[#9494A0]/40 focus:outline-none focus:border-[#E6D5B8]"
            />
          </div>
          <button
            type="submit"
            disabled={!joinCode.trim() || !isOnline}
            className="self-start px-5 py-2.5 rounded-lg bg-[#1A1A20] border border-white/12 text-xs font-medium text-[#F4F4F6] hover:border-[#E6D5B8]/40 transition-colors cursor-pointer disabled:opacity-50"
          >
            Join Room
          </button>
        </form>
      </div>

      {/* Live Public Rooms */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[#F4F4F6]">Open Rooms</h2>
          <button
            type="button"
            onClick={loadRooms}
            disabled={loadingRooms || !isOnline}
            className="inline-flex items-center gap-1.5 text-xs text-[#9494A0] hover:text-[#F4F4F6] cursor-pointer disabled:opacity-50"
          >
            <Refresh width={14} height={14} />
            Refresh
          </button>
        </div>

        {loadingRooms ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-28 rounded-xl bg-[#121216] border border-white/6 animate-pulse" />
            ))}
          </div>
        ) : rooms.length === 0 ? (
          <div className="rounded-xl border border-white/8 bg-[#121216]/50 p-8 text-center text-sm text-[#9494A0]">
            No live rooms open right now. Start the first one above and share its QR code.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {rooms.map((room) => (
              <button
                key={room.id}
                type="button"
                onClick={() => onJoinRoom(room.id)}
                className="text-left rounded-xl bg-[#121216] border border-white/8 p-5 hover:border-[#E6D5B8]/40 transition-colors cursor-pointer"
              >
                <div className="text-xs text-[#9494A0]">
                  {MOOD_MAP[room.mood]?.label || 'Calm'} · <span className="font-mono">{room.id}</span>
                </div>
                <div className="mt-1.5 text-base font-semibold text-[#F4F4F6] truncate">{room.name}</div>
                <div className="mt-2 text-xs text-[#9494A0] truncate">
                  {room.currentTrack ? `${room.currentTrack.title} · ${room.hostName}` : `Hosted by ${room.hostName}`}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
