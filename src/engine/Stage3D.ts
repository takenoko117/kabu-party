/**
 * 3D の舞台の土台（Babylon.js）。エンジン・シーン・空・雲・光・影・グロー・カメラを持つ。
 * どのミニゲームもこの上に自分の物を置く。雰囲気は「空に浮かぶおもちゃの庭」。
 */
import {
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  GlowLayer,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  UniversalCamera,
  Vector3,
  VertexData,
  type AbstractMesh,
} from '@babylonjs/core';

export const INK = Color3.FromHexString('#1d2546');
const SKY_TOP = Color3.FromHexString('#5fb8ff');
const SKY_HORIZON = Color3.FromHexString('#d6f0ff');
const SKY_BOTTOM = Color3.FromHexString('#a8dcff');

/** 描画エンジン（アプリで 1 つ）。画面の大きさに合わせる */
export function createEngine(canvas: HTMLCanvasElement): Engine {
  const engine = new Engine(canvas, true, { stencil: true, antialias: true, powerPreference: 'high-performance' }, true);
  // 高精細な画面でも重くなりすぎないよう、解像度の倍率は 2 まで
  engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 2));
  window.addEventListener('resize', () => engine.resize());
  return engine;
}

/** 1 つのミニゲーム（またはタイトル）の 3D の舞台。終わったら scene ごと捨てる */
export class Stage3D {
  readonly scene: Scene;
  readonly camera: UniversalCamera;
  readonly sun: DirectionalLight;
  readonly shadows: ShadowGenerator;
  readonly glow: GlowLayer;
  private readonly clouds: { mesh: Mesh; speed: number }[] = [];
  private readonly materials = new Map<string, StandardMaterial>();
  constructor(readonly engine: Engine) {
    const scene = new Scene(engine);
    this.scene = scene;
    scene.clearColor = Color4.FromColor3(SKY_HORIZON, 1);
    scene.ambientColor = new Color3(0.35, 0.38, 0.45);
    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.fogDensity = 0.0035;
    scene.fogColor = SKY_HORIZON;
    scene.imageProcessingConfiguration.contrast = 1.12;
    scene.imageProcessingConfiguration.exposure = 1.05;
    scene.skipPointerMovePicking = true;

    const cam = new UniversalCamera('cam', new Vector3(0, 30, -30), scene);
    cam.minZ = 0.1;
    cam.maxZ = 900;
    cam.fov = 0.95;
    cam.inputs.clear();
    this.camera = cam;

    const hemi = new HemisphericLight('hemi', new Vector3(0.2, 1, 0.1), scene);
    hemi.intensity = 0.72;
    hemi.diffuse = new Color3(1, 0.98, 0.95);
    hemi.groundColor = new Color3(0.55, 0.6, 0.75);
    hemi.specular = Color3.Black();

    const sun = new DirectionalLight('sun', new Vector3(-0.45, -1, -0.35).normalize(), scene);
    sun.intensity = 1.05;
    sun.diffuse = new Color3(1, 0.96, 0.88);
    sun.specular = new Color3(0.2, 0.2, 0.2);
    sun.shadowFrustumSize = 80;
    sun.shadowMinZ = 1;
    sun.shadowMaxZ = 260;
    this.sun = sun;

    const sg = new ShadowGenerator(2048, sun);
    sg.usePercentageCloserFiltering = true;
    sg.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
    sg.bias = 0.0008;
    sg.normalBias = 0.02;
    sg.darkness = 0.35;
    this.shadows = sg;

    const glow = new GlowLayer('glow', scene, { mainTextureSamples: 2, blurKernelSize: 48 });
    glow.intensity = 0.9;
    // 光らせる物だけを登録する（空のままだと全部が光ってぼやける）
    const dummy = MeshBuilder.CreateBox('glowDummy', { size: 0.01 }, scene);
    dummy.isVisible = false;
    glow.addIncludedOnlyMesh(dummy);
    this.glow = glow;

    this.buildSky();
  }

  /** 単色の材質（同じ色は使い回す） */
  mat(hex: string, opts: { emissive?: number; unlit?: boolean; alpha?: number; spec?: number } = {}): StandardMaterial {
    const key = `${hex}|${opts.emissive ?? 0}|${opts.unlit ? 1 : 0}|${opts.alpha ?? 1}|${opts.spec ?? 0}`;
    let m = this.materials.get(key);
    if (m) return m;
    m = new StandardMaterial(`m-${key}`, this.scene);
    const c = Color3.FromHexString(hex);
    m.diffuseColor = c;
    m.specularColor = new Color3(opts.spec ?? 0.06, opts.spec ?? 0.06, opts.spec ?? 0.06);
    m.specularPower = 32;
    if (opts.emissive) m.emissiveColor = c.scale(opts.emissive);
    if (opts.unlit) {
      m.disableLighting = true;
      m.emissiveColor = c;
    }
    if (opts.alpha !== undefined && opts.alpha < 1) {
      m.alpha = opts.alpha;
    }
    m.freeze();
    this.materials.set(key, m);
    return m;
  }

  /** 空のドーム（上は濃い青、地平線は白っぽく）と雲 */
  private buildSky(): void {
    const dome = MeshBuilder.CreateSphere('sky', { diameter: 1600, segments: 24, sideOrientation: Mesh.BACKSIDE }, this.scene);
    const pos = dome.getVerticesData('position')!;
    const colors: number[] = [];
    for (let i = 0; i < pos.length; i += 3) {
      const y = pos[i + 1] / 800;
      const c = y > 0 ? Color3.Lerp(SKY_HORIZON, SKY_TOP, Math.pow(y, 0.6)) : Color3.Lerp(SKY_HORIZON, SKY_BOTTOM, Math.min(1, -y * 2));
      colors.push(c.r, c.g, c.b, 1);
    }
    dome.setVerticesData('color', colors);
    const m = new StandardMaterial('skyMat', this.scene);
    m.disableLighting = true;
    m.emissiveColor = Color3.White();
    m.diffuseColor = Color3.Black();
    m.specularColor = Color3.Black();
    m.fogEnabled = false;
    dome.material = m;
    dome.infiniteDistance = true;
    dome.isPickable = false;
    dome.applyFog = false;

    // ふわふわの雲（球を寄せ集めて 1 つのメッシュに）
    const cloudMat = new StandardMaterial('cloudMat', this.scene);
    cloudMat.diffuseColor = new Color3(1, 1, 1);
    cloudMat.emissiveColor = new Color3(0.72, 0.76, 0.85);
    cloudMat.specularColor = Color3.Black();
    cloudMat.fogEnabled = true;
    let seed = 7;
    const rnd = (): number => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 22; i++) {
      const parts: Mesh[] = [];
      const n = 4 + Math.floor(rnd() * 4);
      const size = 10 + rnd() * 14;
      for (let k = 0; k < n; k++) {
        const s = MeshBuilder.CreateSphere('c', { diameter: size * (0.6 + rnd() * 0.6), segments: 8 }, this.scene);
        s.position.set((k - n / 2) * size * 0.45 + rnd() * 3, rnd() * size * 0.25, rnd() * size * 0.4);
        s.scaling.y = 0.7;
        parts.push(s);
      }
      const cloud = Mesh.MergeMeshes(parts, true)!;
      cloud.material = cloudMat;
      const a = rnd() * Math.PI * 2;
      const r = 120 + rnd() * 260;
      const below = rnd() < 0.45;
      cloud.position.set(64 + Math.cos(a) * r, below ? -30 - rnd() * 60 : 25 + rnd() * 70, 64 + Math.sin(a) * r);
      cloud.isPickable = false;
      this.clouds.push({ mesh: cloud, speed: 0.6 + rnd() * 1.2 });
    }
  }

  /** 光らせる（レーザー・目など） */
  addGlow(m: Mesh): void {
    this.glow.addIncludedOnlyMesh(m);
  }

  /** 影を落とす物として登録 */
  castShadow(m: AbstractMesh, recursive = true): void {
    this.shadows.addShadowCaster(m, recursive);
  }

  /** 影の範囲を target のまわりに合わせる */
  focusShadows(x: number, y: number, z: number): void {
    const d = this.sun.direction;
    this.sun.position.set(x - d.x * 120, y - d.y * 120, z - d.z * 120);
  }

  /** 雲を流す */
  update(dt: number): void {
    for (const c of this.clouds) {
      c.mesh.position.x += c.speed * dt;
      if (c.mesh.position.x > 64 + 420) c.mesh.position.x -= 840;
    }
  }

  dispose(): void {
    this.scene.dispose();
  }
}

/** 頂点色をつけた箱（あとでまとめて 1 つのメッシュにするため） */
export function coloredBox(scene: Scene, w: number, h: number, d: number, hex: string, shade = true): Mesh {
  const box = MeshBuilder.CreateBox('b', { width: w, height: h, depth: d }, scene);
  paint(box, hex, shade);
  return box;
}

/** メッシュの頂点に色を塗る（shade: 下の方を少し暗くして立体感を出す） */
export function paint(mesh: Mesh, hex: string, shade = true): void {
  const c = Color3.FromHexString(hex);
  const pos = mesh.getVerticesData('position')!;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 1; i < pos.length; i += 3) {
    minY = Math.min(minY, pos[i]);
    maxY = Math.max(maxY, pos[i]);
  }
  const colors: number[] = [];
  for (let i = 0; i < pos.length; i += 3) {
    const t = maxY > minY ? (pos[i + 1] - minY) / (maxY - minY) : 1;
    const k = shade ? 0.86 + 0.14 * t : 1;
    colors.push(c.r * k, c.g * k, c.b * k, 1);
  }
  mesh.setVerticesData('color', colors);
}

/** 平らな面ごとの陰影にする（おもちゃっぽく） */
export function flat(mesh: Mesh): Mesh {
  mesh.convertToFlatShadedMesh();
  return mesh;
}

export { VertexData };
