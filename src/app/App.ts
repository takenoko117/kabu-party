/**
 * アプリ全体の流れ。読み込み → タイトル（ミニゲームを選ぶ）→ 部屋の一覧 → 部屋（はじまるのを待つ）→ 試合 → 結果 → 部屋。
 * 鬼ごっこはオンラインの部屋で遊ぶ。ひとりで遊ぶときも、部屋をつくって CPU とはじめる。
 * 中継サーバーにつながらないときは、この端末だけの部屋（LocalRoomClient）で CPU と遊べる。
 * タイトルの後ろでは CPU だけの鬼ごっこ（デモ）が流れる。
 */
import type { Engine } from '@babylonjs/core';
import { Music } from '../audio/Music';
import { Sfx, unlockAudio } from '../audio/Sfx';
import { KabukunLibrary } from '../engine/Kabukun';
import { createEngine } from '../engine/Stage3D';
import { PLAYER_COLORS } from '../games/tag/config';
import { initRapier } from '../games/tag/physics';
import { TagGame, formatTime, type TagResult, type TagStageId } from '../games/tag/TagGame';
import { Input } from '../input/Input';
import { ROOM_CAPACITY, normalizeName, normalizeRoomName, type RoomOptions, type RoomSummary, type RosterEntry, type ServerMessage } from '../net/protocol';
import { LocalRoomClient, RoomClient, fetchRooms, type RoomLink } from '../net/RoomClient';
import { ICONS, type IconName } from './icons';
import { loadSettings, saveSettings, type Settings } from './settings';

type ScreenId = 'loading' | 'title' | 'rooms' | 'lobby' | 'pause' | 'settings' | 'result' | 'none';
const SCREENS = ['loading', 'title', 'rooms', 'lobby', 'pause', 'settings', 'result'] as const;
const STAGE_NAMES: Record<TagStageId, string> = { town: 'おもちゃタウン', station: 'JR岐阜駅' };
/** 部屋の一覧を読み直す間隔（ミリ秒） */
const ROOMS_POLL_MS = 3000;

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
  private building = false;
  /** 入っている部屋 */
  private room: RoomLink | null = null;
  private roomUnlisten: (() => void) | null = null;
  private joining = false;
  /** 部屋の一覧（最後に読めたもの）と、読み直しのタイマー */
  private rooms: RoomSummary[] = [];
  private roomsTimer: ReturnType<typeof setTimeout> | null = null;
  private roomsAbort: AbortController | null = null;
  /** サーバーにつながらない（この端末だけの部屋で遊ぶ） */
  private offline = false;
  /** ホストが送ったばかりで、まだ返事が来ていない部屋の設定 */
  private pendingOpts: RoomOptions | null = null;
  /** これからつくる部屋を足かせありにするか */
  private newRoomChain = false;
  private pendingAt = 0;
  private readonly modelUrl = `${import.meta.env.BASE_URL}models/kabukun.glb`;

  constructor() {
    this.engine = createEngine(this.canvas);
    this.input = new Input(this.canvas);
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
    await this.swapGame(() => TagGame.create(this.services(), { cpuCount: 6, attract: true }));
  }

  private services() {
    return { engine: this.engine, sfx: this.sfx, music: this.music, input: this.input, modelUrl: this.modelUrl };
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
    if (id === 'title' || id === 'rooms' || id === 'lobby' || id === 'settings') {
      document.body.classList.remove('playing');
      this.music.setMood('title');
    }
    // 一覧の読み直しは、一覧を見ている間だけ
    if (id === 'rooms') this.pollRooms();
    else this.stopRoomsPoll();
  }

  private bindUi(): void {
    // 最初の操作で音を出せるようにする
    const unlock = (): void => {
      unlockAudio();
      if (this.screen === 'title' || this.screen === 'rooms' || this.screen === 'lobby') this.music.setMood('title');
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
      this.openRooms();
    });
    for (const b of document.querySelectorAll<HTMLElement>('[data-back]')) {
      b.addEventListener('click', () => {
        this.sfx?.play('click');
        this.show('title');
      });
    }
    click('btnSettings', () => this.show('settings'));

    // 部屋の一覧
    const nameInput = $<HTMLInputElement>('playerName');
    nameInput.addEventListener('change', () => this.saveName());
    click('btnCreateRoom', () => void this.createRoom());
    click('newRoomChain', () => {
      this.newRoomChain = !this.newRoomChain;
      this.renderChainToggle();
    });
    for (const b of $('lobbyChain').querySelectorAll<HTMLButtonElement>('[data-chain]')) {
      b.addEventListener('click', () => {
        this.sfx?.play('click');
        this.setRoomOptions({ chain: b.dataset.chain === 'on' });
      });
    }
    $('newRoomName').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.createRoom();
    });
    $('roomList').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-join]');
      if (!b || b.disabled) return;
      this.sfx?.play('click');
      void this.joinRoom(b.dataset.join!);
    });

    // 部屋の中
    click('lobbyBack', () => this.leaveRoom());
    click('btnLobbyStart', () => this.room?.send({ t: 'start' }));
    click('lobbyCpuMinus', () => this.setRoomOptions({ cpu: this.lobbyOptions().cpu - 1 }));
    click('lobbyCpuPlus', () => this.setRoomOptions({ cpu: this.lobbyOptions().cpu + 1 }));
    for (const b of $('lobbyStage').querySelectorAll<HTMLButtonElement>('[data-stage]')) {
      b.addEventListener('click', () => {
        this.sfx?.play('click');
        this.setRoomOptions({ stage: b.dataset.stage as TagStageId });
      });
    }

    // 試合中・結果
    click('btnResume', () => this.togglePause());
    click('btnQuit', () => {
      this.leaveRoom(false);
      void this.toTitle();
    });
    click('btnAgain', () => void this.backToLobby());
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
    // 試合ではやりなおしはできない（部屋でもう一度はじめる）
    $('btnRestart').hidden = true;

    this.buildSliders();
  }

  // ------------------------------------------------------------------
  // 部屋の一覧
  // ------------------------------------------------------------------

  private playerName(): string {
    return normalizeName($<HTMLInputElement>('playerName').value) ?? 'かぶくん';
  }

  private saveName(): void {
    this.settings.playerName = normalizeName($<HTMLInputElement>('playerName').value) ?? '';
    saveSettings(this.settings);
  }

  private openRooms(): void {
    if (this.room) {
      this.openLobby();
      return;
    }
    $<HTMLInputElement>('playerName').value = this.settings.playerName;
    $('roomsError').textContent = '';
    this.renderChainToggle();
    this.renderRooms();
    this.show('rooms');
  }

  /** 一覧を読み直し、少したったらまた読む */
  private pollRooms(): void {
    this.stopRoomsPoll();
    const ctrl = new AbortController();
    this.roomsAbort = ctrl;
    fetchRooms(ctrl.signal)
      .then((rooms) => {
        this.offline = false;
        this.rooms = rooms;
      })
      .catch(() => {
        if (ctrl.signal.aborted) return;
        this.offline = true;
        this.rooms = [];
      })
      .finally(() => {
        if (ctrl.signal.aborted || this.screen !== 'rooms') return;
        this.renderRooms();
        this.roomsTimer = setTimeout(() => this.pollRooms(), ROOMS_POLL_MS);
      });
  }

  private stopRoomsPoll(): void {
    this.roomsAbort?.abort();
    this.roomsAbort = null;
    if (this.roomsTimer) clearTimeout(this.roomsTimer);
    this.roomsTimer = null;
  }

  private renderRooms(): void {
    const list = $('roomList');
    $('roomsStatus').textContent = this.offline ? 'サーバーにつながりません' : this.rooms.length ? `${this.rooms.length} 部屋` : '';
    $('btnCreateRoom').innerHTML = `<i data-icon="plus">${ICONS.plus}</i>${this.offline ? 'ひとりで遊ぶ' : '部屋をつくる'}`;
    $('newRoomName').hidden = this.offline;
    if (this.offline) {
      list.innerHTML = `<li class="empty">いまはオンラインの部屋に入れません。<br>この端末だけの部屋で、CPU と遊べます</li>`;
      return;
    }
    if (!this.rooms.length) {
      list.innerHTML = `<li class="empty">まだ部屋がありません。<br>部屋をつくって、友だちを待とう</li>`;
      return;
    }
    list.innerHTML = this.rooms
      .map((r) => {
        const full = r.players >= ROOM_CAPACITY;
        const busy = r.phase === 'playing' || full;
        const dots = Array.from({ length: ROOM_CAPACITY }, (_, i) => `<i class="${i < r.players ? 'p' : i < r.players + r.cpu ? 'c' : ''}"></i>`).join('');
        const state = r.phase === 'playing' ? '<span class="tag">あそんでいる</span>' : full ? '<span class="tag">まんいん</span>' : '';
        return `<li class="${busy ? 'busy' : ''}">
          <span class="info"><b>${escapeHtml(r.name)}</b><small>${STAGE_NAMES[r.stage]}${r.chain ? ' ・ 足かせあり' : ''} ・ ホスト ${escapeHtml(r.host)} ・ ${r.players} 人${r.cpu ? ` + CPU ${r.cpu}` : ''}</small></span>
          <span class="count" aria-hidden="true">${dots}</span>${state}
          <button class="btn small${busy ? '' : ' primary'}" data-join="${escapeHtml(r.name)}"${busy ? ' disabled' : ''}>入る</button></li>`;
      })
      .join('');
  }

  /** 部屋をつくるときの「足かせ」ボタン */
  private renderChainToggle(): void {
    const b = $('newRoomChain');
    b.classList.toggle('on', this.newRoomChain);
    b.setAttribute('aria-pressed', String(this.newRoomChain));
    b.innerHTML = `<i data-icon="chain">${ICONS.chain}</i>足かせ <b>${this.newRoomChain ? 'あり' : 'なし'}</b>`;
  }

  private async createRoom(): Promise<void> {
    this.saveName();
    if (this.offline) {
      this.enterRoom(new LocalRoomClient(this.playerName()), this.newRoomChain);
      return;
    }
    const input = $<HTMLInputElement>('newRoomName');
    const name = normalizeRoomName(input.value) ?? normalizeRoomName(`${this.playerName()}の部屋`);
    if (!name) {
      $('roomsError').textContent = '部屋の名前を入れてね';
      return;
    }
    const same = this.rooms.find((r) => r.name === name);
    if (same && (same.phase === 'playing' || same.players >= ROOM_CAPACITY)) {
      $('roomsError').textContent = 'その名前の部屋はいま入れません。ほかの名前にしてね';
      return;
    }
    input.value = '';
    await this.joinRoom(name, this.newRoomChain);
  }

  /** 部屋に入る。chain は自分でつくった部屋の足かせの設定（入るだけのときは無し） */
  private async joinRoom(name: string, chain?: boolean): Promise<void> {
    if (this.joining || this.room) return;
    this.saveName();
    this.joining = true;
    $('roomsError').textContent = 'つないでいます…';
    ($('btnCreateRoom') as HTMLButtonElement).disabled = true;
    try {
      this.enterRoom(await RoomClient.connect(name, this.playerName()), chain);
    } catch (e) {
      $('roomsError').textContent = e instanceof Error ? e.message : 'つなげませんでした';
    } finally {
      this.joining = false;
      ($('btnCreateRoom') as HTMLButtonElement).disabled = false;
    }
  }

  private enterRoom(c: RoomLink, chain?: boolean): void {
    this.room = c;
    this.pendingOpts = null;
    this.roomUnlisten = c.listen((m) => this.onRoomMessage(m));
    c.onClose = (reason) => this.onRoomClosed(reason);
    $('roomsError').textContent = '';
    // 新しくつくった部屋（自分ひとりのホスト）なら、選んだ足かせの設定にする
    if (chain !== undefined && c.isHost && c.roster.length <= 1 && c.options.chain !== chain) this.setRoomOptions({ chain });
    this.openLobby();
  }

  // ------------------------------------------------------------------
  // 部屋の中
  // ------------------------------------------------------------------

  private openLobby(): void {
    const c = this.room;
    if (!c) return;
    $('lobbyRoom').textContent = c.local ? 'ひとりの部屋' : c.room;
    this.renderLobby();
    this.show('lobby');
  }

  /** 部屋を出る（toRooms なら部屋の一覧へもどる） */
  private leaveRoom(toRooms = true): void {
    this.roomUnlisten?.();
    this.roomUnlisten = null;
    this.room?.close();
    this.room = null;
    if (toRooms) this.openRooms();
  }

  private onRoomClosed(reason: string): void {
    // 試合中は TagGame が知らせるので、ここでは部屋を片付けるだけ
    this.roomUnlisten?.();
    this.roomUnlisten = null;
    this.room = null;
    if (this.screen === 'lobby') {
      this.openRooms();
      $('roomsError').textContent = reason;
    }
  }

  private onRoomMessage(m: ServerMessage): void {
    if (m.t === 'roster') {
      const p = this.pendingOpts;
      // 送った設定が反映されたら（または返事が遅すぎたら）忘れる
      if (p && ((m.o.stage === p.stage && m.o.cpu === p.cpu && m.o.chain === p.chain) || performance.now() - this.pendingAt > 1500)) this.pendingOpts = null;
      if (this.screen === 'lobby') this.renderLobby();
    } else if (m.t === 'start') {
      void this.startGame(m.seed, m.players, m.o);
    } else if (m.t === 'error' && m.code === 'not_host') {
      $('lobbyNote').textContent = 'ホストだけが決められます';
    }
  }

  /** 部屋の設定（送ったばかりの設定があればそちら） */
  private lobbyOptions(): RoomOptions {
    if (this.pendingOpts && performance.now() - this.pendingAt < 1500) return this.pendingOpts;
    return this.room?.options ?? { stage: 'town', cpu: 0, chain: false };
  }

  private setRoomOptions(patch: Partial<RoomOptions>): void {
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
    for (const b of $('lobbyStage').querySelectorAll<HTMLButtonElement>('[data-stage]')) {
      b.classList.toggle('on', b.dataset.stage === c.options.stage);
      b.disabled = !host;
    }
    const o = this.lobbyOptions();
    for (const b of $('lobbyChain').querySelectorAll<HTMLButtonElement>('[data-chain]')) {
      b.classList.toggle('on', (b.dataset.chain === 'on') === o.chain);
      b.disabled = !host;
    }
    $('lobbyChainRule').hidden = !o.chain;
    $('lobbyCpu').textContent = `${c.options.cpu}`;
    ($('lobbyCpuMinus') as HTMLButtonElement).disabled = !host;
    ($('lobbyCpuPlus') as HTMLButtonElement).disabled = !host;
    $('btnLobbyStart').hidden = !host;
    const total = c.roster.length + c.options.cpu;
    $('lobbyNote').textContent =
      c.phase === 'playing'
        ? 'みんなが遊んでいます。終わるまで待ってね'
        : host
          ? total < 2
            ? c.local
              ? 'CPU を入れると、最後のひとりを目指す勝負になるよ'
              : '友だちが来るのを待つか、CPU を入れてはじめよう'
            : `${STAGE_NAMES[c.options.stage]}で ${total} 人の${c.options.chain ? '足かせ' : ''}鬼ごっこ！`
          : 'ホストがはじめるのを待っています…';
  }

  private async startGame(seed: number, players: RosterEntry[], o: RoomOptions): Promise<void> {
    const c = this.room;
    if (!c) return;
    const { stage, cpu, chain } = o;
    this.show('loading');
    $('loadingText').textContent = stage === 'station' ? '岐阜駅を つくっています…' : 'まちを つくっています…';
    await this.swapGame(() => TagGame.create(this.services(), { cpuCount: cpu, attract: false, seed, stage, chain, online: { client: c, players } }));
    const g = this.game!;
    this.show('none');
    document.body.classList.add('playing');
    g.onFinish = (r) => this.showResult(r);
    // ほかの人がいる試合は止められない・早送りできない
    $('specFast').hidden = g.withOthers;
    $('specFast').classList.remove('primary');
    $('btnResume').innerHTML = `<i data-icon="play">${ICONS.play}</i>${g.withOthers ? 'もどる（試合は続いています）' : 'つづける'}`;
  }

  private async backToLobby(): Promise<void> {
    this.show('loading');
    await this.startAttract();
    if (!this.room) {
      this.openRooms();
      $('roomsError').textContent = '部屋との通信が切れました';
      return;
    }
    this.room.onClose = (reason) => this.onRoomClosed(reason);
    this.openLobby();
  }

  private togglePause(): void {
    if (!this.game || this.game.isAttract) {
      if (this.screen === 'settings' || this.screen === 'rooms') this.show('title');
      else if (this.screen === 'lobby') this.leaveRoom();
      return;
    }
    if (this.screen === 'result' || this.screen === 'lobby' || this.screen === 'rooms') return;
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
    $('resultTitle').textContent = r.aborted ? 'おしまい' : r.solo ? 'けっか' : r.me.winner ? 'かち！' : `${r.me.place} 位`;
    $('btnAgain').innerHTML = `<i data-icon="play">${ICONS.play}</i>部屋へもどる`;
    $('resultLabel').textContent = '逃げ切った時間';
    $('resultTime').textContent = formatTime(r.me.time);
    $('resultBest').hidden = true;
    $('ranking').innerHTML = r.solo
      ? ''
      : r.rows
          .map(
            (row, i) => `<li class="${row.id === r.me.id ? 'me' : ''}" style="animation-delay:${i * 0.08}s">
              <span class="place">${row.winner ? `<span class="crown">${ICONS.crown}</span>` : row.place}</span>
              <span class="kabu" style="background:${row.color}"></span>
              <span class="who">${escapeHtml(row.name)}${row.id === r.me.id ? '（あなた）' : ''}</span>
              <span class="t">${formatTime(row.time)}</span></li>`,
          )
          .join('');
    this.show('result');
    this.sfx.play(r.me.winner ? 'win' : 'blip');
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
