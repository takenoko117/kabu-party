import { beforeAll, describe, expect, it } from 'vitest';
import * as C from '../src/games/tag/config';
import { initRapier, TagPhysics } from '../src/games/tag/physics';
import { NO_INPUT, TagSim, type PlayerSetup } from '../src/games/tag/sim';
import { generateTown } from '../src/games/tag/town';

const ONE: PlayerSetup[] = [{ name: 'あなた', color: '#fff', cpu: false }];
const TWO: PlayerSetup[] = [...ONE, { name: 'CPU', color: '#f00', cpu: true }];

function makeSim(setups = ONE, seed = 3): TagSim {
  return new TagSim(new TagPhysics(generateTown(seed)), setups, seed);
}

/** ハヤトを全部どかす（ルール単体を調べるため） */
function clearHayatos(sim: TagSim): void {
  for (const h of sim.hayatos) if (h.collider) sim.physics.removeCollider(h.collider);
  sim.hayatos.length = 0;
}

beforeAll(async () => {
  await initRapier();
});

describe('かぶくんの動き', () => {
  it('地面に立ち、入力の向きへ歩く', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const p = sim.players[0];
    const x0 = p.pos.x;
    for (let i = 0; i < 30; i++) sim.step();
    expect(p.grounded).toBe(true);
    expect(p.pos.y).toBeCloseTo(0, 1);
    p.input = { ...NO_INPUT, mx: 1 };
    for (let i = 0; i < 60; i++) sim.step();
    expect(p.pos.x - x0).toBeGreaterThan(C.WALK_SPEED * 0.8);
  });

  it('ジャンプすると約 1.7 m 上がり、また着地する', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const p = sim.players[0];
    for (let i = 0; i < 10; i++) sim.step();
    p.input = { ...NO_INPUT, jump: true };
    sim.step();
    p.input = NO_INPUT;
    let top = 0;
    for (let i = 0; i < 90; i++) {
      sim.step();
      top = Math.max(top, p.pos.y);
    }
    expect(top).toBeGreaterThan(1.4);
    expect(top).toBeLessThan(2.2);
    expect(p.grounded).toBe(true);
  });

  it('ダッシュを続けると息切れして歩きに戻る', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const p = sim.players[0];
    p.input = { ...NO_INPUT, mx: 0.7, mz: 0.7, sprint: true };
    for (let i = 0; i < 60 * (C.STAMINA_MAX + 0.2); i++) sim.step();
    expect(p.exhausted).toBe(true);
    expect(p.sprinting).toBe(false);
  });

  it('建物の壁は通り抜けられない', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const p = sim.players[0];
    const b = sim.town.parts.find((q) => q.kind === 'building' && q.w > 5 && q.d > 5)!;
    // 建物の西の壁の 3 m 手前に置いて東へ走らせる
    const sx = b.x - b.w / 2 - 3;
    p.pos.x = sx;
    p.pos.z = b.z;
    p.pos.y = 0;
    p.input = { ...NO_INPUT, mx: 1 };
    for (let i = 0; i < 120; i++) sim.step();
    expect(p.pos.x).toBeLessThan(b.x - b.w / 2);
  });
});

describe('ダメージとふっとび', () => {
  it('当たると HP が減ってふっとび、ふっとび中と着地後は無敵', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const p = sim.players[0];
    expect(sim.hurt(p, 1, 0, 'laser')).toBe(true);
    expect(p.hp).toBe(C.MAX_HP - 1);
    expect(p.flinging).toBe(true);
    expect(sim.hurt(p, 1, 0, 'laser')).toBe(false);
    for (let i = 0; i < 60 * 6 && p.flinging; i++) sim.step();
    expect(p.flinging).toBe(false);
    expect(p.invuln).toBeGreaterThan(0);
    expect(sim.hurt(p, 1, 0, 'laser')).toBe(false);
  });

  it('3 回当たるとアウトで、ひとりなら試合が終わる', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const p = sim.players[0];
    for (let k = 0; k < C.MAX_HP; k++) {
      p.flinging = false;
      p.invuln = 0;
      sim.hurt(p, 0, 1, 'laser');
    }
    expect(p.alive).toBe(false);
    expect(sim.finished).toBe(true);
  });
});

describe('パンチとロケット', () => {
  it('となりの人をパンチすると、こん棒を振って、相手がふっとんで着地後に動けなくなる', () => {
    const sim = makeSim(TWO);
    clearHayatos(sim);
    const [a, b] = sim.players;
    b.pos.x = a.pos.x + 1.2;
    b.pos.z = a.pos.z;
    b.pos.y = a.pos.y;
    a.input = { ...NO_INPUT, action: true };
    sim.step();
    a.input = NO_INPUT;
    expect(b.flinging).toBe(true);
    expect(a.swingAnim).toBeGreaterThan(0.9);
    // こん棒は 0.5 秒ほどでしまう
    for (let i = 0; i < 40; i++) sim.step();
    expect(a.swingAnim).toBe(0);
    for (let i = 0; i < 60 * 6 && b.flinging; i++) sim.step();
    expect(b.stun).toBeGreaterThan(0);
    expect(b.hp).toBe(C.MAX_HP);
  });

  it('ロケットを拾い、ハヤトに直接当てると倒れてハートが落ちる', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const p = sim.players[0];
    const k = sim.pickups[0];
    p.pos.x = k.pos.x;
    p.pos.z = k.pos.z;
    sim.step();
    expect(p.rockets).toBe(1);
    expect(k.active).toBe(false);
    // 目の前にハヤトを置いて撃つ
    const h = sim.spawnHayato('red', { x: p.pos.x, z: p.pos.z + 6 });
    h.pos.y = p.pos.y + 1;
    p.input = { ...NO_INPUT, action: true, aim: { x: 0, y: 0, z: 1 } };
    sim.step();
    p.input = NO_INPUT;
    // ロケットを撃つときは、こん棒は出さない
    expect(p.swingAnim).toBe(0);
    for (let i = 0; i < 30; i++) sim.step();
    expect(sim.hayatos.includes(h)).toBe(false);
    expect(sim.hearts.length).toBe(1);
    // ハートを拾うと HP が全回復する
    p.hp = 1;
    p.pos.x = sim.hearts[0].pos.x;
    p.pos.z = sim.hearts[0].pos.z;
    sim.step();
    expect(p.hp).toBe(C.MAX_HP);
    expect(sim.hearts.length).toBe(0);
  });

  it('少し下・少し横をねらっても、空のハヤトへロケットが向かう（ねらいの手助け）', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const p = sim.players[0];
    p.rockets = 1;
    const h = sim.spawnHayato('red', { x: p.pos.x + 1.5, z: p.pos.z + 10 });
    h.pos.y = p.pos.y + 4;
    h.stun = 99;
    // カメラは少し下向き（地面をねらっている）
    const l = Math.hypot(0, -0.35, 1);
    p.input = { ...NO_INPUT, action: true, aim: { x: 0, y: -0.35 / l, z: 1 / l } };
    sim.step();
    p.input = NO_INPUT;
    for (let i = 0; i < 40; i++) sim.step();
    expect(sim.hayatos.includes(h)).toBe(false);
    // 動いているハヤトにも、先回りしてねらうので当たる
    let hits = 0;
    for (let k = 0; k < 6; k++) {
      p.rockets = 1;
      p.rocketCd = 0;
      const m = sim.spawnHayato('red', { x: p.pos.x - 4 + k * 1.5, z: p.pos.z + 14 });
      m.pos.y = p.pos.y + 3;
      for (let i = 0; i < 20; i++) sim.step();
      p.input = { ...NO_INPUT, action: true, aim: { x: 0, y: -0.3, z: 0.95 } };
      sim.step();
      p.input = NO_INPUT;
      for (let i = 0; i < 50; i++) sim.step();
      if (!sim.hayatos.includes(m)) hits++;
      for (const o of [...sim.hayatos]) sim.hayatos.splice(sim.hayatos.indexOf(o), 1);
      p.hp = C.MAX_HP;
      p.alive = true;
    }
    expect(hits).toBeGreaterThanOrEqual(5);
    // 真うしろのハヤトには向かない
    const q = sim.players[0];
    q.rockets = 1;
    q.rocketCd = 0;
    const back = sim.spawnHayato('red', { x: q.pos.x, z: q.pos.z - 10 });
    back.pos.y = q.pos.y + 1;
    expect(sim.assistAim(q, { x: 0, y: 0, z: 1 })).toEqual({ x: 0, y: 0, z: 1 });
  });
});

describe('ハヤト', () => {
  it('開けた所で目の前にいる人を見つけ、ためてからレーザーを撃つ', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const p = sim.players[0];
    // 大通りの交差点に立たせ、同じ通りの 12 m 北にハヤトを置く
    const node = sim.town.nodes.find((n) => n.z > 30)!;
    p.pos.x = node.x;
    p.pos.z = node.z;
    const h = sim.spawnHayato('red', { x: node.x, z: node.z - 12 });
    h.yaw = 0; // +z（南）を向く
    let fired = false;
    for (let i = 0; i < 60 * 2; i++) {
      sim.step();
      if (sim.events.some((e) => e.t === 'laser_fire')) fired = true;
    }
    expect(fired).toBe(true);
  });

  it('壁の向こうの人は見えない', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const p = sim.players[0];
    const b = sim.town.parts.find((q) => q.kind === 'building' && q.h >= 8 && q.w > 5)!;
    p.pos.x = b.x - b.w / 2 - 1;
    p.pos.z = b.z;
    p.pos.y = 0;
    const h = sim.spawnHayato('red', { x: b.x + b.w / 2 + 2, z: b.z });
    h.pos.y = 2.4;
    h.yaw = -Math.PI / 2; // 西を向く
    expect(sim.canSee(h, p)).toBe(false);
  });

  it('30 秒ごとにハヤトが倍に増える', () => {
    const sim = makeSim();
    expect(sim.countKind('red')).toBe(C.HAYATO_START);
    // 遠くで止めておく（倍に増える数だけ調べる）
    sim.players[0].invuln = 999;
    for (let i = 0; i < 60 * (C.HAYATO_DOUBLE_INTERVAL + 0.1); i++) {
      sim.players[0].invuln = 999;
      sim.step();
    }
    expect(sim.countKind('red')).toBe(C.HAYATO_START * 2);
  });

  it('青鬼は路地に入れない', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const a = sim.town.alleys[0];
    const blue = sim.spawnHayato('blue', { x: a.x, z: a.z });
    // 路地の中に出そうとしても、壁に押し出されて路地の中心からずれる
    for (let i = 0; i < 30; i++) sim.step();
    const solid = sim.town.parts.filter((p) => p.solid && p.y < 2);
    const inside = solid.some((p) => p.shape === 'box' && Math.abs(blue.pos.x - p.x) < p.w / 2 + C.BLUE_RADIUS - 0.3 && Math.abs(blue.pos.z - p.z) < p.d / 2 + C.BLUE_RADIUS - 0.3);
    expect(inside).toBe(false);
  });

  it('青鬼に触れられると食べられて即アウト（無敵でも）', () => {
    const sim = makeSim(TWO);
    clearHayatos(sim);
    const p = sim.players[0];
    p.invuln = 5;
    const blue = sim.spawnHayato('blue', { x: p.pos.x + 6, z: p.pos.z });
    blue.state = 'chase';
    blue.target = p.id;
    for (let i = 0; i < 120 && p.alive; i++) sim.step();
    expect(p.alive).toBe(false);
    expect(p.eatenBy).toBe(blue.id);
  });

  it('じっとしている人の真上に隕石ハヤトが来て、隕石を落とす', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const p = sim.players[0];
    sim.spawnHayato('meteor', { x: p.pos.x + 15, z: p.pos.z });
    let warned = false;
    let hit = false;
    for (let i = 0; i < 60 * 12; i++) {
      sim.step();
      for (const e of sim.events) {
        if (e.t === 'meteor_warn') warned = true;
        if (e.t === 'hit' && e.src === 'meteor') hit = true;
      }
      sim.events.length = 0;
    }
    expect(warned).toBe(true);
    expect(hit).toBe(true);
  });
});

describe('ミサイル', () => {
  it('60 秒で始まり、壁の外にいる人は内側へふっとぶ', () => {
    const sim = makeSim();
    clearHayatos(sim);
    const p = sim.players[0];
    sim.time = C.ZONE_START - 0.01;
    sim.step();
    expect(sim.zoneActive).toBe(true);
    sim.zoneHalf = 20;
    p.pos.x = sim.town.center.x + 30;
    p.pos.z = sim.town.center.z;
    sim.step();
    expect(p.hp).toBe(C.MAX_HP - 1);
    expect(p.vx).toBeLessThan(0);
  });
});
