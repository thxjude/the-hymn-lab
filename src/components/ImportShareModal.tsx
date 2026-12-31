import React, { useRef, useState } from 'react';
import {
  Check,
  Download,
  Link as LinkIcon,
  MusicDoubleNote,
  Plus,
  Upload,
  Xmark,
} from 'iconoir-react';
import { MoodId, Playlist, Track } from '../types/music';
import { MOODS, MOOD_MAP } from '../lib/moods';
import { probeAudioDuration, saveAudioBlob } from '../lib/audioDb';
import {
  draftsToTracks,
  exportVaultJson,
  ImportedTrackDraft,
  parseCsvPlaylist,
  parseJsonPlaylist,
  parseM3u,
  triggerFileDownload,
} from '../lib/playlistImport';
import { formatTime } from '../lib/lrc';

type Tab = 'audio' | 'url' | 'playlist' | 'vault';

interface Props {
  open: boolean;
  onClose: () => void;
  allTracks: Track[];
  allPlaylists: Playlist[];
  onAddTracks: (
    newTracks: Track[],
    targetPlaylistTitle?: string,
    mood?: MoodId,
    autoTagUploaded?: boolean,
  ) => void;
  onImportVault: (tracks: Track[], playlists: Playlist[]) => void;
  onNotify: (msg: string) => void;
}

export function ImportShareModal({
  open,
  onClose,
  allTracks,
  allPlaylists,
  onAddTracks,
  onImportVault,
  onNotify,
}: Props) {
  const [tab, setTab] = useState<Tab>('audio');
  const [defaultMood, setDefaultMood] = useState<MoodId>('calm');
  const [uploading, setUploading] = useState(false);
  const [autoTag, setAutoTag] = useState(true);

  // Direct URL form
  const [urlTitle, setUrlTitle] = useState('');
  const [urlArtist, setUrlArtist] = useState('');
  const [urlAlbum, setUrlAlbum] = useState('');
  const [urlSrc, setUrlSrc] = useState('');
  const [urlLrc, setUrlLrc] = useState('');

  // Playlist import preview
  const [importTitle, setImportTitle] = useState('Imported Playlist');
  const [drafts, setDrafts] = useState<ImportedTrackDraft[]>([]);
  const [importError, setImportError] = useState<string | null>(null);

  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const playlistInputRef = useRef<HTMLInputElement | null>(null);
  const vaultInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const isAudioFile = (file: File) =>
    file.type.startsWith('audio/') ||
    /\.(mp3|flac|wav|ogg|m4a|aac|webm|opus)$/i.test(file.name);

  const handleAudioFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const audioFiles = Array.from(files).filter(isAudioFile);
    if (audioFiles.length === 0) {
      onNotify('No supported audio files found in selection (MP3, FLAC, M4A, WAV, OGG).');
      return;
    }
    setUploading(true);
    try {
      const created: Track[] = [];
      for (const file of audioFiles) {
        const cleanName = file.name.replace(/\.(mp3|flac|wav|ogg|m4a|aac|webm|opus)$/i, '');
        const parts = cleanName.split(' - ');
        const artist = parts.length >= 2 ? parts[0].trim() : 'Local Upload';
        const title = parts.length >= 2 ? parts.slice(1).join(' - ').trim() : cleanName;
        const key = `blob-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        await saveAudioBlob(key, file);
        const duration = await probeAudioDuration(file);
        created.push({
          id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: title.slice(0, 120) || 'Untitled Audio',
          artist: artist.slice(0, 120),
          album: 'Device Vault',
          duration: duration || 0,
          mood: defaultMood,
          sourceType: 'local',
          localBlobKey: key,
          coverColor: MOOD_MAP[defaultMood].surfaceTint.replace('0.14', '1'),
          addedAt: Date.now(),
        });
      }
      onAddTracks(created, undefined, defaultMood, autoTag);
      onNotify(
        `Saved ${created.length} track${created.length > 1 ? 's' : ''} privately on this device${
          autoTag ? ' — fetching album metadata & covers…' : '.'
        }`,
      );
      onClose();
    } catch {
      onNotify('Could not save audio file to browser vault.');
    } finally {
      setUploading(false);
    }
  };

  const handleAddUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = urlSrc.trim();
    if (!urlTitle.trim() || (!trimmedUrl.startsWith('https://') && !trimmedUrl.startsWith('http://'))) {
      onNotify('Enter a track title and a valid HTTPS/HTTP audio URL.');
      return;
    }
    const track: Track = {
      id: `url-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: urlTitle.trim().slice(0, 120),
      artist: urlArtist.trim().slice(0, 120) || 'Direct Stream',
      album: urlAlbum.trim().slice(0, 120) || 'Web Audio',
      duration: 0,
      mood: defaultMood,
      sourceType: 'url',
      audioUrl: trimmedUrl,
      lrcLyrics: urlLrc.trim() || undefined,
      coverColor: '#1A1A20',
      addedAt: Date.now(),
    };
    onAddTracks([track]);
    setUrlTitle('');
    setUrlArtist('');
    setUrlAlbum('');
    setUrlSrc('');
    setUrlLrc('');
    onNotify(`Added "${track.title}" from direct stream URL.`);
    onClose();
  };

  const handlePlaylistFile = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    try {
      const text = await file.text();
      const lower = file.name.toLowerCase();
      const baseTitle = file.name.replace(/\.(m3u8?|csv|json|txt)$/i, '').replace(/[_-]+/g, ' ');
      setImportTitle(baseTitle || 'Imported Playlist');

      let parsed: ImportedTrackDraft[] = [];
      if (lower.endsWith('.m3u') || lower.endsWith('.m3u8') || text.includes('#EXTINF')) {
        parsed = parseM3u(text, defaultMood);
      } else if (lower.endsWith('.json')) {
        const res = parseJsonPlaylist(text, defaultMood);
        if (res.playlistTitle) setImportTitle(res.playlistTitle);
        parsed = res.tracks;
      } else {
        parsed = parseCsvPlaylist(text, defaultMood);
      }

      if (parsed.length === 0) {
        setImportError('No tracks detected. Check that your file is a valid M3U, M3U8, CSV, or JSON playlist export.');
      } else {
        setDrafts(parsed.slice(0, 100));
      }
    } catch {
      setImportError('Could not parse file. Ensure valid UTF-8 M3U, CSV, or JSON format.');
    }
  };

  const commitImportedPlaylist = () => {
    if (drafts.length === 0) return;
    const newTracks = draftsToTracks(drafts);
    onAddTracks(newTracks, importTitle.trim() || 'Imported Playlist', defaultMood);
    onNotify(`Imported "${importTitle}" (${newTracks.length} tracks).`);
    setDrafts([]);
    onClose();
  };

  const handleVaultImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text()) as { tracks?: Track[]; playlists?: Playlist[] };
      if (!Array.isArray(raw.tracks) || !Array.isArray(raw.playlists)) {
        onNotify('Invalid vault file. Expected a JSON backup exported from the hymn lab.');
        return;
      }
      onImportVault(raw.tracks, raw.playlists);
      onNotify(`Restored ${raw.playlists.length} playlists and ${raw.tracks.length} tracks from vault backup.`);
      onClose();
    } catch {
      onNotify('Could not read JSON vault backup.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/75 backdrop-blur-sm md:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-t-3xl md:rounded-2xl bg-[#121216] border border-white/10 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-white/8 flex items-start justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-lg sm:text-xl font-semibold text-[#F4F4F6]">Add Music &amp; Import</h2>
            <p className="mt-1 text-xs text-[#9494A0]">
              Files stay privately on your device. No uploads leave your browser.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#9494A0] hover:text-[#F4F4F6] hover:bg-white/5 cursor-pointer shrink-0"
            aria-label="Close modal"
          >
            <Xmark width={20} height={20} />
          </button>
        </div>

        {/* Segmented Tabs */}
        <div className="px-5 sm:px-6 pt-4 shrink-0">
          <div className="flex sm:grid sm:grid-cols-4 gap-1 p-1 rounded-xl bg-[#0A0A0C] border border-white/6 overflow-x-auto no-scrollbar">
            {([
              ['audio', 'Upload'],
              ['url', 'Stream URL'],
              ['playlist', 'Import List'],
              ['vault', 'JSON Vault'],
            ] as Array<[Tab, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`py-2 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tab === id
                    ? 'bg-[#1A1A20] text-[#F4F4F6]'
                    : 'text-[#9494A0] hover:text-[#F4F4F6]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-5 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] overflow-y-auto flex-1 space-y-5">
          {/* Default Mood selector for Audio / URL / Import */}
          {tab !== 'vault' && (
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <span className="text-xs text-[#9494A0]">Assign Mood</span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {MOODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setDefaultMood(m.id)}
                    className={`px-2.5 py-1 rounded-md text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      defaultMood === m.id
                        ? 'bg-[#E6D5B8] text-[#0A0A0C] font-medium'
                        : 'bg-[#1A1A20] text-[#9494A0] hover:text-[#F4F4F6]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'audio' && (
            <div className="space-y-4">
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleAudioFiles(e.dataTransfer.files);
                }}
                className="rounded-2xl border border-dashed border-white/15 bg-[#0A0A0C]/60 p-6 sm:p-8 text-center"
              >
                <Upload width={28} height={28} className="mx-auto text-[#E6D5B8]" strokeWidth={1.5} />
                <h3 className="mt-4 text-base font-medium text-[#F4F4F6]">
                  {uploading ? 'Saving audio to device vault…' : 'Drop audio files or choose a whole folder'}
                </h3>
                <p className="mt-1.5 text-xs text-[#9494A0] max-w-sm mx-auto">
                  Supports MP3, FLAC, WAV, OGG, M4A, and OPUS. Tip: name files{' '}
                  <span className="text-[#F4F4F6]/80">Artist - Title.mp3</span> for clean auto-tagging.
                </p>
                <input
                  ref={audioInputRef}
                  type="file"
                  accept="audio/*"
                  multiple
                  className="hidden"
                  onChange={(e) => handleAudioFiles(e.target.files)}
                />
                <input
                  ref={folderInputRef}
                  type="file"
                  accept="audio/*"
                  multiple
                  {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
                  className="hidden"
                  onChange={(e) => handleAudioFiles(e.target.files)}
                />
                <div className="mt-5 flex items-center justify-center gap-2.5 flex-wrap">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => audioInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium hover:bg-[#f0e3cb] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Plus width={15} height={15} />
                    Choose Audio Files
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => folderInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#1A1A20] border border-white/12 text-[#F4F4F6] text-xs font-medium hover:border-[#E6D5B8]/40 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Upload width={14} height={14} />
                    Upload Folder
                  </button>
                </div>
              </div>

              <label className="flex items-center justify-between gap-4 rounded-xl bg-[#0A0A0C]/70 border border-white/8 px-4 py-3 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-[#F4F4F6]">
                    Auto-tag &amp; fetch album covers (MusicBrainz)
                  </div>
                  <div className="text-[11px] text-[#9494A0]">
                    Looks up official artist, album title, and Cover Art Archive thumbnail after upload.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={autoTag}
                  onChange={(e) => setAutoTag(e.target.checked)}
                  className="accent-[#E6D5B8] h-4 w-4 shrink-0 cursor-pointer"
                />
              </label>
            </div>
          )}

          {tab === 'url' && (
            <form onSubmit={handleAddUrl} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs text-[#9494A0]">Track Title *</span>
                  <input
                    type="text"
                    required
                    value={urlTitle}
                    onChange={(e) => setUrlTitle(e.target.value)}
                    placeholder="Evening Prelude"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-[#F4F4F6] placeholder:text-[#9494A0]/50 focus:outline-none focus:border-[#E6D5B8]"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs text-[#9494A0]">Artist</span>
                  <input
                    type="text"
                    value={urlArtist}
                    onChange={(e) => setUrlArtist(e.target.value)}
                    placeholder="Artist name"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-[#F4F4F6] placeholder:text-[#9494A0]/50 focus:outline-none focus:border-[#E6D5B8]"
                  />
                </label>
              </div>
              <label className="block space-y-1.5">
                <span className="text-xs text-[#9494A0]">Direct HTTPS Audio URL *</span>
                <input
                  type="url"
                  required
                  value={urlSrc}
                  onChange={(e) => setUrlSrc(e.target.value)}
                  placeholder="https://example.com/audio/track.mp3"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-[#F4F4F6] placeholder:text-[#9494A0]/50 focus:outline-none focus:border-[#E6D5B8]"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs text-[#9494A0]">Optional Album</span>
                <input
                  type="text"
                  value={urlAlbum}
                  onChange={(e) => setUrlAlbum(e.target.value)}
                  placeholder="Single / Collection"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-[#F4F4F6] placeholder:text-[#9494A0]/50 focus:outline-none focus:border-[#E6D5B8]"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs text-[#9494A0]">Optional Time-Synced Lyrics (.lrc format)</span>
                <textarea
                  rows={3}
                  value={urlLrc}
                  onChange={(e) => setUrlLrc(e.target.value)}
                  placeholder="[00:00.00] First line of lyrics..."
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-xs font-mono text-[#F4F4F6] placeholder:text-[#9494A0]/50 focus:outline-none focus:border-[#E6D5B8]"
                />
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium hover:bg-[#f0e3cb] transition-colors cursor-pointer"
              >
                <LinkIcon width={15} height={15} />
                Add Stream Track
              </button>
            </form>
          )}

          {tab === 'playlist' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-dashed border-white/15 bg-[#0A0A0C]/60 p-6 text-center">
                <MusicDoubleNote width={26} height={26} className="mx-auto text-[#E6D5B8]" strokeWidth={1.5} />
                <h3 className="mt-3 text-sm font-medium text-[#F4F4F6]">
                  Import from Spotify, Apple Music, YouTube Music, or local M3U
                </h3>
                <p className="mt-1 text-xs text-[#9494A0] max-w-md mx-auto">
                  Upload any <span className="text-[#F4F4F6]/80">.m3u, .m3u8, .csv, or .json</span> playlist export. Tracks without direct audio URLs are saved as metadata until you attach a file or stream link.
                </p>
                <input
                  ref={playlistInputRef}
                  type="file"
                  accept=".m3u,.m3u8,.csv,.json,.txt"
                  className="hidden"
                  onChange={(e) => handlePlaylistFile(e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={() => playlistInputRef.current?.click()}
                  className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1A1A20] border border-white/10 text-xs font-medium text-[#F4F4F6] hover:border-[#E6D5B8]/40 transition-colors cursor-pointer"
                >
                  <Upload width={14} height={14} />
                  Select Playlist File
                </button>
              </div>

              {importError && (
                <p className="text-xs text-rose-300">{importError}</p>
              )}

              {drafts.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <input
                      type="text"
                      value={importTitle}
                      onChange={(e) => setImportTitle(e.target.value)}
                      className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-[#F4F4F6]"
                      placeholder="Playlist title"
                    />
                    <span className="text-xs font-mono tabular-nums text-[#9494A0]">
                      {drafts.length} tracks detected
                    </span>
                  </div>
                  <div className="max-h-52 overflow-y-auto divide-y divide-white/6 border border-white/8 rounded-xl bg-[#0A0A0C]/60">
                    {drafts.map((d) => (
                      <div key={d.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="text-[#F4F4F6] font-medium truncate">{d.title}</div>
                          <div className="text-[#9494A0] truncate">
                            {d.artist} · {MOOD_MAP[d.mood].label}
                          </div>
                        </div>
                        <span className="font-mono tabular-nums text-[#9494A0] shrink-0">
                          {formatTime(d.duration)}
                        </span>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={commitImportedPlaylist}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium hover:bg-[#f0e3cb] transition-colors cursor-pointer"
                  >
                    <Check width={15} height={15} />
                    Import {drafts.length} Tracks as Playlist
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === 'vault' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-[#0A0A0C] border border-white/8 p-5 space-y-2">
                <h3 className="text-sm font-semibold text-[#F4F4F6]">Export Open JSON Vault</h3>
                <p className="text-xs text-[#9494A0] leading-relaxed">
                  Download all your playlist collections, track metadata, mood tags, and synced `.lrc` lyrics in a clean open JSON file. Zero lock-in.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const json = exportVaultJson(allTracks, allPlaylists);
                    triggerFileDownload('the-hymn-lab-vault.json', json);
                    onNotify('Exported your open JSON vault backup.');
                  }}
                  className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E6D5B8] text-[#0A0A0C] text-xs font-medium hover:bg-[#f0e3cb] transition-colors cursor-pointer"
                >
                  <Download width={14} height={14} />
                  Download Vault JSON
                </button>
              </div>

              <div className="rounded-xl bg-[#0A0A0C] border border-white/8 p-5 space-y-2">
                <h3 className="text-sm font-semibold text-[#F4F4F6]">Restore Vault Backup</h3>
                <p className="text-xs text-[#9494A0] leading-relaxed">
                  Restore playlists and metadata from a previously exported <span className="text-[#F4F4F6]/80">the-hymn-lab-vault.json</span> file.
                </p>
                <input
                  ref={vaultInputRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => handleVaultImportFile(e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={() => vaultInputRef.current?.click()}
                  className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1A1A20] border border-white/10 text-xs font-medium text-[#F4F4F6] hover:border-[#E6D5B8]/40 transition-colors cursor-pointer"
                >
                  <Upload width={14} height={14} />
                  Import Vault JSON
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
