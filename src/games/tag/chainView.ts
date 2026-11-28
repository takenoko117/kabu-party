/**
 * 足かせと鎖の見た目。つながった人の足もとに輪っかの足かせ、そのあいだに鎖の輪を並べる。
 * ゆるんでいるときは垂れ下がり（地面より下へは垂れない）、ピンと張ると赤みがかる。
 * 輪は「細い箱」を薄いインスタンス（thin instance）でまとめて描く。
 */
import { Color3, Matrix, Mesh, MeshBuilder, Quaternion, StandardMaterial, Vector3, type Scene } from '@babylonjs/core';
import type { Stage3D } from '../../engine/Stage3D';
import * as C from './config';
import type { TagSim } from './sim';

/** 鎖の輪 1 つの長さ（m） */
const LINK = 0.34;
/** 1 本の鎖あたりの輪の数の上限 */
const LINKS_PER_CHAIN = 60;
/** 足かせの高さ（足もとから） */
const SHACKLE_Y = 0.14;
/** 足かせの輪の半径 */
const SHACKLE_R = 0.3;
const MAX_PLAYERS = 6;
const UP = new Vector3(0, 1, 0);

class Batch {
  readonly mesh: Mesh;
  private readonly buf: Float32Array;
  count = 0;

  constructor(
    readonly name: string,
    template: Mesh,
    readonly max: number,
  ) {
    this.mesh = template;
    this.buf = new Float32Array(max * 16);
    this.mesh.thinInstanceSetBuffer('matrix', this.buf, 16, false);
    this.mesh.thinInstanceCount = 0;
    this.mesh.alwaysSelectAsActiveMesh = true;
  }

  push(m: Matrix): void {
    if (this.count >= this.max) return;
    m.copyToArray(this.buf, this.count * 16);
    this.count++;
  }

  flush(): void {
    this.mesh.thinInstanceCount = this.count;
    this.mesh.thinInstanceBufferUpdated('matrix');
    this.mesh.setEnabled(this.count > 0);
    this.count = 0;
  }
}

function metal(scene: Scene, name: string, hex: string): StandardMaterial {
  const m = new StandardMaterial(name, scene);
  m.diffuseColor = Color3.FromHexString(hex);
  m.specularColor = new Color3(0.45, 0.45, 0.5);
  m.specularPower = 24;
  return m;
}

export class ChainView {
  private readonly loose: Batch;
  private readonly taut: Batch;
  private readonly cuffs: Batch;
  private readonly m = new Matrix();
  private readonly q = new Quaternion();
  private readonly s = new Vector3();
  private readonly t = new Vector3();
  private readonly dir = new Vector3();

  constructor(
    stage: Stage3D,
    private readonly sim: TagSim,
  ) {
    const scene = stage.scene;
    const linkMax = (MAX_PLAYERS - 1) * LINKS_PER_CHAIN;
    const box = (name: string): Mesh => MeshBuilder.CreateBox(name, { size: 1 }, scene);
    this.loose = new Batch('chainLoose', box('chainLoose'), linkMax);
    this.loose.mesh.material = metal(scene, 'chainLooseMat', '#6b717c');
    this.taut = new Batch('chainTaut', box('chainTaut'), linkMax);
    this.taut.mesh.material = metal(scene, 'chainTautMat', '#b0564a');
    const torus = MeshBuilder.CreateTorus('shackle', { diameter: SHACKLE_R * 2, thickness: 0.09, tessellation: 18 }, scene);
    this.cuffs = new Batch('shackle', torus, MAX_PLAYERS);
    this.cuffs.mesh.material = metal(scene, 'shackleMat', '#41464f');
    for (const b of [this.loose, this.taut, this.cuffs]) {
      b.mesh.isPickable = false;
      stage.castShadow(b.mesh, false);
      b.mesh.setEnabled(false);
    }
  }

  update(): void {
    const sim = this.sim;
    const links = sim.chainLinks();
    if (links.length) {
      const hf = sim.physics.heights;
      const done = new Set<number>();
      for (const [a, b] of links) {
        for (const p of [a, b]) {
          if (done.has(p.id)) continue;
          done.add(p.id);
          this.t.set(p.pos.x, p.pos.y + SHACKLE_Y, p.pos.z);
          Matrix.ComposeToRef(this.s.set(1, 1, 1), this.q.copyFromFloats(0, 0, 0, 1), this.t, this.m);
          this.cuffs.push(this.m);
        }
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const hd = Math.hypot(dx, dz) || 1e-6;
        const ux = dx / hd;
        const uz = dz / hd;
        // 足かせの輪のふちから出す
        const x0 = a.pos.x + ux * SHACKLE_R;
        const z0 = a.pos.z + uz * SHACKLE_R;
        const y0 = a.pos.y + SHACKLE_Y;
        const x1 = b.pos.x - ux * SHACKLE_R;
        const z1 = b.pos.z - uz * SHACKLE_R;
        const y1 = b.pos.y + SHACKLE_Y;
        const span = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
        const tight = hd >= C.CHAIN_LENGTH - 0.3;
        // ゆるみの分だけ垂れる（張っていれば 0）
        const slack = Math.max(0, C.CHAIN_LENGTH - hd);
        const sag = Math.min(1.6, Math.sqrt(slack * C.CHAIN_LENGTH) * 0.18);
        const count = Math.max(2, Math.min(LINKS_PER_CHAIN, Math.ceil(span / LINK)));
        const batch = tight ? this.taut : this.loose;
        let px = x0;
        let py = y0;
        let pz = z0;
        for (let k = 1; k <= count; k++) {
          const f = k / count;
          const x = x0 + (x1 - x0) * f;
          const z = z0 + (z1 - z0) * f;
          let y = y0 + (y1 - y0) * f - 4 * sag * f * (1 - f);
          // 地面にめりこまない
          const floor = hf.heightAt(x, z, 0.05) + 0.04;
          if (y < floor) y = floor;
          this.dir.set(x - px, y - py, z - pz);
          const seg = this.dir.length();
          if (seg > 1e-4) {
            alignY(this.dir.scaleInPlace(1 / seg), this.q);
            // 輪を交互に縦・横に向けて、鎖らしく見せる（細い向きを入れかえる）
            if (k % 2 === 0) this.s.set(0.09, seg * 1.2, 0.035);
            else this.s.set(0.035, seg * 1.2, 0.09);
            this.t.set((px + x) / 2, (py + y) / 2, (pz + z) / 2);
            Matrix.ComposeToRef(this.s, this.q, this.t, this.m);
            batch.push(this.m);
          }
          px = x;
          py = y;
          pz = z;
        }
      }
    }
    this.loose.flush();
    this.taut.flush();
    this.cuffs.flush();
  }

  dispose(): void {
    for (const b of [this.loose, this.taut, this.cuffs]) {
      b.mesh.material?.dispose();
      b.mesh.dispose();
    }
  }
}

/** +Y を dir（長さ 1）に向ける回転 */
function alignY(d: Vector3, out: Quaternion): Quaternion {
  const ax = d.z;
  const az = -d.x;
  const l = Math.hypot(ax, az);
  if (l < 1e-5) return d.y > 0 ? out.copyFromFloats(0, 0, 0, 1) : Quaternion.RotationAxisToRef(new Vector3(1, 0, 0), Math.PI, out);
  const angle = Math.acos(Math.max(-1, Math.min(1, Vector3.Dot(UP, d))));
  return Quaternion.RotationAxisToRef(new Vector3(ax / l, 0, az / l), angle, out);
}
