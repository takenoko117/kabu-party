/**
 * 鬼ごっこの 1 試合（または、タイトルの後ろで流れるデモ）。
 * sim を一定の歩幅で進め、人の操作・CPU の頭脳・カメラ・見た目・HUD・音をつなぐ。
 */
import { Matrix, Vector3, type Engine } from '@babylonjs/core';
import type { Music } from '../../audio/Music';
import type { Sfx, SfxName } from '../../audio/Sfx';
import { KabukunLibrary } from '../../engine/Kabukun';
import { Stage3D } from '../../engine/Stage3D';
import type { Input } from '../../input/Input';
import * as C from './config';
import { CpuBrain } from './cpu';
import { TagHud } from './hud';
import { TagPhysics } from './physics';
import { NO_INPUT, TagSim, clamp, type PlayerSetup, type TagEvent } from './sim';
import type { RoomLink } from '../../net/RoomClient';
import type { RosterEntry } from '../../net/protocol';
import { TagNet } from './net';
import { generateStationLayout } from './station/stationLayout';
import { generateTown } from './town';
import { TagView } from './view';

/** 鬼ごっこの舞台 */
export type TagStageId = 'town' | 'station';

/** オンラインの試合（部屋で「はじめる」が押されたときの中身） */
export interface TagOnline {
  client: RoomLink;
  /** 遊ぶ人（席の順） */
  players: RosterEntry[];
}

export interface TagOptions {
  cpuCount: number;
  /** タイトルの後ろのデモ（人は操作しない・音なし・カメラはゆっくり回る） */
  attract: boolean;
  seed?: number;
  playerName?: string;
  /** 舞台（無ければおもちゃタウン） */
  stage?: TagStageId;
  /** オンラインで遊ぶとき */
  online?: TagOnline;
  /** 足かせと鎖でつなぐ */
  chain?: boolean;
}

export interface TagResultRow {
  id: number;
  name: string;
  color: string;
  cpu: boolean;
  /** 逃げ切った時間 */
  time: number;
  place: number;
  winner: boolean;
}

export interface TagResult {
  rows: TagResultRow[];
  /** 自分の行 */
  me: TagResultRow;
  solo: boolean;
  /** オンラインの試合だったか */
  online: boolean;
  /** ホストがいなくなって途中で終わった */
  aborted?: boolean;
}

export interface TagServices {
  engine: Engine;
  sfx: Sfx;
  music: Music;
  input: Input;
  modelUrl: string;
}

type Phase = 'intro' | 'play' | 'ending' | 'done';

const CPU_NAMES = ['あか', 'あお', 'きいろ', 'みどり', 'むらさき'];

export class TagGame {
  readonly stage: Stage3D;
  readonly sim: TagSim;
  private readonly view: TagView;
  private readonly hud: TagHud;
  private readonly brains = new Map<number, CpuBrain>();
  private readonly selfId: number;
  private phase: Phase = 'intro';
  private phaseT = 0;
  private acc = 0;
  private camYaw = 0;
  private camPitch = 0.32;
  private camDist = 7.5;
  private readonly camTarget = new Vector3();
  private readonly camPos = new Vector3();
  private shake = 0;
  private idleLook = 0;
  private scaryHold = 0;
  private spectateId = -1;
  private paused = false;
  private timeScale = 1;
  private lastCountdown = -1;
  private jumpQ = false;
  private actionQ = false;
  onFinish: ((r: TagResult) => void) | null = null;
  private attractT = 0;
  private readonly net: TagNet | null = null;
  private aborted = false;

  private constructor(
    private readonly svc: TagServices,
    private readonly opts: TagOptions,
    lib: KabukunLibrary,
    stage: Stage3D,
  ) {
    this.stage = stage;
    const seed = opts.seed ?? Math.floor(Math.random() * 1e9);
    const town = opts.stage === 'station' ? generateStationLayout() : generateTown(seed);
    const physics = new TagPhysics(town);
    const setups: PlayerSetup[] = [];
    const online = opts.online;
    const slotToId = new Map<number, number>();
    if (online) {
      // 席の順に人、そのあとに CPU（全員の画面で同じ並びになる）
      online.players.forEach((e, i) => {
        slotToId.set(e.slot, i);
        setups.push({ name: e.name, color: C.PLAYER_COLORS[i % C.PLAYER_COLORS.length].hex, cpu: false });
      });
    } else if (!opts.attract) setups.push({ name: opts.playerName ?? 'あなた', color: C.PLAYER_COLORS[0].hex, cpu: false });
    const n = opts.attract ? 6 : opts.cpuCount;
    const first = setups.length;
    for (let i = 0; i < n; i++) {
      const col = C.PLAYER_COLORS[(opts.attract ? i : i + first) % C.PLAYER_COLORS.length];
      setups.push({ name: opts.attract ? col.name : CPU_NAMES[i], color: col.hex, cpu: true });
    }
    const hostSlot = online ? online.players[0].slot : -1;
    const role = !online ? 'solo' : online.client.slot === hostSlot ? 'host' : 'guest';
    this.sim = new TagSim(physics, setups, seed, role);
    this.sim.chained = !!opts.chain && setups.length > 1;
    this.selfId = opts.attract ? -1 : online ? (slotToId.get(online.client.slot) ?? 0) : 0;
    for (const p of this.sim.players) {
      // ほかの画面で動かしている人は、届いた位置で動かす（ゲストには CPU もそう）
      if (online && p.id !== this.selfId && (!p.setup.cpu || role === 'guest')) p.remote = true;
      if (p.setup.cpu && role !== 'guest') this.brains.set(p.id, new CpuBrain(this.sim, p, 0.14 + Math.random() * 0.12, 0.3 + Math.random() * 0.5));
    }
    if (online) {
      this.net = new TagNet(this.sim, online.client, this.selfId, slotToId, hostSlot);
      this.net.onHostLeft = () => this.abort('ホストがいなくなったので、試合はおしまい');
      online.client.onClose = (reason) => this.abort(reason);
    }
    this.view = new TagView(stage, this.sim, lib);
    this.view.onMissileLand = (x, y, z) => this.sound('thud', x, y, z, 0.5);
    this.hud = new TagHud();
    if (!opts.attract) {
      this.hud.setTown(town);
      this.hud.show(true);
      this.hud.setTouch(svc.input.touchMode);
      svc.input.onTouchModeChange = (t) => this.hud.setTouch(t);
      svc.input.setEnabled(true);
      const me = this.sim.players[this.selfId];
      this.camYaw = me.yaw;
      svc.music.setMood('happy');
    }
    this.camTarget.set(town.center.x, 1, town.center.z);
  }

  static async create(svc: TagServices, opts: TagOptions): Promise<TagGame> {
    const stage = new Stage3D(svc.engine);
    const lib = await KabukunLibrary.load(stage.scene, svc.modelUrl);
    const game = new TagGame(svc, opts, lib, stage);
    // 最初のフレームで重くならないよう、描く準備を先に済ませる
    await stage.scene.whenReadyAsync();
    return game;
  }

  get isAttract(): boolean {
    return this.opts.attract;
  }

  get isOnline(): boolean {
    return this.net !== null;
  }

  /** ほかの人といっしょの試合か（ひとりなら止めたり早送りしたりできる） */
  get withOthers(): boolean {
    return (this.opts.online?.players.length ?? 1) > 1;
  }

  setPaused(p: boolean): void {
    // オンラインでは試合を止められない（操作だけ止める）
    this.paused = p && !this.withOthers;
    this.svc.input.setEnabled(!p && !this.opts.attract && this.phase !== 'done');
  }

  // ------------------------------------------------------------------
  // 毎フレーム
  // ------------------------------------------------------------------

  frame(dtRaw: number): void {
    const dt = Math.min(0.1, dtRaw);
    const input = this.svc.input;
    if (!this.paused) {
      if (!this.opts.attract && this.phase !== 'done') this.readInput(dt);
      this.phaseT += dt;
      if (this.phase === 'intro') this.updateIntro();
      if (this.phase === 'play' || this.phase === 'ending') {
        // 一定の歩幅で sim を進める
        const scale = this.phase === 'ending' ? 0.35 : this.timeScale;
        this.acc += dt * scale;
        let steps = 0;
        while (this.acc >= C.SIM_DT && steps < 12) {
          this.stepSim();
          this.acc -= C.SIM_DT;
          steps++;
        }
        if (steps >= 12) this.acc = 0;
        if (this.net) this.handleEvents(this.net.drainEvents());
        this.checkEnd();
      }
      this.net?.update(dt, this.phase === 'play' || this.phase === 'ending');
      this.view.update(this.phase === 'ending' ? dt * 0.4 : dt);
      if (this.opts.attract) this.updateAttractCamera(dt);
      else this.updateCamera(dt);
      if (!this.opts.attract) this.updateHud(dt);
    } else {
      input.consumeLook();
    }
    this.stage.scene.render();
  }

  private updateIntro(): void {
    if (this.opts.attract) {
      this.phase = 'play';
      return;
    }
    const left = C.COUNTDOWN - this.phaseT;
    const n = Math.ceil(left);
    if (n !== this.lastCountdown && n > 0) {
      this.lastCountdown = n;
      this.hud.countdown(`${n}`);
      this.svc.sfx.play('blip');
    }
    if (left <= 0) {
      this.phase = 'play';
      this.phaseT = 0;
      this.hud.countdown(this.sim.chained ? '鎖でつながった！ にげろ！' : 'にげろ！');
      this.svc.sfx.play('go');
      setTimeout(() => this.hud.countdown(null), 900);
    }
  }

  private readInput(dt: number): void {
    const input = this.svc.input;
    const look = input.consumeLook();
    this.camYaw += look.dx + input.turnKeys() * 2.2 * dt;
    this.camPitch = clamp(this.camPitch + look.dy, -0.35, 1.15);
    if (Math.abs(look.dx) + Math.abs(look.dy) > 0.0005) this.idleLook = 0;
    else this.idleLook += dt;
    if (input.consumeJump()) this.jumpQ = true;
    if (input.consumeAction()) this.actionQ = true;
  }

  private stepSim(): void {
    const sim = this.sim;
    for (const p of sim.players) {
      const b = this.brains.get(p.id);
      if (b) {
        p.input = b.update(C.SIM_DT);
      } else if (p.id === this.selfId) {
        p.input = this.humanInput();
      }
    }
    sim.step(C.SIM_DT);
    this.net?.collect(sim.events);
    this.handleEvents(sim.events);
    sim.events.length = 0;
  }

  private humanInput() {
    const input = this.svc.input;
    const me = this.sim.players[this.selfId];
    if (this.phase !== 'play' || !me.alive) return NO_INPUT;
    const mv = input.move();
    const fx = Math.sin(this.camYaw);
    const fz = Math.cos(this.camYaw);
    const mx = Math.cos(this.camYaw) * mv.x + fx * mv.y;
    const mz = -Math.sin(this.camYaw) * mv.x + fz * mv.y;
    const jump = this.jumpQ;
    const action = this.actionQ;
    this.jumpQ = false;
    this.actionQ = false;
    return { mx, mz, sprint: input.sprint(), jump, action, aim: this.aimDir() };
  }

  /** 画面の真ん中（照準）へ向かう、かぶくんからの向き */
  private aimDir(): { x: number; y: number; z: number } {
    const me = this.sim.players[this.selfId];
    const cam = this.stage.camera;
    const fwd = cam.getDirection(Vector3.Forward());
    const from = cam.position;
    const far = from.add(fwd.scale(90));
    const f = this.sim.physics.raySolid(from.x, from.y, from.z, far.x, far.y, far.z);
    const hit = f === null ? far : from.add(fwd.scale(90 * f));
    const mx = me.pos.x;
    const my = me.pos.y + 1;
    const mz = me.pos.z;
    let dx = hit.x - mx;
    let dy = hit.y - my;
    let dz = hit.z - mz;
    // 照準が自分の後ろ・すぐ近くのときはカメラの向きをそのまま使う
    if (dx * fwd.x + dz * fwd.z < 2) {
      dx = fwd.x;
      dy = fwd.y;
      dz = fwd.z;
    }
    const l = Math.hypot(dx, dy, dz) || 1;
    return { x: dx / l, y: dy / l, z: dz / l };
  }

  // ------------------------------------------------------------------
  // できごと → 演出・音・知らせ
  // ------------------------------------------------------------------

  private handleEvents(events: readonly TagEvent[]): void {
    const sim = this.sim;
    const fx = this.view.fx;
    const me = this.selfId;
    for (const e of events) {
      switch (e.t) {
        case 'jump': {
          const p = sim.players[e.p];
          this.sound('jump', p.pos.x, p.pos.y, p.pos.z, 0.7);
          break;
        }
        case 'land': {
          const p = sim.players[e.p];
          if (e.hard) {
            fx.burst('dust', p.pos.x, p.pos.y + 0.1, p.pos.z, 1.2);
            this.sound('thud', p.pos.x, p.pos.y, p.pos.z, 0.8);
          } else this.sound('land', p.pos.x, p.pos.y, p.pos.z, 0.5);
          break;
        }
        case 'hit': {
          const p = sim.players[e.p];
          fx.burst('spark', p.pos.x, p.pos.y + 0.8, p.pos.z, 1.6);
          fx.burst('pow', p.pos.x, p.pos.y + 0.8, p.pos.z, 1);
          this.sound('hurt', p.pos.x, p.pos.y, p.pos.z, 1);
          if (e.p === me) {
            this.hud.hurt();
            this.shake = Math.max(this.shake, 0.6);
            // 画面にさわる前に震わせるとブラウザが怒るので、さわった後だけ
            if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(120);
            if (e.hp > 0) this.hud.alert(e.hp === 1 ? 'あと 1 回でアウト！' : `のこり HP ${e.hp}`, 'danger', 1.4);
          }
          break;
        }
        case 'out': {
          const p = sim.players[e.p];
          fx.burst('smoke', p.pos.x, p.pos.y + 0.6, p.pos.z, 0.8);
          this.sound('out', p.pos.x, p.pos.y, p.pos.z, e.p === me ? 1 : 0.7);
          const how = e.src === 'left' ? 'いなくなった' : e.src === 'blue' ? '青鬼に食べられた' : e.src === 'meteor' ? '隕石にやられた' : e.src === 'zone' ? 'ミサイルにやられた' : 'レーザーにやられた';
          if (!this.opts.attract) this.hud.feed(`<b style="color:${p.setup.color}">${p.setup.name}</b> が${how}`);
          if (e.p === me) {
            this.hud.announce('アウト！', `${formatTime(sim.time)} 逃げ切った`, '#ff6b6b', 2.6);
            this.svc.music.setMood('none');
          }
          break;
        }
        case 'eaten': {
          const p = sim.players[e.p];
          this.sound('gulp', p.pos.x, p.pos.y, p.pos.z, 1);
          if (e.p === me) this.shake = 0.8;
          break;
        }
        case 'spotted': {
          const h = sim.hayatos.find((x) => x.id === e.h);
          if (e.p === me && h) {
            if (h.kind === 'blue') this.hud.alert('青鬼に追われている！ 路地へ逃げろ', 'danger', 2.4);
            else this.hud.alert('ハヤトに見つかった！', 'danger', 1.6);
          }
          break;
        }
        case 'laser_charge': {
          const h = sim.hayatos.find((x) => x.id === e.h);
          if (h) this.sound('charge', h.pos.x, h.pos.y, h.pos.z, e.p === me ? 0.9 : 0.4);
          break;
        }
        case 'laser_fire': {
          const h = sim.hayatos.find((x) => x.id === e.h);
          if (h) this.sound('laser', h.pos.x, h.pos.y, h.pos.z, 0.9);
          break;
        }
        case 'bolt_end':
          fx.burst('spark', e.x, e.y, e.z, e.wall ? 1 : 0.6);
          if (e.wall) this.sound('zap', e.x, e.y, e.z, 0.6);
          break;
        case 'punch': {
          const t = sim.players[e.target];
          fx.burst('pow', t.pos.x, t.pos.y + 0.8, t.pos.z, e.combo ? 2 : 1.3);
          this.sound('punch', t.pos.x, t.pos.y, t.pos.z, 1, e.combo ? 0.7 : 1);
          if (e.target === me) {
            this.shake = 0.5;
            this.hud.alert(`${sim.players[e.p].setup.name} にパンチされた！`, 'warn', 1.4);
          }
          if (e.p === me && e.combo) this.hud.alert('ふらふらに追い打ち！ 大ふっとび！', 'info', 1.4);
          break;
        }
        case 'whiff': {
          const p = sim.players[e.p];
          this.sound('whiff', p.pos.x, p.pos.y, p.pos.z, 0.6);
          break;
        }
        case 'rocket_fire': {
          const p = sim.players[e.p];
          this.sound('rocket', p.pos.x, p.pos.y, p.pos.z, 0.9);
          break;
        }
        case 'explode':
          fx.explosion(e.x, e.y, e.z, 1);
          this.view.addScorch(e.x, sim.physics.heights.heightAt(e.x, e.z, 0.2), e.z, 4);
          this.sound('explode', e.x, e.y, e.z, 1);
          this.shakeAt(e.x, e.y, e.z, 0.5);
          break;
        case 'pickup': {
          const p = sim.players[e.p];
          fx.burst('sparkle', p.pos.x, p.pos.y + 0.8, p.pos.z, 1);
          if (e.p === me) {
            this.svc.sfx.play(e.kind === 'heart' ? 'heart' : 'pickup');
            if (e.kind === 'heart') this.hud.alert('HP が全回復！', 'info', 1.4);
          }
          break;
        }
        case 'spawn':
          if (this.opts.attract) break;
          this.svc.sfx.play('spawn', { vol: 0.8 });
          if (e.kind === 'red') this.hud.announce(`ハヤトが ${e.count} 人に増えた！`, '', '#ff8fa3');
          else if (e.kind === 'blue') this.hud.announce('青鬼ハヤトが現れた！', '触れられたら食べられる。路地は入ってこられない', '#74c0fc', 3);
          else this.hud.announce('隕石ハヤトが現れた！', 'じっとしていると真上から隕石が降ってくる', '#ffa94d', 3);
          break;
        case 'hayato_down':
          fx.explosion(e.x, e.y, e.z, 1.6);
          fx.burst('confetti', e.x, e.y, e.z, 1);
          this.sound('boom', e.x, e.y, e.z, 1);
          if (!this.opts.attract) this.hud.feed(`${e.kind === 'blue' ? '青鬼' : e.kind === 'meteor' ? '隕石ハヤト' : 'ハヤト'}をロケットでたおした！ ハートが落ちた`);
          break;
        case 'meteor_target':
          if (e.p === me) this.hud.alert('隕石ハヤトが真上に飛んでくる！ 動いて！', 'warn', 2.2);
          break;
        case 'meteor_warn':
          this.sound('alarm', e.x, e.y, e.z, e.p === me ? 1 : 0.5);
          break;
        case 'meteor_impact':
          fx.explosion(e.x, e.y + 0.5, e.z, 2.2);
          this.view.addScorch(e.x, e.y, e.z, 8);
          this.sound('boom', e.x, e.y, e.z, 1);
          this.shakeAt(e.x, e.y, e.z, 1);
          break;
        case 'zone_start':
          if (!this.opts.attract) {
            this.hud.announce('ミサイルが降ってきた！', '赤い壁が迫ってくる。真ん中の噴水へ', '#ff6b6b', 3);
            this.svc.sfx.play('alarm');
          }
          break;
        case 'exhausted':
          if (e.p === me) {
            this.svc.sfx.play('puff');
            this.hud.alert('息切れ！', 'warn', 1.2);
          }
          break;
        case 'stun_hayato':
        case 'meteor_drop':
          break;
      }
    }
  }

  /** 場所つきの効果音（聞く人からの距離で音量、左右で定位） */
  private sound(name: SfxName, x: number, y: number, z: number, vol = 1, rate?: number): void {
    if (this.opts.attract) return;
    const t = this.camTarget;
    const d = Math.hypot(x - t.x, y - t.y, z - t.z);
    const v = vol * clamp(1 - d / 55, 0, 1);
    if (v < 0.03) return;
    const rx = Math.cos(this.camYaw);
    const rz = -Math.sin(this.camYaw);
    const pan = d > 1 ? ((x - t.x) * rx + (z - t.z) * rz) / d : 0;
    this.svc.sfx.play(name, { vol: v, pan: pan * 0.7, rate });
  }

  private shakeAt(x: number, y: number, z: number, amount: number): void {
    const t = this.camTarget;
    const d = Math.hypot(x - t.x, y - t.y, z - t.z);
    this.shake = Math.max(this.shake, amount * clamp(1 - d / 25, 0, 1));
  }

  // ------------------------------------------------------------------
  // 終わり
  // ------------------------------------------------------------------

  private checkEnd(): void {
    const sim = this.sim;
    if (this.opts.attract) {
      // デモは全員アウトか 3 分で作り直す（App が見る）
      return;
    }
    if (this.phase === 'play' && sim.finished) {
      this.phase = 'ending';
      this.phaseT = 0;
      const winner = sim.players.find((p) => p.alive);
      const solo = sim.players.length === 1;
      if (!solo && winner) {
        this.hud.announce(winner.id === this.selfId ? 'かち！' : `${winner.setup.name} のかち！`, `${formatTime(sim.time)} 逃げ切った`, '#ffd43b', 3);
        this.svc.sfx.play('win');
        this.view.fx.burst('confetti', winner.pos.x, winner.pos.y + 2, winner.pos.z, 1.5);
        this.spectateId = winner.id;
      }
      this.svc.music.setMood('none');
    }
    if (this.phase === 'ending' && this.phaseT > 3) this.finish();
  }

  private finish(): void {
    if (this.phase === 'done') return;
    this.phase = 'done';
    this.svc.input.setEnabled(false);
    if (this.net?.isHost && !this.aborted) this.opts.online?.client.send({ t: 'end' });
    this.onFinish?.(this.result());
  }

  /** オンラインの試合が途中で終わった */
  private abort(reason: string): void {
    if (this.aborted || (this.phase !== 'intro' && this.phase !== 'play')) return;
    this.aborted = true;
    this.hud.announce('試合おしまい', reason, '#ff8fa3', 3);
    this.svc.music.setMood('none');
    this.phase = 'ending';
    this.phaseT = 0;
  }

  /** デモを作り直す時か */
  get attractExpired(): boolean {
    return this.opts.attract && (this.sim.aliveCount <= 1 || this.sim.time > 150);
  }

  result(): TagResult {
    const sim = this.sim;
    // 早送りで結果へ進んだときは、生き残りが 1 人のときだけ「かち」
    const oneLeft = sim.aliveCount === 1 && sim.players.length > 1;
    const rows: TagResultRow[] = sim.players.map((p) => ({
      id: p.id,
      name: p.setup.name,
      color: p.setup.color,
      cpu: p.setup.cpu,
      time: p.alive ? sim.time : p.outAt,
      place: 0,
      winner: p.alive && oneLeft,
    }));
    rows.sort((a, b) => b.time - a.time);
    // 同じ時間（まだ生き残っている人どうし）は同じ順位
    rows.forEach((r, i) => (r.place = i > 0 && Math.abs(rows[i - 1].time - r.time) < 1e-6 ? rows[i - 1].place : i + 1));
    return { rows, me: rows.find((r) => r.id === this.selfId)!, solo: sim.players.length === 1, online: this.net !== null, aborted: this.aborted };
  }

  /** 結果の画面に切り替えるとき、試合の表示を消す */
  hideHud(): void {
    if (this.opts.attract) return;
    this.hud.show(false);
    this.svc.input.setEnabled(false);
    this.svc.music.setHeartbeat(0);
  }

  /** 見ている人の切り替え（アウトになったあと） */
  cycleSpectate(dir: number): void {
    const alive = this.sim.players.filter((p) => p.alive);
    if (!alive.length) return;
    const i = alive.findIndex((p) => p.id === this.spectateId);
    this.spectateId = alive[(i + dir + alive.length) % alive.length].id;
  }

  toggleFastForward(): boolean {
    if (this.withOthers) return false;
    this.timeScale = this.timeScale > 1 ? 1 : 4;
    return this.timeScale > 1;
  }

  // ------------------------------------------------------------------
  // カメラ
  // ------------------------------------------------------------------

  private updateCamera(dt: number): void {
    const sim = this.sim;
    const me = sim.players[this.selfId];
    let follow = me;
    if (!me.alive && !me.flinging && sim.time - me.outAt > 2.5) {
      if (this.spectateId < 0 || !sim.players[this.spectateId].alive) {
        const alive = sim.players.filter((p) => p.alive);
        this.spectateId = alive.length ? alive[0].id : me.id;
      }
      follow = sim.players[this.spectateId];
      // 見ている人の後ろへゆっくり回る
      if (this.idleLook > 1.2) this.camYaw = turnAngle(this.camYaw, follow.yaw, dt * 1.5);
    } else if (this.idleLook > 1.6 && me.speed > 2 && this.svc.input.touchMode) {
      // タッチでは、走っている向きの後ろへカメラがゆっくり回る
      this.camYaw = turnAngle(this.camYaw, Math.atan2(me.vx, me.vz), dt * 0.9);
    }
    // 序盤はカメラが上から寄ってくる
    let introK = 1;
    if (this.phase === 'intro') introK = clamp(this.phaseT / C.COUNTDOWN, 0, 1);
    const ease = 1 - Math.pow(1 - introK, 3);
    const tx = follow.pos.x;
    const ty = follow.pos.y + 1.25;
    const tz = follow.pos.z;
    const k = 1 - Math.exp(-dt * 14);
    this.camTarget.x += (tx - this.camTarget.x) * k;
    this.camTarget.y += (ty - this.camTarget.y) * (1 - Math.exp(-dt * 8));
    this.camTarget.z += (tz - this.camTarget.z) * k;
    const pitch = this.camPitch + (1 - ease) * 0.35;
    let dist = this.camDist + (1 - ease) * 4;
    // 始まりは正面から顔を見せて、後ろへ回り込む
    const yaw = this.camYaw + (1 - ease) * Math.PI;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const cx = this.camTarget.x - fx * Math.cos(pitch) * dist;
    const cy = this.camTarget.y + Math.sin(pitch) * dist;
    const cz = this.camTarget.z - fz * Math.cos(pitch) * dist;
    // 壁にめり込まないよう縮める
    const f = sim.physics.raySolid(this.camTarget.x, this.camTarget.y, this.camTarget.z, cx, cy, cz);
    if (f !== null) dist = Math.max(1.2, dist * f - 0.35);
    this.camPos.set(
      this.camTarget.x - fx * Math.cos(pitch) * dist,
      Math.max(0.4, this.camTarget.y + Math.sin(pitch) * dist),
      this.camTarget.z - fz * Math.cos(pitch) * dist,
    );
    // 揺れ
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const s = this.shake * this.shake * 0.5;
    const cam = this.stage.camera;
    cam.position.set(this.camPos.x + (Math.random() - 0.5) * s, this.camPos.y + (Math.random() - 0.5) * s, this.camPos.z + (Math.random() - 0.5) * s);
    cam.setTarget(this.camTarget);
    this.stage.focusShadows(this.camTarget.x + fx * 15, 0, this.camTarget.z + fz * 15);
  }

  private updateAttractCamera(dt: number): void {
    this.attractT += dt;
    const c = this.sim.town.center;
    const a = this.attractT * 0.05;
    const r = 92;
    const cam = this.stage.camera;
    cam.position.set(c.x + Math.cos(a) * r, 58 + Math.sin(this.attractT * 0.2) * 5, c.z + Math.sin(a) * r);
    this.camTarget.set(c.x, 2, c.z);
    cam.setTarget(this.camTarget);
    this.stage.focusShadows(c.x, 0, c.z);
  }

  // ------------------------------------------------------------------
  // HUD
  // ------------------------------------------------------------------

  private updateHud(dt: number): void {
    const sim = this.sim;
    const hud = this.hud;
    const me = sim.players[this.selfId];
    hud.update(dt);
    hud.setTime(this.phase === 'intro' ? 0 : me.alive ? sim.time : me.outAt);
    hud.setAlive(sim.aliveCount, sim.players.length, sim.players.length === 1);
    hud.setHp(me.hp);
    hud.setRockets(me.rockets);
    hud.setStamina(me.stamina, me.exhausted, me.sprinting);
    const touch = this.svc.input.touchMode;
    if (me.alive && this.phase === 'play') {
      const target = sim.punchTarget(me);
      if (target) hud.hint(`${touch ? 'タップ' : 'クリック / F'} で <b>${target.setup.name}</b> をパンチ`);
      else if (me.rockets > 0) hud.hint(`${touch ? 'タップ' : 'クリック / F'} でロケット発射（のこり ${me.rockets}）`);
      else if (!touch && !this.svc.input.pointerLocked) hud.hint(this.svc.input.lockUnavailable ? 'ドラッグで見回す・クリックでパンチ' : '画面をクリックするとマウスで見回せる');
      else hud.hint('');
      hud.setCrosshair(!target && me.rockets > 0);
    } else {
      hud.hint('');
      hud.setCrosshair(false);
    }

    // 怖い曲と心臓の音
    let danger = 0;
    let heart = 0;
    if (me.alive) {
      for (const h of sim.hayatos) {
        if (h.target !== me.id) continue;
        if (h.kind === 'red' && (h.state === 'aim' || h.state === 'cool')) danger = Math.max(danger, 0.6);
        if (h.kind === 'blue' && h.state === 'chase') {
          const d = Math.hypot(h.pos.x - me.pos.x, h.pos.z - me.pos.z);
          danger = 1;
          heart = Math.max(heart, clamp(1 - d / 32, 0.15, 1));
        }
        if (h.kind === 'meteor' && (h.state === 'approach' || h.state === 'warn')) danger = Math.max(danger, 0.8);
      }
      if (danger > 0) this.scaryHold = C.SCARY_HOLD;
      else this.scaryHold -= dt;
      if (this.phase === 'play') this.svc.music.setMood(this.scaryHold > 0 ? 'scary' : 'happy');
    }
    this.svc.music.setHeartbeat(heart);
    hud.danger(danger * 0.8 + (me.alive && me.hp === 1 ? 0.25 + Math.sin(sim.time * 5) * 0.1 : 0));

    // 見ている人
    const spectating = !me.alive && !me.flinging && sim.time - me.outAt > 2.5 && this.phase === 'play';
    if (spectating && this.spectateId >= 0) {
      const f = sim.players[this.spectateId];
      hud.spectate(f.setup.name, f.setup.color);
    } else hud.spectate(null);

    // 名札
    const engine = this.svc.engine;
    const w = engine.getRenderWidth();
    const h = engine.getRenderHeight();
    const scaleX = window.innerWidth / w;
    const scaleY = window.innerHeight / h;
    const cam = this.stage.camera;
    const vm = cam.getViewMatrix();
    const pm = cam.getProjectionMatrix();
    const transform = vm.multiply(pm);
    const viewport = cam.viewport.toGlobal(w, h);
    const labels = sim.players.map((p, i) => {
      const head = this.view.headOf(i);
      const sp = Vector3.Project(head, Matrix.IdentityReadOnly, transform, viewport);
      const dist = Vector3.Distance(head, cam.position);
      const visible = p.id !== this.selfId && sp.z > 0 && sp.z < 1 && dist < 45 && (p.alive || sim.time - p.outAt < 3) && p.eatenBy < 0;
      return { x: sp.x * scaleX, y: sp.y * scaleY, visible, name: p.setup.name, color: p.setup.color, hp: p.hp, alive: p.alive, stunned: p.stun > 0 };
    });
    hud.labels(labels);
    hud.drawMap(sim, this.selfId, this.camYaw, sim.time);
  }

  dispose(): void {
    // デモを捨てるときは、次の試合の入力・表示を消さない
    if (!this.opts.attract) {
      this.svc.input.setEnabled(false);
      this.svc.input.onTouchModeChange = null;
      this.svc.music.setHeartbeat(0);
      this.hud.show(false);
    }
    // ホストが試合の途中でやめたら、部屋をロビーにもどす（ゲストの試合も終わる）
    if (this.net?.isHost && this.phase !== 'done') this.opts.online?.client.send({ t: 'end' });
    this.net?.dispose();
    if (this.opts.online) this.opts.online.client.onClose = null;
    this.view.dispose();
    this.stage.dispose();
    this.sim.physics.dispose();
  }
}

export function formatTime(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const cs = Math.floor((s * 10) % 10);
  return `${m}:${String(sec).padStart(2, '0')}.${cs}`;
}

function turnAngle(a: number, b: number, step: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d) <= step ? b : a + Math.sign(d) * step;
}
