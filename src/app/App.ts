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
import { TagGame, formatTime, type TagResult, type TagStageId } from '../games/tag/TagGame';
import { Input } from '../input/Input';
import { ROOM_CAPACITY, normalizeName, type ServerMessage } from '../net/protocol';
import { RoomClient, onlineAvailable } from '../net/RoomClient';
import { ICONS, type IconName } from './icons';
import { loadSettings, saveSettings, type Settings } from './settings';

type ScreenId = 'loading' | 'title' | 'tagSetup' | 'online' | 'pause' | 'settings' | 'result' | 'none';
const SCREENS = ['loading', 'title', 'tagSetup', 'online', 'pause', 'settings', 'result'] as const;
const STAGE_NAMES: Record<TagStageId, string> = { town: 'おもちゃタウン', station: 'JR岐阜駅' };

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
  private stageId: TagStageId = 'town';
  private building = false;
  /** オンラインの部屋（入っているとき） */
  private room: RoomClient | null = null;
  private roomUnlisten: (() => void) | null = null;
  private joining = false;
  /** ホストが送ったばかりで、まだ返事が来ていない部屋の設定 */
  private pendingOpts: { stage: TagStageId; cpu: number } | null = null;
  private pendingAt = 0;
  private readonly modelUrl = `${import.meta.env.BASE_URL}models/kabukun.glb`;

  constructor() {
    this.engine = createEngine(this.canvas);
    this.input = new Input(this.canvas);
    this.cpuCount = this.settings.cpuCount;
    this.stageId = this.settings.stage === 'station' ? 'station' : 'town';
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
    $('loadingText').textContent = this.stageId === 'station' ? '岐阜駅を つくっています…' : 'まちを つくっています…';
    await this.swapGame(() => TagGame.create(this.services(), { cpuCount: this.cpuCount, attract: false, stage: this.stageId }));
    this.show('none');
    document.body.classList.add('playing');
    const g = this.game!;
    g.onFinish = (r) => this.showResult(r);
    this.setOnlineButtons(false);
  }

  // ------------------------------------------------------------------
  // 画面
  // ------------------------------------------------------------------

  private show(id: ScreenId): void {
    for (const s of SCREENS) {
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
    if (id === 'title' || id === 'tagSetup' || id === 'settings' || id === 'online') {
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
    click('btnOnline', () => this.openOnline());
    click('onlineBack', () => this.leaveRoom());
    click('btnJoin', () => void this.joinRoom());
    click('btnLobbyStart', () => this.room?.send({ t: 'start' }));
    click('lobbyCpuMinus', () => this.setRoomOptions({ cpu: this.lobbyOptions().cpu - 1 }));
    click('lobbyCpuPlus', () => this.setRoomOptions({ cpu: this.lobbyOptions().cpu + 1 }));
    $('onlineRoom').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.joinRoom();
    });
    for (const seg of document.querySelectorAll<HTMLElement>('[data-stage-pick]')) {
      for (const b of seg.querySelectorAll<HTMLButtonElement>('[data-stage]')) {
        b.addEventListener('click', () => {
          this.sfx?.play('click');
          const st = b.dataset.stage as TagStageId;
          if (seg.dataset.online !== undefined) this.setRoomOptions({ stage: st });
          else this.setStage(st);
        });
      }
    }
    click('btnResume', () => this.togglePause());
    click('btnRestart', () => void this.startTag());
    click('btnQuit', () => {
      this.leaveRoom(false);
      void this.toTitle();
    });
    click('btnAgain', () => void (this.room ? this.backToLobby() : this.startTag()));
    click('btnToTitle', () => {
      this.leaveRoom(false);
      void this.toTitle();
    });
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
    this.setStage(this.stageId);
    $('btnOnline').hidden = !onlineAvailable();
    this.show('tagSetup');
  }

  private setStage(st: TagStageId): void {
    this.stageId = st;
    this.markStage(document.querySelector<HTMLElement>('#tagSetup [data-stage-pick]')!, st, true);
    this.settings.stage = st;
    saveSettings(this.settings);
    this.setCpu(this.cpuCount);
  }

  private markStage(seg: HTMLElement, st: TagStageId, enabled: boolean): void {
    for (const b of seg.querySelectorAll<HTMLButtonElement>('[data-stage]')) {
      b.classList.toggle('on', b.dataset.stage === st);
      b.disabled = !enabled;
    }
  }

  // ------------------------------------------------------------------
  // オンライン
  // ------------------------------------------------------------------

  private openOnline(): void {
    ($('onlineName') as HTMLInputElement).value = this.settings.playerName;
    ($('onlineRoom') as HTMLInputElement).value = this.settings.roomName;
    $('onlineError').textContent = '';
    $('onlineJoin').hidden = !!this.room;
    $('onlineLobby').hidden = !this.room;
    this.show('online');
    if (!this.room) ($('onlineName') as HTMLInputElement).focus();
  }

  private async joinRoom(): Promise<void> {
    if (this.joining || this.room) return;
    const name = normalizeName(($('onlineName') as HTMLInputElement).value) || 'かぶくん';
    const roomRaw = ($('onlineRoom') as HTMLInputElement).value;
    this.settings.playerName = name === 'かぶくん' ? this.settings.playerName : name;
    this.settings.roomName = roomRaw.trim();
    saveSettings(this.settings);
    this.joining = true;
    $('onlineError').textContent = 'つないでいます…';
    ($('btnJoin') as HTMLButtonElement).disabled = true;
    try {
      const c = await RoomClient.connect(roomRaw, name);
      this.room = c;
      this.roomUnlisten = c.listen((m) => this.onRoomMessage(m));
      c.onClose = (reason) => this.onRoomClosed(reason);
      $('onlineError').textContent = '';
      $('lobbyRoom').textContent = c.room;
      $('onlineJoin').hidden = true;
      $('onlineLobby').hidden = false;
      this.renderLobby();
    } catch (e) {
      $('onlineError').textContent = e instanceof Error ? e.message : 'つなげませんでした';
    } finally {
      this.joining = false;
      ($('btnJoin') as HTMLButtonElement).disabled = false;
    }
  }

  /** 部屋を出る（toSetup なら鬼ごっこの準備へもどる） */
  private leaveRoom(toSetup = true): void {
    this.roomUnlisten?.();
    this.roomUnlisten = null;
    this.room?.close();
    this.room = null;
    if (toSetup) this.openTagSetup();
  }

  private onRoomClosed(reason: string): void {
    // 試合中は TagGame が知らせるので、ここでは部屋を片付けるだけ
    const inGame = this.game && !this.game.isAttract && this.screen !== 'result';
    this.roomUnlisten?.();
    this.roomUnlisten = null;
    this.room = null;
    if (inGame) return;
    if (this.screen === 'online' || this.screen === 'result') {
      this.openOnline();
      $('onlineError').textContent = reason;
    }
  }

  private onRoomMessage(m: ServerMessage): void {
    if (m.t === 'roster') {
      const p = this.pendingOpts;
      // 送った設定が反映されたら（または返事が遅すぎたら）忘れる
      if (p && ((m.o.stage === p.stage && m.o.cpu === p.cpu) || performance.now() - this.pendingAt > 1500)) this.pendingOpts = null;
      if (this.screen === 'online') this.renderLobby();
    } else if (m.t === 'start') {
      void this.startOnline(m.seed, m.players, m.o.stage, m.o.cpu);
    } else if (m.t === 'error' && m.code === 'not_host') {
      $('lobbyNote').textContent = 'ホストだけが決められます';
    }
  }

  /** 部屋の設定（送ったばかりの設定があればそちら） */
  private lobbyOptions(): { stage: TagStageId; cpu: number } {
    if (this.pendingOpts && performance.now() - this.pendingAt < 1500) return this.pendingOpts;
    return this.room?.options ?? { stage: 'town', cpu: 0 };
  }

  private setRoomOptions(patch: Partial<{ stage: TagStageId; cpu: number }>): void {
    const c = this.room;
    if (!c?.isHost) return;
    const o = { ...this.lobbyOptions(), ...patch };
    o.cpu = Math.max(0, Math.min(ROOM_CAPACITY - c.roster.length, o.cpu));
    this.pendingOpts = o;
    this.pendingAt = performance.now();
    c.send({ t: 'opts', o });
  }

  private renderLobby(): void {
    const c = this.room;
    if (!c) return;
    const host = c.isHost;
    const rows = c.roster.map(
      (e, i) => `<li class="${e.slot === c.slot ? 'me' : ''}"><span class="kabu" style="background:${PLAYER_COLORS[i % PLAYER_COLORS.length].hex}"></span><span class="who">${escapeHtml(e.name)}${e.slot === c.slot ? '（あなた）' : ''}</span>${e.slot === c.host ? '<em>ホスト</em>' : ''}</li>`,
    );
    for (let i = 0; i < c.options.cpu; i++) {
      const col = PLAYER_COLORS[(c.roster.length + i) % PLAYER_COLORS.length];
      rows.push(`<li class="cpu"><span class="kabu" style="background:${col.hex}"></span><span class="who">CPU</span></li>`);
    }
    $('lobbyRoster').innerHTML = rows.join('');
    this.markStage(document.querySelector<HTMLElement>('#onlineLobby [data-stage-pick]')!, c.options.stage, host);
    $('lobbyCpu').textContent = `${c.options.cpu}`;
    ($('lobbyCpuMinus') as HTMLButtonElement).disabled = !host;
    ($('lobbyCpuPlus') as HTMLButtonElement).disabled = !host;
    $('btnLobbyStart').hidden = !host;
    const total = c.roster.length + c.options.cpu;
    $('lobbyNote').textContent = c.phase === 'playing'
      ? 'みんなが遊んでいます。終わるまで待ってね'
      : host
        ? total < 2 ? '友だちが来るのを待つか、CPU を入れてはじめよう' : `${STAGE_NAMES[c.options.stage]}で ${total} 人の鬼ごっこ！`
        : 'ホストがはじめるのを待っています…';
  }

  private async startOnline(seed: number, players: { slot: number; name: string }[], stage: TagStageId, cpu: number): Promise<void> {
    const c = this.room;
    if (!c) return;
    this.show('loading');
    $('loadingText').textContent = stage === 'station' ? '岐阜駅を つくっています…' : 'まちを つくっています…';
    await this.swapGame(() => TagGame.create(this.services(), { cpuCount: cpu, attract: false, seed, stage, online: { client: c, players } }));
    this.show('none');
    document.body.classList.add('playing');
    this.game!.onFinish = (r) => this.showResult(r);
    this.setOnlineButtons(true);
  }

  /** オンラインの試合ではできないボタンを隠す */
  private setOnlineButtons(online: boolean): void {
    $('btnRestart').hidden = online;
    $('specFast').hidden = online;
    $('btnQuit').textContent = online ? '部屋を出てタイトルへ' : 'タイトルへ';
  }

  private async backToLobby(): Promise<void> {
    this.show('loading');
    await this.startAttract();
    if (!this.room) {
      this.openOnline();
      $('onlineError').textContent = '部屋との通信が切れました';
      return;
    }
    // 自分がいない間にホストが変わっていたら、その知らせを引き継ぐ
    this.room.onClose = (reason) => this.onRoomClosed(reason);
    this.openOnline();
    this.renderLobby();
  }

  private setCpu(n: number): void {
    this.cpuCount = Math.max(0, Math.min(CPU_MAX, n));
    $('cpuCount').textContent = `${this.cpuCount}`;
    const dots = $('cpuDots');
    dots.innerHTML = PLAYER_COLORS.map((c, i) => `<i class="${i <= this.cpuCount ? '' : 'off'}" style="background:${c.hex}" title="${i === 0 ? 'あなた' : c.name}"></i>`).join('');
    const best = this.loadBest()[this.bestKey(this.cpuCount)];
    $('tagBest').textContent = this.cpuCount === 0
      ? best ? `ひとりのベスト記録: ${formatTime(best)}` : 'ひとりで、どれだけ逃げ切れるか挑戦！'
      : best ? `この人数のベスト記録: ${formatTime(best)}` : `CPU ${this.cpuCount} 人と、最後のひとりを目指せ！`;
    this.settings.cpuCount = this.cpuCount;
    saveSettings(this.settings);
  }

  private togglePause(): void {
    if (!this.game || this.game.isAttract) {
      if (this.screen === 'settings' || this.screen === 'tagSetup') this.show('title');
      else if (this.screen === 'online') this.leaveRoom();
      return;
    }
    if (this.screen === 'result' || this.screen === 'online') return;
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
    // ベスト記録はひとりで遊んだとき（ステージと CPU の人数ごと）
    const best = this.loadBest();
    const key = this.bestKey(this.cpuCount);
    const prev = best[key] ?? 0;
    const isBest = !r.online && r.me.time > prev + 0.05;
    if (isBest) {
      best[key] = r.me.time;
      this.saveBest(best);
    }
    $('resultTitle').textContent = r.aborted ? 'おしまい' : r.solo ? 'けっか' : r.me.winner ? 'かち！' : `${r.me.place} 位`;
    $('btnAgain').innerHTML = `<i data-icon="play">${ICONS.play}</i>${r.online ? '部屋へもどる' : 'もういちど'}`;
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

  /** ベスト記録の名前（おもちゃタウンは前からの数字のまま） */
  private bestKey(cpu: number): string {
    return this.stageId === 'station' ? `station-${cpu}` : String(cpu);
  }

  private loadBest(): Record<string, number> {
    try {
      return JSON.parse(localStorage.getItem(BEST_KEY) ?? '{}');
    } catch {
      return {};
    }
  }

  private saveBest(b: Record<string, number>): void {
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

function escapeHtml(t: string): string {
  return t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
