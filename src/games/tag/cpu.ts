/**
 * CPU のかぶくんの頭脳。sim の様子を見て、人と同じ PlayerInput を作る（ズルはしない）。
 *
 * - 照準を向けられたら、線から横へよけて走る
 * - 見つかっていなければ、ハヤトから遠い交差点・路地・ロケットへ向かう
 * - 青鬼に追われたら路地へ逃げ込む。隕石ハヤトの印からは離れる
 * - ミサイルの壁が近ければ内側へ
 * - ロケットを持っていて狙われたら撃ち返す。ハヤトの近くでは、となりの人をパンチして身代わりにする
 */
import * as C from './config';
import { NO_INPUT, type PlayerInput, type TagPlayer, type TagSim } from './sim';
import type { Vec2 } from './town';

export class CpuBrain {
  private goal: Vec2 | null = null;
  private goalT = 0;
  private thinkT = 0;
  private lastPos: Vec2 = { x: 0, z: 0 };
  private stuckT = 0;
  private dodgeSign = 1;
  private dodgeT = 0;
  private wantJump = false;
  private wantAction = false;
  private aim = { x: 0, y: 0, z: 1 };
  private sprint = false;
  private dirX = 0;
  private dirZ = 0;

  /** ry: 反応の遅れ（秒）。性格で少し変える */
  constructor(
    private readonly sim: TagSim,
    private readonly me: TagPlayer,
    private readonly reaction = 0.18,
    private readonly mischief = 0.5,
  ) {
    this.lastPos = { x: me.pos.x, z: me.pos.z };
  }

  update(dt: number): PlayerInput {
    const p = this.me;
    if (!p.alive) return NO_INPUT;
    this.thinkT -= dt;
    this.goalT += dt;
    this.dodgeT -= dt;
    if (this.thinkT <= 0) {
      this.thinkT = this.reaction * (0.7 + Math.random() * 0.6);
      this.think();
    }
    // つかえ判定（動きたいのに 1 秒近く進まない → ジャンプして行き先を変える）
    const moved = Math.hypot(p.pos.x - this.lastPos.x, p.pos.z - this.lastPos.z);
    if (Math.hypot(this.dirX, this.dirZ) > 0.5 && moved < 0.6 * dt) this.stuckT += dt;
    else this.stuckT = Math.max(0, this.stuckT - dt * 2);
    this.lastPos = { x: p.pos.x, z: p.pos.z };
    if (this.stuckT > 0.6) {
      this.wantJump = true;
      this.goal = null;
      this.stuckT = 0;
      this.dodgeSign *= -1;
    }

    const input: PlayerInput = {
      mx: this.dirX,
      mz: this.dirZ,
      sprint: this.sprint,
      jump: this.wantJump,
      action: this.wantAction,
      aim: this.aim,
    };
    this.wantJump = false;
    this.wantAction = false;
    return input;
  }

  private think(): void {
    const sim = this.sim;
    const p = this.me;
    let fleeX = 0;
    let fleeZ = 0;
    let urgent = false;
    let aimedBy: { x: number; y: number; z: number } | null = null;
    let blueChasing = false;

    for (const h of sim.hayatos) {
      const dx = p.pos.x - h.pos.x;
      const dz = p.pos.z - h.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      if (h.kind === 'red') {
        if (h.target === p.id && (h.state === 'aim' || h.state === 'cool')) {
          urgent = true;
          aimedBy = h.pos;
          fleeX += (dx / d) * 3;
          fleeZ += (dz / d) * 3;
        } else if (d < 22) {
          // 見えている距離のハヤトからは離れる（近いほど強く）
          const w = (22 - d) / 22;
          fleeX += (dx / d) * w;
          fleeZ += (dz / d) * w;
        }
      } else if (h.kind === 'blue') {
        if (h.target === p.id && h.state === 'chase') {
          urgent = true;
          blueChasing = true;
          fleeX += (dx / d) * 4;
          fleeZ += (dz / d) * 4;
        } else if (d < 25) {
          fleeX += (dx / d) * 0.8;
          fleeZ += (dz / d) * 0.8;
        }
      } else if (h.kind === 'meteor' && h.target === p.id) {
        urgent = true;
        const w = h.warnPos ?? h.pos;
        const mx = p.pos.x - w.x;
        const mz = p.pos.z - w.z;
        const md = Math.hypot(mx, mz) || 1;
        fleeX += (mx / md) * 3 + Math.cos(this.dodgeSign) * 0.5;
        fleeZ += (mz / md) * 3 + Math.sin(this.dodgeSign) * 0.5;
      }
    }

    // ミサイルの壁から離れる
    if (sim.zoneActive) {
      const c = sim.town.center;
      const edge = sim.zoneHalf - Math.max(Math.abs(p.pos.x - c.x), Math.abs(p.pos.z - c.z));
      if (edge < 10) {
        const dx = c.x - p.pos.x;
        const dz = c.z - p.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        const w = (10 - edge) / 3;
        fleeX += (dx / d) * w;
        fleeZ += (dz / d) * w;
        if (edge < 4) urgent = true;
      }
    }

    // 行き先の選び直し
    const fleeLen = Math.hypot(fleeX, fleeZ);
    if (!this.goal || this.goalT > 4 || urgent || (this.goal && Math.hypot(this.goal.x - p.pos.x, this.goal.z - p.pos.z) < 2) || p.stillT > 2.2) {
      this.goal = this.chooseGoal(fleeX, fleeZ, blueChasing);
      this.goalT = 0;
    }

    let dirX = this.goal.x - p.pos.x;
    let dirZ = this.goal.z - p.pos.z;
    let l = Math.hypot(dirX, dirZ) || 1;
    dirX /= l;
    dirZ /= l;

    // 照準を向けられたら線から横へよける
    if (aimedBy) {
      const ax = p.pos.x - aimedBy.x;
      const az = p.pos.z - aimedBy.z;
      const al = Math.hypot(ax, az) || 1;
      if (this.dodgeT <= 0) {
        this.dodgeT = 0.8 + Math.random() * 0.6;
        this.dodgeSign = Math.random() < 0.5 ? 1 : -1;
      }
      const sx = (-az / al) * this.dodgeSign;
      const sz = (ax / al) * this.dodgeSign;
      dirX = dirX * 0.4 + sx;
      dirZ = dirZ * 0.4 + sz;
      l = Math.hypot(dirX, dirZ) || 1;
      dirX /= l;
      dirZ /= l;
      if (Math.random() < 0.12) this.wantJump = true;
    } else if (fleeLen > 0.5) {
      dirX = dirX * 0.6 + (fleeX / fleeLen) * 0.4;
      dirZ = dirZ * 0.6 + (fleeZ / fleeLen) * 0.4;
      l = Math.hypot(dirX, dirZ) || 1;
      dirX /= l;
      dirZ /= l;
    }

    this.dirX = dirX;
    this.dirZ = dirZ;
    // 息は温存。急ぐときだけ走る
    this.sprint = urgent ? p.stamina > 0.3 : p.stamina > C.STAMINA_MAX * 0.9 && fleeLen > 0.8;

    // ロケットを撃ち返す
    if (p.rockets > 0 && p.rocketCd <= 0) {
      const threat = sim.hayatos.find(
        (h) => h.target === p.id && (h.state === 'aim' || h.state === 'chase') && Math.hypot(h.pos.x - p.pos.x, h.pos.z - p.pos.z) < 26,
      );
      if (threat && Math.random() < 0.5) {
        const cy = threat.kind === 'blue' ? threat.pos.y + threat.size / 2 : threat.pos.y;
        const dx = threat.pos.x - p.pos.x;
        const dy = cy - (p.pos.y + 1);
        const dz = threat.pos.z - p.pos.z;
        const dl = Math.hypot(dx, dy, dz) || 1;
        // ちょっとだけ外す
        const err = 0.06;
        this.aim = { x: dx / dl + (Math.random() - 0.5) * err, y: dy / dl, z: dz / dl + (Math.random() - 0.5) * err };
        if (sim.physics.clearSight(p.pos.x, p.pos.y + 1, p.pos.z, threat.pos.x, cy, threat.pos.z) && !sim.punchTarget(p)) this.wantAction = true;
      }
    }

    // ハヤトが近いとき、となりの人をパンチして身代わりにする
    const victim = sim.punchTarget(p);
    if (victim && p.punchCd <= 0) {
      const danger = sim.hayatos.some((h) => Math.hypot(h.pos.x - p.pos.x, h.pos.z - p.pos.z) < 16);
      if ((danger && Math.random() < this.mischief) || Math.random() < this.mischief * 0.06) this.wantAction = true;
    }
  }

  /** 行き先の候補（交差点・路地・ロケット・ハート）から、いちばん良いものを選ぶ */
  private chooseGoal(fleeX: number, fleeZ: number, blueChasing: boolean): Vec2 {
    const sim = this.sim;
    const p = this.me;
    const town = sim.town;
    const cands: { v: Vec2; bonus: number }[] = [];
    for (const n of town.nodes) cands.push({ v: n, bonus: 0 });
    for (const a of town.alleys) cands.push({ v: a, bonus: blueChasing ? 14 : 1 });
    if (p.rockets < C.ROCKET_MAX) for (const k of sim.pickups) if (k.active) cands.push({ v: k.pos, bonus: 6 });
    if (p.hp < C.MAX_HP) for (const h of sim.hearts) cands.push({ v: h.pos, bonus: 16 });

    const fl = Math.hypot(fleeX, fleeZ);
    let best = cands[0].v;
    let bestScore = -Infinity;
    for (const c of cands) {
      const dx = c.v.x - p.pos.x;
      const dz = c.v.z - p.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 3 || d > 45) continue;
      if (sim.zoneActive && !sim.insideZone(c.v.x, c.v.z, 5)) continue;
      let score = c.bonus - d * 0.25;
      // ハヤトから遠いほど良い
      let near = Infinity;
      for (const h of sim.hayatos) {
        if (h.kind === 'meteor') continue;
        near = Math.min(near, Math.hypot(h.pos.x - c.v.x, h.pos.z - c.v.z));
      }
      score += Math.min(near, 40) * 0.5;
      // 逃げる向きに合っているか
      if (fl > 0.1) score += ((dx * fleeX + dz * fleeZ) / (d * fl)) * 10 * Math.min(fl, 3);
      score += Math.random() * 3;
      if (score > bestScore) {
        bestScore = score;
        best = c.v;
      }
    }
    return { x: best.x, z: best.z };
  }
}
