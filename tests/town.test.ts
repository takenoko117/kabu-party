import { describe, expect, it } from 'vitest';
import { generateTown, HeightField, overlapsCircle } from '../src/games/tag/town';
import { ALLEY_WIDTH, BLUE_RADIUS, PLAYER_RADIUS, TOWN_SIZE } from '../src/games/tag/config';

describe('おもちゃタウンの生成', () => {
  it('同じ種なら同じ町になる', () => {
    expect(generateTown(42)).toEqual(generateTown(42));
    expect(generateTown(42).parts).not.toEqual(generateTown(43).parts);
  });

  it('部品はすべて島の中にある', () => {
    for (const seed of [1, 2, 3, 99]) {
      for (const p of generateTown(seed).parts) {
        expect(p.x - p.w / 2).toBeGreaterThanOrEqual(-0.5);
        expect(p.x + p.w / 2).toBeLessThanOrEqual(TOWN_SIZE + 0.5);
        expect(p.z - p.d / 2).toBeGreaterThanOrEqual(-0.5);
        expect(p.z + p.d / 2).toBeLessThanOrEqual(TOWN_SIZE + 0.5);
      }
    }
  });

  it('出る所・ロケット・交差点は固い部品の中にない', () => {
    for (const seed of [1, 7, 1234]) {
      const t = generateTown(seed);
      const solid = t.parts.filter((p) => p.solid);
      for (const s of [...t.spawns, ...t.rockets, ...t.nodes]) {
        expect(solid.some((p) => p.y < 1 && overlapsCircle(p, s.x, s.z, PLAYER_RADIUS))).toBe(false);
      }
    }
  });

  it('路地はかぶくんは通れて、青鬼は通れない幅', () => {
    expect(ALLEY_WIDTH).toBeGreaterThan(PLAYER_RADIUS * 2 + 0.4);
    expect(ALLEY_WIDTH).toBeLessThan(BLUE_RADIUS * 2);
    const t = generateTown(5);
    expect(t.alleys.length).toBeGreaterThan(10);
    const solid = t.parts.filter((p) => p.solid && p.y < 1);
    for (const a of t.alleys) {
      expect(solid.some((p) => overlapsCircle(p, a.x, a.z, PLAYER_RADIUS))).toBe(false);
    }
  });

  it('高さの索引は建物の屋上の高さを返す', () => {
    const t = generateTown(11);
    const hf = new HeightField(t);
    const b = t.parts.find((p) => p.kind === 'building')!;
    expect(hf.heightAt(b.x, b.z)).toBeGreaterThanOrEqual(b.h);
    expect(hf.heightAt(t.nodes[0].x, t.nodes[0].z)).toBe(0);
  });
});
