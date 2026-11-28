import { beforeAll, describe, expect, it } from 'vitest';
import * as C from '../src/games/tag/config';
import { initRapier, TagPhysics } from '../src/games/tag/physics';
import { NO_INPUT, TagSim, type PlayerSetup } from '../src/games/tag/sim';
import type { TownLayout } from '../src/games/tag/town';

/** 建物のない平らな広場（200 m 四方）。人は 6 m おきに東西に並ぶ */
function flat(): TownLayout {
  return {
    seed: 1,
    size: 200,
    parts: [],
    blocks: [],
    nodes: [{ x: 100, z: 100 }],
    alleys: [],
    spawns: [
      { x: 100, z: 100 },
      { x: 106, z: 100 },
      { x: 112, z: 100 },
    ],
    rockets: [],
    center: { x: 100, z: 100 },
    maxHeight: 0,
  };
}

const human = (name: string): PlayerSetup => ({ name, color: '#fff', cpu: false });

function makeSim(n: number, chained = true): TagSim {
  const sim = new TagSim(new TagPhysics(flat()), Array.from({ length: n }, (_, i) => human(`P${i}`)), 1);
  for (const h of sim.hayatos) if (h.collider) sim.physics.removeCollider(h.collider);
  sim.hayatos.length = 0;
  sim.chained = chained;
  return sim;
}

/** ハヤトやミサイルを出さずに進める */
function run(sim: TagSim, sec: number): void {
  for (let t = 0; t < sec; t += C.SIM_DT) {
    sim.step(C.SIM_DT);
    sim.events.length = 0;
    sim.hayatos.length = 0;
  }
}

const east = { ...NO_INPUT, mx: 1 };
const west = { ...NO_INPUT, mx: -1 };

beforeAll(async () => {
  await initRapier();
});

describe('足かせと鎖', () => {
  it('生きている人を順につなぎ、アウトになった人は外れて両どなりがつながる', () => {
    const sim = makeSim(3);
    expect(sim.chainLinks().map(([a, b]) => [a.id, b.id])).toEqual([
      [0, 1],
      [1, 2],
    ]);
    sim.dropPlayer(sim.players[1]);
    expect(sim.chainLinks().map(([a, b]) => [a.id, b.id])).toEqual([[0, 2]]);
    expect(makeSim(3, false).chainLinks()).toEqual([]);
  });

  it(`止まっている相手から離れようとしても ${C.CHAIN_LENGTH} m ほどで止まり、相手を引きずって半分くらいの速さで進む`, () => {
    const sim = makeSim(2);
    const [a, b] = sim.players;
    run(sim, 0.3);
    const ax0 = a.pos.x;
    const bx0 = b.pos.x;
    a.input = west;
    run(sim, 6);
    expect(b.pos.x - a.pos.x).toBeLessThan(C.CHAIN_LENGTH + 0.8);
    // B は引きずられて西へ動いた
    expect(bx0 - b.pos.x).toBeGreaterThan(5);
    // A はひとりで歩くより遅い
    const went = ax0 - a.pos.x;
    const free = C.WALK_SPEED * 6;
    expect(went).toBeGreaterThan(free * 0.35);
    expect(went).toBeLessThan(free * 0.75);
  });

  it('息を合わせて同じ向きへ歩けば、ひとりのときと同じ速さで進める', () => {
    const sim = makeSim(2);
    const [a, b] = sim.players;
    run(sim, 0.3);
    const ax0 = a.pos.x;
    a.input = east;
    b.input = east;
    run(sim, 4);
    expect(a.pos.x - ax0).toBeGreaterThan(C.WALK_SPEED * 4 * 0.9);
  });

  it('逆向きに引っぱり合うと、どちらも進めない', () => {
    const sim = makeSim(2);
    const [a, b] = sim.players;
    run(sim, 0.3);
    const mid0 = (a.pos.x + b.pos.x) / 2;
    a.input = west;
    b.input = east;
    run(sim, 5);
    expect(Math.abs((a.pos.x + b.pos.x) / 2 - mid0)).toBeLessThan(2);
    expect(b.pos.x - a.pos.x).toBeLessThan(C.CHAIN_LENGTH + 1.3);
  });

  it('ふっとばされると、つながった相手も引きずられて一緒に飛ぶ', () => {
    const sim = makeSim(2);
    const [a, b] = sim.players;
    run(sim, 0.3);
    const bx0 = b.pos.x;
    sim.hurt(a, -1, 0, 'laser');
    run(sim, 4);
    expect(bx0 - b.pos.x).toBeGreaterThan(5);
    expect(Math.abs(b.pos.x - a.pos.x)).toBeLessThan(C.CHAIN_LENGTH + 2);
  });

  it('鎖がなければ、ひとりで歩いた分だけ離れられる', () => {
    const sim = makeSim(2, false);
    const [a, b] = sim.players;
    run(sim, 0.3);
    a.input = west;
    run(sim, 4);
    expect(b.pos.x - a.pos.x).toBeGreaterThan(C.CHAIN_LENGTH + 8);
  });
});
