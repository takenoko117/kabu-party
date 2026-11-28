import { beforeAll, describe, expect, it } from 'vitest';
import { initRapier, TagPhysics } from '../src/games/tag/physics';
import { NO_INPUT, TagSim, type PlayerSetup } from '../src/games/tag/sim';
import { generateStationLayout, STATION_SCALE } from '../src/games/tag/station/stationLayout';

const ONE: PlayerSetup[] = [{ name: 'あなた', color: '#fff', cpu: false }];

beforeAll(async () => {
  await initRapier();
});

function stationSim(): TagSim {
  const sim = new TagSim(new TagPhysics(generateStationLayout()), ONE, 1);
  for (const h of sim.hayatos) if (h.collider) sim.physics.removeCollider(h.collider);
  sim.hayatos.length = 0;
  return sim;
}

describe('JR岐阜駅のステージ', () => {
  it('ブロックが箱にまとまり、出発地点・目的地・ロケットがそろう', () => {
    const t = generateStationLayout();
    expect(t.size).toBe(224 * STATION_SCALE);
    expect(t.parts.length).toBeGreaterThan(500);
    expect(t.parts.length).toBeLessThan(60000);
    expect(t.spawns.length).toBeGreaterThan(0);
    expect(t.nodes.length).toBeGreaterThan(50);
    expect(t.rockets.length).toBe(12);
    // 岐阜シティ・タワー43 の高さ（約 160 m）が入っている
    expect(t.maxHeight).toBeGreaterThan(120);
    for (const s of t.spawns) {
      expect(s.x).toBeGreaterThan(0);
      expect(s.z).toBeLessThan(t.size);
    }
  });

  it('出発地点で地面に立ち、歩ける', () => {
    const sim = stationSim();
    const p = sim.players[0];
    for (let i = 0; i < 30; i++) sim.step();
    expect(p.grounded).toBe(true);
    expect(p.pos.y).toBeCloseTo(0, 0);
    const x0 = p.pos.x;
    const z0 = p.pos.z;
    p.input = { ...NO_INPUT, mx: 1 };
    for (let i = 0; i < 40; i++) sim.step();
    expect(Math.hypot(p.pos.x - x0, p.pos.z - z0)).toBeGreaterThan(2);
  });
});
