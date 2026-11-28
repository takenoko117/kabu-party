/**
 * ハヤト（空飛ぶ顔の鬼）の見た目。参照元のゲームと同じローポリの頭（hayatoHeadGeometry）を使う。
 * 面ごとに色を塗ったフラットシェーディングの 1 枚の模型で、あごの回転を 1 つのモーフで持つ。
 *  - red: ふつうのハヤト（はだ色）
 *  - blue: 青鬼（青く染める）
 *  - meteor: 隕石ハヤト（橙に染めて、2 本のつのを生やす）
 */
import {
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  MorphTarget,
  MorphTargetManager,
  StandardMaterial,
  TransformNode,
  VertexData,
  type Scene,
} from '@babylonjs/core';
import type { HayatoKind } from '../games/tag/sim';
import { getHayatoHeadGeometry } from './hayatoHeadGeometry';
import { outlineMaterial, setBackOnly } from './outline';

/** 種類ごとの染め色（頂点の色にかける） */
const TINT: Record<HayatoKind, string> = {
  red: '#ffffff',
  blue: '#5d8dff',
  meteor: '#ff9a4a',
};

/** ふちどりの太さ（高さ 1 の頭に対して） */
const OUTLINE_WIDTH = 0.026;

/** 頭の形（Babylon 用に直したもの）。全員で共有する */
interface HeadData {
  positions: Float32Array;
  morphed: Float32Array;
  normals: Float32Array;
  morphedNormals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  /** ふちどり用に、同じ位置の頂点の法線をならしたもの */
  smoothNormals: Float32Array;
  smoothMorphedNormals: Float32Array;
}

let head: HeadData | null = null;

function headData(): HeadData {
  if (head) return head;
  const g = getHayatoHeadGeometry();
  // 元は右手系なので、x を裏返して左右を元どおりに見せる（三角形の向きも Babylon の表向きになる）
  const flip = (src: Float32Array): Float32Array => {
    const out = new Float32Array(src);
    for (let i = 0; i < out.length; i += 3) out[i] = -out[i];
    return out;
  };
  const positions = flip(g.positions);
  const morphed = flip(g.morphed);
  const n = positions.length / 3;
  const indices = new Uint32Array(n);
  for (let i = 0; i < n; i++) indices[i] = i;
  const normals = new Float32Array(n * 3);
  const morphedNormals = new Float32Array(n * 3);
  VertexData.ComputeNormals(positions, indices, normals);
  VertexData.ComputeNormals(morphed, indices, morphedNormals);
  head = {
    positions,
    morphed,
    normals,
    morphedNormals,
    colors: g.colors,
    indices,
    smoothNormals: smoothBySpot(positions, normals),
    smoothMorphedNormals: smoothBySpot(morphed, morphedNormals),
  };
  return head;
}

/** 同じ位置にある頂点どうしで法線を足してならす（ふちどりを面の継ぎ目で割れさせない） */
function smoothBySpot(pos: Float32Array, nrm: Float32Array): Float32Array {
  const sum = new Map<string, [number, number, number]>();
  const key = (i: number): string => `${Math.round(pos[i] * 1e4)},${Math.round(pos[i + 1] * 1e4)},${Math.round(pos[i + 2] * 1e4)}`;
  for (let i = 0; i < pos.length; i += 3) {
    const k = key(i);
    const s = sum.get(k) ?? [0, 0, 0];
    s[0] += nrm[i];
    s[1] += nrm[i + 1];
    s[2] += nrm[i + 2];
    sum.set(k, s);
  }
  const out = new Float32Array(nrm.length);
  for (let i = 0; i < pos.length; i += 3) {
    const s = sum.get(key(i))!;
    const len = Math.hypot(s[0], s[1], s[2]) || 1;
    out[i] = s[0] / len;
    out[i + 1] = s[1] / len;
    out[i + 2] = s[2] / len;
  }
  return out;
}

/** 頭の模型を作る。smooth ならふちどり用（法線をならし、色なし） */
function buildHead(scene: Scene, name: string, smooth: boolean): { mesh: Mesh; jaw: MorphTarget } {
  const d = headData();
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = d.positions;
  vd.indices = d.indices;
  vd.normals = smooth ? d.smoothNormals : d.normals;
  if (!smooth) vd.colors = d.colors;
  vd.applyToMesh(mesh, false);
  const mgr = new MorphTargetManager(scene);
  const jaw = new MorphTarget('jaw', 0, scene);
  jaw.setPositions(d.morphed);
  jaw.setNormals(smooth ? d.smoothMorphedNormals : d.morphedNormals);
  mgr.addTarget(jaw);
  mesh.morphTargetManager = mgr;
  mesh.isPickable = false;
  return { mesh, jaw };
}

const mats = new WeakMap<Scene, Map<string, StandardMaterial>>();
function material(scene: Scene, key: string, make: () => StandardMaterial): StandardMaterial {
  let m = mats.get(scene);
  if (!m) {
    m = new Map();
    mats.set(scene, m);
  }
  let mat = m.get(key);
  if (!mat) {
    mat = make();
    m.set(key, mat);
  }
  return mat;
}

export class HayatoFace {
  readonly root: TransformNode;
  /** 揺れ・傾きをかけるノード（高さ 1 の頭を size 倍する） */
  private readonly head: TransformNode;
  private readonly jaws: MorphTarget[] = [];
  private readonly skinMat: StandardMaterial;
  private readonly meshes: Mesh[] = [];
  private t = Math.random() * 10;
  private jawOpen = 0;

  constructor(scene: Scene, readonly kind: HayatoKind, size: number) {
    this.root = new TransformNode(`hayato-${kind}`, scene);
    this.head = new TransformNode('hayato-head', scene);
    this.head.parent = this.root;
    this.head.scaling.setAll(size);

    // 照準中に赤く光らせるので、材質はハヤトごとに持つ
    this.skinMat = new StandardMaterial(`hayatoSkin-${kind}`, scene);
    this.skinMat.diffuseColor = Color3.FromHexString(TINT[kind]);
    this.skinMat.specularColor = new Color3(0.08, 0.08, 0.08);
    this.skinMat.emissiveColor = new Color3(0.12, 0.1, 0.1);

    const face = buildHead(scene, 'hayatoFace', false);
    face.mesh.material = this.skinMat;
    face.mesh.parent = this.head;
    this.meshes.push(face.mesh);
    this.jaws.push(face.jaw);

    const shell = buildHead(scene, 'hayatoShell', true);
    shell.mesh.material = outlineMaterial(scene, OUTLINE_WIDTH);
    setBackOnly(shell.mesh, false);
    shell.mesh.parent = this.head;
    this.meshes.push(shell.mesh);
    this.jaws.push(shell.jaw);

    if (kind === 'meteor') this.buildHorns(scene);
  }

  /** 隕石ハヤトの 2 本のつの（根元が太く、外へ反りながら先がとがる。先は焦げ茶で光る） */
  private buildHorns(scene: Scene): void {
    const horn = material(scene, 'horn', () => {
      const m = new StandardMaterial('horn', scene);
      m.diffuseColor = Color3.FromHexString('#f2e6c8');
      m.specularColor = new Color3(0.1, 0.1, 0.1);
      return m;
    });
    const tip = material(scene, 'hornTip', () => {
      const m = new StandardMaterial('hornTip', scene);
      m.diffuseColor = Color3.FromHexString('#5a3426');
      m.emissiveColor = new Color3(0.5, 0.12, 0.05);
      return m;
    });
    // [横の位置, 高さ, 太さ, 長さ] を根元から先へ（顔の高さに対する割合）
    const segs: [number, number, number, number][] = [
      [0.25, 0.43, 0.16, 0.16],
      [0.32, 0.57, 0.12, 0.15],
      [0.39, 0.7, 0.09, 0.13],
      [0.44, 0.81, 0.06, 0.1],
    ];
    for (const side of [-1, 1]) {
      segs.forEach(([x, y, w, h], k) => {
        const last = k === segs.length - 1;
        const m = MeshBuilder.CreateBox(last ? 'hornTip' : 'horn', { size: 1 }, scene);
        m.material = last ? tip : horn;
        m.parent = this.head;
        m.position.set(side * x, y, 0);
        m.scaling.set(w, h, w);
        m.rotation.z = -side * (0.25 + k * 0.12);
        m.isPickable = false;
        this.meshes.push(m);
      });
    }
  }

  get allMeshes(): readonly Mesh[] {
    return this.meshes;
  }

  /**
   * mouth: 口の開き 0〜1、aiming: 照準中（顔が赤く光る）、stunned: くらくら、appear: 出てくる途中（0→1）
   */
  update(dt: number, mouth: number, aiming: boolean, stunned: boolean, appear: number): void {
    this.t += dt;
    this.jawOpen += (mouth - this.jawOpen) * Math.min(1, dt * 12);
    for (const j of this.jaws) j.influence = this.jawOpen;
    // ふわふわ浮く・くらくら回る
    const bob = Math.sin(this.t * 2.2) * 0.12;
    this.head.position.y = bob * this.head.scaling.y * 0.5;
    this.head.rotation.z = stunned ? Math.sin(this.t * 9) * 0.35 : Math.sin(this.t * 1.3) * 0.06;
    this.head.rotation.x = aiming ? -0.08 : 0;
    // 照準中は顔が赤く脈打つ
    const glow = aiming ? 0.25 + 0.2 * Math.sin(this.t * 30) : 0;
    this.skinMat.emissiveColor.set(0.12 + glow, 0.1, 0.1);
    // 出てくるときにぽんっと大きくなる
    const s = appear < 1 ? easeOutBack(Math.max(0, appear)) : 1;
    this.root.scaling.setAll(s);
  }

  setTransform(x: number, y: number, z: number, yaw: number): void {
    this.root.position.set(x, y, z);
    this.root.rotation.y = yaw;
  }

  dispose(): void {
    for (const m of this.meshes) m.morphTargetManager?.dispose();
    this.skinMat.dispose();
    this.root.dispose(false, false);
  }
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/** 照準の線（細い円柱）。根もとが原点で +Y へ長さ 1。毎フレーム伸ばして向ける */
export function makeAimLine(scene: Scene): Mesh {
  const m = MeshBuilder.CreateCylinder('aim', { diameter: 1, height: 1, tessellation: 6 }, scene);
  m.bakeTransformIntoVertices(Matrix.Translation(0, 0.5, 0));
  const mat = new StandardMaterial('aimMat', scene);
  mat.diffuseColor = Color3.Black();
  mat.emissiveColor = new Color3(1, 0.15, 0.2);
  mat.disableLighting = true;
  mat.alpha = 0.6;
  m.material = mat;
  m.isPickable = false;
  return m;
}
