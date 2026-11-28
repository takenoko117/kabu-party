/**
 * 鬼ごっこのルール（シミュレーション）。描画に依存しないので vitest から検証できる。
 *
 * かぶくん（人・CPU）は空飛ぶ顔のハヤトから逃げる。ハヤトは見つけると照準の線を見せてからレーザーを撃つ。
 * 3 回当たるとアウト。時間がたつとハヤトが倍々に増え、青鬼（触れたら食べられる）・隕石ハヤト（じっとしている人を狙う）・
 * ミサイル（外側から狭まる）が加わる。最後まで残った人の勝ち（ひとりのときは逃げ切った時間）。
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import * as C from './config';
import { Rng } from './rng';
import type { TagPhysics } from './physics';
import type { TownLayout, Vec2 } from './town';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 1 歩ぶんの操作。mx, mz は世界の向きで、長さ 0〜1（アナログ） */
export interface PlayerInput {
  mx: number;
  mz: number;
  sprint: boolean;
  /** 押した瞬間だけ true */
  jump: boolean;
  /** 押した瞬間だけ true（パンチ / ロケット） */
  action: boolean;
  /** ロケットを撃つ向き（長さ 1） */
  aim: Vec3;
}

export const NO_INPUT: PlayerInput = { mx: 0, mz: 0, sprint: false, jump: false, action: false, aim: { x: 0, y: 0, z: 1 } };

export type HitSource = 'laser' | 'meteor' | 'zone' | 'blue' | 'left';

export interface PlayerSetup {
  name: string;
  color: string;
  cpu: boolean;
}

export class TagPlayer {
  readonly pos: Vec3;
  /** 横の速さ */
  vx = 0;
  vz = 0;
  vy = 0;
  yaw = 0;
  grounded = true;
  hp = C.MAX_HP;
  alive = true;
  /** アウトになった時刻（生きている間は -1） */
  outAt = -1;
  outBy: HitSource | null = null;
  stamina = C.STAMINA_MAX;
  exhausted = false;
  sprinting = false;
  /** 無敵の残り（ふっとび中は減らない） */
  invuln = 0;
  flinging = false;
  flingT = 0;
  /** 動けない残り（着地してから減る） */
  stun = 0;
  /** ふっとびが終わったときにかかるスタン */
  stunPending = 0;
  rockets = 0;
  punchCd = 0;
  rocketCd = 0;
  /** パンチの振り（描画用。打った瞬間 1 から 0 へ） */
  punchAnim = 0;
  /** こん棒の振り（描画用。なぐった・空振りした瞬間 1 から 0 へ） */
  swingAnim = 0;
  /** 隕石ハヤトに狙われる「じっとしている」判定 */
  stillAnchor: Vec2;
  stillT = 0;
  /** 食べた青鬼の id（食べられたとき） */
  eatenBy = -1;
  input: PlayerInput = NO_INPUT;
  /**
   * オンラインで、ほかの人の画面で動かしているかぶくん（位置は通信で届く）。
   * このシミュレーションでは動かさず、当たり・拾う物・パンチの判定だけをする。
   */
  remote = false;
  /** 通信で届いた「パンチ / ロケット」（次の 1 歩で行う。ロケットの向き） */
  pendingAction: Vec3 | null = null;
  constructor(
    readonly id: number,
    readonly setup: PlayerSetup,
    pos: Vec3,
    readonly collider: RAPIER.Collider,
  ) {
    this.pos = { ...pos };
    this.stillAnchor = { x: pos.x, z: pos.z };
  }
  get invulnerable(): boolean {
    return this.flinging || this.invuln > 0;
  }
  get speed(): number {
    return Math.hypot(this.vx, this.vz);
  }
}

export type HayatoKind = 'red' | 'blue' | 'meteor';
export type HayatoState =
  | 'wander'
  | 'aim'
  | 'cool'
  | 'search'
  | 'chase'
  | 'eat'
  | 'approach'
  | 'warn';

export class Hayato {
  yaw = 0;
  state: HayatoState = 'wander';
  /** 狙っている人の id（-1 = なし） */
  target = -1;
  /** いまの状態に入ってからの時間 */
  t = 0;
  stun = 0;
  goal: Vec2;
  goalT = 0;
  lastSeen: Vec3 | null = null;
  vx = 0;
  vz = 0;
  /** 照準の向き（ため中の線の向き） */
  aim: Vec3 = { x: 0, y: 0, z: 1 };
  /** 青鬼: 近づけない時間・いちばん近づいた距離・無視する相手 */
  giveT = 0;
  bestDist = Infinity;
  ignore = new Map<number, number>();
  detourT = 0;
  detourSign = 1;
  stuckT = 0;
  /** 隕石ハヤト: 隕石を落とす地点 */
  warnPos: Vec3 | null = null;
  /** 出てきてからの時間（描画の登場演出用） */
  age = 0;
  constructor(
    readonly id: number,
    readonly kind: HayatoKind,
    readonly pos: Vec3,
    readonly collider: RAPIER.Collider | null,
  ) {
    this.goal = { x: pos.x, z: pos.z };
  }
  get size(): number {
    return this.kind === 'blue' ? C.BLUE_SIZE : this.kind === 'meteor' ? C.METEOR_SIZE : C.HAYATO_SIZE;
  }
}

export interface Projectile {
  id: number;
  pos: Vec3;
  vel: Vec3;
  dist: number;
  owner: number;
}

export interface MeteorRock {
  id: number;
  pos: Vec3;
  targetY: number;
}

export interface Pickup {
  pos: Vec3;
  active: boolean;
  respawn: number;
}

export interface Heart {
  id: number;
  pos: Vec3;
  t: number;
}

export type TagEvent =
  | { t: 'jump'; p: number }
  | { t: 'land'; p: number; hard: boolean }
  | { t: 'hit'; p: number; src: HitSource; hp: number }
  | { t: 'out'; p: number; src: HitSource }
  | { t: 'eaten'; p: number; h: number }
  | { t: 'spotted'; h: number; p: number }
  | { t: 'laser_charge'; h: number; p: number }
  | { t: 'laser_fire'; h: number; id: number }
  | { t: 'bolt_end'; id: number; x: number; y: number; z: number; wall: boolean }
  | { t: 'punch'; p: number; target: number; combo: boolean }
  | { t: 'whiff'; p: number }
  | { t: 'rocket_fire'; p: number; id: number }
  | { t: 'explode'; id: number; x: number; y: number; z: number }
  | { t: 'pickup'; p: number; kind: 'rocket' | 'heart' }
  | { t: 'spawn'; kind: HayatoKind; count: number; h: number }
  | { t: 'hayato_down'; h: number; kind: HayatoKind; x: number; y: number; z: number }
  | { t: 'meteor_target'; h: number; p: number }
  | { t: 'meteor_warn'; h: number; p: number; x: number; y: number; z: number }
  | { t: 'meteor_drop'; id: number; h: number }
  | { t: 'meteor_impact'; id: number; x: number; y: number; z: number }
  | { t: 'zone_start' }
  | { t: 'exhausted'; p: number }
  | { t: 'stun_hayato'; h: number };

/**
 * シミュレーションの役わり。
 *  - solo: ひとりで全部を計算する
 *  - host: オンラインのホスト。ハヤト・当たり・CPU・決着を計算する（ほかの人のかぶくんは remote）
 *  - guest: オンラインのゲスト。自分のかぶくんだけを動かし、ほかはホストの様子（net.ts）で上書きされる
 */
export type SimRole = 'solo' | 'host' | 'guest';

/** ふっとばした記録（ホストが、その人の画面へ「ふっとべ」と伝えるため） */
export interface FlingOrder {
  p: number;
  vx: number;
  vz: number;
  vy: number;
  stun: number;
}

export class TagSim {
  readonly players: TagPlayer[] = [];
  readonly hayatos: Hayato[] = [];
  readonly bolts: Projectile[] = [];
  readonly rockets: Projectile[] = [];
  readonly meteors: MeteorRock[] = [];
  readonly pickups: Pickup[];
  readonly hearts: Heart[] = [];
  readonly events: TagEvent[] = [];
  /** この 1 歩でふっとばした人（ホストが送る。送ったら空にする） */
  readonly flingOrders: FlingOrder[] = [];
  /** 足かせと鎖でつなぐか（部屋の設定。ひとりなら意味はない） */
  chained = false;
  /** ゲストが押した「パンチ / ロケット」（ホストへ送る。送ったら空にする） */
  readonly actionRequests: Vec3[] = [];
  readonly rng: Rng;
  /** 試合の経過時間（秒） */
  time = 0;
  /** ミサイルの壁の、中心からの半分の幅（狭まる前は町の外） */
  zoneHalf: number;
  zoneActive = false;
  private nextId = 1;
  private doubleAt = C.HAYATO_DOUBLE_INTERVAL;
  private blueAt = C.BLUE_FIRST;
  private meteorAt = C.METEOR_FIRST;
  readonly town: TownLayout;

  constructor(
    readonly physics: TagPhysics,
    setups: readonly PlayerSetup[],
    seed: number,
    readonly role: SimRole = 'solo',
  ) {
    this.town = physics.town;
    this.rng = new Rng(seed ^ 0x5bd1e995);
    this.zoneHalf = this.town.size;
    setups.forEach((s, i) => {
      const sp = this.town.spawns[i % this.town.spawns.length];
      const col = physics.addPlayer(sp.x, 0, sp.z);
      const p = new TagPlayer(i, s, { x: sp.x, y: 0, z: sp.z }, col);
      // 噴水のほうを向いて集まる
      p.yaw = Math.atan2(this.town.center.x - sp.x, this.town.center.z - sp.z);
      this.players.push(p);
    });
    this.pickups = this.town.rockets.map((r) => ({ pos: { x: r.x, y: 0, z: r.z }, active: true, respawn: 0 }));
    // ゲストのハヤトはホストの様子から作る
    if (role !== 'guest') for (let i = 0; i < C.HAYATO_START; i++) this.spawnHayato('red');
  }

  // ------------------------------------------------------------------
  // 進める
  // ------------------------------------------------------------------

  step(dt: number = C.SIM_DT): void {
    this.time += dt;
    if (this.role === 'guest') {
      // ゲストは自分のかぶくんだけ（ほかはホストの様子で上書きされる）
      for (const p of this.players) {
        if (p.remote) this.updatePuppet(p, dt);
        else this.updatePlayer(p, dt);
      }
      this.pullByChain(dt);
      this.separatePlayers();
      return;
    }
    this.schedule();
    for (const p of this.players) {
      if (p.remote) this.updatePuppet(p, dt);
      else this.updatePlayer(p, dt);
    }
    this.pullByChain(dt);
    this.separatePlayers();
    for (const h of [...this.hayatos]) this.updateHayato(h, dt);
    this.separateHayatos();
    this.updateBolts(dt);
    this.updateRockets(dt);
    this.updateMeteors(dt);
    this.updatePickups(dt);
    this.updateZone(dt);
  }

  get aliveCount(): number {
    let n = 0;
    for (const p of this.players) if (p.alive) n++;
    return n;
  }

  /** 終わったか（みんなで遊ぶときは残り 1 人、ひとりならアウトになったら） */
  get finished(): boolean {
    const alive = this.aliveCount;
    return this.players.length > 1 ? alive <= 1 : alive === 0;
  }

  /** ハヤトの速さの倍率（時間がたつほど速い） */
  get speedMul(): number {
    return Math.min(C.HAYATO_SPEEDUP_MAX, 1 + (this.time / 60) * C.HAYATO_SPEEDUP_PER_MIN);
  }

  countKind(kind: HayatoKind): number {
    let n = 0;
    for (const h of this.hayatos) if (h.kind === kind) n++;
    return n;
  }

  // ------------------------------------------------------------------
  // 出てくる時刻
  // ------------------------------------------------------------------

  private schedule(): void {
    if (this.time >= this.doubleAt) {
      this.doubleAt += C.HAYATO_DOUBLE_INTERVAL;
      const n = this.countKind('red');
      const add = Math.min(Math.max(n, 2), C.HAYATO_MAX - n);
      let first = -1;
      for (let i = 0; i < add; i++) {
        const h = this.spawnHayato('red');
        if (first < 0) first = h.id;
      }
      if (add > 0) this.events.push({ t: 'spawn', kind: 'red', count: n + add, h: first });
    }
    if (this.time >= this.blueAt) {
      this.blueAt += C.BLUE_INTERVAL;
      if (this.countKind('blue') < C.BLUE_MAX) {
        const h = this.spawnHayato('blue');
        this.events.push({ t: 'spawn', kind: 'blue', count: this.countKind('blue'), h: h.id });
      }
    }
    if (this.time >= this.meteorAt) {
      this.meteorAt += C.METEOR_INTERVAL;
      if (this.countKind('meteor') < C.METEOR_MAX) {
        const h = this.spawnHayato('meteor');
        this.events.push({ t: 'spawn', kind: 'meteor', count: this.countKind('meteor'), h: h.id });
      }
    }
    if (!this.zoneActive && this.time >= C.ZONE_START) {
      this.zoneActive = true;
      this.zoneHalf = this.town.size / 2 + 2;
      this.events.push({ t: 'zone_start' });
    }
  }

  /** 生きている人全員から離れた所を探す */
  private farPoint(minDist: number, candidates: readonly Vec2[]): Vec2 {
    let best: Vec2 = candidates[0];
    let bestD = -1;
    const pool = this.rng.shuffle([...candidates]);
    for (const c of pool) {
      if (!this.insideZone(c.x, c.z, 4)) continue;
      let d = Infinity;
      for (const p of this.players) if (p.alive) d = Math.min(d, Math.hypot(p.pos.x - c.x, p.pos.z - c.z));
      if (d >= minDist) return c;
      if (d > bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  spawnHayato(kind: HayatoKind, at?: Vec2): Hayato {
    const t = this.town;
    let h: Hayato;
    if (kind === 'blue') {
      const p = at ?? this.farPoint(C.HAYATO_SPAWN_MIN_DIST, t.nodes);
      const col = this.physics.addBlue(p.x, 0, p.z);
      h = new Hayato(this.nextId++, 'blue', { x: p.x, y: 0, z: p.z }, col);
    } else if (kind === 'meteor') {
      const p = at ?? this.farPoint(C.HAYATO_SPAWN_MIN_DIST, t.nodes);
      h = new Hayato(this.nextId++, 'meteor', { x: p.x, y: C.METEOR_ALT, z: p.z }, null);
    } else {
      const randoms: Vec2[] = [...t.nodes];
      for (let i = 0; i < 20; i++) randoms.push({ x: this.rng.range(6, t.size - 6), z: this.rng.range(6, t.size - 6) });
      const p = at ?? this.farPoint(C.HAYATO_SPAWN_MIN_DIST, randoms);
      const y = this.physics.heights.heightAt(p.x, p.z, 1) + C.HAYATO_HOVER;
      h = new Hayato(this.nextId++, 'red', { x: p.x, y, z: p.z }, null);
    }
    h.yaw = this.rng.range(0, Math.PI * 2);
    this.pickWanderGoal(h);
    this.hayatos.push(h);
    return h;
  }

  // ------------------------------------------------------------------
  // かぶくん
  // ------------------------------------------------------------------

  private updatePlayer(p: TagPlayer, dt: number): void {
    p.punchCd = Math.max(0, p.punchCd - dt);
    p.rocketCd = Math.max(0, p.rocketCd - dt);
    p.punchAnim = Math.max(0, p.punchAnim - dt * 3);
    p.swingAnim = Math.max(0, p.swingAnim - dt * C.SWING_ANIM_RATE);
    if (p.flinging) {
      this.flingStep(p, dt);
      return;
    }
    if (!p.alive) return;
    p.invuln = Math.max(0, p.invuln - dt);
    if (p.stun > 0 && p.grounded) p.stun = Math.max(0, p.stun - dt);
    const canControl = p.stun <= 0;
    const inp = canControl ? p.input : NO_INPUT;

    // 向きと速さ
    let mx = inp.mx;
    let mz = inp.mz;
    const mag = Math.hypot(mx, mz);
    if (mag > 1) {
      mx /= mag;
      mz /= mag;
    }
    const moving = mag > 0.1;
    const wantSprint = inp.sprint && moving && !p.exhausted && p.stamina > 0;
    p.sprinting = wantSprint;
    if (wantSprint) {
      p.stamina -= dt;
      if (p.stamina <= 0) {
        p.stamina = 0;
        p.exhausted = true;
        p.sprinting = false;
        this.events.push({ t: 'exhausted', p: p.id });
      }
    } else {
      p.stamina = Math.min(C.STAMINA_MAX, p.stamina + C.STAMINA_REGEN * dt);
    }
    if (p.exhausted && p.stamina >= C.STAMINA_RECOVER) p.exhausted = false;

    const speed = p.sprinting ? C.SPRINT_SPEED : C.WALK_SPEED;
    const tx = mx * speed;
    const tz = mz * speed;
    const accel = (p.grounded ? C.GROUND_ACCEL : C.AIR_ACCEL) * dt;
    const dvx = tx - p.vx;
    const dvz = tz - p.vz;
    const dv = Math.hypot(dvx, dvz);
    if (dv <= accel) {
      p.vx = tx;
      p.vz = tz;
    } else {
      p.vx += (dvx / dv) * accel;
      p.vz += (dvz / dv) * accel;
    }
    if (moving) p.yaw = turnToward(p.yaw, Math.atan2(mx, mz), 14 * dt);

    if (inp.jump && p.grounded) {
      p.vy = C.JUMP_SPEED;
      p.grounded = false;
      this.events.push({ t: 'jump', p: p.id });
    }
    p.vy -= C.GRAVITY * dt;
    const wasGrounded = p.grounded;
    const fallSpeed = p.vy;
    const r = this.physics.move('player', p.collider, p.pos.x, p.pos.y, p.pos.z, p.vx * dt, p.vy * dt, p.vz * dt, C.PLAYER_HALF_HEIGHT + C.PLAYER_RADIUS);
    const movedY = r.y - p.pos.y;
    p.pos.x = r.x;
    p.pos.y = r.y;
    p.pos.z = r.z;
    p.grounded = r.grounded;
    if (p.grounded && p.vy < 0) {
      if (!wasGrounded) this.events.push({ t: 'land', p: p.id, hard: fallSpeed < -12 });
      p.vy = 0;
    } else if (p.vy > 0 && movedY < p.vy * dt * 0.5) {
      // 天井に頭をぶつけた
      p.vy = 0;
    }

    // 行動（パンチ / ロケット）。ゲストはホストに判定してもらう
    if (inp.action) {
      if (this.role === 'guest') {
        this.actionRequests.push({ ...inp.aim });
        // ロケットを撃たないときは、返事を待たずにこん棒を振って見せる
        if ((this.punchTarget(p) || p.rockets <= 0) && p.swingAnim < 0.4) p.swingAnim = 1;
      }
      else this.doAction(p);
    }

    this.trackStill(p, dt);
    if (this.role !== 'guest') this.collectPickups(p);
  }

  /**
   * 通信で動かしているかぶくん（remote）の 1 歩。位置は applyRemotePose で入るので、時計を進めて、
   * ホストなら届いたパンチ / ロケットを行い、拾う物を調べる。
   */
  private updatePuppet(p: TagPlayer, dt: number): void {
    p.punchCd = Math.max(0, p.punchCd - dt);
    p.rocketCd = Math.max(0, p.rocketCd - dt);
    p.punchAnim = Math.max(0, p.punchAnim - dt * 3);
    p.swingAnim = Math.max(0, p.swingAnim - dt * C.SWING_ANIM_RATE);
    if (p.flinging) {
      p.flingT += dt;
      return;
    }
    if (!p.alive) return;
    p.invuln = Math.max(0, p.invuln - dt);
    if (this.role === 'guest') return;
    if (p.pendingAction) {
      p.input = { ...NO_INPUT, aim: p.pendingAction };
      this.doAction(p);
      p.input = NO_INPUT;
      p.pendingAction = null;
    }
    this.trackStill(p, dt);
    this.collectPickups(p);
  }

  /**
   * 通信で届いた、ほかの人の画面のかぶくんの様子を入れる。
   * ふっとびの終わりはその人の画面で決まるので、ここで起き上がりの無敵をつける。
   */
  applyRemotePose(p: TagPlayer, x: number, y: number, z: number, yaw: number, vx: number, vz: number, vy: number, grounded: boolean, flinging: boolean, sprinting: boolean, stun: number): void {
    p.pos.x = x;
    p.pos.y = y;
    p.pos.z = z;
    p.yaw = yaw;
    p.vx = vx;
    p.vz = vz;
    p.vy = vy;
    p.grounded = grounded;
    p.sprinting = sprinting;
    if (p.flinging && !flinging) {
      // 「ふっとべ」が届く前の古い知らせで起き上がらないよう、少し待つ
      if (p.flingT > 0.6) {
        p.flinging = false;
        if (p.alive) p.invuln = Math.max(p.invuln, C.INVULN_TIME);
        p.stunPending = 0;
        p.stillAnchor = { x, z };
        p.stillT = 0;
      }
    } else if (!p.flinging && flinging) {
      p.flinging = true;
      p.flingT = 0;
    }
    if (!p.flinging) p.stun = stun;
  }

  private trackStill(p: TagPlayer, dt: number): void {
    if (Math.hypot(p.pos.x - p.stillAnchor.x, p.pos.z - p.stillAnchor.z) > C.METEOR_STILL_RADIUS) {
      p.stillAnchor = { x: p.pos.x, z: p.pos.z };
      p.stillT = 0;
    } else {
      p.stillT += dt;
    }
  }

  /** ふっとばす（横の速さ vx, vz と上向きの速さ up） */
  startFling(p: TagPlayer, vx: number, vz: number, up: number, stunPending = 0): void {
    p.stunPending = stunPending;
    if (this.role === 'host' && p.remote) this.flingOrders.push({ p: p.id, vx, vz, vy: up, stun: stunPending });
    p.flinging = true;
    p.flingT = 0;
    p.vx = vx;
    p.vz = vz;
    p.vy = up;
    p.grounded = false;
    p.stun = 0;
    p.sprinting = false;
  }

  private flingStep(p: TagPlayer, dt: number): void {
    p.flingT += dt;
    p.vy -= C.GRAVITY * C.FLING_GRAVITY_MUL * dt;
    const drag = Math.max(0, 1 - C.FLING_DRAG * dt);
    p.vx *= drag;
    p.vz *= drag;
    const dist = Math.hypot(p.vx, p.vy, p.vz) * dt;
    const n = Math.max(1, Math.ceil(dist / C.FLING_SUBSTEP));
    const sdt = dt / n;
    const center = C.PLAYER_HALF_HEIGHT + C.PLAYER_RADIUS;
    for (let i = 0; i < n; i++) {
      const dx = p.vx * sdt;
      const dy = p.vy * sdt;
      const dz = p.vz * sdt;
      const r = this.physics.move('player', p.collider, p.pos.x, p.pos.y, p.pos.z, dx, dy, dz, center);
      const ax = r.x - p.pos.x;
      const ay = r.y - p.pos.y;
      const az = r.z - p.pos.z;
      p.pos.x = r.x;
      p.pos.y = r.y;
      p.pos.z = r.z;
      // 町の壁はすべて軸にそろっているので、軸ごとに「進めなかった」ら跳ね返す
      const eps = 1e-4;
      if (Math.abs(dx) > eps && Math.abs(ax) < Math.abs(dx) * 0.5) p.vx = -p.vx * C.FLING_BOUNCE;
      if (Math.abs(dz) > eps && Math.abs(az) < Math.abs(dz) * 0.5) p.vz = -p.vz * C.FLING_BOUNCE;
      if (dy > eps && ay < dy * 0.5) p.vy = -p.vy * C.FLING_BOUNCE;
      p.grounded = r.grounded;
      if (r.grounded && p.vy <= 0) {
        if (-p.vy > C.FLING_BOUNCE_MIN) {
          this.events.push({ t: 'land', p: p.id, hard: true });
          p.vy = -p.vy * C.FLING_LAND_BOUNCE;
          p.vx *= 0.85;
          p.vz *= 0.85;
          p.grounded = false;
        } else {
          p.vy = 0;
          // 転がる摩擦
          const sp = Math.hypot(p.vx, p.vz);
          const ns = Math.max(0, sp - C.FLING_FRICTION * sdt);
          if (sp > 0) {
            p.vx *= ns / sp;
            p.vz *= ns / sp;
          }
        }
      }
    }
    // 着地していて、遅くなったか、操作を入れたら起き上がる
    const wantsControl = p.alive && p.flingT > 0.35 && (Math.hypot(p.input.mx, p.input.mz) > 0.3 || p.input.jump);
    if (p.grounded && (p.speed < C.FLING_END_SPEED || wantsControl)) this.endFling(p);
    else if (p.flingT > C.FLING_MAX_TIME && p.grounded) this.endFling(p);
    else if (p.flingT > C.FLING_MAX_TIME + 3) this.endFling(p);
    if (p.alive && this.role !== 'guest') this.collectPickups(p);
  }

  private endFling(p: TagPlayer): void {
    p.flinging = false;
    p.vy = 0;
    if (!p.alive) {
      p.vx = 0;
      p.vz = 0;
      return;
    }
    // 起き上がりは勢いを少しだけ残す
    p.vx *= 0.3;
    p.vz *= 0.3;
    p.invuln = Math.max(p.invuln, C.INVULN_TIME);
    if (p.stunPending > 0) {
      p.stun = p.stunPending;
      p.stunPending = 0;
    }
    p.stillAnchor = { x: p.pos.x, z: p.pos.z };
    p.stillT = 0;
  }

  /**
   * ダメージ。dir は横にふっとぶ向き。当たったら true。
   * 無敵の間は当たらない（青鬼に食べられるのは別処理）。
   */
  hurt(p: TagPlayer, dirX: number, dirZ: number, src: HitSource, knock = C.KNOCKBACK, up = C.KNOCKBACK_UP): boolean {
    if (!p.alive || p.invulnerable) return false;
    p.hp -= 1;
    this.events.push({ t: 'hit', p: p.id, src, hp: p.hp });
    if (p.hp <= 0) this.knockOut(p, src);
    const l = Math.hypot(dirX, dirZ) || 1;
    this.startFling(p, (dirX / l) * knock, (dirZ / l) * knock, up, 0);
    return true;
  }

  /** オンラインで抜けた人をアウトにする（ふっとばさない） */
  dropPlayer(p: TagPlayer): void {
    this.knockOut(p, 'left');
  }

  private knockOut(p: TagPlayer, src: HitSource): void {
    if (!p.alive) return;
    p.alive = false;
    p.hp = 0;
    p.outAt = this.time;
    p.outBy = src;
    this.events.push({ t: 'out', p: p.id, src });
  }

  private doAction(p: TagPlayer): void {
    // 近くに人がいればパンチ
    let target: TagPlayer | null = null;
    let best = C.PUNCH_RANGE;
    for (const q of this.players) {
      if (q === p || !q.alive || q.flinging) continue;
      const d = Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z);
      if (d < best && Math.abs(q.pos.y - p.pos.y) < C.PUNCH_HEIGHT) {
        best = d;
        target = q;
      }
    }
    if (target) {
      if (p.punchCd > 0) return;
      p.punchCd = C.PUNCH_COOLDOWN;
      p.punchAnim = 1;
      p.swingAnim = 1;
      const dx = target.pos.x - p.pos.x;
      const dz = target.pos.z - p.pos.z;
      const l = Math.hypot(dx, dz) || 1;
      p.yaw = Math.atan2(dx, dz);
      const combo = target.stun > 0;
      const k = combo ? C.PUNCH_KNOCK * C.PUNCH_COMBO_MUL : C.PUNCH_KNOCK;
      this.startFling(target, (dx / l) * k, (dz / l) * k, combo ? C.PUNCH_COMBO_UP : C.PUNCH_KNOCK_UP, combo ? 0 : C.PUNCH_STUN);
      this.events.push({ t: 'punch', p: p.id, target: target.id, combo });
      return;
    }
    // いなければロケット
    if (p.rockets > 0 && p.rocketCd <= 0) {
      p.rockets--;
      p.rocketCd = C.ROCKET_COOLDOWN;
      const a = p.input.aim;
      const l = Math.hypot(a.x, a.y, a.z) || 1;
      const dir = this.assistAim(p, { x: a.x / l, y: a.y / l, z: a.z / l });
      p.yaw = Math.atan2(dir.x, dir.z);
      const id = this.nextId++;
      this.rockets.push({
        id,
        pos: { x: p.pos.x + dir.x * 0.7, y: p.pos.y + 1.0 + dir.y * 0.7, z: p.pos.z + dir.z * 0.7 },
        vel: { x: dir.x * C.ROCKET_SPEED, y: dir.y * C.ROCKET_SPEED, z: dir.z * C.ROCKET_SPEED },
        dist: 0,
        owner: p.id,
      });
      this.events.push({ t: 'rocket_fire', p: p.id, id });
      return;
    }
    if (p.punchCd <= 0) {
      // 空振り
      p.punchCd = 0.5;
      p.punchAnim = 1;
      p.swingAnim = 1;
      this.events.push({ t: 'whiff', p: p.id });
    }
  }

  /**
   * ロケットのねらいを助ける。ねらった向きの近く（左右は C.ROCKET_ASSIST_YAW、上下は C.ROCKET_ASSIST_PITCH 以内）に
   * 見えているハヤトがいれば、そのハヤトへ向ける（スマホでも、空のハヤトに当てやすいように）。いなければそのまま
   */
  assistAim(p: TagPlayer, dir: Vec3): Vec3 {
    const ox = p.pos.x;
    const oy = p.pos.y + 1.0;
    const oz = p.pos.z;
    let best: Vec3 | null = null;
    let bestScore = Infinity;
    const yaw0 = Math.atan2(dir.x, dir.z);
    const pitch0 = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
    for (const h of this.hayatos) {
      const cy = h.kind === 'blue' ? h.pos.y + h.size / 2 : h.pos.y;
      const dx = h.pos.x - ox;
      const dy = cy - oy;
      const dz = h.pos.z - oz;
      const d = Math.hypot(dx, dy, dz);
      if (d < 1 || d > C.ROCKET_RANGE) continue;
      let dyaw = Math.atan2(dx, dz) - yaw0;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const dpitch = Math.atan2(dy, Math.hypot(dx, dz)) - pitch0;
      if (Math.abs(dyaw) > C.ROCKET_ASSIST_YAW || Math.abs(dpitch) > C.ROCKET_ASSIST_PITCH) continue;
      const score = Math.abs(dyaw) / C.ROCKET_ASSIST_YAW + Math.abs(dpitch) / C.ROCKET_ASSIST_PITCH;
      if (score >= bestScore) continue;
      // 壁の向こうのハヤトには向けない
      const f = this.physics.raySolid(ox, oy, oz, h.pos.x, cy, h.pos.z);
      if (f !== null && f < 0.97) continue;
      bestScore = score;
      // 動いているハヤトは、ロケットが着くころの場所をねらう（止まっている間はそのまま）
      const lead = h.stun > 0 ? 0 : d / C.ROCKET_SPEED;
      const lx = dx + h.vx * lead;
      const lz = dz + h.vz * lead;
      const ld = Math.hypot(lx, dy, lz) || 1;
      best = { x: lx / ld, y: dy / ld, z: lz / ld };
    }
    return best ?? dir;
  }

  /** パンチが届く人がいるか（HUD の案内用） */
  punchTarget(p: TagPlayer): TagPlayer | null {
    for (const q of this.players) {
      if (q === p || !q.alive || q.flinging) continue;
      if (Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z) < C.PUNCH_RANGE && Math.abs(q.pos.y - p.pos.y) < C.PUNCH_HEIGHT) return q;
    }
    return null;
  }

  // ------------------------------------------------------------------
  // 足かせと鎖
  // ------------------------------------------------------------------

  /**
   * 鎖でつながった 2 人の組。生きている人を順（席の順、そのあと CPU）に並べ、となりどうしをつなぐ。
   * アウトになった人は外れ、その両どなりがつなぎ直される。
   */
  chainLinks(): [TagPlayer, TagPlayer][] {
    if (!this.chained) return [];
    const alive = this.players.filter((p) => p.alive);
    const links: [TagPlayer, TagPlayer][] = [];
    for (let k = 0; k + 1 < alive.length; k++) links.push([alive[k], alive[k + 1]]);
    return links;
  }

  /**
   * この画面で動かしている人が、鎖の長さより離れていたら相手の方へ引き寄せる（ばね）。
   * 通信で動かしている人は、その人の画面で同じように引き寄せられるので、互いに引き合うことになる。
   * ひとりで走ると止まっている相手を引きずって半分くらいの速さに、息を合わせて同じ向きへ走れば速く逃げられる。
   */
  private pullByChain(dt: number): void {
    const links = this.chainLinks();
    if (!links.length) return;
    const center = C.PLAYER_HALF_HEIGHT + C.PLAYER_RADIUS;
    // 先に引く量を全部決めてから動かす（並び順で結果が変わらないように）
    const moves = new Map<TagPlayer, { x: number; z: number }>();
    for (const [a, b] of links) {
      const dx = b.pos.x - a.pos.x;
      const dz = b.pos.z - a.pos.z;
      const d = Math.hypot(dx, dz);
      if (d <= C.CHAIN_LENGTH || d < 1e-6) continue;
      const nx = dx / d;
      const nz = dz / d;
      const over = d - C.CHAIN_LENGTH;
      for (const [p, sx, sz] of [
        [a, nx, nz],
        [b, -nx, -nz],
      ] as const) {
        if (p.remote) continue;
        if (p.flinging) {
          // ふっとび中: 相手の方へ加速する（相手を引きずって一緒に飛ぶ）
          const acc = Math.min(over * C.CHAIN_FLING_PULL, C.CHAIN_PULL_MAX * 2) * dt;
          p.vx += sx * acc;
          p.vz += sz * acc;
          continue;
        }
        // 歩き・走り: 相手の方へ引き寄せる（自分の勢いは消さない）。壁は抜けない
        const speed = Math.min(over * C.CHAIN_STIFFNESS, C.CHAIN_PULL_MAX) * dt;
        const m = moves.get(p) ?? { x: 0, z: 0 };
        m.x += sx * speed;
        m.z += sz * speed;
        moves.set(p, m);
      }
    }
    for (const [p, m] of moves) {
      const r = this.physics.move('player', p.collider, p.pos.x, p.pos.y, p.pos.z, m.x, 0, m.z, center);
      p.pos.x = r.x;
      p.pos.z = r.z;
    }
  }

  /** 人どうしが重ならないよう押し合う */
  private separatePlayers(): void {
    const min = C.PLAYER_RADIUS * 2;
    for (let i = 0; i < this.players.length; i++) {
      const a = this.players[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < this.players.length; j++) {
        const b = this.players[j];
        if (!b.alive) continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d = Math.hypot(dx, dz);
        if (d >= min || Math.abs(a.pos.y - b.pos.y) > C.PLAYER_HEIGHT) continue;
        const push = (min - d) / 2;
        const nx = d > 1e-4 ? dx / d : 1;
        const nz = d > 1e-4 ? dz / d : 0;
        const center = C.PLAYER_HALF_HEIGHT + C.PLAYER_RADIUS;
        // 通信で動かしている人は、その人の画面が押し返す（ここでは自分の側だけ動かす）
        const sa = a.remote ? 0 : b.remote ? 2 : 1;
        const sb = b.remote ? 0 : a.remote ? 2 : 1;
        if (sa) {
          const ra = this.physics.move('player', a.collider, a.pos.x, a.pos.y, a.pos.z, -nx * push * sa, 0, -nz * push * sa, center);
          a.pos.x = ra.x;
          a.pos.z = ra.z;
        }
        if (sb) {
          const rb = this.physics.move('player', b.collider, b.pos.x, b.pos.y, b.pos.z, nx * push * sb, 0, nz * push * sb, center);
          b.pos.x = rb.x;
          b.pos.z = rb.z;
        }
      }
    }
  }

  private collectPickups(p: TagPlayer): void {
    if (p.rockets < C.ROCKET_MAX) {
      for (const k of this.pickups) {
        if (!k.active) continue;
        if (Math.hypot(k.pos.x - p.pos.x, k.pos.z - p.pos.z) < C.PICK_RADIUS && Math.abs(k.pos.y - p.pos.y) < 1.6) {
          k.active = false;
          k.respawn = C.ROCKET_RESPAWN;
          p.rockets++;
          this.events.push({ t: 'pickup', p: p.id, kind: 'rocket' });
          if (p.rockets >= C.ROCKET_MAX) break;
        }
      }
    }
    if (p.hp < C.MAX_HP) {
      for (let i = this.hearts.length - 1; i >= 0; i--) {
        const h = this.hearts[i];
        if (Math.hypot(h.pos.x - p.pos.x, h.pos.z - p.pos.z) < C.PICK_RADIUS && Math.abs(h.pos.y - p.pos.y) < 1.8) {
          this.hearts.splice(i, 1);
          p.hp = C.MAX_HP;
          this.events.push({ t: 'pickup', p: p.id, kind: 'heart' });
          break;
        }
      }
    }
  }

  // ------------------------------------------------------------------
  // ハヤト
  // ------------------------------------------------------------------

  /** h から p が見えるか（距離・視野・さえぎり） */
  canSee(h: Hayato, p: TagPlayer, range = C.SIGHT_RANGE, useCone = true): boolean {
    if (!p.alive) return false;
    const eye = this.eyeOf(h);
    const tx = p.pos.x;
    const ty = p.pos.y + C.PLAYER_HEIGHT * 0.6;
    const tz = p.pos.z;
    const dx = tx - eye.x;
    const dy = ty - eye.y;
    const dz = tz - eye.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > range) return false;
    if (useCone && d > C.SENSE_RANGE) {
      const fx = Math.sin(h.yaw);
      const fz = Math.cos(h.yaw);
      const hd = Math.hypot(dx, dz) || 1;
      if ((fx * dx + fz * dz) / hd < C.SIGHT_COS) return false;
    }
    return this.physics.clearSight(eye.x, eye.y, eye.z, tx, ty, tz);
  }

  /** ハヤトの目（口）の位置 */
  eyeOf(h: Hayato): Vec3 {
    if (h.kind === 'blue') return { x: h.pos.x, y: h.pos.y + C.BLUE_SIZE * 0.55, z: h.pos.z };
    return { x: h.pos.x, y: h.pos.y, z: h.pos.z };
  }

  private findVisible(h: Hayato, range: number, useCone: boolean, skip?: Map<number, number>): TagPlayer | null {
    let best: TagPlayer | null = null;
    let bestD = Infinity;
    for (const p of this.players) {
      if (!p.alive) continue;
      if (skip && (skip.get(p.id) ?? 0) > this.time) continue;
      const d = Math.hypot(p.pos.x - h.pos.x, p.pos.z - h.pos.z);
      if (d >= bestD || d > range) continue;
      if (this.canSee(h, p, range, useCone)) {
        best = p;
        bestD = d;
      }
    }
    return best;
  }

  private pickWanderGoal(h: Hayato): void {
    const t = this.town;
    if (h.kind === 'red' || h.kind === 'meteor') {
      // 生きている人のほうへ少し寄せる（遠くでうろうろしすぎないように）
      const alive = this.players.filter((p) => p.alive);
      if (alive.length && this.rng.chance(0.35)) {
        const p = this.rng.pick(alive);
        h.goal = { x: p.pos.x + this.rng.range(-20, 20), z: p.pos.z + this.rng.range(-20, 20) };
      } else {
        h.goal = { x: this.rng.range(6, t.size - 6), z: this.rng.range(6, t.size - 6) };
      }
    } else {
      h.goal = this.rng.pick(t.nodes);
    }
    h.goal = this.clampToZone(h.goal.x, h.goal.z, 4);
    h.goalT = 0;
  }

  private updateHayato(h: Hayato, dt: number): void {
    h.age += dt;
    if (h.kind === 'blue') return this.updateBlue(h, dt);
    if (h.kind === 'meteor') return this.updateMeteorHayato(h, dt);
    this.updateRed(h, dt);
  }

  private updateRed(h: Hayato, dt: number): void {
    const mul = this.speedMul;
    if (h.stun > 0) {
      h.stun -= dt;
      h.vx *= 0.9;
      h.vz *= 0.9;
      if (h.stun <= 0 && h.state === 'aim') h.state = 'search';
      this.flyAltitude(h, dt);
      return;
    }
    h.t += dt;
    const target = h.target >= 0 ? this.players[h.target] : null;
    const sees = target ? this.canSee(h, target, C.SIGHT_RANGE * 1.15, false) : false;
    if (sees && target) h.lastSeen = { ...target.pos };

    let goalX = h.goal.x;
    let goalZ = h.goal.z;
    let speed = C.HAYATO_WANDER_SPEED * mul;
    let face: number | null = null;

    switch (h.state) {
      case 'wander': {
        h.goalT += dt;
        if (Math.hypot(h.goal.x - h.pos.x, h.goal.z - h.pos.z) < 2 || h.goalT > 12) this.pickWanderGoal(h);
        goalX = h.goal.x;
        goalZ = h.goal.z;
        const p = this.findVisible(h, C.SIGHT_RANGE, true);
        if (p) {
          h.target = p.id;
          h.lastSeen = { ...p.pos };
          this.setState(h, 'aim');
          this.events.push({ t: 'spotted', h: h.id, p: p.id });
          this.events.push({ t: 'laser_charge', h: h.id, p: p.id });
        }
        break;
      }
      case 'aim': {
        if (!target || !target.alive) {
          this.loseTarget(h);
          break;
        }
        if (!sees) {
          this.setState(h, 'search');
          break;
        }
        // 照準: 先読みした位置
        const eye = this.eyeOf(h);
        const lead = (Math.hypot(target.pos.x - eye.x, target.pos.z - eye.z) / C.LASER_SPEED) * C.LASER_LEAD;
        const ax = target.pos.x + target.vx * lead - eye.x;
        const ay = target.pos.y + C.PLAYER_HEIGHT * 0.55 - eye.y;
        const az = target.pos.z + target.vz * lead - eye.z;
        const al = Math.hypot(ax, ay, az) || 1;
        h.aim = { x: ax / al, y: ay / al, z: az / al };
        face = Math.atan2(target.pos.x - h.pos.x, target.pos.z - h.pos.z);
        ({ goalX, goalZ, speed } = this.keepDistance(h, target, C.HAYATO_WANDER_SPEED * mul * 0.6));
        if (h.t >= C.LASER_CHARGE) {
          this.fireLaser(h);
          this.setState(h, 'cool');
        }
        break;
      }
      case 'cool': {
        if (!target || !target.alive) {
          this.loseTarget(h);
          break;
        }
        face = Math.atan2(target.pos.x - h.pos.x, target.pos.z - h.pos.z);
        ({ goalX, goalZ, speed } = this.keepDistance(h, target, C.HAYATO_CHASE_SPEED * mul));
        if (!sees && h.lastSeen) {
          goalX = h.lastSeen.x;
          goalZ = h.lastSeen.z;
        }
        if (h.t >= C.LASER_COOLDOWN) {
          if (sees) {
            this.setState(h, 'aim');
            this.events.push({ t: 'laser_charge', h: h.id, p: target.id });
          } else this.setState(h, 'search');
        }
        break;
      }
      case 'search': {
        if (target && sees && target.alive) {
          this.setState(h, 'aim');
          this.events.push({ t: 'laser_charge', h: h.id, p: target.id });
          break;
        }
        // ほかの人を見つけたら乗り換える
        const other = this.findVisible(h, C.SIGHT_RANGE, true);
        if (other) {
          h.target = other.id;
          this.setState(h, 'aim');
          this.events.push({ t: 'spotted', h: h.id, p: other.id });
          this.events.push({ t: 'laser_charge', h: h.id, p: other.id });
          break;
        }
        if (h.lastSeen) {
          goalX = h.lastSeen.x;
          goalZ = h.lastSeen.z;
        }
        speed = C.HAYATO_CHASE_SPEED * mul;
        if (h.t > C.SEARCH_TIME || Math.hypot(goalX - h.pos.x, goalZ - h.pos.z) < 1.5) {
          if (h.t > C.SEARCH_TIME) this.loseTarget(h);
          else {
            // 最後に見た場所に着いたら、あたりを見回す
            h.yaw += dt * 2;
          }
        }
        break;
      }
      default:
        this.setState(h, 'wander');
    }

    this.steerFlying(h, goalX, goalZ, speed, dt, face);
    this.flyAltitude(h, dt);
  }

  private keepDistance(h: Hayato, target: TagPlayer, speed: number): { goalX: number; goalZ: number; speed: number } {
    const dx = h.pos.x - target.pos.x;
    const dz = h.pos.z - target.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    // 相手から CHASE_KEEP の距離の点をめざす
    return { goalX: target.pos.x + (dx / d) * C.CHASE_KEEP, goalZ: target.pos.z + (dz / d) * C.CHASE_KEEP, speed };
  }

  private loseTarget(h: Hayato): void {
    h.target = -1;
    h.lastSeen = null;
    this.setState(h, 'wander');
    this.pickWanderGoal(h);
  }

  private setState(h: Hayato, s: HayatoState): void {
    h.state = s;
    h.t = 0;
  }

  /** 空を飛ぶハヤトの横の動き（建物は上を越える） */
  private steerFlying(h: Hayato, gx: number, gz: number, speed: number, dt: number, face: number | null): void {
    const dx = gx - h.pos.x;
    const dz = gz - h.pos.z;
    const d = Math.hypot(dx, dz);
    let tvx = 0;
    let tvz = 0;
    if (d > 0.3) {
      const s = Math.min(speed, d * 2);
      tvx = (dx / d) * s;
      tvz = (dz / d) * s;
    }
    const k = Math.min(1, dt * 3);
    h.vx += (tvx - h.vx) * k;
    h.vz += (tvz - h.vz) * k;
    h.pos.x = clamp(h.pos.x + h.vx * dt, 1.5, this.town.size - 1.5);
    h.pos.z = clamp(h.pos.z + h.vz * dt, 1.5, this.town.size - 1.5);
    const want = face ?? (Math.hypot(h.vx, h.vz) > 0.4 ? Math.atan2(h.vx, h.vz) : h.yaw);
    h.yaw = turnToward(h.yaw, want, C.HAYATO_TURN_SPEED * dt);
  }

  /** 屋根の高さに合わせて浮く（進む先の建物を見越して早めに上がる） */
  private flyAltitude(h: Hayato, dt: number): void {
    const hf = this.physics.heights;
    const ahead = 1.2;
    const ground = Math.max(
      hf.heightAt(h.pos.x, h.pos.z, 1),
      hf.heightAt(h.pos.x + h.vx * ahead, h.pos.z + h.vz * ahead, 1),
    );
    const target = ground + C.HAYATO_HOVER;
    const dy = target - h.pos.y;
    const rate = dy > 0 ? C.HAYATO_CLIMB_SPEED : C.HAYATO_CLIMB_SPEED * 0.6;
    h.pos.y += clamp(dy, -rate * dt, rate * dt);
    if (h.pos.y < ground + 0.9) h.pos.y = ground + 0.9;
  }

  private fireLaser(h: Hayato): void {
    const eye = this.eyeOf(h);
    const id = this.nextId++;
    const mouth = h.size * 0.35;
    this.bolts.push({
      id,
      pos: { x: eye.x + h.aim.x * mouth, y: eye.y - h.size * 0.15 + h.aim.y * mouth, z: eye.z + h.aim.z * mouth },
      vel: { x: h.aim.x * C.LASER_SPEED, y: h.aim.y * C.LASER_SPEED, z: h.aim.z * C.LASER_SPEED },
      dist: 0,
      owner: h.id,
    });
    this.events.push({ t: 'laser_fire', h: h.id, id });
  }

  private separateHayatos(): void {
    for (let i = 0; i < this.hayatos.length; i++) {
      const a = this.hayatos[i];
      if (a.kind !== 'red') continue;
      for (let j = i + 1; j < this.hayatos.length; j++) {
        const b = this.hayatos[j];
        if (b.kind !== 'red') continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d = Math.hypot(dx, dz);
        const min = 2.2;
        if (d < min && d > 1e-4) {
          const push = (min - d) / 2;
          a.pos.x -= (dx / d) * push;
          a.pos.z -= (dz / d) * push;
          b.pos.x += (dx / d) * push;
          b.pos.z += (dz / d) * push;
        }
      }
    }
  }

  // ---- 青鬼 ----

  private updateBlue(h: Hayato, dt: number): void {
    if (!h.collider) return;
    if (h.stun > 0) {
      h.stun -= dt;
      this.blueMove(h, 0, 0, dt);
      return;
    }
    h.t += dt;
    for (const [id, until] of h.ignore) if (until <= this.time) h.ignore.delete(id);

    let dirX = 0;
    let dirZ = 0;
    let speed = C.BLUE_WANDER_SPEED;

    if (h.state === 'eat') {
      if (h.t >= C.BLUE_EAT_TIME) this.setState(h, 'wander');
      this.blueMove(h, 0, 0, dt);
      return;
    }

    if (h.state === 'chase') {
      let target = h.target >= 0 ? this.players[h.target] : null;
      if (!target || !target.alive) {
        h.target = -1;
        this.setState(h, 'wander');
        target = null;
      } else {
        // もっと近い人がいれば乗り換える
        const cur = Math.hypot(target.pos.x - h.pos.x, target.pos.z - h.pos.z);
        for (const q of this.players) {
          if (!q.alive || q === target || h.ignore.has(q.id)) continue;
          const d = Math.hypot(q.pos.x - h.pos.x, q.pos.z - h.pos.z);
          if (d < cur - C.BLUE_SWITCH && d < C.BLUE_SIGHT_RANGE) {
            target = q;
            h.target = q.id;
            h.bestDist = d;
            h.giveT = 0;
            break;
          }
        }
        const dx = target.pos.x - h.pos.x;
        const dz = target.pos.z - h.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        dirX = dx / d;
        dirZ = dz / d;
        speed = C.BLUE_SPEED;
        // 近づけないままならあきらめる
        if (d < h.bestDist - 0.8) {
          h.bestDist = d;
          h.giveT = 0;
        } else {
          h.giveT += dt;
          if (h.giveT > C.BLUE_GIVEUP) {
            h.ignore.set(target.id, this.time + C.BLUE_IGNORE);
            h.target = -1;
            this.setState(h, 'wander');
            this.pickWanderGoal(h);
          }
        }
        // 触れたら食べる
        if (h.state === 'chase' && d < C.BLUE_RADIUS + C.PLAYER_RADIUS + C.BLUE_TOUCH && Math.abs(target.pos.y - h.pos.y) < C.BLUE_SIZE * 0.8) {
          this.eat(h, target);
          this.blueMove(h, 0, 0, dt);
          return;
        }
      }
    }

    if (h.state === 'wander') {
      h.goalT += dt;
      if (Math.hypot(h.goal.x - h.pos.x, h.goal.z - h.pos.z) < 2.5 || h.goalT > 15) this.pickWanderGoal(h);
      const dx = h.goal.x - h.pos.x;
      const dz = h.goal.z - h.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      dirX = dx / d;
      dirZ = dz / d;
      const p = this.findVisible(h, C.BLUE_SIGHT_RANGE, false, h.ignore);
      if (p) {
        h.target = p.id;
        h.bestDist = Math.hypot(p.pos.x - h.pos.x, p.pos.z - h.pos.z);
        h.giveT = 0;
        this.setState(h, 'chase');
        this.events.push({ t: 'spotted', h: h.id, p: p.id });
      }
    }

    // つかえたら横へ回り込む
    if (h.detourT > 0) {
      h.detourT -= dt;
      const rx = -dirZ * h.detourSign;
      const rz = dirX * h.detourSign;
      dirX = dirX * 0.25 + rx;
      dirZ = dirZ * 0.25 + rz;
      const l = Math.hypot(dirX, dirZ) || 1;
      dirX /= l;
      dirZ /= l;
    }
    const moved = this.blueMove(h, dirX * speed, dirZ * speed, dt);
    if (speed > 0 && moved < speed * dt * 0.3) {
      h.stuckT += dt;
      if (h.stuckT > 0.3 && h.detourT <= 0) {
        h.detourT = C.BLUE_DETOUR;
        h.detourSign = this.rng.chance(0.5) ? 1 : -1;
        h.stuckT = 0;
      }
    } else h.stuckT = 0;
  }

  /** 青鬼を歩かせる。進んだ横の距離を返す */
  private blueMove(h: Hayato, vx: number, vz: number, dt: number): number {
    const c = h.collider!;
    const k = Math.min(1, dt * 6);
    h.vx += (vx - h.vx) * k;
    h.vz += (vz - h.vz) * k;
    const r = this.physics.move('blue', c, h.pos.x, h.pos.y, h.pos.z, h.vx * dt, -C.GRAVITY * 0.5 * dt, h.vz * dt, C.BLUE_RADIUS);
    const moved = Math.hypot(r.x - h.pos.x, r.z - h.pos.z);
    h.pos.x = r.x;
    h.pos.y = r.y;
    h.pos.z = r.z;
    if (Math.hypot(h.vx, h.vz) > 0.3) h.yaw = turnToward(h.yaw, Math.atan2(h.vx, h.vz), 6 * dt);
    if (h.state === 'chase' && h.target >= 0) {
      const t = this.players[h.target];
      h.yaw = turnToward(h.yaw, Math.atan2(t.pos.x - h.pos.x, t.pos.z - h.pos.z), 6 * dt);
    }
    return moved;
  }

  private eat(h: Hayato, p: TagPlayer): void {
    p.eatenBy = h.id;
    p.flinging = false;
    p.vx = p.vy = p.vz = 0;
    this.knockOut(p, 'blue');
    this.events.push({ t: 'eaten', p: p.id, h: h.id });
    h.target = -1;
    this.setState(h, 'eat');
  }

  // ---- 隕石ハヤト ----

  private updateMeteorHayato(h: Hayato, dt: number): void {
    h.pos.y += (C.METEOR_ALT - h.pos.y) * Math.min(1, dt * 2);
    if (h.stun > 0) {
      h.stun -= dt;
      h.vx *= 0.9;
      h.vz *= 0.9;
      return;
    }
    h.t += dt;
    const target = h.target >= 0 ? this.players[h.target] : null;
    switch (h.state) {
      case 'wander': {
        h.goalT += dt;
        if (Math.hypot(h.goal.x - h.pos.x, h.goal.z - h.pos.z) < 3 || h.goalT > 20) this.pickWanderGoal(h);
        this.steerFlying(h, h.goal.x, h.goal.z, C.METEOR_DRIFT, dt, null);
        if (h.t > C.METEOR_COOLDOWN) {
          // じっとしている人を探す（ほかの隕石ハヤトが狙っている人は除く）
          const taken = new Set(this.hayatos.filter((o) => o !== h && o.kind === 'meteor').map((o) => o.target));
          let best: TagPlayer | null = null;
          for (const p of this.players) {
            if (!p.alive || taken.has(p.id)) continue;
            if (p.stillT > C.METEOR_STILL_TIME && (!best || p.stillT > best.stillT)) best = p;
          }
          if (best) {
            h.target = best.id;
            this.setState(h, 'approach');
            this.events.push({ t: 'meteor_target', h: h.id, p: best.id });
          }
        }
        break;
      }
      case 'approach': {
        if (!target || !target.alive) {
          h.target = -1;
          this.setState(h, 'wander');
          break;
        }
        this.steerFlying(h, target.pos.x, target.pos.z, C.METEOR_SPEED, dt, null);
        if (Math.hypot(target.pos.x - h.pos.x, target.pos.z - h.pos.z) < C.METEOR_OVERHEAD) {
          const gy = this.physics.heights.heightAt(target.pos.x, target.pos.z, 0.3);
          h.warnPos = { x: target.pos.x, y: gy, z: target.pos.z };
          this.setState(h, 'warn');
          this.events.push({ t: 'meteor_warn', h: h.id, p: target.id, ...h.warnPos });
        }
        break;
      }
      case 'warn': {
        const w = h.warnPos!;
        this.steerFlying(h, w.x, w.z, C.METEOR_SPEED, dt, null);
        if (h.t >= C.METEOR_WARN) {
          const id = this.nextId++;
          this.meteors.push({ id, pos: { x: w.x, y: C.METEOR_ALT - 3, z: w.z }, targetY: w.y });
          this.events.push({ t: 'meteor_drop', id, h: h.id });
          // 狙われていた人の「じっとしている」は数え直す
          if (target) target.stillT = 0;
          h.target = -1;
          h.warnPos = null;
          this.setState(h, 'wander');
        }
        break;
      }
      default:
        this.setState(h, 'wander');
    }
  }

  // ------------------------------------------------------------------
  // 飛ぶもの
  // ------------------------------------------------------------------

  private updateBolts(dt: number): void {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      const nx = b.pos.x + b.vel.x * dt;
      const ny = b.pos.y + b.vel.y * dt;
      const nz = b.pos.z + b.vel.z * dt;
      let ended = false;
      // 人に当たったか（線分と点の距離）
      for (const p of this.players) {
        if (!p.alive || p.invulnerable) continue;
        const cy = p.pos.y + C.PLAYER_HEIGHT / 2;
        const d = segPointDist(b.pos.x, b.pos.y, b.pos.z, nx, ny, nz, p.pos.x, cy, p.pos.z);
        if (d < C.LASER_RADIUS + C.PLAYER_RADIUS + 0.15) {
          this.hurt(p, b.vel.x, b.vel.z, 'laser');
          this.events.push({ t: 'bolt_end', id: b.id, x: p.pos.x, y: cy, z: p.pos.z, wall: false });
          ended = true;
          break;
        }
      }
      if (!ended) {
        const f = this.physics.raySolid(b.pos.x, b.pos.y, b.pos.z, nx, ny, nz);
        if (f !== null) {
          this.events.push({
            t: 'bolt_end', id: b.id, wall: true,
            x: b.pos.x + (nx - b.pos.x) * f, y: b.pos.y + (ny - b.pos.y) * f, z: b.pos.z + (nz - b.pos.z) * f,
          });
          ended = true;
        }
      }
      b.dist += C.LASER_SPEED * dt;
      if (!ended && b.dist > C.LASER_RANGE) {
        this.events.push({ t: 'bolt_end', id: b.id, x: nx, y: ny, z: nz, wall: false });
        ended = true;
      }
      if (ended) this.bolts.splice(i, 1);
      else {
        b.pos.x = nx;
        b.pos.y = ny;
        b.pos.z = nz;
      }
    }
  }

  private updateRockets(dt: number): void {
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      const nx = r.pos.x + r.vel.x * dt;
      const ny = r.pos.y + r.vel.y * dt;
      const nz = r.pos.z + r.vel.z * dt;
      let at: Vec3 | null = null;
      // ハヤトに直接当たったら倒す
      for (const h of this.hayatos) {
        const c = h.kind === 'blue' ? { x: h.pos.x, y: h.pos.y + h.size / 2, z: h.pos.z } : h.pos;
        if (segPointDist(r.pos.x, r.pos.y, r.pos.z, nx, ny, nz, c.x, c.y, c.z) < C.ROCKET_HIT_RADIUS + h.size * 0.45) {
          this.downHayato(h);
          at = { x: nx, y: ny, z: nz };
          break;
        }
      }
      if (!at) {
        for (const p of this.players) {
          if (p.id === r.owner || !p.alive) continue;
          const cy = p.pos.y + C.PLAYER_HEIGHT / 2;
          if (segPointDist(r.pos.x, r.pos.y, r.pos.z, nx, ny, nz, p.pos.x, cy, p.pos.z) < C.ROCKET_HIT_RADIUS + C.PLAYER_RADIUS) {
            at = { x: nx, y: ny, z: nz };
            break;
          }
        }
      }
      if (!at) {
        const f = this.physics.raySolid(r.pos.x, r.pos.y, r.pos.z, nx, ny, nz);
        if (f !== null) at = { x: r.pos.x + (nx - r.pos.x) * f, y: r.pos.y + (ny - r.pos.y) * f, z: r.pos.z + (nz - r.pos.z) * f };
      }
      r.dist += C.ROCKET_SPEED * dt;
      if (!at && r.dist > C.ROCKET_RANGE) at = { x: nx, y: ny, z: nz };
      if (at) {
        this.rockets.splice(i, 1);
        this.explode(r.id, at, r.owner);
      } else {
        r.pos.x = nx;
        r.pos.y = ny;
        r.pos.z = nz;
      }
    }
  }

  private explode(id: number, at: Vec3, owner: number): void {
    this.events.push({ t: 'explode', id, ...at });
    for (const p of this.players) {
      if (p.id === owner || !p.alive) continue;
      const dx = p.pos.x - at.x;
      const dz = p.pos.z - at.z;
      const d = Math.hypot(dx, p.pos.y + 0.7 - at.y, dz);
      if (d > C.ROCKET_STUN_RADIUS) continue;
      const l = Math.hypot(dx, dz) || 1;
      this.startFling(p, (dx / l) * C.ROCKET_KNOCK, (dz / l) * C.ROCKET_KNOCK, 7, C.ROCKET_STUN);
    }
    for (const h of this.hayatos) {
      if (Math.hypot(h.pos.x - at.x, h.pos.y - at.y, h.pos.z - at.z) < C.ROCKET_STUN_RADIUS + h.size / 2) {
        h.stun = C.ROCKET_HAYATO_STUN;
        this.events.push({ t: 'stun_hayato', h: h.id });
      }
    }
  }

  private downHayato(h: Hayato): void {
    const i = this.hayatos.indexOf(h);
    if (i < 0) return;
    this.hayatos.splice(i, 1);
    if (h.collider) this.physics.removeCollider(h.collider);
    const gy = this.physics.heights.heightAt(h.pos.x, h.pos.z, 0.3);
    this.events.push({ t: 'hayato_down', h: h.id, kind: h.kind, x: h.pos.x, y: h.pos.y, z: h.pos.z });
    const p = this.clampToZone(h.pos.x, h.pos.z, 2);
    this.hearts.push({ id: this.nextId++, pos: { x: p.x, y: this.physics.heights.heightAt(p.x, p.z, 0.3) || gy, z: p.z }, t: 0 });
  }

  private updateMeteors(dt: number): void {
    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.pos.y -= C.METEOR_FALL_SPEED * dt;
      if (m.pos.y > m.targetY) continue;
      this.meteors.splice(i, 1);
      const at = { x: m.pos.x, y: m.targetY, z: m.pos.z };
      this.events.push({ t: 'meteor_impact', id: m.id, ...at });
      for (const p of this.players) {
        if (!p.alive) continue;
        const dx = p.pos.x - at.x;
        const dz = p.pos.z - at.z;
        if (Math.hypot(dx, dz) > C.METEOR_HIT_RADIUS || Math.abs(p.pos.y - at.y) > 4) continue;
        const a = this.rng.range(0, Math.PI * 2);
        const l = Math.hypot(dx, dz);
        this.hurt(p, l > 0.2 ? dx : Math.sin(a), l > 0.2 ? dz : Math.cos(a), 'meteor', C.KNOCKBACK * 0.9, C.KNOCKBACK_UP * 1.3);
      }
    }
  }

  private updatePickups(dt: number): void {
    for (const k of this.pickups) {
      if (k.active) continue;
      k.respawn -= dt;
      if (k.respawn <= 0) k.active = true;
    }
    for (let i = this.hearts.length - 1; i >= 0; i--) {
      this.hearts[i].t += dt;
      if (this.hearts[i].t > C.HEART_LIFETIME) this.hearts.splice(i, 1);
    }
  }

  // ------------------------------------------------------------------
  // ミサイル（狭まる壁）
  // ------------------------------------------------------------------

  insideZone(x: number, z: number, margin = 0): boolean {
    const c = this.town.center;
    return Math.abs(x - c.x) < this.zoneHalf - margin && Math.abs(z - c.z) < this.zoneHalf - margin;
  }

  clampToZone(x: number, z: number, margin = 0): Vec2 {
    const c = this.town.center;
    const h = Math.max(0.5, this.zoneHalf - margin);
    return {
      x: clamp(clamp(x, c.x - h, c.x + h), 1.5, this.town.size - 1.5),
      z: clamp(clamp(z, c.z - h, c.z + h), 1.5, this.town.size - 1.5),
    };
  }

  private updateZone(dt: number): void {
    if (!this.zoneActive) return;
    // 広い舞台ほど速く狭める（どの舞台でも同じくらいの時間で最小になる）
    const speed = C.ZONE_SPEED * Math.max(1, this.town.size / C.TOWN_SIZE);
    this.zoneHalf = Math.max(C.ZONE_MIN / 2, this.zoneHalf - speed * dt);
    const c = this.town.center;
    for (const p of this.players) {
      if (!p.alive || p.flinging) continue;
      if (this.insideZone(p.pos.x, p.pos.z, C.ZONE_HIT_DIST)) continue;
      // 内側へふっとぶ（無敵の間はダメージなしで押し戻すだけ）
      const dx = c.x - p.pos.x;
      const dz = c.z - p.pos.z;
      if (!this.hurt(p, dx, dz, 'zone', C.KNOCKBACK * 0.8, C.KNOCKBACK_UP)) {
        const l = Math.hypot(dx, dz) || 1;
        this.startFling(p, (dx / l) * 12, (dz / l) * 12, 8);
      }
    }
  }

  dispose(): void {
    // コライダーは物理ごと捨てる
    this.events.length = 0;
  }
}

// ---- 小さな道具 ----

export function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

/** 角度 a を b へ、最大 maxStep だけ回す */
export function turnToward(a: number, b: number, maxStep: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  if (Math.abs(d) <= maxStep) return b;
  return a + Math.sign(d) * maxStep;
}

/** 線分 a-b と点 p の距離 */
export function segPointDist(ax: number, ay: number, az: number, bx: number, by: number, bz: number, px: number, py: number, pz: number): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const l2 = abx * abx + aby * aby + abz * abz;
  let t = l2 > 0 ? ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / l2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(ax + abx * t - px, ay + aby * t - py, az + abz * t - pz);
}
