/**
 * ハヤト（空飛ぶ顔の鬼）の見た目。図形を組み合わせて作るオリジナルのローポリの顔。
 * 上あご（頭）と下あごが分かれていて、レーザーをためるときに口がぱかっと開く。
 *  - red: ふつうのハヤト（はだ色・とがった黒髪・赤いほっぺ）
 *  - blue: 青鬼（青い肌・黄色い目・でかい）
 *  - meteor: 隕石ハヤト（橙の肌・2 本のつの・でかい）
 */
import {
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  TransformNode,
  type Scene,
} from '@babylonjs/core';
import type { HayatoKind } from '../games/tag/sim';
import { INK } from './Stage3D';

interface Palette {
  skin: string;
  hair: string;
  eye: string;
  pupil: string;
  cheek: string;
}

const PALETTES: Record<HayatoKind, Palette> = {
  red: { skin: '#ffd2a8', hair: '#2b2d42', eye: '#ffffff', pupil: '#1d2546', cheek: '#ff8fa3' },
  blue: { skin: '#4dabf7', hair: '#1c3d8f', eye: '#ffe066', pupil: '#1d2546', cheek: '#74c0fc' },
  meteor: { skin: '#ff922b', hair: '#7a2e0e', eye: '#fff3bf', pupil: '#7a0000', cheek: '#ffa94d' },
};

export class HayatoFace {
  readonly root: TransformNode;
  /** 頭の向き・揺れをかけるノード（大きさ 1 の顔） */
  private readonly head: TransformNode;
  private readonly jaw: TransformNode;
  private readonly pupilMat: StandardMaterial;
  private readonly meshes: Mesh[] = [];
  private t = Math.random() * 10;
  private jawOpen = 0;

  constructor(scene: Scene, readonly kind: HayatoKind, size: number) {
    const pal = PALETTES[kind];
    const mat = (hex: string, emissive = 0): StandardMaterial => {
      const m = new StandardMaterial(`hy-${hex}`, scene);
      m.diffuseColor = Color3.FromHexString(hex);
      m.specularColor = new Color3(0.1, 0.1, 0.1);
      if (emissive) m.emissiveColor = Color3.FromHexString(hex).scale(emissive);
      return m;
    };
    this.root = new TransformNode(`hayato-${kind}`, scene);
    this.head = new TransformNode('hayato-head', scene);
    this.head.parent = this.root;
    this.head.scaling.setAll(size);

    const skin = mat(pal.skin);
    const add = (m: Mesh, parent: TransformNode = this.head, outline = false): Mesh => {
      m.parent = parent;
      m.isPickable = false;
      if (outline) {
        m.renderOutline = true;
        m.outlineColor = INK;
        m.outlineWidth = 0.02;
      }
      this.meshes.push(m);
      return m;
    };

    // 上の頭（球の上 6 割）
    const skull = MeshBuilder.CreateSphere('skull', { diameter: 1, segments: 16, slice: 0.6 }, scene);
    skull.material = skin;
    skull.scaling.set(0.9, 1, 0.95);
    add(skull, this.head, true);

    // 下あご（球の下側。後ろの耳のあたりを軸に開く）
    this.jaw = new TransformNode('jaw', scene);
    this.jaw.parent = this.head;
    this.jaw.position.set(0, -0.08, -0.12);
    const chin = MeshBuilder.CreateSphere('chin', { diameter: 0.92, segments: 16, slice: 0.45 }, scene);
    chin.material = skin;
    chin.rotation.x = Math.PI;
    chin.position.set(0, 0.08, 0.12);
    chin.scaling.set(0.86, 0.9, 0.92);
    add(chin, this.jaw, true);
    // 口の中（開くと見える）
    const mouth = MeshBuilder.CreateDisc('mouth', { radius: 0.34, tessellation: 12 }, scene);
    mouth.material = mat('#7a1020', 0.3);
    mouth.rotation.x = Math.PI / 2;
    mouth.position.set(0, -0.07, 0.04);
    mouth.scaling.set(1, 1.15, 1);
    add(mouth);
    const tongue = MeshBuilder.CreateSphere('tongue', { diameter: 0.3, segments: 6 }, scene);
    tongue.material = mat('#ff6b81');
    tongue.scaling.set(1.2, 0.35, 1);
    tongue.position.set(0, 0.04, 0.22);
    add(tongue, this.jaw);
    // 歯
    const toothMat = mat('#ffffff', 0.2);
    for (let i = -1; i <= 1; i += 2) {
      const tooth = MeshBuilder.CreateCylinder('tooth', { diameterTop: 0, diameterBottom: 0.1, height: 0.12, tessellation: 4 }, scene);
      tooth.material = toothMat;
      tooth.rotation.x = Math.PI;
      tooth.position.set(i * 0.13, -0.07, 0.38);
      add(tooth);
    }

    // 髪（とがった房をいくつも）
    const hair = mat(pal.hair);
    const tufts = kind === 'blue' ? 5 : 7;
    for (let i = 0; i < tufts; i++) {
      const a = -0.9 + (i / (tufts - 1)) * 1.8;
      const spike = MeshBuilder.CreateCylinder('hair', { diameterTop: 0, diameterBottom: 0.3, height: 0.42, tessellation: 5 }, scene);
      spike.material = hair;
      spike.position.set(Math.sin(a) * 0.32, 0.42 + Math.cos(a) * 0.06, -0.05 - Math.abs(a) * 0.05);
      spike.rotation.set(-0.35, 0, -a * 0.7);
      add(spike, this.head, true);
    }
    const cap = MeshBuilder.CreateSphere('cap', { diameter: 0.96, segments: 8, slice: 0.32 }, scene);
    cap.material = hair;
    cap.scaling.set(0.92, 1, 0.97);
    cap.position.y = 0.035;
    cap.rotation.x = -0.25;
    add(cap);

    // 目（白目・瞳）と、怒った眉
    const eyeMat = mat(pal.eye, kind === 'red' ? 0 : 0.4);
    this.pupilMat = mat(pal.pupil);
    for (const s of [-1, 1]) {
      const eye = MeshBuilder.CreateSphere('eye', { diameter: 0.22, segments: 8 }, scene);
      eye.material = eyeMat;
      eye.scaling.set(1, 1.15, 0.5);
      eye.position.set(s * 0.17, 0.12, 0.4);
      add(eye);
      const pupil = MeshBuilder.CreateSphere('pupil', { diameter: 0.1, segments: 6 }, scene);
      pupil.material = this.pupilMat;
      pupil.scaling.set(1, 1.2, 0.5);
      pupil.position.set(s * 0.16, 0.11, 0.46);
      add(pupil);
      const brow = MeshBuilder.CreateBox('brow', { width: 0.24, height: 0.06, depth: 0.06 }, scene);
      brow.material = hair;
      brow.position.set(s * 0.17, 0.27, 0.42);
      brow.rotation.z = s * -0.38;
      add(brow);
      const cheek = MeshBuilder.CreateDisc('cheek', { radius: 0.06, tessellation: 10 }, scene);
      cheek.material = mat(pal.cheek, 0.2);
      cheek.position.set(s * 0.28, -0.02, 0.38);
      cheek.rotation.y = Math.PI + s * 0.5;
      add(cheek);
      // 耳
      const ear = MeshBuilder.CreateSphere('ear', { diameter: 0.18, segments: 6 }, scene);
      ear.material = skin;
      ear.scaling.set(0.5, 1, 0.8);
      ear.position.set(s * 0.45, 0.02, -0.02);
      add(ear, this.head, true);
    }
    const nose = MeshBuilder.CreateCylinder('nose', { diameterTop: 0.02, diameterBottom: 0.12, height: 0.14, tessellation: 4 }, scene);
    nose.material = skin;
    nose.rotation.x = Math.PI / 2 + 0.3;
    nose.position.set(0, 0.0, 0.47);
    add(nose);

    // 隕石ハヤトの 2 本のつの
    if (kind === 'meteor') {
      const horn = mat('#fff4e6');
      const tip = mat('#ff6b6b', 0.4);
      for (const s of [-1, 1]) {
        const h = MeshBuilder.CreateCylinder('horn', { diameterTop: 0.02, diameterBottom: 0.16, height: 0.45, tessellation: 6 }, scene);
        h.material = horn;
        h.position.set(s * 0.3, 0.55, 0);
        h.rotation.z = -s * 0.5;
        add(h, this.head, true);
        const t2 = MeshBuilder.CreateSphere('hornTip', { diameter: 0.06, segments: 4 }, scene);
        t2.material = tip;
        t2.position.set(s * 0.4, 0.75, 0);
        add(t2);
      }
    }
  }

  get allMeshes(): readonly Mesh[] {
    return this.meshes;
  }

  /**
   * mouth: 口の開き 0〜1、aiming: 照準中（目が赤く光る）、stunned: くらくら
   */
  update(dt: number, mouth: number, aiming: boolean, stunned: boolean, appear: number): void {
    this.t += dt;
    this.jawOpen += (mouth - this.jawOpen) * Math.min(1, dt * 14);
    this.jaw.rotation.x = this.jawOpen * 0.6;
    // ふわふわ浮く・くらくら回る
    const bob = Math.sin(this.t * 2.2) * 0.12;
    this.head.position.y = bob * this.head.scaling.y * 0.5;
    this.head.rotation.z = stunned ? Math.sin(this.t * 9) * 0.35 : Math.sin(this.t * 1.3) * 0.06;
    this.head.rotation.x = aiming ? -0.08 : 0;
    // 照準中は瞳が赤く光る
    if (aiming) this.pupilMat.emissiveColor.set(1, 0.1, 0.15);
    else this.pupilMat.emissiveColor.set(0, 0, 0);
    // 出てくるときにぽんっと大きくなる
    const s = appear < 1 ? easeOutBack(Math.max(0, appear)) : 1;
    this.root.scaling.setAll(s);
  }

  setTransform(x: number, y: number, z: number, yaw: number): void {
    this.root.position.set(x, y, z);
    this.root.rotation.y = yaw;
  }

  dispose(): void {
    this.root.dispose(false, true);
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
