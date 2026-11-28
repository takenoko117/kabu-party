/**
 * 鬼ごっこの見た目。sim の様子を毎フレーム 3D に写す（sim には書き込まない）。
 * 町（地面の絵・建物・窓・木・噴水・浮島の岩）、かぶくん、ハヤト、レーザー・ロケット・隕石、
 * ミサイルの壁、ロケットとハートの落とし物、焦げ跡を受け持つ。
 */
import {
  Color3,
  DynamicTexture,
  Matrix,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  Quaternion,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  Color4,
  type AbstractMesh,
} from '@babylonjs/core';
import { Fx } from '../../engine/Fx';
import { HayatoFace, makeAimLine } from '../../engine/Hayato';
import { buildVoxelStage } from '../../engine/VoxelMesh';
import { KabukunActor, type KabukunLibrary } from '../../engine/Kabukun';
import { coloredBox, flat, paint, type Stage3D, INK } from '../../engine/Stage3D';
import { heart as heartTex, marker as markerTex, scorch as scorchTex, softDot, zoneWall } from '../../engine/textures';
import { ChainView } from './chainView';
import * as C from './config';
import type { Hayato, TagSim } from './sim';
import { BLOCK_SIZE, streetCenter, type Part, type TownLayout } from './town';

const UP = new Vector3(0, 1, 0);

/** +Y を dir に向ける回転 */
function alignY(dir: Vector3, out: Quaternion): Quaternion {
  const d = dir.normalizeToNew();
  const axis = Vector3.Cross(UP, d);
  const l = axis.length();
  if (l < 1e-5) return d.y > 0 ? out.copyFromFloats(0, 0, 0, 1) : Quaternion.RotationAxisToRef(new Vector3(1, 0, 0), Math.PI, out);
  return Quaternion.RotationAxisToRef(axis.scaleInPlace(1 / l), Math.acos(Math.max(-1, Math.min(1, Vector3.Dot(UP, d)))), out);
}

interface HayatoView {
  face: HayatoFace;
  aim: Mesh | null;
  shadow: Mesh;
}

interface Scorch {
  mesh: Mesh;
  t: number;
}

export class TagView {
  readonly fx: Fx;
  readonly actors: KabukunActor[] = [];
  private readonly hayatos = new Map<number, HayatoView>();
  private readonly bolts = new Map<number, Mesh>();
  private readonly rockets = new Map<number, { mesh: Mesh; trail: ParticleSystem }>();
  private readonly meteors = new Map<number, { mesh: Mesh; trail: ParticleSystem }>();
  private readonly pickupMeshes: TransformNode[] = [];
  private readonly heartMeshes = new Map<number, Mesh>();
  private readonly markers = new Map<number, Mesh>();
  private readonly scorches: Scorch[] = [];
  private readonly zoneWalls: Mesh[] = [];
  private readonly zoneFloors: Mesh[] = [];
  private readonly missiles: { mesh: Mesh; y: number; x: number; z: number; ground: number; active: boolean }[] = [];
  private missileT = 0;
  private readonly root: TransformNode;
  /** 足かせと鎖（つないでいないときは何も描かない） */
  private readonly chains: ChainView | null;
  private readonly boltTemplate: Mesh;
  private readonly rocketTemplate: Mesh;
  private readonly meteorTemplate: Mesh;
  private readonly heartMat: StandardMaterial;
  private readonly blobMat: StandardMaterial;
  private readonly water: Mesh | null;
  private t = 0;
  private readonly tmpQ = new Quaternion();

  constructor(
    private readonly stage: Stage3D,
    private readonly sim: TagSim,
    lib: KabukunLibrary,
  ) {
    const scene = stage.scene;
    this.root = new TransformNode('tag', scene);
    this.fx = new Fx(scene);
    if (sim.town.voxels) {
      // 岐阜駅: ブロックから作る
      this.buildStation(sim.town);
      this.water = null;
    } else {
      this.buildIsland(sim.town);
      this.buildTown(sim.town);
      this.water = this.buildFountain(sim.town);
    }

    for (const p of sim.players) {
      const a = lib.create(p.setup.color);
      for (const m of a.allMeshes) stage.castShadow(m, false);
      this.actors.push(a);
    }
    this.chains = sim.chained ? new ChainView(stage, sim) : null;

    // 使い回す形
    this.boltTemplate = MeshBuilder.CreateCapsule('bolt', { radius: 0.2, height: 1.8, tessellation: 8 }, scene);
    const boltMat = new StandardMaterial('boltMat', scene);
    boltMat.emissiveColor = new Color3(1, 0.25, 0.45);
    boltMat.diffuseColor = Color3.Black();
    boltMat.disableLighting = true;
    this.boltTemplate.material = boltMat;
    this.boltTemplate.setEnabled(false);

    this.rocketTemplate = this.makeRocketMesh();
    this.rocketTemplate.setEnabled(false);

    this.meteorTemplate = flat(MeshBuilder.CreateIcoSphere('meteor', { radius: 1.6, subdivisions: 1 }, scene));
    const mm = new StandardMaterial('meteorMat', scene);
    mm.diffuseColor = Color3.FromHexString('#8d5a3b');
    mm.emissiveColor = new Color3(0.6, 0.18, 0.02);
    this.meteorTemplate.material = mm;
    this.meteorTemplate.setEnabled(false);

    this.heartMat = new StandardMaterial('heartMat', scene);
    this.heartMat.diffuseTexture = heartTex(scene);
    this.heartMat.useAlphaFromDiffuseTexture = true;
    this.heartMat.disableLighting = true;
    this.heartMat.emissiveColor = Color3.White();
    this.heartMat.backFaceCulling = false;

    this.blobMat = new StandardMaterial('hblob', scene);
    this.blobMat.diffuseTexture = softDot(scene);
    this.blobMat.useAlphaFromDiffuseTexture = true;
    this.blobMat.disableLighting = true;
    this.blobMat.emissiveColor = new Color3(0.12, 0.14, 0.3);
    this.blobMat.alpha = 0.45;
    this.blobMat.zOffset = -2;

    // 落ちているロケット
    for (const k of sim.pickups) {
      const node = new TransformNode('pickup', scene);
      const r = this.rocketTemplate.clone('pickupRocket', node)!;
      r.setEnabled(true);
      r.scaling.setAll(0.75);
      r.rotation.z = 0.5;
      r.position.y = 0.9;
      const ring = MeshBuilder.CreateDisc('ring', { radius: 0.75, tessellation: 24 }, scene);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.04;
      ring.parent = node;
      ring.material = stage.mat('#ffd43b', { unlit: true, alpha: 0.55 });
      node.position.set(k.pos.x, k.pos.y, k.pos.z);
      this.pickupMeshes.push(node);
    }

    this.buildZone(sim.town);
  }

  // ------------------------------------------------------------------
  // 町を作る
  // ------------------------------------------------------------------

  /** 岐阜駅の舞台（ブロックの面）と、まわりの地面 */
  private buildStation(town: TownLayout): void {
    const scene = this.stage.scene;
    for (const m of buildVoxelStage(scene, town.voxels!)) {
      m.parent = this.root;
      m.receiveShadows = true;
      this.stage.castShadow(m, false);
    }
    // 切り出した外にも地面を広げて、町の続きに見せる
    const s = town.size;
    const far = MeshBuilder.CreateGround('stationFar', { width: s * 5, height: s * 5 }, scene);
    far.position.set(s / 2, -0.04, s / 2);
    far.material = this.stage.mat('#b9b6ae');
    far.receiveShadows = true;
    far.isPickable = false;
    far.parent = this.root;
  }

  /** 浮島の土台（芝のふち・土・逆さの岩山）と、地面の絵 */
  private buildIsland(town: TownLayout): void {
    const scene = this.stage.scene;
    const s = town.size;
    const c = s / 2;
    const ground = MeshBuilder.CreateGround('ground', { width: s, height: s, subdivisions: 1 }, scene);
    ground.position.set(c, 0, c);
    const gm = new StandardMaterial('groundMat', scene);
    gm.diffuseTexture = this.paintGround(town);
    gm.specularColor = new Color3(0.03, 0.03, 0.03);
    ground.material = gm;
    ground.receiveShadows = true;
    ground.parent = this.root;

    const diag = s * Math.SQRT2;
    const layers: { top: number; bottom: number; h: number; y: number; color: string }[] = [
      { top: diag + 0.6, bottom: diag + 0.6, h: 1.2, y: -0.65, color: '#69db7c' },
      { top: diag + 0.6, bottom: diag - 8, h: 6, y: -4.2, color: '#d9a066' },
      { top: diag - 8, bottom: 26, h: 46, y: -30.2, color: '#a1887f' },
    ];
    for (const L of layers) {
      const m = MeshBuilder.CreateCylinder('island', { diameterTop: L.top, diameterBottom: L.bottom, height: L.h, tessellation: 4 }, scene);
      m.rotation.y = Math.PI / 4;
      m.position.set(c, L.y, c);
      m.bakeCurrentTransformIntoVertices();
      paint(m, L.color);
      flat(m);
      m.material = this.vertexMat();
      m.parent = this.root;
    }
    // ぶら下がる小岩
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.3;
      const rock = flat(MeshBuilder.CreateIcoSphere('rock', { radius: 3 + (i % 3) * 1.5, subdivisions: 1 }, scene));
      rock.position.set(c + Math.cos(a) * 40, -14 - (i % 4) * 6, c + Math.sin(a) * 40);
      rock.scaling.y = 1.6;
      paint(rock, i % 2 ? '#8d6e63' : '#a1887f');
      rock.material = this.vertexMat();
      rock.parent = this.root;
    }
    // 島のふちの白い柵（見た目だけ）
    const post = MeshBuilder.CreateBox('fence', { width: 0.18, height: 0.9, depth: 0.18 }, scene);
    post.material = this.stage.mat('#ffffff');
    post.parent = this.root;
    const mats: number[] = [];
    const push = (x: number, z: number): void => {
      Matrix.Translation(x, 0.45, z).copyToArray(mats, mats.length);
    };
    for (let v = 0.5; v < s; v += 1.6) {
      push(v, 0.3);
      push(v, s - 0.3);
      push(0.3, v);
      push(s - 0.3, v);
    }
    post.thinInstanceSetBuffer('matrix', new Float32Array(mats), 16);
    for (const [x, z, w, d] of [[c, 0.3, s, 0.1], [c, s - 0.3, s, 0.1], [0.3, c, 0.1, s], [s - 0.3, c, 0.1, s]] as const) {
      const rail = MeshBuilder.CreateBox('rail', { width: w, height: 0.12, depth: d }, scene);
      rail.position.set(x, 0.7, z);
      rail.material = this.stage.mat('#ffffff');
      rail.parent = this.root;
    }
  }

  private vertexMatCache: StandardMaterial | null = null;
  private vertexMat(): StandardMaterial {
    if (this.vertexMatCache) return this.vertexMatCache;
    const m = new StandardMaterial('vcol', this.stage.scene);
    m.diffuseColor = Color3.White();
    m.specularColor = new Color3(0.05, 0.05, 0.05);
    this.vertexMatCache = m;
    return m;
  }

  /** 地面の絵（道路・横断歩道・歩道・公園の芝・アーケードのタイル・あそび場の砂） */
  private paintGround(town: TownLayout): DynamicTexture {
    const size = 2048;
    const k = size / town.size;
    const tex = new DynamicTexture('groundTex', { width: size, height: size }, this.stage.scene, true);
    const g = tex.getContext() as unknown as CanvasRenderingContext2D;
    // 座標の変換: キャンバスの上が +z の端
    const X = (x: number): number => x * k;
    const Z = (z: number): number => (town.size - z) * k;
    const rect = (x0: number, z0: number, w: number, d: number, color: string): void => {
      g.fillStyle = color;
      g.fillRect(X(x0), Z(z0 + d), w * k, d * k);
    };
    // 道路
    rect(0, 0, town.size, town.size, '#d4d6e6');
    // 道路の中央の点線
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 0.25 * k;
    g.setLineDash([1.6 * k, 1.6 * k]);
    for (let i = 0; i <= C.BLOCKS_PER_SIDE; i++) {
      const v = streetCenter(i);
      g.beginPath();
      g.moveTo(X(v), Z(0));
      g.lineTo(X(v), Z(town.size));
      g.stroke();
      g.beginPath();
      g.moveTo(X(0), Z(v));
      g.lineTo(X(town.size), Z(v));
      g.stroke();
    }
    g.setLineDash([]);
    for (const b of town.blocks) {
      // 歩道（ふち）
      rect(b.x0 - 0.8, b.z0 - 0.8, b.size + 1.6, b.size + 1.6, '#f3e9d8');
      // 横断歩道（街区の角の外側）
      g.fillStyle = 'rgba(255,255,255,0.95)';
      for (let s = 0; s < 6; s++) {
        const off = 1.5 + s * 0.9;
        rect(b.x0 + off, b.z0 - C.STREET_WIDTH + 1, 0.45, C.STREET_WIDTH - 2, 'rgba(255,255,255,0.85)');
        rect(b.x0 - C.STREET_WIDTH + 1, b.z0 + off, C.STREET_WIDTH - 2, 0.45, 'rgba(255,255,255,0.85)');
      }
      const cx = b.x0 + b.size / 2;
      const cz = b.z0 + b.size / 2;
      switch (b.type) {
        case 'buildings':
          rect(b.x0, b.z0, b.size, b.size, '#ece4d6');
          break;
        case 'park':
          rect(b.x0, b.z0, b.size, b.size, '#8ce99a');
          // 芝の模様
          g.fillStyle = 'rgba(64,192,87,0.35)';
          for (let i = 0; i < 40; i++) {
            const x = b.x0 + ((i * 7.31) % b.size);
            const z = b.z0 + ((i * 3.77 + 2) % b.size);
            g.beginPath();
            g.arc(X(x), Z(z), 0.5 * k, 0, Math.PI * 2);
            g.fill();
          }
          rect(cx - 1.4, b.z0, 2.8, b.size, '#f4e1b5');
          rect(b.x0, cz - 1.4, b.size, 2.8, '#f4e1b5');
          break;
        case 'arcade': {
          const t = 2;
          for (let i = 0; i < b.size / t; i++) {
            for (let j = 0; j < b.size / t; j++) {
              rect(b.x0 + i * t, b.z0 + j * t, t, t, (i + j) % 2 ? '#ffe8cc' : '#ffd8a8');
            }
          }
          break;
        }
        case 'playground':
          rect(b.x0, b.z0, b.size, b.size, '#ffe8a3');
          g.fillStyle = '#a5d8ff';
          g.beginPath();
          g.arc(X(cx), Z(cz), 4 * k, 0, Math.PI * 2);
          g.fill();
          g.strokeStyle = '#ffffff';
          g.lineWidth = 0.3 * k;
          g.stroke();
          break;
      }
    }
    // 噴水の広場（丸い石だたみ）
    const ctr = town.center;
    g.fillStyle = '#f8f0e3';
    g.beginPath();
    g.arc(X(ctr.x), Z(ctr.z), 6.5 * k, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#e6d5bd';
    g.lineWidth = 0.35 * k;
    for (const r of [3.5, 5, 6.3]) {
      g.beginPath();
      g.arc(X(ctr.x), Z(ctr.z), r * k, 0, Math.PI * 2);
      g.stroke();
    }
    tex.update(true);
    tex.anisotropicFilteringLevel = 8;
    void BLOCK_SIZE;
    return tex;
  }

  /** 建物・塀・木などを、種類ごとにまとめた少ないメッシュで作る */
  private buildTown(town: TownLayout): void {
    const scene = this.stage.scene;
    const solids: Mesh[] = [];
    const trees: Mesh[] = [];
    for (const p of town.parts) {
      if (p.kind === 'canopy') {
        const crown = MeshBuilder.CreateIcoSphere('crown', { radius: p.w * 0.55, subdivisions: 1 }, scene);
        crown.scaling.y = p.h / p.w * 1.1;
        crown.position.set(p.x, p.y + p.h * 0.5, p.z);
        crown.bakeCurrentTransformIntoVertices();
        paint(crown, p.color);
        trees.push(crown);
        continue;
      }
      let m: Mesh;
      if (p.shape === 'cyl') {
        m = MeshBuilder.CreateCylinder('c', { diameter: p.w, height: p.h, tessellation: 12 }, scene);
        paint(m, p.color);
      } else {
        m = coloredBox(scene, p.w, p.h, p.d, p.color);
      }
      m.position.set(p.x, p.y + p.h / 2, p.z);
      m.bakeCurrentTransformIntoVertices();
      if (p.kind === 'trunk') trees.push(m);
      else solids.push(m);
    }
    const town3d = Mesh.MergeMeshes(solids, true, true)!;
    flat(town3d);
    town3d.material = this.vertexMat();
    town3d.receiveShadows = true;
    town3d.parent = this.root;
    this.stage.castShadow(town3d, false);
    if (trees.length) {
      const t3d = Mesh.MergeMeshes(trees, true, true)!;
      flat(t3d);
      t3d.material = this.vertexMat();
      t3d.receiveShadows = true;
      t3d.parent = this.root;
      this.stage.castShadow(t3d, false);
    }
    this.buildWindows(town.parts.filter((p) => p.windows));
    this.buildAwningStripes(town.parts.filter((p) => p.kind === 'awning'));
  }

  /** 窓（1 つの形を何千個も並べる） */
  private buildWindows(parts: Part[]): void {
    const scene = this.stage.scene;
    const win = MeshBuilder.CreateBox('window', { width: 0.95, height: 1.15, depth: 0.08 }, scene);
    const wm = new StandardMaterial('winMat', scene);
    wm.diffuseColor = Color3.FromHexString('#a5d8ff');
    wm.emissiveColor = Color3.FromHexString('#4dabf7').scale(0.25);
    wm.specularColor = new Color3(0.6, 0.6, 0.6);
    wm.specularPower = 64;
    win.material = wm;
    win.parent = this.root;
    const frame = MeshBuilder.CreateBox('frame', { width: 1.2, height: 1.4, depth: 0.05 }, scene);
    frame.material = this.stage.mat('#ffffff');
    frame.parent = this.root;
    const mw: number[] = [];
    const mf: number[] = [];
    const add = (x: number, y: number, z: number, rotY: number): void => {
      const q = Quaternion.FromEulerAngles(0, rotY, 0);
      Matrix.Compose(Vector3.One(), q, new Vector3(x, y, z)).copyToArray(mw, mw.length);
      const back = new Vector3(Math.sin(rotY), 0, Math.cos(rotY)).scale(-0.02);
      Matrix.Compose(Vector3.One(), q, new Vector3(x + back.x, y, z + back.z)).copyToArray(mf, mf.length);
    };
    for (const p of parts) {
      const floors = Math.floor((p.h - 1.2) / 2.8);
      const base = p.y + (p.kind === 'tier' ? 1.2 : 1.9);
      for (let f = 0; f < floors; f++) {
        const y = base + f * 2.8;
        if (y + 0.8 > p.y + p.h) break;
        // 南北の面
        const nx = Math.floor((p.w - 0.8) / 2.3);
        for (let i = 0; i < nx; i++) {
          const x = p.x - ((nx - 1) * 2.3) / 2 + i * 2.3;
          add(x, y, p.z + p.d / 2 + 0.04, 0);
          add(x, y, p.z - p.d / 2 - 0.04, Math.PI);
        }
        // 東西の面
        const nz = Math.floor((p.d - 0.8) / 2.3);
        for (let i = 0; i < nz; i++) {
          const z = p.z - ((nz - 1) * 2.3) / 2 + i * 2.3;
          add(p.x + p.w / 2 + 0.04, y, z, Math.PI / 2);
          add(p.x - p.w / 2 - 0.04, y, z, -Math.PI / 2);
        }
      }
    }
    win.thinInstanceSetBuffer('matrix', new Float32Array(mw), 16);
    frame.thinInstanceSetBuffer('matrix', new Float32Array(mf), 16);
  }

  /** アーケードの屋根の白い縞 */
  private buildAwningStripes(parts: Part[]): void {
    const scene = this.stage.scene;
    for (const p of parts) {
      const alongX = p.w > p.d;
      const len = alongX ? p.w : p.d;
      for (let v = -len / 2 + 1; v < len / 2; v += 2) {
        const s = MeshBuilder.CreateBox('stripe', { width: alongX ? 0.8 : p.w + 0.02, height: 0.02, depth: alongX ? p.d + 0.02 : 0.8 }, scene);
        s.position.set(alongX ? p.x + v : p.x, p.y + p.h + 0.01, alongX ? p.z : p.z + v);
        s.material = this.stage.mat('#ffffff');
        s.parent = this.root;
      }
    }
  }

  /** 噴水の水（動く水面と、しぶき） */
  private buildFountain(town: TownLayout): Mesh {
    const scene = this.stage.scene;
    const water = MeshBuilder.CreateDisc('water', { radius: 1.8, tessellation: 24 }, scene);
    water.rotation.x = Math.PI / 2;
    water.position.set(town.center.x, 0.72, town.center.z);
    const wm = new StandardMaterial('waterMat', scene);
    wm.diffuseColor = Color3.FromHexString('#4dabf7');
    wm.emissiveColor = Color3.FromHexString('#74c0fc').scale(0.4);
    wm.specularColor = new Color3(0.8, 0.8, 0.8);
    wm.alpha = 0.85;
    water.material = wm;
    water.parent = this.root;
    const ps = new ParticleSystem('spray', 400, scene);
    ps.particleTexture = softDot(scene);
    ps.emitter = new Vector3(town.center.x, 2.3, town.center.z);
    ps.createConeEmitter(0.2, 0.35);
    ps.minEmitPower = 3;
    ps.maxEmitPower = 4.5;
    ps.minLifeTime = 0.8;
    ps.maxLifeTime = 1.1;
    ps.minSize = 0.12;
    ps.maxSize = 0.28;
    ps.emitRate = 160;
    ps.gravity = new Vector3(0, -9, 0);
    ps.color1 = new Color4(0.85, 0.95, 1, 0.9);
    ps.color2 = new Color4(0.6, 0.85, 1, 0.8);
    ps.colorDead = new Color4(0.6, 0.85, 1, 0);
    ps.start();
    return water;
  }

  private makeRocketMesh(): Mesh {
    const scene = this.stage.scene;
    const body = MeshBuilder.CreateCylinder('rb', { diameter: 0.32, height: 0.9, tessellation: 10 }, scene);
    paint(body, '#ffffff', false);
    const nose = MeshBuilder.CreateCylinder('rn', { diameterTop: 0, diameterBottom: 0.32, height: 0.36, tessellation: 10 }, scene);
    nose.position.y = 0.63;
    nose.bakeCurrentTransformIntoVertices();
    paint(nose, '#ff6b6b', false);
    const parts = [body, nose];
    for (let i = 0; i < 3; i++) {
      const fin = MeshBuilder.CreateBox('rf', { width: 0.04, height: 0.32, depth: 0.26 }, scene);
      fin.position.set(0, -0.36, 0.18);
      fin.rotation.y = 0;
      fin.bakeCurrentTransformIntoVertices();
      fin.rotation.y = (i / 3) * Math.PI * 2;
      fin.bakeCurrentTransformIntoVertices();
      paint(fin, '#4dabf7', false);
      parts.push(fin);
    }
    const band = MeshBuilder.CreateCylinder('rband', { diameter: 0.34, height: 0.08, tessellation: 10 }, scene);
    band.position.y = 0.2;
    band.bakeCurrentTransformIntoVertices();
    paint(band, '#ffd43b', false);
    parts.push(band);
    const m = Mesh.MergeMeshes(parts, true)!;
    m.material = this.vertexMat();
    m.renderOutline = true;
    m.outlineColor = INK;
    m.outlineWidth = 0.02;
    return m;
  }

  /** ミサイルの壁（4 面）と、壁の外の赤い床 */
  private buildZone(town: TownLayout): void {
    const scene = this.stage.scene;
    const wm = new StandardMaterial('zoneWallMat', scene);
    const tex = zoneWall(scene);
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    wm.diffuseTexture = tex;
    wm.useAlphaFromDiffuseTexture = true;
    wm.emissiveColor = new Color3(1, 0.3, 0.35);
    wm.disableLighting = true;
    wm.backFaceCulling = false;
    for (let i = 0; i < 4; i++) {
      const w = MeshBuilder.CreatePlane('zoneWall', { width: 1, height: 24 }, scene);
      w.material = wm;
      w.isPickable = false;
      w.setEnabled(false);
      this.zoneWalls.push(w);
      const f = MeshBuilder.CreateGround('zoneFloor', { width: 1, height: 1 }, scene);
      f.material = this.stage.mat('#ff3b4e', { unlit: true, alpha: 0.28 });
      f.isPickable = false;
      f.setEnabled(false);
      this.zoneFloors.push(f);
    }
    const missileMat = this.stage.mat('#495057');
    for (let i = 0; i < 6; i++) {
      const m = MeshBuilder.CreateCylinder('missile', { diameterTop: 0, diameterBottom: 0.5, height: 1.6, tessellation: 8 }, scene);
      m.rotation.x = Math.PI;
      m.material = missileMat;
      m.setEnabled(false);
      this.missiles.push({ mesh: m, x: 0, y: 0, z: 0, ground: 0, active: false });
    }
    void town;
  }

  // ------------------------------------------------------------------
  // 毎フレーム
  // ------------------------------------------------------------------

  update(dt: number): void {
    this.t += dt;
    const sim = this.sim;
    const hf = sim.physics.heights;
    this.stage.update(dt);

    // かぶくん
    sim.players.forEach((p, i) => {
      const a = this.actors[i];
      a.setPosition(p.pos.x, p.pos.y, p.pos.z, p.yaw);
      const scared = p.alive && sim.hayatos.some((h) => h.target === p.id && (h.state === 'aim' || (h.kind === 'blue' && h.state === 'chase') || h.state === 'warn'));
      const gone = !p.alive && !p.flinging && sim.time - p.outAt > 3;
      a.setVisible(!gone && p.eatenBy < 0);
      a.update(dt, {
        speed: p.speed,
        grounded: p.grounded,
        flinging: p.flinging,
        vy: p.vy,
        stunned: p.stun > 0,
        alive: p.alive,
        blink: p.alive && p.invuln > 0 && !p.flinging,
        punch: p.punchAnim,
        swing: p.swingAnim,
        scared,
        sprint: p.sprinting,
        hp: p.hp,
        won: sim.finished && p.alive,
      });
      a.setShadow(hf.heightAt(p.pos.x, p.pos.z, 0.2), p.alive || p.flinging);
    });

    this.chains?.update();
    this.syncHayatos(dt);
    this.syncBolts();
    this.syncRockets();
    this.syncMeteors();

    // 落とし物
    sim.pickups.forEach((k, i) => {
      const n = this.pickupMeshes[i];
      n.setEnabled(k.active);
      if (k.active) {
        n.rotation.y = this.t * 1.6 + i;
        n.getChildren()[0] && ((n.getChildren()[0] as TransformNode).position.y = 0.9 + Math.sin(this.t * 3 + i) * 0.15);
      }
    });
    const seen = new Set<number>();
    for (const h of sim.hearts) {
      seen.add(h.id);
      let m = this.heartMeshes.get(h.id);
      if (!m) {
        m = MeshBuilder.CreatePlane('heart', { size: 1.1 }, this.stage.scene);
        m.material = this.heartMat;
        m.billboardMode = TransformNode.BILLBOARDMODE_Y;
        this.heartMeshes.set(h.id, m);
      }
      m.position.set(h.pos.x, h.pos.y + 0.9 + Math.sin(this.t * 3 + h.id) * 0.15, h.pos.z);
      const s = 1 + Math.sin(this.t * 6) * 0.08;
      m.scaling.setAll(s);
      m.isVisible = h.t < C.HEART_LIFETIME - 5 || Math.floor(this.t * 8) % 2 === 0;
    }
    for (const [id, m] of this.heartMeshes) {
      if (!seen.has(id)) {
        m.dispose();
        this.heartMeshes.delete(id);
      }
    }

    // 隕石の印
    const markerSeen = new Set<number>();
    for (const h of sim.hayatos) {
      if (h.kind !== 'meteor' || h.state !== 'warn' || !h.warnPos) continue;
      markerSeen.add(h.id);
      let m = this.markers.get(h.id);
      if (!m) {
        m = MeshBuilder.CreateGround('marker', { width: C.METEOR_HIT_RADIUS * 2, height: C.METEOR_HIT_RADIUS * 2 }, this.stage.scene);
        const mat = new StandardMaterial('markerMat', this.stage.scene);
        mat.diffuseTexture = markerTex(this.stage.scene);
        mat.useAlphaFromDiffuseTexture = true;
        mat.disableLighting = true;
        mat.emissiveColor = Color3.White();
        mat.zOffset = -3;
        m.material = mat;
        this.markers.set(h.id, m);
      }
      m.position.set(h.warnPos.x, h.warnPos.y + 0.06, h.warnPos.z);
      const pulse = 0.85 + Math.sin(this.t * 18) * 0.15;
      m.scaling.set(pulse, 1, pulse);
      m.rotation.y = this.t * 0.8;
    }
    for (const [id, m] of this.markers) {
      if (!markerSeen.has(id)) {
        m.dispose();
        this.markers.delete(id);
      }
    }

    this.updateZone(dt);
    this.updateScorches(dt);
    if (this.water) this.water.rotation.z = this.t * 0.3;
  }

  private syncHayatos(dt: number): void {
    const sim = this.sim;
    const hf = sim.physics.heights;
    const seen = new Set<number>();
    for (const h of sim.hayatos) {
      seen.add(h.id);
      let v = this.hayatos.get(h.id);
      if (!v) v = this.addHayato(h);
      const y = h.kind === 'blue' ? h.pos.y + h.size / 2 : h.pos.y;
      v.face.setTransform(h.pos.x, y, h.pos.z, h.yaw);
      const aiming = h.kind === 'red' && h.state === 'aim';
      const eating = h.kind === 'blue' && h.state === 'eat';
      const chasing = h.kind === 'blue' && h.state === 'chase';
      const mouth = aiming ? Math.min(1, h.t / C.LASER_CHARGE) : eating ? 0.6 + Math.sin(this.t * 14) * 0.4 : chasing ? 0.45 + Math.sin(this.t * 8) * 0.2 : h.state === 'warn' ? 0.8 : 0.08;
      v.face.update(dt, mouth, aiming || h.state === 'warn' || chasing, h.stun > 0, h.age * 2.5);
      // 照準の線
      if (v.aim) {
        v.aim.setEnabled(aiming);
        if (aiming) {
          const eye = sim.eyeOf(h);
          const sx = eye.x + h.aim.x * h.size * 0.35;
          const sy = eye.y - h.size * 0.15;
          const sz = eye.z + h.aim.z * h.size * 0.35;
          const ex = sx + h.aim.x * C.LASER_RANGE;
          const ey = sy + h.aim.y * C.LASER_RANGE;
          const ez = sz + h.aim.z * C.LASER_RANGE;
          const f = sim.physics.raySolid(sx, sy, sz, ex, ey, ez);
          const len = C.LASER_RANGE * (f ?? 1);
          v.aim.position.set(sx, sy, sz);
          alignY(new Vector3(h.aim.x, h.aim.y, h.aim.z), this.tmpQ);
          v.aim.rotationQuaternion = this.tmpQ.clone();
          const k = Math.min(1, h.t / C.LASER_CHARGE);
          const w = 0.04 + k * 0.08 + Math.sin(this.t * 40) * 0.015;
          v.aim.scaling.set(w, len, w);
          (v.aim.material as StandardMaterial).alpha = 0.25 + k * 0.55;
        }
      }
      // 地面の影
      const g = hf.heightAt(h.pos.x, h.pos.z, 0.3);
      v.shadow.position.set(h.pos.x, g + 0.04, h.pos.z);
      const sz = h.size * (h.kind === 'meteor' ? 1.4 : 0.9);
      v.shadow.scaling.set(sz, 1, sz);
    }
    for (const [id, v] of this.hayatos) {
      if (!seen.has(id)) {
        v.face.dispose();
        v.aim?.dispose();
        v.shadow.dispose();
        this.hayatos.delete(id);
      }
    }
  }

  private addHayato(h: Hayato): HayatoView {
    const scene = this.stage.scene;
    const face = new HayatoFace(scene, h.kind, h.size);
    for (const m of face.allMeshes) {
      this.stage.castShadow(m, false);
      if (m.name === 'pupil' || m.name === 'hornTip') this.stage.addGlow(m);
    }
    const aim = h.kind === 'red' ? makeAimLine(scene) : null;
    if (aim) {
      this.stage.addGlow(aim);
      aim.material = (aim.material as StandardMaterial).clone('aimMat');
      aim.setEnabled(false);
    }
    const shadow = MeshBuilder.CreateGround('hshadow', { width: 1, height: 1 }, scene);
    shadow.material = this.blobMat;
    shadow.isPickable = false;
    const v = { face, aim, shadow };
    this.hayatos.set(h.id, v);
    return v;
  }

  private syncBolts(): void {
    const seen = new Set<number>();
    for (const b of this.sim.bolts) {
      seen.add(b.id);
      let m = this.bolts.get(b.id);
      if (!m) {
        m = this.boltTemplate.clone('bolt')!;
        m.setEnabled(true);
        this.stage.addGlow(m);
        this.bolts.set(b.id, m);
      }
      m.position.set(b.pos.x, b.pos.y, b.pos.z);
      alignY(new Vector3(b.vel.x, b.vel.y, b.vel.z), this.tmpQ);
      m.rotationQuaternion = this.tmpQ.clone();
    }
    for (const [id, m] of this.bolts) {
      if (!seen.has(id)) {
        m.dispose();
        this.bolts.delete(id);
      }
    }
  }

  private syncRockets(): void {
    const seen = new Set<number>();
    for (const r of this.sim.rockets) {
      seen.add(r.id);
      let v = this.rockets.get(r.id);
      if (!v) {
        const mesh = this.rocketTemplate.clone('rocket')!;
        mesh.setEnabled(true);
        v = { mesh, trail: this.fx.trail(mesh, false, 0.8) };
        this.rockets.set(r.id, v);
      }
      v.mesh.position.set(r.pos.x, r.pos.y, r.pos.z);
      alignY(new Vector3(r.vel.x, r.vel.y, r.vel.z), this.tmpQ);
      v.mesh.rotationQuaternion = this.tmpQ.clone();
    }
    for (const [id, v] of this.rockets) {
      if (!seen.has(id)) {
        this.fx.stopTrail(v.trail);
        v.mesh.dispose();
        this.rockets.delete(id);
      }
    }
  }

  private syncMeteors(): void {
    const seen = new Set<number>();
    for (const m of this.sim.meteors) {
      seen.add(m.id);
      let v = this.meteors.get(m.id);
      if (!v) {
        const mesh = this.meteorTemplate.clone('meteor')!;
        mesh.setEnabled(true);
        v = { mesh, trail: this.fx.trail(mesh, true, 3.5) };
        this.meteors.set(m.id, v);
      }
      v.mesh.position.set(m.pos.x, m.pos.y + 1.6, m.pos.z);
      v.mesh.rotation.x += 0.2;
      v.mesh.rotation.z += 0.13;
    }
    for (const [id, v] of this.meteors) {
      if (!seen.has(id)) {
        this.fx.stopTrail(v.trail);
        v.mesh.dispose();
        this.meteors.delete(id);
      }
    }
  }

  private updateZone(dt: number): void {
    const sim = this.sim;
    const on = sim.zoneActive;
    const c = sim.town.center;
    const s = sim.town.size;
    const h = Math.min(sim.zoneHalf, s);
    for (let i = 0; i < 4; i++) {
      const w = this.zoneWalls[i];
      const f = this.zoneFloors[i];
      w.setEnabled(on);
      f.setEnabled(on);
      if (!on) continue;
      const len = h * 2;
      const tex = (w.material as StandardMaterial).diffuseTexture as Texture;
      tex.uScale = len / 6;
      tex.uOffset = this.t * 0.2;
      // 0: 北(-z) 1: 南(+z) 2: 西(-x) 3: 東(+x)
      if (i < 2) {
        const z = i === 0 ? c.z - h : c.z + h;
        w.position.set(c.x, 12, z);
        w.rotation.y = 0;
        w.scaling.x = len;
        // 外の床
        const z0 = i === 0 ? 0 : z;
        const z1 = i === 0 ? z : s;
        f.position.set(s / 2, 0.06, (z0 + z1) / 2);
        f.scaling.set(s, 1, Math.max(0.01, z1 - z0));
      } else {
        const x = i === 2 ? c.x - h : c.x + h;
        w.position.set(x, 12, c.z);
        w.rotation.y = Math.PI / 2;
        w.scaling.x = len;
        const x0 = i === 2 ? 0 : x;
        const x1 = i === 2 ? x : s;
        f.position.set((x0 + x1) / 2, 0.065, c.z);
        f.scaling.set(Math.max(0.01, x1 - x0), 1, len);
      }
    }
    // 壁の外に降るミサイル（見た目）
    if (on) {
      this.missileT -= dt;
      if (this.missileT <= 0) {
        this.missileT = 0.25 + Math.random() * 0.3;
        const m = this.missiles.find((q) => !q.active);
        if (m) {
          // 壁の外の、島の中の点
          for (let k = 0; k < 8; k++) {
            const x = 2 + Math.random() * (s - 4);
            const z = 2 + Math.random() * (s - 4);
            if (sim.insideZone(x, z, -1)) continue;
            m.x = x;
            m.z = z;
            m.y = 45;
            m.ground = sim.physics.heights.heightAt(x, z);
            m.active = true;
            m.mesh.setEnabled(true);
            break;
          }
        }
      }
    }
    for (const m of this.missiles) {
      if (!m.active) continue;
      m.y -= 55 * dt;
      m.mesh.position.set(m.x, m.y + 0.8, m.z);
      if (m.y <= m.ground) {
        m.active = false;
        m.mesh.setEnabled(false);
        this.fx.burst('fire', m.x, m.ground + 0.5, m.z, 0.6);
        this.fx.burst('smoke', m.x, m.ground + 0.8, m.z, 0.6);
        this.onMissileLand?.(m.x, m.ground, m.z);
      }
    }
  }

  /** 見た目のミサイルが落ちたとき（音を鳴らすため） */
  onMissileLand: ((x: number, y: number, z: number) => void) | null = null;

  /** 焦げ跡を残す */
  addScorch(x: number, y: number, z: number, size: number): void {
    const scene = this.stage.scene;
    let s = this.scorches.length >= 24 ? this.scorches.shift()! : null;
    if (!s) {
      const mesh = MeshBuilder.CreateGround('scorch', { width: 1, height: 1 }, scene);
      const mat = new StandardMaterial('scorchMat', scene);
      mat.diffuseTexture = scorchTex(scene);
      mat.useAlphaFromDiffuseTexture = true;
      mat.disableLighting = true;
      mat.emissiveColor = Color3.White();
      mat.zOffset = -1;
      mesh.material = mat;
      mesh.isPickable = false;
      s = { mesh, t: 0 };
    }
    s.t = 0;
    s.mesh.position.set(x, y + 0.05, z);
    s.mesh.scaling.set(size, 1, size);
    s.mesh.rotation.y = Math.random() * Math.PI * 2;
    this.scorches.push(s);
  }

  private updateScorches(dt: number): void {
    for (const s of this.scorches) {
      s.t += dt;
      (s.mesh.material as StandardMaterial).alpha = Math.max(0, 1 - s.t / 25);
    }
  }

  /** プレイヤーの頭の上の位置（名札用） */
  headOf(i: number): Vector3 {
    const p = this.sim.players[i];
    return new Vector3(p.pos.x, p.pos.y + 1.75, p.pos.z);
  }

  hayatoMeshes(): AbstractMesh[] {
    const out: AbstractMesh[] = [];
    for (const v of this.hayatos.values()) out.push(...v.face.allMeshes);
    return out;
  }

  dispose(): void {
    this.chains?.dispose();
    this.fx.dispose();
    for (const a of this.actors) a.dispose();
    for (const v of this.hayatos.values()) {
      v.face.dispose();
      v.aim?.dispose();
      v.shadow.dispose();
    }
    this.root.dispose(false, true);
  }
}
