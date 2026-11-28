/**
 * アプリ全体の流れ。読み込み → タイトル（ミニゲームを選ぶ）→ 準備 → 試合 → 結果。
 * タイトルの後ろでは CPU だけの鬼ごっこ（デモ）が流れる。
 * 新しいミニゲームは、タイトルのカードと、ここに画面の流れを足していく。
 */
import type { Engine } from '@babylonjs/core';
import { Music } from '../audio/Music';
import { Sfx, unlockAudio } from '../audio/Sfx';
import { KabukunLibrary } from '../engine/Kabukun';
import { createEngine } from '../engine/Stage3D';
import { BEST_KEY, CPU_MAX, PLAYER_COLORS } from '../games/tag/config';
import { initRapier } from '../games/tag/physics';
import { TagGame, formatTime, type TagResult } from '../games/tag/TagGame';
import { Input } from '../input/Input';
import { ICONS, type IconName } from './icons';
import { loadSettings, saveSettings, type Settings } from './settings';

type ScreenId = 'loading' | 'title' | 'tagSetup' | 'pause' | 'settings' | 'result' | 'none';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

/** 鬼ごっこのカードの絵（逃げるかぶくんと、追うハヤト） */
const TAG_ART = `<svg viewBox="0 0 160 120" aria-hidden="true" stroke="#1d2546" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">
  <ellipse cx="62" cy="104" rx="26" ry="5" fill="#1d2546" opacity=".18" stroke="none"/>
  <path d="M40 30h18v62H40z" fill="#ff8fa3"/><path d="M118 40h22v52h-22z" fill="#74c0fc"/><path d="M40 30h18M118 40h22"/>
  <path d="M62 100c-16 0-26-9-26-21 0-11 10-18 26-18s26 7 26 18c0 12-10 21-26 21z" fill="#fff"/>
  <path d="M62 61c-2-9-9-14-16-13 1 7 8 12 16 13zM62 61c2-10 9-15 17-14-1 8-8 13-17 14z" fill="#51cf66"/>
  <ellipse cx="54" cy="76" rx="4" ry="6" fill="#1d2546" stroke="none"/><ellipse cx="70" cy="76" rx="4" ry="6" fill="#1d2546" stroke="none"/>
  <ellipse cx="62" cy="90" rx="5" ry="4" fill="#ff6b81"/>
  <path d="M24 74h8M20 82h10M26 90h6" stroke-width="3"/>
  <g transform="translate(118 34) rotate(-12)">
    <path d="M-22 4c0-16 10-24 22-24s22 8 22 24c0 10-8 20-22 20s-22-10-22-20z" fill="#ffd2a8"/>
    <path d="M-22 0c2-14 10-20 22-20s20 6 22 20c-6-6-14-8-22-8s-16 2-22 8z" fill="#2b2d42"/>
    <path d="M-14 -2l9 4M14 -2l-9 4" stroke-width="4"/>
    <circle cx="-8" cy="6" r="3.5" fill="#ff2d4b" stroke="none"/><circle cx="8" cy="6" r="3.5" fill="#ff2d4b" stroke="none"/>
    <path d="M-9 14c3 6 15 6 18 0z" fill="#7a1020"/>
  </g>
  <path d="M104 52L74 72" stroke="#ff2d4b" stroke-width="3" stroke-dasharray="5 5"/>
</svg>`;

export class App {
  private readonly canvas = $<HTMLCanvasElement>('game');
  private readonly engine: Engine;
  private readonly input: Input;
  private readonly music = new Music();
  private sfx!: Sfx;
  private settings: Settings = loadSettings();
  private game: TagGame | null = null;
  private screen: ScreenId = 'loading';
  private cpuCount = 3;
  private building = false;
  private readonly modelUrl = `${import.meta.env.BASE_URL}models/kabukun.glb`;

  constructor() {
    this.engine = createEngine(this.canvas);
    this.input = new Input(this.canvas);
    this.cpuCount = this.settings.cpuCount;
    this.fillIcons(document.body);
    this.bindUi();
  }

  async boot(): Promise<void> {
    this.show('loading');
    const text = $('loadingText');
    try {
      text.textContent = 'かぶくんを よんでいます…';
      await Promise.all([initRapier(), KabukunLibrary.prefetch(this.modelUrl), document.fonts?.ready]);
      this.sfx = new Sfx();
      this.applySettings();
      text.textContent = 'まちを つくっています…';
      await this.startAttract();
    } catch (e) {
      console.error(e);
      text.textContent = '読み込みに失敗しました。ページを開き直してください';
      return;
    }
    this.engine.runRenderLoop(() => this.loop());
    this.show('title');
  }

  // ------------------------------------------------------------------
  // ループ
  // ------------------------------------------------------------------

  private loop(): void {
    const dt = this.engine.getDeltaTime() / 1000;
    if (this.input.consumePause()) this.togglePause();
    if (this.game) {
      this.game.frame(dt);
      if (this.game.attractExpired && !this.building) void this.startAttract();
    }
  }

  private async swapGame(make: () => Promise<TagGame>): Promise<void> {
    this.building = true;
    try {
      const next = await make();
      this.game?.dispose();
      this.game = next;
    } finally {
      this.building = false;
    }
  }

  private async startAttract(): Promise<void> {
    await this.swapGame(() =>
      TagGame.create(this.services(), { cpuCount: 6, attract: true }),
    );
  }

  private services() {
    return { engine: this.engine, sfx: this.sfx, music: this.music, input: this.input, modelUrl: this.modelUrl };
  }

  private async startTag(): Promise<void> {
    this.show('loading');
    $('loadingText').textContent = 'まちを つくっています…';
    await this.swapGame(() => TagGame.create(this.services(), { cpuCount: this.cpuCount, attract: false }));
    this.show('none');
    document.body.classList.add('playing');
    const g = this.game!;
    g.onFinish = (r) => this.showResult(r);
  }

  // ------------------------------------------------------------------
  // 画面
  // ------------------------------------------------------------------

  private show(id: ScreenId): void {
    for (const s of ['loading', 'title', 'tagSetup', 'pause', 'settings', 'result'] as const) {
      const el = $(s);
      const on = s === id;
      if (on && el.hidden) {
        el.classList.remove('enter');
        void el.offsetWidth;
        el.classList.add('enter');
      }
      el.hidden = !on;
    }
    this.screen = id;
    document.body.classList.toggle('menu', id !== 'none' && id !== 'loading');
    if (id === 'title' || id === 'tagSetup' || id === 'settings') {
      document.body.classList.remove('playing');
      this.music.setMood('title');
    }
  }

  private bindUi(): void {
    // 最初の操作で音を出せるようにする
    const unlock = (): void => {
      unlockAudio();
      if (this.screen === 'title' || this.screen === 'tagSetup') this.music.setMood('title');
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);

    const click = (id: string, fn: () => void): void => {
      $(id).addEventListener('click', () => {
        this.sfx?.play('click');
        fn();
      });
    };
    const tagCard = document.querySelector<HTMLElement>('[data-game="tag"] .card-art')!;
    tagCard.innerHTML = TAG_ART;
    document.querySelector('[data-game="tag"]')!.addEventListener('click', () => {
      this.sfx?.play('click');
      this.openTagSetup();
    });
    for (const b of document.querySelectorAll<HTMLElement>('[data-back]')) {
      b.addEventListener('click', () => {
        this.sfx?.play('click');
        this.show('title');
      });
    }
    click('btnSettings', () => this.show('settings'));
    click('cpuMinus', () => this.setCpu(this.cpuCount - 1));
    click('cpuPlus', () => this.setCpu(this.cpuCount + 1));
    click('btnTagStart', () => void this.startTag());
    click('btnResume', () => this.togglePause());
    click('btnRestart', () => void this.startTag());
    click('btnQuit', () => void this.toTitle());
    click('btnAgain', () => void this.startTag());
    click('btnToTitle', () => void this.toTitle());
    click('btnPause', () => this.togglePause());
    click('specPrev', () => this.game?.cycleSpectate(-1));
    click('specNext', () => this.game?.cycleSpectate(1));
    click('specFast', () => {
      const on = this.game?.toggleFastForward();
      $('specFast').classList.toggle('primary', !!on);
    });
    click('specEnd', () => {
      if (this.game && !this.game.isAttract) this.showResult(this.game.result());
    });
    this.input.bindButton($('btnJump'), 'jump');
    this.input.bindButton($('btnAction'), 'action');
    this.input.bindButton($('btnSprint'), 'sprint');

    this.buildSliders();
  }

  private openTagSetup(): void {
    this.setCpu(this.cpuCount);
    this.show('tagSetup');
  }

  private setCpu(n: number): void {
    this.cpuCount = Math.max(0, Math.min(CPU_MAX, n));
    $('cpuCount').textContent = `${this.cpuCount}`;
    const dots = $('cpuDots');
    dots.innerHTML = PLAYER_COLORS.map((c, i) => `<i class="${i <= this.cpuCount ? '' : 'off'}" style="background:${c.hex}" title="${i === 0 ? 'あなた' : c.name}"></i>`).join('');
    const best = this.loadBest()[this.cpuCount];
    $('tagBest').textContent = this.cpuCount === 0
      ? best ? `ひとりのベスト記録: ${formatTime(best)}` : 'ひとりで、どれだけ逃げ切れるか挑戦！'
      : best ? `この人数のベスト記録: ${formatTime(best)}` : `CPU ${this.cpuCount} 人と、最後のひとりを目指せ！`;
    this.settings.cpuCount = this.cpuCount;
    saveSettings(this.settings);
  }

  private togglePause(): void {
    if (!this.game || this.game.isAttract) {
      if (this.screen === 'settings' || this.screen === 'tagSetup') this.show('title');
      return;
    }
    if (this.screen === 'result') return;
    if (this.screen === 'pause') {
      this.show('none');
      this.game.setPaused(false);
    } else if (this.screen === 'none') {
      this.game.setPaused(true);
      this.show('pause');
    }
  }

  private async toTitle(): Promise<void> {
    this.music.setMood('title');
    this.show('loading');
    await this.startAttract();
    this.show('title');
  }

  private showResult(r: TagResult): void {
    if (this.screen === 'result') return;
    this.game?.setPaused(true);
    this.game?.hideHud();
    this.music.setMood('title');
    const best = this.loadBest();
    const prev = best[this.cpuCount] ?? 0;
    const isBest = r.me.time > prev + 0.05;
    if (isBest) {
      best[this.cpuCount] = r.me.time;
      this.saveBest(best);
    }
    $('resultTitle').textContent = r.solo ? 'けっか' : r.me.winner ? 'かち！' : `${r.me.place} 位`;
    $('resultLabel').textContent = '逃げ切った時間';
    $('resultTime').textContent = formatTime(r.me.time);
    $('resultBest').hidden = !isBest;
    $('ranking').innerHTML = r.solo
      ? ''
      : r.rows
          .map(
            (row, i) => `<li class="${row.id === r.me.id ? 'me' : ''}" style="animation-delay:${i * 0.08}s">
              <span class="place">${row.winner ? `<span class="crown">${ICONS.crown}</span>` : row.place}</span>
              <span class="kabu" style="background:${row.color}"></span>
              <span class="who">${row.name}${row.id === r.me.id ? '（あなた）' : ''}</span>
              <span class="t">${formatTime(row.time)}</span></li>`,
          )
          .join('');
    this.show('result');
    this.sfx.play(r.me.winner || isBest ? 'win' : 'blip');
  }

  private loadBest(): Record<number, number> {
    try {
      return JSON.parse(localStorage.getItem(BEST_KEY) ?? '{}');
    } catch {
      return {};
    }
  }

  private saveBest(b: Record<number, number>): void {
    try {
      localStorage.setItem(BEST_KEY, JSON.stringify(b));
    } catch {
      // 保存できなくても遊べる
    }
  }

  // ------------------------------------------------------------------
  // 設定
  // ------------------------------------------------------------------

  private buildSliders(): void {
    const defs: { key: 'music' | 'sfx' | 'sensitivity'; label: string; min: number; max: number; step: number }[] = [
      { key: 'music', label: 'BGM', min: 0, max: 1, step: 0.05 },
      { key: 'sfx', label: '効果音', min: 0, max: 1, step: 0.05 },
      { key: 'sensitivity', label: 'マウスの感度', min: 0.3, max: 2.5, step: 0.1 },
    ];
    for (const box of document.querySelectorAll<HTMLElement>('[data-settings]')) {
      box.innerHTML = '';
      for (const d of defs) {
        const row = document.createElement('label');
        row.className = 'slider';
        row.innerHTML = `<span>${d.label}</span><input type="range" min="${d.min}" max="${d.max}" step="${d.step}" data-key="${d.key}"><output></output>`;
        box.appendChild(row);
        const input = row.querySelector('input')!;
        const out = row.querySelector('output')!;
        input.addEventListener('input', () => {
          this.settings[d.key] = Number(input.value);
          this.applySettings();
          saveSettings(this.settings);
          if (d.key === 'sfx') this.sfx?.play('blip');
        });
        input.dataset.out = '';
        (input as HTMLInputElement & { _out?: HTMLOutputElement })._out = out;
      }
    }
    this.syncSliders();
  }

  private syncSliders(): void {
    for (const input of document.querySelectorAll<HTMLInputElement>('[data-settings] input')) {
      const key = input.dataset.key as 'music' | 'sfx' | 'sensitivity';
      input.value = String(this.settings[key]);
      const out = (input as HTMLInputElement & { _out?: HTMLOutputElement })._out;
      if (out) out.textContent = key === 'sensitivity' ? this.settings[key].toFixed(1) : `${Math.round(this.settings[key] * 100)}`;
    }
  }

  private applySettings(): void {
    this.music.setVolume(this.settings.music * 0.7);
    this.sfx?.setVolume(this.settings.sfx);
    this.input.sensitivity = this.settings.sensitivity;
    this.syncSliders();
  }

  /** data-icon="名前" の要素にアイコンの SVG を入れる */
  private fillIcons(root: HTMLElement): void {
    for (const el of root.querySelectorAll<HTMLElement>('[data-icon]')) {
      const name = el.dataset.icon as IconName;
      if (ICONS[name]) el.innerHTML = ICONS[name];
    }
  }
}
