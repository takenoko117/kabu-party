/**
 * 効果音。jsfxr で波形をその場で作り、Howler.js で鳴らす（音のファイルは持たない）。
 * 毎回同じ音になるよう、jsfxr の乱数プリセットは使わず、パラメータを直接書く。
 */
import { Howl, Howler } from 'howler';
import { sfxr } from 'jsfxr';

type SfxrDef = Record<string, number>;

/** jsfxr のパラメータの初期値（sfxr.js の Params と同じ） */
const BASE: SfxrDef = {
  wave_type: 0,
  p_env_attack: 0,
  p_env_sustain: 0.3,
  p_env_punch: 0,
  p_env_decay: 0.4,
  p_base_freq: 0.3,
  p_freq_limit: 0,
  p_freq_ramp: 0,
  p_freq_dramp: 0,
  p_vib_strength: 0,
  p_vib_speed: 0,
  p_arp_mod: 0,
  p_arp_speed: 0,
  p_duty: 0,
  p_duty_ramp: 0,
  p_repeat_speed: 0,
  p_pha_offset: 0,
  p_pha_ramp: 0,
  p_lpf_freq: 1,
  p_lpf_ramp: 0,
  p_lpf_resonance: 0,
  p_hpf_freq: 0,
  p_hpf_ramp: 0,
  sound_vol: 0.5,
  sample_rate: 44100,
  sample_size: 16,
};

const SQUARE = 0;
const SAW = 1;
const SINE = 2;
const NOISE = 3;

/** 鳴らす音の一覧（名前 → jsfxr のパラメータ） */
const DEFS = {
  jump: { wave_type: SQUARE, p_base_freq: 0.32, p_freq_ramp: 0.22, p_duty: 0.45, p_env_sustain: 0.08, p_env_decay: 0.18, p_lpf_freq: 0.8, sound_vol: 0.35 },
  land: { wave_type: NOISE, p_base_freq: 0.09, p_freq_ramp: -0.05, p_env_sustain: 0.03, p_env_decay: 0.14, p_lpf_freq: 0.4, sound_vol: 0.45 },
  thud: { wave_type: NOISE, p_base_freq: 0.06, p_freq_ramp: -0.1, p_env_sustain: 0.06, p_env_decay: 0.3, p_env_punch: 0.5, p_lpf_freq: 0.35, sound_vol: 0.7 },
  hurt: { wave_type: SAW, p_base_freq: 0.55, p_freq_ramp: -0.42, p_env_sustain: 0.06, p_env_decay: 0.3, p_env_punch: 0.45, p_lpf_freq: 0.75, sound_vol: 0.6 },
  charge: { wave_type: SINE, p_base_freq: 0.22, p_freq_ramp: 0.28, p_vib_strength: 0.25, p_vib_speed: 0.55, p_env_attack: 0.1, p_env_sustain: 0.6, p_env_decay: 0.05, sound_vol: 0.3 },
  laser: { wave_type: SAW, p_base_freq: 0.78, p_freq_ramp: -0.32, p_duty: 0.3, p_env_sustain: 0.12, p_env_decay: 0.22, p_hpf_freq: 0.12, p_lpf_freq: 0.85, sound_vol: 0.4 },
  zap: { wave_type: NOISE, p_base_freq: 0.5, p_freq_ramp: -0.25, p_env_sustain: 0.03, p_env_decay: 0.16, sound_vol: 0.3 },
  explode: { wave_type: NOISE, p_base_freq: 0.13, p_freq_ramp: -0.08, p_env_sustain: 0.32, p_env_decay: 0.55, p_env_punch: 0.6, p_pha_offset: 0.15, p_pha_ramp: -0.1, sound_vol: 0.8 },
  boom: { wave_type: NOISE, p_base_freq: 0.07, p_freq_ramp: -0.06, p_env_sustain: 0.4, p_env_decay: 0.75, p_env_punch: 0.7, p_lpf_freq: 0.55, sound_vol: 0.9 },
  pickup: { wave_type: SQUARE, p_base_freq: 0.45, p_arp_mod: 0.45, p_arp_speed: 0.62, p_duty: 0.5, p_env_sustain: 0.05, p_env_decay: 0.3, p_env_punch: 0.4, sound_vol: 0.35 },
  heart: { wave_type: SINE, p_base_freq: 0.32, p_freq_ramp: 0.18, p_repeat_speed: 0.52, p_env_sustain: 0.28, p_env_decay: 0.32, p_env_punch: 0.3, sound_vol: 0.45 },
  punch: { wave_type: NOISE, p_base_freq: 0.36, p_freq_ramp: -0.32, p_env_sustain: 0.03, p_env_decay: 0.17, p_env_punch: 0.75, p_lpf_freq: 0.7, sound_vol: 0.75 },
  whiff: { wave_type: NOISE, p_base_freq: 0.62, p_freq_ramp: -0.2, p_env_attack: 0.05, p_env_sustain: 0.02, p_env_decay: 0.1, p_hpf_freq: 0.3, sound_vol: 0.25 },
  out: { wave_type: SAW, p_base_freq: 0.42, p_freq_ramp: -0.18, p_freq_dramp: -0.02, p_vib_strength: 0.3, p_vib_speed: 0.5, p_env_sustain: 0.35, p_env_decay: 0.6, p_lpf_freq: 0.7, sound_vol: 0.55 },
  gulp: { wave_type: SQUARE, p_base_freq: 0.3, p_freq_ramp: -0.38, p_repeat_speed: 0.42, p_duty: 0.6, p_env_sustain: 0.2, p_env_decay: 0.4, p_lpf_freq: 0.6, sound_vol: 0.55 },
  blip: { wave_type: SQUARE, p_base_freq: 0.5, p_duty: 0.5, p_env_sustain: 0.08, p_env_decay: 0.1, sound_vol: 0.35 },
  go: { wave_type: SQUARE, p_base_freq: 0.6, p_arp_mod: 0.3, p_arp_speed: 0.5, p_duty: 0.5, p_env_sustain: 0.2, p_env_decay: 0.35, p_env_punch: 0.3, sound_vol: 0.4 },
  alarm: { wave_type: SQUARE, p_base_freq: 0.55, p_vib_strength: 0.5, p_vib_speed: 0.62, p_duty: 0.4, p_env_sustain: 0.45, p_env_decay: 0.1, p_lpf_freq: 0.8, sound_vol: 0.35 },
  spawn: { wave_type: SAW, p_base_freq: 0.2, p_freq_ramp: 0.06, p_vib_strength: 0.4, p_vib_speed: 0.3, p_env_attack: 0.2, p_env_sustain: 0.3, p_env_decay: 0.4, p_lpf_freq: 0.5, sound_vol: 0.45 },
  click: { wave_type: SQUARE, p_base_freq: 0.7, p_duty: 0.5, p_env_sustain: 0.02, p_env_decay: 0.06, sound_vol: 0.25 },
  puff: { wave_type: SINE, p_base_freq: 0.4, p_freq_ramp: -0.3, p_env_sustain: 0.1, p_env_decay: 0.25, sound_vol: 0.3 },
  rocket: { wave_type: NOISE, p_base_freq: 0.3, p_freq_ramp: 0.1, p_env_attack: 0.02, p_env_sustain: 0.15, p_env_decay: 0.3, p_hpf_freq: 0.05, sound_vol: 0.45 },
  win: { wave_type: SQUARE, p_base_freq: 0.4, p_arp_mod: 0.35, p_arp_speed: 0.42, p_repeat_speed: 0.5, p_duty: 0.45, p_env_sustain: 0.4, p_env_decay: 0.5, sound_vol: 0.4 },
  thump: { wave_type: SINE, p_base_freq: 0.12, p_freq_ramp: -0.15, p_env_sustain: 0.04, p_env_decay: 0.15, p_env_punch: 0.4, sound_vol: 0.75 },
} satisfies Record<string, Partial<SfxrDef>>;

export type SfxName = keyof typeof DEFS;

export interface PlayOpts {
  /** 音量の倍率（0〜1） */
  vol?: number;
  /** 左右（-1〜1） */
  pan?: number;
  /** 再生速度（音の高さ） */
  rate?: number;
}

export class Sfx {
  private readonly howls = new Map<SfxName, Howl>();
  private volume = 0.8;

  constructor() {
    for (const [name, def] of Object.entries(DEFS) as [SfxName, Partial<SfxrDef>][]) {
      const wave = sfxr.toWave({ ...BASE, ...def } as SfxrDef);
      this.howls.set(name, new Howl({ src: [wave.dataURI], format: ['wav'], preload: true }));
    }
  }

  setVolume(v: number): void {
    this.volume = v;
  }

  play(name: SfxName, opts: PlayOpts = {}): void {
    const h = this.howls.get(name);
    if (!h || this.volume <= 0) return;
    const id = h.play();
    h.volume(Math.max(0, Math.min(1, (opts.vol ?? 1) * this.volume)), id);
    if (opts.pan !== undefined) h.stereo(Math.max(-1, Math.min(1, opts.pan)), id);
    if (opts.rate !== undefined) h.rate(opts.rate, id);
  }
}

/** ブラウザの自動再生の制限を、最初の操作で解く */
export function unlockAudio(): void {
  const ctx = Howler.ctx;
  if (ctx && ctx.state === 'suspended') void ctx.resume();
}
