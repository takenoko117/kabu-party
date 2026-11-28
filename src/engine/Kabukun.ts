/**
 * かぶくん（kabukun.glb）。リグ・アニメ 10 種・目と口のモーフ入りのモデルを人数分複製して動かす。
 * 体の色は席の色で染める。動きに合わせて、ぷにぷに伸び縮み・よちよち揺れ・ふっとびの回転を足す。
 */
import {
  Color3,
  LoadAssetContainerAsync,
  Mesh,
  MeshBuilder,
  Quaternion,
  TransformNode,
  Vector3,
  type AbstractMesh,
  type AnimationGroup,
  type AssetContainer,
  type MorphTarget,
  type PBRMaterial,
  type Scene,
  StandardMaterial,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { blobShadow, star } from './textures';
import { outlineMaterial, setBackOnly } from './outline';

/** モデルの大きさの倍率（元の高さ 1.4 m・幅 1.8 m） */
const MODEL_SCALE = 0.82;
/** 回転の中心（体のまんなかの高さ）。ふっとびの回転で地面にめり込まないように */
const PIVOT_Y = 0.5;
/** ふちどりの太さ（モデルの元の大きさで） */
const OUTLINE_WIDTH = 0.03;
/** こん棒をにぎる右手の位置（足もとから。+z が前、+x が右） */
const CLUB_SHOULDER = { x: 0.42, y: 0.72, z: 0.05 };
/** こん棒の角度（x まわり。0 で真上、+ で前へ倒れる）。かまえ・ふりかぶり（頭のうしろ）・ふりおろし（前の下） */
const CLUB_REST = -0.35;
const CLUB_BACK = -1.15;
const CLUB_HIT = 1.95;
/** 先を体の前のまんなかへ寄せるかたむき */
const CLUB_TILT = 0.35;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const easeOut = (t: number): number => 1 - (1 - t) * (1 - t);
const easeIn = (t: number): number => t * t;

export class KabukunLibrary {
  private constructor(private readonly container: AssetContainer, private readonly scene: Scene) {}

  /** モデルのファイルは 1 回だけ取りに行き、シーンごとに読み直す */
  private static bytes: Promise<Uint8Array> | null = null;

  static prefetch(url: string): Promise<Uint8Array> {
    KabukunLibrary.bytes ??= fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`かぶくんのモデルを読めません: ${r.status}`);
        return r.arrayBuffer();
      })
      .then((b) => new Uint8Array(b));
    return KabukunLibrary.bytes;
  }

  static async load(scene: Scene, url: string): Promise<KabukunLibrary> {
    const bytes = await KabukunLibrary.prefetch(url);
    const container = await LoadAssetContainerAsync(bytes, scene, { pluginExtension: '.glb' });
    return new KabukunLibrary(container, scene);
  }

  create(colorHex: string, outline = true): KabukunActor {
    const entries = this.container.instantiateModelsToScene((n) => n, true, { doNotInstantiate: true });
    return new KabukunActor(this.scene, entries.rootNodes as TransformNode[], entries.animationGroups, colorHex, outline);
  }
}

export interface KabukunPose {
  /** 横の速さ（m/s） */
  speed: number;
  grounded: boolean;
  flinging: boolean;
  /** 縦の速さ（伸び縮みに使う） */
  vy: number;
  stunned: boolean;
  alive: boolean;
  /** 無敵（点滅） */
  blink: boolean;
  /** パンチの振り 1 → 0 */
  punch: number;
  /** こん棒の振り 1 → 0（0 ならこん棒をしまう） */
  swing?: number;
  /** 狙われていてびっくり */
  scared: boolean;
  sprint: boolean;
  /** 残りの HP（減ったら「いたっ」の顔） */
  hp?: number;
  /** 勝った（よろこぶ） */
  won?: boolean;
}

/** 目と口の表情（モーフの名前 → 0〜1） */
type Face = Record<string, number>;

type Clip = 'idle' | 'walk' | 'jump' | 'surprised' | 'happy' | 'wave' | 'shake' | 'nod' | 'think' | 'talk';

export class KabukunActor {
  /** 位置と向き（足もと） */
  readonly root: TransformNode;
  /** 伸び縮み・回転をかける中間のノード */
  private readonly body: TransformNode;
  private readonly anims = new Map<string, AnimationGroup>();
  private current: AnimationGroup | null = null;
  private currentName = '';
  private readonly meshes: AbstractMesh[] = [];
  private readonly morphs = new Map<string, MorphTarget>();
  private t = Math.random() * 10;
  private blinkT = 2 + Math.random() * 3;
  private squash = 0;
  private squashV = 0;
  private tumble = 0;
  private lastGrounded = true;
  private readonly stars: Mesh[] = [];
  private readonly shadow: Mesh;
  private readonly bodyMats: PBRMaterial[] = [];
  /** 止めてあるときに外から決めるアニメ（タイトル・結果画面） */
  forcedClip: Clip | null = null;
  private smiling = false;
  private ouch = 0;
  private lastHp = -1;
  /** こん棒（にぎる所が回転の中心） */
  private readonly club: TransformNode;
  private readonly clubMeshes: Mesh[] = [];

  constructor(scene: Scene, roots: TransformNode[], groups: AnimationGroup[], colorHex: string, outline: boolean) {
    this.root = new TransformNode('kabukun', scene);
    this.body = new TransformNode('kabukun-body', scene);
    this.body.parent = this.root;
    const holder = new TransformNode('kabukun-model', scene);
    holder.parent = this.body;
    holder.scaling.setAll(MODEL_SCALE);
    holder.position.y = -PIVOT_Y;
    for (const r of roots) r.parent = holder;

    for (const g of groups) {
      // 複製したアニメの名前から元の名前を取り出す
      const name = g.name.replace(/^Clone of /, '').split('.').pop()!.toLowerCase();
      this.anims.set(name, g);
      g.stop();
    }
    for (const r of roots) {
      for (const m of r.getChildMeshes(false)) {
        this.meshes.push(m);
        m.isPickable = false;
        // 腕はモデルにふちどりが入っているので、体と脚だけに足す
        if (outline && /^Kabu_(Body|Leg)/.test(m.name) && m instanceof Mesh) {
          const hull = m.clone(`${m.name}-hull`, m.parent);
          hull.material = outlineMaterial(scene, OUTLINE_WIDTH);
          setBackOnly(hull, true);
          hull.isPickable = false;
          this.meshes.push(hull);
        }
        const mgr = (m as Mesh).morphTargetManager;
        if (mgr) {
          for (let i = 0; i < mgr.numTargets; i++) {
            const tgt = mgr.getTarget(i);
            this.morphs.set(`${m.name.includes('Mouth') ? 'mouth' : 'eyes'}:${tgt.name}`, tgt);
          }
        }
        const mat = m.material as PBRMaterial | null;
        if (mat && /Body/.test(mat.name) && !this.bodyMats.includes(mat)) this.bodyMats.push(mat);
      }
    }
    this.setColor(colorHex);

    // 足もとの丸い影（建物の影とは別に、どこにいるか分かりやすく）
    this.shadow = MeshBuilder.CreateGround('kshadow', { width: 1.5, height: 1.5 }, scene);
    const sm = new StandardMaterial('kshadowMat', scene);
    sm.diffuseTexture = blobShadow(scene);
    sm.useAlphaFromDiffuseTexture = true;
    sm.disableLighting = true;
    sm.emissiveColor = Color3.White();
    sm.zOffset = -2;
    this.shadow.material = sm;
    this.shadow.isPickable = false;

    // スタンの星
    const starMat = new StandardMaterial('kstar', scene);
    starMat.diffuseTexture = star(scene);
    starMat.useAlphaFromDiffuseTexture = true;
    starMat.disableLighting = true;
    starMat.emissiveColor = Color3.White();
    starMat.backFaceCulling = false;
    for (let i = 0; i < 3; i++) {
      const s = MeshBuilder.CreatePlane('kstar', { size: 0.36 }, scene);
      s.material = starMat;
      s.billboardMode = TransformNode.BILLBOARDMODE_ALL;
      s.parent = this.root;
      s.isVisible = false;
      s.isPickable = false;
      this.stars.push(s);
    }
    this.club = this.buildClub(scene, outline);
    this.play('idle');
  }

  /** 木のこん棒。にぎりから先へ（+Y）のびて、先が太い */
  private buildClub(scene: Scene, outline: boolean): TransformNode {
    const pivot = new TransformNode('club', scene);
    pivot.parent = this.root;
    pivot.position.set(CLUB_SHOULDER.x, CLUB_SHOULDER.y, CLUB_SHOULDER.z);
    const wood = new StandardMaterial('clubWood', scene);
    wood.diffuseColor = Color3.FromHexString('#b67a3e');
    wood.specularColor = new Color3(0.12, 0.1, 0.08);
    const dark = new StandardMaterial('clubDark', scene);
    dark.diffuseColor = Color3.FromHexString('#6e4322');
    dark.specularColor = new Color3(0.05, 0.05, 0.05);
    const grip = MeshBuilder.CreateCylinder('clubGrip', { height: 0.34, diameter: 0.085, tessellation: 10 }, scene);
    grip.material = dark;
    grip.position.y = 0.06;
    const head = MeshBuilder.CreateCylinder('clubHead', { height: 0.62, diameterTop: 0.27, diameterBottom: 0.1, tessellation: 12 }, scene);
    head.material = wood;
    head.position.y = 0.52;
    const cap = MeshBuilder.CreateSphere('clubCap', { diameter: 0.27, segments: 8 }, scene);
    cap.material = wood;
    cap.position.y = 0.83;
    cap.scaling.y = 0.6;
    for (const m of [grip, head, cap]) {
      m.parent = pivot;
      m.isPickable = false;
      this.clubMeshes.push(m);
      if (outline) {
        const hull = m.clone(`${m.name}-hull`, pivot);
        hull.material = outlineMaterial(scene, 0.025);
        // 自分で作った模型は左右反転していない
        setBackOnly(hull, false);
        hull.isPickable = false;
        this.clubMeshes.push(hull);
      }
    }
    pivot.setEnabled(false);
    return pivot;
  }

  /**
   * こん棒を振る。u は振りはじめからの進み（0 → 1）。
   * ふりかぶる（0〜0.15）→ 前へふりおろす（〜0.38）→ そのまま止めて、しまう（〜1）
   */
  private updateClub(swing: number): void {
    const on = swing > 0.001;
    this.club.setEnabled(on);
    if (!on) return;
    const u = 1 - swing;
    let a: number;
    if (u < 0.15) a = lerp(CLUB_REST, CLUB_BACK, easeOut(u / 0.15));
    else if (u < 0.38) a = lerp(CLUB_BACK, CLUB_HIT, easeIn((u - 0.15) / 0.23));
    else a = CLUB_HIT - Math.sin(Math.min(1, (u - 0.38) / 0.15) * Math.PI) * 0.15;
    // 真上から少し内がわへ（体の前で当たるように）ななめにふる
    this.club.rotation.set(a, 0, CLUB_TILT);
    const grow = Math.min(1, u / 0.1) * (u > 0.85 ? Math.max(0, 1 - (u - 0.85) / 0.15) : 1);
    this.club.scaling.setAll(Math.max(0.01, grow));
  }

  get allMeshes(): readonly AbstractMesh[] {
    return this.meshes;
  }

  setColor(hex: string): void {
    const c = Color3.FromHexString(hex);
    for (const m of this.bodyMats) {
      // 白はそのまま、色はかぶの白さを少し残して染める
      m.albedoColor = Color3.Lerp(new Color3(1, 0.98, 0.97), c, 0.75);
    }
  }

  play(name: Clip, loop = true, speed = 1): void {
    const g = this.anims.get(name);
    if (!g) return;
    if (this.currentName === name) {
      g.speedRatio = speed;
      return;
    }
    this.current?.stop();
    g.start(loop, speed, g.from, g.to, false);
    this.current = g;
    this.currentName = name;
  }

  setPosition(x: number, y: number, z: number, yaw: number): void {
    this.root.position.set(x, y, z);
    this.root.rotation.y = yaw;
  }

  /** 足もとの影の高さ（地面・屋根） */
  setShadow(groundY: number, visible: boolean): void {
    this.shadow.isVisible = visible;
    const p = this.root.position;
    this.shadow.position.set(p.x, groundY + 0.03, p.z);
    const h = Math.max(0, p.y - groundY);
    const s = Math.max(0.4, 1 - h * 0.12);
    this.shadow.scaling.set(s, 1, s);
  }

  update(dt: number, pose: KabukunPose): void {
    this.t += dt;
    // アニメの選び方
    if (this.forcedClip) this.play(this.forcedClip);
    else if (!pose.alive && !pose.flinging) this.play('shake', true, 0.4);
    else if (pose.flinging) this.play('surprised', true, 1.4);
    else if (pose.stunned) this.play('shake', true, 1.2);
    else if (!pose.grounded) this.play('jump', false, 1.2);
    else if (pose.speed > 0.6) this.play('walk', true, Math.min(2.4, 0.6 + pose.speed * 0.2));
    else if (pose.scared) this.play('surprised', true, 1);
    else this.play('idle', true, 1);

    // 伸び縮み（ばね）
    if (pose.grounded && !this.lastGrounded) this.squashV -= 6;
    this.lastGrounded = pose.grounded;
    const targetSquash = pose.grounded ? 0 : Math.max(-0.15, Math.min(0.2, pose.vy * 0.02));
    this.squashV += (targetSquash - this.squash) * 180 * dt;
    this.squashV *= Math.exp(-12 * dt);
    this.squash += this.squashV * dt;
    const breathe = pose.grounded && pose.speed < 0.5 ? Math.sin(this.t * 2.4) * 0.025 : 0;
    const punch = pose.punch;
    const sy = 1 + this.squash + breathe - punch * 0.1;
    const sxz = 1 / Math.sqrt(Math.max(0.5, sy));
    this.body.scaling.set(sxz, sy, sxz * (1 + punch * 0.25));
    // 中心で縮めると足が浮くので、縮んだぶん下げる
    const sink = PIVOT_Y * (1 - sy);

    // よちよち揺れ・ふっとびの回転・パンチの前のめり・アウトで倒れる
    if (pose.flinging) this.tumble += dt * 9;
    else this.tumble *= Math.exp(-10 * dt);
    const waddle = pose.grounded && pose.speed > 0.6 ? Math.sin(this.t * (pose.sprint ? 16 : 11)) * 0.12 : 0;
    const lean = pose.grounded ? Math.min(0.25, pose.speed * 0.025) + punch * 0.5 : 0;
    const down = !pose.alive && !pose.flinging ? -Math.PI / 2 : 0;
    this.body.rotationQuaternion = Quaternion.FromEulerAngles(lean + this.tumble + down, 0, waddle);
    this.body.position.z = punch * 0.35;
    this.body.position.y = down ? 0.38 : PIVOT_Y - sink;

    this.updateFace(dt, pose);
    this.updateClub(pose.alive && !pose.flinging ? (pose.swing ?? 0) : 0);

    // 無敵の点滅
    const visible = !pose.blink || Math.floor(this.t * 12) % 2 === 0;
    for (const m of this.meshes) m.isVisible = visible;
    for (const m of this.clubMeshes) m.isVisible = visible;

    // スタンの星
    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];
      s.isVisible = pose.stunned && pose.alive;
      if (!s.isVisible) continue;
      const a = this.t * 4 + (i / this.stars.length) * Math.PI * 2;
      s.position.set(Math.cos(a) * 0.55, 1.45 + Math.sin(a * 2) * 0.06, Math.sin(a) * 0.55);
    }
  }

  /**
   * 表情。いちばん大事な気持ちを 1 つ選び、目と口のモーフをなめらかに寄せる。
   * アウト → しょんぼり、勝ち → にっこり、ふっとび・いたっ → びっくり、くらくら → 目が泳ぐ、
   * 狙われている → ぎょっ、ふだん → まばたき、走るとはふはふ。
   */
  private updateFace(dt: number, pose: KabukunPose): void {
    if (pose.hp !== undefined) {
      if (this.lastHp >= 0 && pose.hp < this.lastHp) this.ouch = 0.9;
      this.lastHp = pose.hp;
    }
    this.ouch = Math.max(0, this.ouch - dt);
    this.blinkT -= dt;
    const blinking = this.blinkT < 0;
    if (this.blinkT < -0.13) this.blinkT = 1.8 + Math.random() * 3;

    const eyes: Face = {};
    const mouth: Face = {};
    if (this.smiling || pose.won) {
      eyes.happy = 1;
      mouth.smile_open = 1;
    } else if (!pose.alive) {
      eyes.sad = 1;
      eyes.half = 0.6;
      mouth.frown = 1;
    } else if (pose.flinging || this.ouch > 0) {
      eyes.surprised = 1;
      mouth.wide = 1;
    } else if (pose.stunned) {
      eyes.half = 1;
      eyes[Math.sin(this.t * 7) > 0 ? 'look_left' : 'look_right'] = 1;
      mouth.wide = 0.6;
    } else if (pose.scared) {
      eyes.surprised = 1;
      mouth.small = 1;
    } else {
      if (blinking) eyes.blink = 1;
      if (pose.sprint && pose.speed > 6) mouth.open = 0.5 + 0.5 * Math.abs(Math.sin(this.t * 14));
      else if (pose.speed < 0.5) mouth.smile = 0.5;
    }
    const k = 1 - Math.exp(-dt * 22);
    for (const [key, tgt] of this.morphs) {
      const [part, name] = key.split(':');
      const want = (part === 'eyes' ? eyes : mouth)[name] ?? 0;
      tgt.influence += (want - tgt.influence) * k;
    }
  }

  /** 笑顔（結果画面など） */
  smile(on: boolean): void {
    this.smiling = on;
  }

  setVisible(v: boolean): void {
    this.root.setEnabled(v);
    this.shadow.setEnabled(v);
  }

  forward(): Vector3 {
    return new Vector3(Math.sin(this.root.rotation.y), 0, Math.cos(this.root.rotation.y));
  }

  dispose(): void {
    for (const g of this.anims.values()) g.dispose();
    this.shadow.dispose();
    this.root.dispose(false, true);
  }
}
