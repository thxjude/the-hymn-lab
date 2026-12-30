import { LrcLine } from '../types/music';

/** Parse standard .lrc timestamped lyrics into sorted lines. */
export function parseLrc(raw?: string): LrcLine[] {
  if (!raw || !raw.trim()) return [];
  const lines: LrcLine[] = [];
  const timeRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const row of raw.split(/\r?\n/)) {
    const matches = [...row.matchAll(timeRegex)];
    if (matches.length === 0) continue;
    const text = row.replace(timeRegex, '').trim();
    if (!text) continue;
    for (const m of matches) {
      const mins = parseInt(m[1], 10);
      const secs = parseInt(m[2], 10);
      const fracStr = m[3] ?? '0';
      const frac = parseInt(fracStr, 10) / Math.pow(10, fracStr.length);
      lines.push({ timeSec: mins * 60 + secs + frac, text });
    }
  }

  return lines.sort((a, b) => a.timeSec - b.timeSec);
}

/** Find index of the active lyric line for the current playback time. */
export function getActiveLyricIndex(lines: LrcLine[], currentTimeSec: number): number {
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].timeSec <= currentTimeSec + 0.15) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}

/** Format seconds into tabular mm:ss string. */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
