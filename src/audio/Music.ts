/**
 * BGM。Howler.js の AudioContext の上で、自前の小さなシーケンサーが曲を鳴らす（音のファイルは持たない）。
 * 曲は「たのしい（ふだん）」「こわい（見つかったとき）」「タイトル」の 3 つ。切り替えはクロスフェード。
 * 青鬼に追われているときは、心臓の音を重ねる（近いほど速い）。
 */
import { Howler } from 'howler';

export type Mood = 'title' | 'happy' | 'scary' | 'none';

interface Song {
  bpm: number;
  /** 1 小節 8 ステップ（8 分音符）。null は休み */
  lead: (number | null)[];
  bass: (number | null)[];
  /** 和音（ステップごと。null は休み） */
  chords: (number[] | null)[];
  /** 'k' キック 's' スネア 'h' ハイハット 't' タム。1 ステップに複数可 */
  drums: string[];
  leadWave: OscillatorType;
  leadVol: number;
  swing: number;
}

const _ = null;

/** たのしい曲（ハ長調・跳ねるリズム） */
const HAPPY: Song = (() => {
  const lead = [
    72, _, 76, 79, 76, _, 74, 72,
    74, _, 71, 74, 79, _, 77, 74,
    72, _, 76, 81, 79, 76, 74, 72,
    77, _, 76, 74, 72, _, _, _,
    79, _, 79, 81, 79, 76, 72, _,
    74, _, 74, 76, 74, 71, 67, _,
    69, 72, 76, _, 77, 76, 74, 72,
    74, _, 67, _, 71, _, 74, _,
  ];
  const roots = [48, 43, 45, 41, 48, 43, 45, 43];
  const triads: Record<number, number[]> = { 48: [60, 64, 67], 43: [59, 62, 67], 45: [60, 64, 69], 41: [60, 65, 69] };
  const bass: (number | null)[] = [];
  const chords: (number[] | null)[] = [];
  const drums: string[] = [];
  for (const r of roots) {
    bass.push(r - 12, _, r, _, r - 5, _, r, r - 5);
    for (let s = 0; s < 8; s++) {
      chords.push(s % 2 === 1 ? triads[r] : null);
      drums.push((s % 4 === 0 ? 'k' : '') + (s % 4 === 2 ? 's' : '') + 'h');
    }
  }
  return { bpm: 138, lead, bass, chords, drums, leadWave: 'square', leadVol: 0.07, swing: 0.12 };
})();

/** こわい曲（イ短調・半音でじわじわ） */
const SCARY: Song = (() => {
  const lead = [
    81, _, _, 80, _, _, 79, _,
    _, _, 75, _, 76, _, _, _,
    81, _, _, 80, _, _, 84, _,
    83, _, 82, _, 81, _, _, _,
  ];
  const bassBar = [45, 45, 57, 45, 56, 45, 55, 45];
  const bass: (number | null)[] = [];
  const chords: (number[] | null)[] = [];
  const drums: string[] = [];
  for (let b = 0; b < 4; b++) {
    const shift = b === 3 ? 1 : 0;
    for (let s = 0; s < 8; s++) {
      bass.push(bassBar[s] + shift);
      chords.push(s === 0 ? [57 + shift, 60 + shift, 63 + shift] : null);
      drums.push((s === 0 || s === 3 || s === 4 ? 'k' : '') + (s === 2 || s === 6 ? 't' : '') + (s % 2 === 1 ? 'h' : ''));
    }
  }
  return { bpm: 168, lead, bass, chords, drums, leadWave: 'sawtooth', leadVol: 0.045, swing: 0 };
})();

/** タイトル（たのしい曲をゆっくり、太鼓少なめ） */
const TITLE: Song = { ...HAPPY, bpm: 112, drums: HAPPY.drums.map((d) => d.replace('s', '').replace('h', '')), leadWave: 'triangle', leadVol: 0.1, swing: 0.15 };

const SONGS: Record<Exclude<Mood, 'none'>, Song> = { title: TITLE, happy: HAPPY, scary: SCARY };

interface Track {
  song: Song;
  gain: GainNode;
  step: number;
  next: number;
  active: boolean;
}

function mtof(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

export class Music {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private readonly tracks = new Map<Mood, Track>();
  private mood: Mood = 'none';
  private timer: number | null = null;
  private volume = 0.55;
  private heartRate = 0;
  private nextBeat = 0;

  /** 最初の操作のあとに呼ぶ（AudioContext が使えるようになってから） */
  private ensure(): boolean {
    if (this.ctx) return true;
    const ctx = Howler.ctx;
    if (!ctx) return false;
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = this.volume;
    this.out.connect(Howler.masterGain ?? ctx.destination);
    // ドラム用のノイズ
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    for (const [mood, song] of Object.entries(SONGS) as [Mood, Song][]) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(this.out);
      this.tracks.set(mood, { song, gain, step: 0, next: 0, active: false });
    }
    this.timer = window.setInterval(() => this.schedule(), 25);
    return true;
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.out && this.ctx) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  setMood(mood: Mood, fade = 0.8): void {
    if (!this.ensure() || mood === this.mood) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    for (const [m, t] of this.tracks) {
      if (m === mood) {
        if (!t.active) {
          // 頭から始める
          t.step = 0;
          t.next = now + 0.05;
          t.active = true;
        }
        t.gain.gain.cancelScheduledValues(now);
        t.gain.gain.setTargetAtTime(1, now, fade / 4);
      } else if (t.active) {
        t.gain.gain.cancelScheduledValues(now);
        t.gain.gain.setTargetAtTime(0, now, fade / 4);
        const track = t;
        window.setTimeout(() => {
          if (this.mood !== m) track.active = false;
        }, fade * 1000 + 200);
      }
    }
    this.mood = mood;
  }

  /** 心臓の音（0 = なし、1 = いちばん速い） */
  setHeartbeat(rate: number): void {
    this.heartRate = rate;
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const ahead = ctx.currentTime + 0.12;
    for (const t of this.tracks.values()) {
      if (!t.active) continue;
      const stepDur = 60 / t.song.bpm / 2;
      // 遅れすぎたら追いつく（タブが裏に回っていたときなど）
      if (t.next < ctx.currentTime - 0.5) t.next = ctx.currentTime + 0.02;
      while (t.next < ahead) {
        const swing = t.step % 2 === 1 ? t.song.swing * stepDur : 0;
        this.playStep(t, t.next + swing, stepDur);
        t.next += stepDur;
        t.step = (t.step + 1) % t.song.lead.length;
      }
    }
    if (this.heartRate > 0.01) {
      if (this.nextBeat < ctx.currentTime) this.nextBeat = ctx.currentTime + 0.05;
      while (this.nextBeat < ahead) {
        const period = 0.95 - 0.55 * this.heartRate;
        const v = 0.35 + 0.5 * this.heartRate;
        this.kick(this.out!, this.nextBeat, v, 70);
        this.kick(this.out!, this.nextBeat + 0.16, v * 0.7, 62);
        this.nextBeat += period;
      }
    }
  }

  private playStep(t: Track, time: number, stepDur: number): void {
    const s = t.song;
    const i = t.step;
    const dest = t.gain;
    const lead = s.lead[i % s.lead.length];
    if (lead !== null) {
      // 次の音までのばす
      let len = 1;
      while (len < 4 && s.lead[(i + len) % s.lead.length] === null) len++;
      this.tone(dest, time, mtof(lead), stepDur * len * 0.9, s.leadWave, s.leadVol, 2600);
      // ほんの少しずらした音を重ねて厚みを出す
      this.tone(dest, time, mtof(lead) * 1.004, stepDur * len * 0.9, 'triangle', s.leadVol * 0.6, 4000);
    }
    const bass = s.bass[i % s.bass.length];
    if (bass !== null) this.tone(dest, time, mtof(bass), stepDur * 0.85, 'triangle', 0.16, 900);
    const ch = s.chords[i % s.chords.length];
    if (ch) for (const n of ch) this.tone(dest, time, mtof(n), stepDur * 0.5, 'square', 0.018, 1600);
    const dr = s.drums[i % s.drums.length];
    if (dr.includes('k')) this.kick(dest, time, 0.5, 120);
    if (dr.includes('s')) this.snare(dest, time, 0.22);
    if (dr.includes('h')) this.hat(dest, time, 0.05);
    if (dr.includes('t')) this.kick(dest, time, 0.3, 190);
  }

  private tone(dest: AudioNode, time: number, freq: number, dur: number, wave: OscillatorType, vol: number, cutoff: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    o.type = wave;
    o.frequency.value = freq;
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(vol, time + 0.008);
    g.gain.setTargetAtTime(vol * 0.6, time + 0.02, 0.05);
    g.gain.setTargetAtTime(0, time + dur, 0.03);
    o.connect(f).connect(g).connect(dest);
    o.start(time);
    o.stop(time + dur + 0.2);
  }

  private kick(dest: AudioNode, time: number, vol: number, freq: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq * 1.8, time);
    o.frequency.exponentialRampToValueAtTime(freq * 0.45, time + 0.12);
    g.gain.setValueAtTime(vol, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
    o.connect(g).connect(dest);
    o.start(time);
    o.stop(time + 0.2);
  }

  private snare(dest: AudioNode, time: number, vol: number): void {
    this.noiseHit(dest, time, vol, 1800, 'bandpass', 0.12);
  }

  private hat(dest: AudioNode, time: number, vol: number): void {
    this.noiseHit(dest, time, vol, 7000, 'highpass', 0.04);
  }

  private noiseHit(dest: AudioNode, time: number, vol: number, freq: number, type: BiquadFilterType, dur: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(time, Math.random() * 0.5);
    src.stop(time + dur + 0.02);
  }

  dispose(): void {
    if (this.timer !== null) clearInterval(this.timer);
  }
}
