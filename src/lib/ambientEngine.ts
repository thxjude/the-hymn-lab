import { AmbientLevels } from '../types/music';

/**
 * 100% client-side Web Audio procedural ambient mixer.
 * Zero external audio downloads, zero CORS failures, works completely offline.
 */

interface ChannelNodes {
  gain: GainNode;
  cleanup: () => void;
}

export const ZERO_AMBIENT: AmbientLevels = {
  rain: 0,
  vinyl: 0,
  wind: 0,
  thunder: 0,
  drone: 0,
};

export class AmbientSynthEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private channels: Partial<Record<keyof AmbientLevels, ChannelNodes>> = {};
  private levels: AmbientLevels = { ...ZERO_AMBIENT };
  private muted = false;

  attach(ctx: AudioContext, destination: AudioNode) {
    if (this.ctx === ctx && this.masterGain) return;
    this.ctx = ctx;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.72;
    this.masterGain.connect(destination);
    this.applyLevels(this.levels);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.08);
    }
  }

  setLevels(next: AmbientLevels) {
    this.levels = { ...next };
    this.applyLevels(this.levels);
  }

  private applyLevels(levels: AmbientLevels) {
    if (!this.ctx || !this.masterGain) return;
    const keys: Array<keyof AmbientLevels> = ['rain', 'vinyl', 'wind', 'thunder', 'drone'];
    for (const key of keys) {
      const value = Math.max(0, Math.min(1, levels[key] ?? 0));
      if (value > 0.005) {
        if (!this.channels[key]) {
          this.channels[key] = this.createChannel(key, this.ctx, this.masterGain);
        }
        const scaled = key === 'drone' ? value * 0.2 : key === 'thunder' ? value * 0.55 : value * 0.35;
        this.channels[key]!.gain.gain.setTargetAtTime(scaled, this.ctx.currentTime, 0.22);
      } else if (this.channels[key]) {
        const ch = this.channels[key]!;
        ch.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.18);
        window.setTimeout(() => {
          if ((this.levels[key] ?? 0) <= 0.005 && this.channels[key] === ch) {
            ch.cleanup();
            delete this.channels[key];
          }
        }, 700);
      }
    }
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number, kind: 'pink' | 'brown' | 'white'): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const out = buffer.getChannelData(c);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      let lastOut = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        if (kind === 'white') {
          out[i] = white * 0.6;
        } else if (kind === 'pink') {
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.08;
          b6 = white * 0.115926;
        } else {
          out[i] = (lastOut + 0.02 * white) / 1.02;
          lastOut = out[i];
          out[i] *= 2.4;
        }
      }
    }
    return buffer;
  }

  private createChannel(key: keyof AmbientLevels, ctx: AudioContext, dest: AudioNode): ChannelNodes {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(dest);

    if (key === 'rain') {
      const src = ctx.createBufferSource();
      src.buffer = this.createNoiseBuffer(ctx, 4, 'pink');
      src.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 650;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 4200;
      src.connect(hp).connect(lp).connect(gain);
      src.start();
      return {
        gain,
        cleanup: () => {
          src.stop();
          src.disconnect();
          gain.disconnect();
        },
      };
    }

    if (key === 'vinyl') {
      const buffer = ctx.createBuffer(2, ctx.sampleRate * 4, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const out = buffer.getChannelData(c);
        for (let i = 0; i < out.length; i++) {
          const r = Math.random();
          // Sparse warm vinyl dust pops + subtle bed hiss
          out[i] = r > 0.99935 ? (Math.random() * 2 - 1) * 0.85 : (Math.random() * 2 - 1) * 0.028;
        }
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2100;
      bp.Q.value = 0.7;
      src.connect(bp).connect(gain);
      src.start();
      return {
        gain,
        cleanup: () => {
          src.stop();
          src.disconnect();
          gain.disconnect();
        },
      };
    }

    if (key === 'wind') {
      const src = ctx.createBufferSource();
      src.buffer = this.createNoiseBuffer(ctx, 6, 'brown');
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 320;
      bp.Q.value = 2.2;
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.type = 'sine';
      lfo.frequency.value = 0.11;
      lfoGain.gain.value = 180;
      lfo.connect(lfoGain).connect(bp.frequency);
      src.connect(bp).connect(gain);
      src.start();
      lfo.start();
      return {
        gain,
        cleanup: () => {
          src.stop();
          lfo.stop();
          src.disconnect();
          lfo.disconnect();
          gain.disconnect();
        },
      };
    }

    if (key === 'thunder') {
      const src = ctx.createBufferSource();
      src.buffer = this.createNoiseBuffer(ctx, 8, 'brown');
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 115;
      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0.5;
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 0.065;
      lfoGain.gain.value = 0.35;
      lfo.connect(lfoGain).connect(rumbleGain.gain);
      src.connect(lp).connect(rumbleGain).connect(gain);
      src.start();
      lfo.start();
      return {
        gain,
        cleanup: () => {
          src.stop();
          lfo.stop();
          src.disconnect();
          lfo.disconnect();
          gain.disconnect();
        },
      };
    }

    // Warm harmonic drone (root + fifth + gentle octave)
    const freqs = [110, 164.81, 220];
    const oscs: OscillatorNode[] = [];
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    lp.connect(gain);

    freqs.forEach((hz, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 1 ? 'triangle' : 'sine';
      osc.frequency.value = hz;
      const subGain = ctx.createGain();
      subGain.gain.value = idx === 0 ? 0.55 : idx === 1 ? 0.25 : 0.16;
      osc.connect(subGain).connect(lp);
      osc.start();
      oscs.push(osc);
    });

    return {
      gain,
      cleanup: () => {
        oscs.forEach((o) => {
          o.stop();
          o.disconnect();
        });
        lp.disconnect();
        gain.disconnect();
      },
    };
  }

  dispose() {
    Object.values(this.channels).forEach((ch) => ch?.cleanup());
    this.channels = {};
    this.masterGain?.disconnect();
    this.masterGain = null;
    this.ctx = null;
  }
}
