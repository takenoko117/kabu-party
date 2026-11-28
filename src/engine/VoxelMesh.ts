/**
 * ブロックの舞台（岐阜駅）を描く。見えている面だけを、同じ色で続く面をまとめて大きな四角にする（グリーディ・メッシュ）。
 * 32 × 32 列ごとに 1 つのメッシュに分けて、画面の外は描かないようにする。
 */
import { Color3, Mesh, StandardMaterial, VertexData, type Scene } from '@babylonjs/core';
import type { VoxelStage } from '../games/tag/town';
import { BLOCK_COLORS, B, isSolid } from '../games/tag/station/voxels';

const CHUNK = 32;

/** 面の向き（軸 0=x 1=y 2=z と、+1 / -1） */
const DIRS: readonly [number, 1 | -1][] = [
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [2, 1],
  [2, -1],
];

/** 向きごとの明るさ（光の計算に足して、ブロックの角を見やすくする） */
const SHADE: Record<string, number> = { '0,1': 0.86, '0,-1': 0.8, '1,1': 1, '1,-1': 0.6, '2,1': 0.92, '2,-1': 0.84 };

export function buildVoxelStage(scene: Scene, v: VoxelStage): Mesh[] {
  const mat = new StandardMaterial('voxelMat', scene);
  mat.specularColor = new Color3(0.04, 0.04, 0.04);
  mat.diffuseColor = Color3.White();
  // 影の側が真っ黒にならないよう少し自分で光らせる
  mat.emissiveColor = new Color3(0.08, 0.08, 0.1);

  const out: Mesh[] = [];
  const y0 = v.ground - 1;
  const y1 = v.grid.sizeY;
  for (let cz = 0; cz < v.n; cz += CHUNK) {
    for (let cx = 0; cx < v.n; cx += CHUNK) {
      const m = buildChunk(scene, v, cx, cz, Math.min(CHUNK, v.n - cx), Math.min(CHUNK, v.n - cz), y0, y1);
      if (!m) continue;
      m.material = mat;
      out.push(m);
    }
  }
  return out;
}

function buildChunk(scene: Scene, v: VoxelStage, cx: number, cz: number, sx: number, sz: number, y0: number, y1: number): Mesh | null {
  const S = v.scale;
  const g = v.grid;
  const size = [sx, y1 - y0, sz];
  /** チャンクの中の座標 → ブロックの番号（切り出しの外は空気） */
  const id = (x: number, y: number, z: number): number => {
    const lx = cx + x;
    const lz = cz + z;
    if (lx < 0 || lz < 0 || lx >= v.n || lz >= v.n) return B.AIR;
    if (y < 0) return B.STONE;
    return g.get(lx + v.x0, y + y0, lz + v.z0);
  };
  const pos: number[] = [];
  const col: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];

  for (const [d, s] of DIRS) {
    const u = (d + 1) % 3;
    const w = (d + 2) % 3;
    const shade = SHADE[`${d},${s}`];
    const mask = new Int32Array(size[u] * size[w]);
    const p = [0, 0, 0];
    for (p[d] = 0; p[d] < size[d]; p[d]++) {
      // この層で、外を向いて見えている面の色
      let any = false;
      for (p[w] = 0; p[w] < size[w]; p[w]++) {
        for (p[u] = 0; p[u] < size[u]; p[u]++) {
          const a = id(p[0], p[1], p[2]);
          let face = 0;
          if (isSolid(a)) {
            const q = [p[0], p[1], p[2]];
            q[d] += s;
            // 地面の層は上の面だけ（横と下は地中なので描かない）
            const groundLayer = p[1] === 0;
            if (!isSolid(id(q[0], q[1], q[2])) && (!groundLayer || (d === 1 && s === 1))) face = a;
          }
          mask[p[u] + p[w] * size[u]] = face;
          if (face) any = true;
        }
      }
      if (!any) continue;
      // 同じ色の面を四角にまとめる
      for (let j = 0; j < size[w]; j++) {
        for (let i = 0; i < size[u]; ) {
          const c = mask[i + j * size[u]];
          if (!c) {
            i++;
            continue;
          }
          let wu = 1;
          while (i + wu < size[u] && mask[i + wu + j * size[u]] === c) wu++;
          let ww = 1;
          grow: while (j + ww < size[w]) {
            for (let k = 0; k < wu; k++) if (mask[i + k + (j + ww) * size[u]] !== c) break grow;
            ww++;
          }
          for (let jj = 0; jj < ww; jj++) for (let k = 0; k < wu; k++) mask[i + k + (j + jj) * size[u]] = 0;
          emitQuad(d, s, p[d], i, j, wu, ww, c, shade);
          i += wu;
        }
      }
    }
  }

  function emitQuad(d: number, s: 1 | -1, layer: number, i: number, j: number, wu: number, ww: number, c: number, shade: number): void {
    const u = (d + 1) % 3;
    const w = (d + 2) % 3;
    const plane = layer + (s > 0 ? 1 : 0);
    const corner = (du: number, dw: number): [number, number, number] => {
      const q = [0, 0, 0];
      q[d] = plane;
      q[u] = i + du;
      q[w] = j + dw;
      // ブロックの座標 → 世界の座標（地面の上の面が y = 0）
      return [(cx + q[0]) * S, (q[1] + y0 - v.ground) * S, (cz + q[2]) * S];
    };
    const a = corner(0, 0);
    const b = corner(wu, 0);
    const cc = corner(wu, ww);
    const e = corner(0, ww);
    const base = pos.length / 3;
    pos.push(...a, ...b, ...cc, ...e);
    const n = [0, 0, 0];
    n[d] = s;
    const hex = BLOCK_COLORS[c] ?? 0xff00ff;
    // ガラスは空を映したように少し明るく
    const k = shade * (c === B.GLASS ? 1.08 : 1);
    const r = Math.min(1, (((hex >> 16) & 255) / 255) * k);
    const gg = Math.min(1, (((hex >> 8) & 255) / 255) * k);
    const bb = Math.min(1, ((hex & 255) / 255) * k);
    for (let t = 0; t < 4; t++) {
      nrm.push(n[0], n[1], n[2]);
      col.push(r, gg, bb, 1);
    }
    // Babylon（左手系）の表は時計回り。u × w が +d なので、向きで並びを変える
    if (s > 0) idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  if (idx.length === 0) return null;
  const mesh = new Mesh(`voxels-${cx}-${cz}`, scene);
  const vd = new VertexData();
  vd.positions = pos;
  vd.indices = idx;
  vd.normals = nrm;
  vd.colors = col;
  vd.applyToMesh(mesh, false);
  mesh.isPickable = false;
  mesh.freezeWorldMatrix();
  return mesh;
}
