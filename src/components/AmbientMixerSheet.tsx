import { Cloud, Rain, SoundHigh, SoundOff, Wind, Xmark, CompactDisc } from 'iconoir-react';
import { AmbientLevels } from '../types/music';
import { ZERO_AMBIENT } from '../lib/ambientEngine';

interface Props {
  open: boolean;
  onClose: () => void;
  levels: AmbientLevels;
  onChange: (next: AmbientLevels) => void;
}

const CHANNELS: Array<{
  key: keyof AmbientLevels;
  label: string;
  desc: string;
  Icon: typeof Rain;
}> = [
  { key: 'rain', label: 'Rain', desc: 'Soft filtered pink rain on glass', Icon: Rain },
  { key: 'vinyl', label: 'Vinyl Crackle', desc: 'Warm dusty needle texture', Icon: CompactDisc },
  { key: 'wind', label: 'Soft Wind', desc: 'Slow drifting coastal air', Icon: Wind },
  { key: 'thunder', label: 'Distant Thunder', desc: 'Deep low rumble on the horizon', Icon: Cloud },
  { key: 'drone', label: 'Warm Drone', desc: 'Quiet harmonic fifth bed', Icon: SoundHigh },
];

const PRESETS: Array<{ label: string; levels: AmbientLevels }> = [
  { label: 'Quiet Study', levels: { rain: 0.2, vinyl: 0.28, wind: 0, thunder: 0, drone: 0.16 } },
  { label: 'Rainy Night', levels: { rain: 0.55, vinyl: 0.16, wind: 0.18, thunder: 0.34, drone: 0.14 } },
  { label: 'Chapel Air', levels: { rain: 0.08, vinyl: 0.06, wind: 0.12, thunder: 0, drone: 0.45 } },
  { label: 'Clear All', levels: ZERO_AMBIENT },
];

export function AmbientMixerSheet({ open, onClose, levels, onChange }: Props) {
  if (!open) return null;

  const isAnyActive = Object.values(levels).some((v) => v > 0.01);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/70 backdrop-blur-sm md:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[86dvh] overflow-y-auto rounded-t-3xl md:rounded-2xl bg-[#121216] border border-white/10 p-5 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:pb-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 rounded-full bg-white/15 mx-auto mb-4 md:hidden" />

        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-[#F4F4F6]">Ambient Mixer</h2>
            <p className="mt-1 text-xs text-[#9494A0]">
              Synthesized live on your device — zero bandwidth, works offline underneath any song.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#9494A0] hover:text-[#F4F4F6] hover:bg-white/5 cursor-pointer"
            aria-label="Close ambient mixer"
          >
            <Xmark width={20} height={20} />
          </button>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => onChange(preset.levels)}
              className="px-3 py-1.5 rounded-lg border border-white/10 bg-[#1A1A20] text-xs font-medium text-[#F4F4F6]/90 hover:border-[#E6D5B8]/40 hover:text-[#E6D5B8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="mt-6 space-y-5">
          {CHANNELS.map(({ key, label, desc, Icon }) => {
            const val = levels[key] ?? 0;
            const pct = Math.round(val * 100);
            return (
              <div key={key} className="space-y-2">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className={val > 0.01 ? 'text-[#E6D5B8]' : 'text-[#9494A0]'}>
                      <Icon width={18} height={18} strokeWidth={1.6} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#F4F4F6] truncate">{label}</div>
                      <div className="text-xs text-[#9494A0] truncate">{desc}</div>
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-xs text-[#9494A0] w-9 text-right">
                    {pct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={val}
                  aria-label={`${label} ambient level`}
                  onChange={(e) => onChange({ ...levels, [key]: parseFloat(e.target.value) })}
                  className="hymn-slider w-full"
                />
              </div>
            );
          })}
        </div>

        <div className="mt-6 pt-4 border-t border-white/8 flex items-center justify-between">
          <span className="text-xs text-[#9494A0]">
            {isAnyActive ? 'Layers active under current playback' : 'All ambient layers silent'}
          </span>
          {isAnyActive && (
            <button
              type="button"
              onClick={() => onChange(ZERO_AMBIENT)}
              className="inline-flex items-center gap-1.5 text-xs text-[#E6D5B8] hover:underline cursor-pointer"
            >
              <SoundOff width={14} height={14} />
              Silence All
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
