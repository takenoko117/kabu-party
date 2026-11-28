/**
 * 「JR岐阜駅」ステージを、鬼ごっこのシミュレーションが使う町の形（TownLayout）に焼き直す。
 *  - 参照元と同じブロックの駅（gifuStation.ts）を組み立て、駅のまわりを正方形に切り出す
 *  - 1 ブロック = 1.5 m。地面の高さが y = 0 になるようにずらす
 *  - 固いブロックを大きな箱にまとめて、物理（当たり・視線）の部品にする
 *  - 描画は engine/VoxelMesh.ts がブロックのまま面を作る
 */
import { ROCKET_PICKUPS } from '../config';
import { Rng } from '../rng';
import type { Part, TownLayout, Vec2, VoxelStage } from '../town';
import { generateGifuStation, TAG_GROUND } from './gifuStation';
import { isSolid } from './voxels';

/** 1 ブロックの大きさ（m） */
export const STATION_SCALE = 1.5;
/** 切り出す範囲（ブロック）。北口の広場・杜の架け橋・駅・南口が入るように */
const CROP_X0 = 96;
const CROP_Z0 = 16;
const CROP_N = 224;
/** 階段（1 ブロック = 1.5 m）を歩いて上れる段差 */
export const STATION_STEP = 1.6;

let cached: TownLayout | null = null;

/** 駅の町の形を作る（いつも同じ形なので 1 回だけ作って使い回す） */
export function generateStationLayout(): TownLayout {
  if (cached) return cached;
  const st = generateGifuStation();
  const grid = st.world;
  const S = STATION_SCALE;
  const G = TAG_GROUND;
  const toX = (bx: number): number => (bx - CROP_X0) * S;
  const toZ = (bz: number): number => (bz - CROP_Z0) * S;
  const inCrop = (bx: number, bz: number): boolean => bx >= CROP_X0 && bz >= CROP_Z0 && bx < CROP_X0 + CROP_N && bz < CROP_Z0 + CROP_N;

  // 固いブロックを箱にまとめる（x → z → y の順に、同じ大きさで続く限り広げる）
  const nx = CROP_N;
  const nz = CROP_N;
  const ny = grid.sizeY - G;
  const used = new Uint8Array(nx * ny * nz);
  const at = (x: number, y: number, z: number): number => x + nx * (z + nz * y);
  const solid = (x: number, y: number, z: number): boolean => isSolid(grid.get(x + CROP_X0, y + G, z + CROP_Z0));
  const free = (x: number, y: number, z: number): boolean => !used[at(x, y, z)] && solid(x, y, z);
  const parts: Part[] = [];
  let maxTop = 0;
  for (let y = 0; y < ny; y++) {
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        if (!free(x, y, z)) continue;
        let w = 1;
        while (x + w < nx && free(x + w, y, z)) w++;
        let d = 1;
        grow: while (z + d < nz) {
          for (let i = 0; i < w; i++) if (!free(x + i, y, z + d)) break grow;
          d++;
        }
        let h = 1;
        rise: while (y + h < ny) {
          for (let k = 0; k < d; k++) for (let i = 0; i < w; i++) if (!free(x + i, y + h, z + k)) break rise;
          h++;
        }
        for (let yy = y; yy < y + h; yy++) for (let k = z; k < z + d; k++) for (let i = x; i < x + w; i++) used[at(i, yy, k)] = 1;
        parts.push({
          kind: 'building',
          shape: 'box',
          x: (x + w / 2) * S,
          z: (z + d / 2) * S,
          y: y * S,
          w: w * S,
          d: d * S,
          h: h * S,
          color: '#b4bad0',
          solid: true,
          sight: true,
        });
        maxTop = Math.max(maxTop, (y + h) * S);
      }
    }
  }

  // 地面の目的地（間引いて使う）と、屋根の下の隠れ場所
  const nodes: Vec2[] = [];
  const covered: Vec2[] = [];
  for (const p of st.navPoints) {
    const bx = Math.floor(p.x);
    const bz = Math.floor(p.z);
    if (!inCrop(bx, bz) || bx % 8 !== 2 || bz % 8 !== 2) continue;
    const v = { x: toX(p.x), z: toZ(p.z) };
    nodes.push(v);
    // 真上（12 ブロック以内）に床や屋根がある = 空から見えにくい
    for (let y = G + 3; y < G + 15; y++) {
      if (grid.solidAt(bx, y, bz)) {
        covered.push(v);
        break;
      }
    }
  }

  // ロケットは目的地から、なるべく離して置く
  const rng = new Rng(43);
  const rockets: Vec2[] = [];
  const pool = [...nodes];
  if (pool.length) rockets.push(pool.splice(rng.int(0, pool.length - 1), 1)[0]);
  while (rockets.length < ROCKET_PICKUPS && pool.length) {
    let best = 0;
    let bestD = -1;
    for (let i = 0; i < pool.length; i++) {
      let d = Infinity;
      for (const r of rockets) d = Math.min(d, Math.hypot(r.x - pool[i].x, r.z - pool[i].z));
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    rockets.push(pool.splice(best, 1)[0]);
  }

  const voxels: VoxelStage = {
    grid,
    x0: CROP_X0,
    z0: CROP_Z0,
    n: CROP_N,
    ground: G,
    scale: S,
    landmarks: st.landmarks.filter((l) => inCrop(Math.floor(l.x), Math.floor(l.z))).map((l) => ({ name: l.name, x: toX(l.x), z: toZ(l.z) })),
  };

  cached = {
    seed: 0,
    size: CROP_N * S,
    parts,
    blocks: [],
    nodes,
    alleys: covered,
    spawns: st.playerSpawns.map((p) => ({ x: toX(p.x), z: toZ(p.z) })),
    rockets,
    center: { x: toX(st.zoneCenter.x), z: toZ(st.zoneCenter.z) },
    maxHeight: maxTop,
    stepHeight: STATION_STEP,
    voxels,
  };
  return cached;
}
