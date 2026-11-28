/**
 * オンライン鬼ごっこの同期。TagGame から毎フレーム呼ばれる。
 *  - みんな: 自分のかぶくんの位置を送り、ほかの人の位置を受け取って、なめらかに動かす
 *  - ホスト: 試合の様子（ハヤト・弾・拾う物・HP・出来事）をまとめて送り、届いたパンチ / ロケットを行う
 *  - ゲスト: 届いた様子でシミュレーションを上書きする（自分のかぶくんの動きだけは自分で計算する）
 */
import type { RoomLink } from '../../net/RoomClient';
import { POS_INTERVAL, SNAP_INTERVAL, type ServerMessage } from '../../net/protocol';
import { Hayato, type FlingOrder, type HayatoKind, type HayatoState, type TagEvent, type TagPlayer, type TagSim } from './sim';

const KINDS: HayatoKind[] = ['red', 'blue', 'meteor'];
const STATES: HayatoState[] = ['wander', 'aim', 'cool', 'search', 'chase', 'eat', 'approach', 'warn'];

/** ホストが送る様子 */
interface Snapshot {
  tm: number;
  za: number;
  zh: number;
  /** [id, x, y, z, 向き, vx, vz, vy, 状態, hp, ロケット, スタン, 無敵, アウトの時刻, 食べた青鬼, ふっとび秒] */
  pl: number[][];
  /** [id, 種類, x, y, z, 向き, 状態, 狙い, 状態の時間, スタン, 出てからの時間, 照準 x, y, z, 隕石の地点 x, y, z（無ければ 0, -999, 0）] */
  hy: number[][];
  /** [id, x, y, z, vx, vy, vz] */
  bo: number[][];
  ro: number[][];
  /** [id, x, y, z, 落ちる先の y] */
  mt: number[][];
  pk: number[];
  /** [id, x, y, z, 時間] */
  ht: number[][];
  ev: TagEvent[];
  fl: FlingOrder[];
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

interface Target {
  x: number;
  y: number;
  z: number;
  yaw: number;
  has: boolean;
}

export class TagNet {
  private posT = 0;
  private snapT = 0;
  /** ホスト: 次の様子に載せる出来事 */
  private readonly pendingEvents: TagEvent[] = [];
  /** ゲスト: 届いた出来事（TagGame が演出に使う） */
  private readonly inbox: TagEvent[] = [];
  /** 通信で動かす人・ハヤトの、届いた位置（毎フレームそこへ寄せる） */
  private readonly playerTargets = new Map<number, Target & { vx: number; vz: number; vy: number; flags: number; stun: number }>();
  private readonly hayatoTargets = new Map<number, Target>();
  private readonly unlisten: () => void;
  /** 人がひとりだけ（送る相手がいないので送らない） */
  private readonly alone: boolean;
  /** ホストがいなくなった（ゲスト）・通信が切れた */
  onHostLeft: (() => void) | null = null;

  constructor(
    private readonly sim: TagSim,
    private readonly client: RoomLink,
    private readonly selfId: number,
    /** 席の番号 → プレイヤーの id */
    private readonly slotToId: Map<number, number>,
    private readonly hostSlot: number,
  ) {
    this.alone = slotToId.size <= 1;
    this.unlisten = client.listen((m) => this.receive(m));
  }

  get isHost(): boolean {
    return this.sim.role === 'host';
  }

  /** ホスト: この 1 歩の出来事を次の様子に載せる */
  collect(events: readonly TagEvent[]): void {
    if (this.isHost) this.pendingEvents.push(...events);
  }

  /** ゲスト: 届いた出来事を受け取る */
  drainEvents(): TagEvent[] {
    if (!this.inbox.length) return [];
    return this.inbox.splice(0, this.inbox.length);
  }

  /** 毎フレーム（sim を進めたあと）。送る・なめらかに寄せる */
  update(dt: number, playing: boolean): void {
    const sim = this.sim;
    const me = sim.players[this.selfId];
    // 自分の位置
    this.posT += dt;
    if (playing && !this.alone && this.posT >= POS_INTERVAL) {
      this.posT = 0;
      const flags = (me.grounded ? 1 : 0) | (me.flinging ? 2 : 0) | (me.sprinting ? 4 : 0);
      this.client.send({ t: 'pos', p: [r2(me.pos.x), r2(me.pos.y), r2(me.pos.z), r2(me.yaw), r2(me.vx), r2(me.vz), r2(me.vy), flags, r2(me.stun)] });
    }
    // パンチ / ロケット（ゲスト → ホスト）
    if (!this.isHost) {
      for (const a of sim.actionRequests) this.client.send({ t: 'act', a: [r2(a.x), r2(a.y), r2(a.z)] });
    }
    sim.actionRequests.length = 0;
    // 様子（ホスト → ゲスト）
    if (this.isHost) {
      this.snapT += dt;
      if (playing && !this.alone && this.snapT >= SNAP_INTERVAL) {
        this.snapT = 0;
        this.client.send({ t: 'snap', s: this.snapshot() });
      }
    }
    this.smooth(dt);
  }

  // ------------------------------------------------------------------
  // ホスト: 様子を作る
  // ------------------------------------------------------------------

  private snapshot(): Snapshot {
    const sim = this.sim;
    const s: Snapshot = {
      tm: r2(sim.time),
      za: sim.zoneActive ? 1 : 0,
      zh: r2(sim.zoneHalf),
      pl: sim.players.map((p) => [
        p.id,
        r2(p.pos.x),
        r2(p.pos.y),
        r2(p.pos.z),
        r2(p.yaw),
        r2(p.vx),
        r2(p.vz),
        r2(p.vy),
        (p.grounded ? 1 : 0) | (p.flinging ? 2 : 0) | (p.sprinting ? 4 : 0) | (p.alive ? 8 : 0),
        p.hp,
        p.rockets,
        r2(p.stun),
        r2(p.invuln),
        r2(p.outAt),
        p.eatenBy,
        r2(p.punchAnim),
      ]),
      hy: sim.hayatos.map((h) => [
        h.id,
        KINDS.indexOf(h.kind),
        r2(h.pos.x),
        r2(h.pos.y),
        r2(h.pos.z),
        r2(h.yaw),
        STATES.indexOf(h.state),
        h.target,
        r2(h.t),
        r2(h.stun),
        r2(h.age),
        r2(h.aim.x),
        r2(h.aim.y),
        r2(h.aim.z),
        h.warnPos ? r2(h.warnPos.x) : 0,
        h.warnPos ? r2(h.warnPos.y) : -999,
        h.warnPos ? r2(h.warnPos.z) : 0,
      ]),
      bo: sim.bolts.map((b) => [b.id, r2(b.pos.x), r2(b.pos.y), r2(b.pos.z), r2(b.vel.x), r2(b.vel.y), r2(b.vel.z)]),
      ro: sim.rockets.map((b) => [b.id, r2(b.pos.x), r2(b.pos.y), r2(b.pos.z), r2(b.vel.x), r2(b.vel.y), r2(b.vel.z)]),
      mt: sim.meteors.map((m) => [m.id, r2(m.pos.x), r2(m.pos.y), r2(m.pos.z), r2(m.targetY)]),
      pk: sim.pickups.map((k) => (k.active ? 1 : 0)),
      ht: sim.hearts.map((h) => [h.id, r2(h.pos.x), r2(h.pos.y), r2(h.pos.z), r2(h.t)]),
      ev: this.pendingEvents.splice(0, this.pendingEvents.length),
      fl: sim.flingOrders.splice(0, sim.flingOrders.length),
    };
    return s;
  }

  // ------------------------------------------------------------------
  // 受け取る
  // ------------------------------------------------------------------

  private receive(m: ServerMessage): void {
    const sim = this.sim;
    switch (m.t) {
      case 'pos': {
        const id = this.slotToId.get(m.s);
        if (id === undefined || id === this.selfId) return;
        const [x, y, z, yaw, vx, vz, vy, flags, stun] = m.p;
        const t = this.playerTargets.get(id);
        const p = sim.players[id];
        if (!t) {
          // 最初の知らせはその場へ置く
          p.pos.x = x;
          p.pos.y = y;
          p.pos.z = z;
        }
        this.playerTargets.set(id, { x, y, z, yaw, vx, vz, vy, flags, stun, has: true });
        break;
      }
      case 'act': {
        if (!this.isHost) return;
        const id = this.slotToId.get(m.s);
        if (id === undefined) return;
        sim.players[id].pendingAction = { x: m.a[0], y: m.a[1], z: m.a[2] };
        break;
      }
      case 'snap':
        if (!this.isHost) this.applySnapshot(m.s as Snapshot);
        break;
      case 'roster':
        // ホストが試合をやめて部屋がロビーにもどった
        if (!this.isHost && m.phase === 'lobby') this.onHostLeft?.();
        break;
      case 'left': {
        if (m.s === this.hostSlot) {
          this.onHostLeft?.();
          return;
        }
        const id = this.slotToId.get(m.s);
        if (id !== undefined && this.isHost) sim.dropPlayer(sim.players[id]);
        break;
      }
      default:
        break;
    }
  }

  /** ゲスト: 届いた様子でシミュレーションを上書きする */
  private applySnapshot(s: Snapshot): void {
    const sim = this.sim;
    if (!s || !Array.isArray(s.pl)) return;
    sim.time = s.tm;
    sim.zoneActive = s.za === 1;
    sim.zoneHalf = s.zh;

    for (const row of s.pl) {
      const p = sim.players[row[0]];
      if (!p) continue;
      const flags = row[8];
      const wasAlive = p.alive;
      p.hp = row[9];
      p.rockets = row[10];
      p.alive = (flags & 8) !== 0;
      p.outAt = row[13];
      p.eatenBy = row[14];
      if (wasAlive && !p.alive && p.id === this.selfId) {
        // アウトになったら止める（ふっとびはそのまま見せる）
        p.input = { mx: 0, mz: 0, sprint: false, jump: false, action: false, aim: { x: 0, y: 0, z: 1 } };
      }
      if (p.id === this.selfId) continue;
      // ホストの画面で動いている人（ホスト本人と CPU）は、様子の位置へ寄せる
      if (!this.isHumanRemote(p)) {
        this.playerTargets.set(p.id, { x: row[1], y: row[2], z: row[3], yaw: row[4], vx: row[5], vz: row[6], vy: row[7], flags, stun: row[11], has: true });
      }
      p.invuln = row[12];
      p.punchAnim = Math.max(p.punchAnim, row[15]);
    }

    // ハヤト（いなくなったものは消し、新しいものは作る）
    const seen = new Set<number>();
    for (const row of s.hy) {
      const id = row[0];
      seen.add(id);
      let h = sim.hayatos.find((x) => x.id === id);
      if (!h) {
        h = new Hayato(id, KINDS[row[1]] ?? 'red', { x: row[2], y: row[3], z: row[4] }, null);
        h.yaw = row[5];
        sim.hayatos.push(h);
      }
      h.state = STATES[row[6]] ?? 'wander';
      h.target = row[7];
      h.t = row[8];
      h.stun = row[9];
      h.age = row[10];
      h.aim = { x: row[11], y: row[12], z: row[13] };
      h.warnPos = row[15] > -900 ? { x: row[14], y: row[15], z: row[16] } : null;
      this.hayatoTargets.set(id, { x: row[2], y: row[3], z: row[4], yaw: row[5], has: true });
    }
    for (let i = sim.hayatos.length - 1; i >= 0; i--) {
      if (!seen.has(sim.hayatos[i].id)) {
        this.hayatoTargets.delete(sim.hayatos[i].id);
        sim.hayatos.splice(i, 1);
      }
    }

    // 弾・ロケット・隕石（位置と速さで置き直す。あいだは速さで進める）
    const projectiles = (rows: number[][], list: typeof sim.bolts): void => {
      const keep = new Map(list.map((b) => [b.id, b]));
      list.length = 0;
      for (const r of rows) {
        const b = keep.get(r[0]) ?? { id: r[0], pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, dist: 0, owner: -1 };
        b.pos = { x: r[1], y: r[2], z: r[3] };
        b.vel = { x: r[4], y: r[5], z: r[6] };
        list.push(b);
      }
    };
    projectiles(s.bo, sim.bolts);
    projectiles(s.ro, sim.rockets);
    sim.meteors.length = 0;
    for (const r of s.mt) sim.meteors.push({ id: r[0], pos: { x: r[1], y: r[2], z: r[3] }, targetY: r[4] });
    s.pk.forEach((a, i) => {
      if (sim.pickups[i]) sim.pickups[i].active = a === 1;
    });
    sim.hearts.length = 0;
    for (const r of s.ht) sim.hearts.push({ id: r[0], pos: { x: r[1], y: r[2], z: r[3] }, t: r[4] });

    // 出来事（演出用）。自分のふっとびは自分の画面で動かす
    for (const e of s.ev) {
      if ((e.t === 'punch' || e.t === 'whiff' || e.t === 'rocket_fire') && sim.players[e.p]) sim.players[e.p].punchAnim = 1;
      // こん棒（自分の画面ですでに振っていれば、振り直さない）
      if ((e.t === 'punch' || e.t === 'whiff') && sim.players[e.p] && sim.players[e.p].swingAnim < 0.4) sim.players[e.p].swingAnim = 1;
      // 自分の動きの音（ジャンプ・着地・息切れ）は自分の画面で鳴らしているので除く
      if ((e.t === 'jump' || e.t === 'land' || e.t === 'exhausted') && e.p === this.selfId) continue;
      this.inbox.push(e);
    }
    for (const f of s.fl) {
      if (f.p !== this.selfId) continue;
      const me = sim.players[this.selfId];
      sim.startFling(me, f.vx, f.vz, f.vy, f.stun);
    }
  }

  /** ほかの人の画面で動かしている人（位置は本人から直接届く） */
  private isHumanRemote(p: TagPlayer): boolean {
    return !p.setup.cpu && [...this.slotToId.entries()].some(([slot, id]) => id === p.id && slot !== this.hostSlot);
  }

  // ------------------------------------------------------------------
  // なめらかに寄せる
  // ------------------------------------------------------------------

  private smooth(dt: number): void {
    const sim = this.sim;
    const k = 1 - Math.exp(-dt * 14);
    for (const [id, t] of this.playerTargets) {
      const p = sim.players[id];
      if (!p || id === this.selfId) continue;
      // 届いた速さで少し先へ進めた位置を目指す（遅れを目立たなくする）
      const lead = 0.05;
      const tx = t.x + t.vx * lead;
      const tz = t.z + t.vz * lead;
      const far = Math.hypot(tx - p.pos.x, tz - p.pos.z) > 8;
      const x = far ? tx : p.pos.x + (tx - p.pos.x) * k;
      const y = far ? t.y : p.pos.y + (t.y - p.pos.y) * k;
      const z = far ? tz : p.pos.z + (tz - p.pos.z) * k;
      const yaw = p.yaw + angleDiff(p.yaw, t.yaw) * k;
      sim.applyRemotePose(p, x, y, z, yaw, t.vx, t.vz, t.vy, (t.flags & 1) !== 0, (t.flags & 2) !== 0, (t.flags & 4) !== 0, t.stun);
    }
    if (this.isHost) return;
    for (const h of sim.hayatos) {
      const t = this.hayatoTargets.get(h.id);
      if (!t) continue;
      h.pos.x += (t.x - h.pos.x) * k;
      h.pos.y += (t.y - h.pos.y) * k;
      h.pos.z += (t.z - h.pos.z) * k;
      h.yaw += angleDiff(h.yaw, t.yaw) * k;
    }
    for (const list of [sim.bolts, sim.rockets]) {
      for (const b of list) {
        b.pos.x += b.vel.x * dt;
        b.pos.y += b.vel.y * dt;
        b.pos.z += b.vel.z * dt;
      }
    }
  }

  dispose(): void {
    this.unlisten();
  }
}

function angleDiff(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
