/**
 * 空に浮かぶ「おもちゃタウン」の手続き生成。描画・物理に依存しない純粋なデータを返す。
 *
 * 島は大通りで 4 × 4 の街区に分かれ、街区ごとに「ビル街・公園・アーケード・あそび場」のどれかになる。
 * ビル街の建物どうしの間は幅 ALLEY_WIDTH の路地で、体の大きい青鬼は入れない（逃げ道になる）。
 * 島の真ん中の交差点には噴水の広場があり、ミサイルはそこへ向かって狭まる。
 */
import {
  ALLEY_WIDTH,
  BLOCKS_PER_SIDE,
  BUILDING_MAX_H,
  BUILDING_MIN_H,
  ROCKET_PICKUPS,
  STREET_WIDTH,
  TOWN_SIZE,
} from './config';
import { Rng } from './rng';

/** 物理と描画が使う部品の種類 */
export type PartKind =
  | 'building'
  | 'tier'
  | 'roof'
  | 'awning'
  | 'pillar'
  | 'wall'
  | 'crate'
  | 'trunk'
  | 'canopy'
  | 'hedge'
  | 'fountain'
  | 'slide'
  | 'tunnel';

export interface Part {
  kind: PartKind;
  shape: 'box' | 'cyl';
  /** 中心の x, z と、下の端の y */
  x: number;
  z: number;
  y: number;
  /** 寸法（cyl のときは w = 直径、d は無視） */
  w: number;
  d: number;
  h: number;
  color: string;
  /** 体がぶつかる */
  solid: boolean;
  /** ハヤトの視線をさえぎる */
  sight: boolean;
  /** 窓を描くか（ビルの胴体だけ） */
  windows?: boolean;
}

export type BlockType = 'buildings' | 'park' | 'arcade' | 'playground';

export interface BlockInfo {
  ix: number;
  iz: number;
  type: BlockType;
  x0: number;
  z0: number;
  size: number;
}

export interface Vec2 {
  x: number;
  z: number;
}

export interface TownLayout {
  seed: number;
  size: number;
  parts: Part[];
  blocks: BlockInfo[];
  /** 大通りの交差点（CPU の行き先の候補） */
  nodes: Vec2[];
  /** 路地の中の点（青鬼から逃げ込む先の候補） */
  alleys: Vec2[];
  /** プレイヤーの出る所（噴水のまわり） */
  spawns: Vec2[];
  /** ロケットの落ちている所 */
  rockets: Vec2[];
  /** ミサイルが狭まる中心 */
  center: Vec2;
  /** いちばん高い所の y */
  maxHeight: number;
  /** 歩いて上れる段差（無ければ config の STEP_HEIGHT） */
  stepHeight?: number;
  /** ブロックでできた舞台（岐阜駅）。あれば描画はブロックから作る */
  voxels?: VoxelStage;
}

/** ブロックでできた舞台の描画用データ */
export interface VoxelStage {
  /** ブロックの箱（中身は stage/voxels.ts の VoxelGrid） */
  grid: { sizeX: number; sizeY: number; sizeZ: number; get(x: number, y: number, z: number): number; topSolidY(x: number, z: number, fromY?: number): number };
  /** 切り出した範囲の左上（ブロック）と一辺 */
  x0: number;
  z0: number;
  n: number;
  /** 地面に立つ高さ（ブロックの y）。これが y = 0 になる */
  ground: number;
  /** 1 ブロックの大きさ（m） */
  scale: number;
  /** 地図に名前を出す場所（m） */
  landmarks: { name: string; x: number; z: number }[];
}

const BUILDING_COLORS = ['#ff8fa3', '#ffc078', '#ffe066', '#8ce99a', '#74c0fc', '#b197fc', '#f783ac', '#63e6be', '#ffa94d', '#a5d8ff'];
const ROOF_COLORS = ['#ff6b6b', '#4dabf7', '#ff922b', '#51cf66', '#845ef7', '#f06595'];
const AWNING_COLORS = ['#ff6b6b', '#ffd43b', '#4dabf7', '#69db7c'];

/** 街区の一辺 */
export const BLOCK_SIZE = (TOWN_SIZE - (BLOCKS_PER_SIDE + 1) * STREET_WIDTH) / BLOCKS_PER_SIDE;

/** i 番目（0〜BLOCKS_PER_SIDE）の大通りの中心座標 */
export function streetCenter(i: number): number {
  return STREET_WIDTH / 2 + i * (STREET_WIDTH + BLOCK_SIZE);
}

/** 街区の型の割り当て（16 区画のうち、ビル街が半分強になるように） */
function assignBlockTypes(rng: Rng): BlockType[] {
  const n = BLOCKS_PER_SIDE * BLOCKS_PER_SIDE;
  const types: BlockType[] = ['park', 'park', 'park', 'arcade', 'arcade', 'playground', 'playground'];
  while (types.length < n) types.push('buildings');
  return rng.shuffle(types);
}

export function generateTown(seed: number): TownLayout {
  const rng = new Rng(seed);
  const parts: Part[] = [];
  const blocks: BlockInfo[] = [];
  const alleys: Vec2[] = [];
  const types = assignBlockTypes(rng);

  for (let iz = 0; iz < BLOCKS_PER_SIDE; iz++) {
    for (let ix = 0; ix < BLOCKS_PER_SIDE; ix++) {
      const type = types[iz * BLOCKS_PER_SIDE + ix];
      const x0 = STREET_WIDTH + ix * (STREET_WIDTH + BLOCK_SIZE);
      const z0 = STREET_WIDTH + iz * (STREET_WIDTH + BLOCK_SIZE);
      const b: BlockInfo = { ix, iz, type, x0, z0, size: BLOCK_SIZE };
      blocks.push(b);
      switch (type) {
        case 'buildings':
          buildBuildings(rng, b, parts, alleys);
          break;
        case 'park':
          buildPark(rng, b, parts);
          break;
        case 'arcade':
          buildArcade(rng, b, parts, alleys);
          break;
        case 'playground':
          buildPlayground(rng, b, parts);
          break;
      }
    }
  }

  // 真ん中の交差点の噴水（腰の高さ。跳べば乗れる）
  const mid = Math.floor(BLOCKS_PER_SIDE / 2);
  const center = { x: streetCenter(mid), z: streetCenter(mid) };
  parts.push({ kind: 'fountain', shape: 'cyl', x: center.x, z: center.z, y: 0, w: 4.2, d: 4.2, h: 0.8, color: '#e9ecef', solid: true, sight: false });
  parts.push({ kind: 'fountain', shape: 'cyl', x: center.x, z: center.z, y: 0.8, w: 1.1, d: 1.1, h: 1.4, color: '#dee2e6', solid: true, sight: false });

  // 大通りの交差点
  const nodes: Vec2[] = [];
  for (let i = 0; i <= BLOCKS_PER_SIDE; i++) {
    for (let j = 0; j <= BLOCKS_PER_SIDE; j++) {
      const p = { x: streetCenter(i), z: streetCenter(j) };
      if (Math.hypot(p.x - center.x, p.z - center.z) < 1) continue;
      nodes.push(p);
    }
  }

  // 出る所: 噴水から大通りに沿って少し離れた所（交差点の角の建物にかからないよう、道の上だけ）
  const spawns: Vec2[] = [];
  const spawnAt: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1.6, 0], [-1.6, 0]];
  for (const [ax, az] of spawnAt) spawns.push({ x: center.x + ax * 6, z: center.z + az * 6 });

  // ロケット: 大通りの交差点と交差点の間（噴水の近くは避ける）
  const roadSpots: Vec2[] = [];
  for (let i = 0; i <= BLOCKS_PER_SIDE; i++) {
    for (let j = 0; j < BLOCKS_PER_SIDE; j++) {
      const along = (streetCenter(j) + streetCenter(j + 1)) / 2;
      roadSpots.push({ x: streetCenter(i), z: along });
      roadSpots.push({ x: along, z: streetCenter(i) });
    }
  }
  const rockets = rng
    .shuffle(roadSpots.filter((p) => Math.hypot(p.x - center.x, p.z - center.z) > 12))
    .slice(0, ROCKET_PICKUPS);

  let maxHeight = 0;
  for (const p of parts) maxHeight = Math.max(maxHeight, p.y + p.h);

  return { seed, size: TOWN_SIZE, parts, blocks, nodes, alleys, spawns, rockets, center, maxHeight };
}

/** 幅 total を n 個に分ける（間に gap をはさむ）。少しばらつかせる */
function splitSpan(rng: Rng, total: number, n: number, gap: number): number[] {
  const usable = total - gap * (n - 1);
  const weights = Array.from({ length: n }, () => rng.range(0.75, 1.25));
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => (usable * w) / sum);
}

function buildBuildings(rng: Rng, b: BlockInfo, parts: Part[], alleys: Vec2[]): void {
  const nx = rng.int(2, 3);
  const nz = rng.int(2, 3);
  const ws = splitSpan(rng, b.size, nx, ALLEY_WIDTH);
  const ds = splitSpan(rng, b.size, nz, ALLEY_WIDTH);
  // 1 区画だけ空き地（中庭）にして、行き止まりの隠れ場所を作る
  const emptyI = rng.chance(0.6) ? rng.int(0, nx * nz - 1) : -1;

  let z = b.z0;
  for (let j = 0; j < nz; j++) {
    let x = b.x0;
    for (let i = 0; i < nx; i++) {
      const w = ws[i];
      const d = ds[j];
      const idx = j * nx + i;
      if (idx === emptyI) {
        // 空き地には木箱を積む（跳んで登れる）
        const cx = x + w / 2;
        const cz = z + d / 2;
        parts.push({ kind: 'crate', shape: 'box', x: cx - 1, z: cz, y: 0, w: 1.2, d: 1.2, h: 1.2, color: '#d9a066', solid: true, sight: true });
        parts.push({ kind: 'crate', shape: 'box', x: cx + 0.4, z: cz + 0.6, y: 0, w: 1.2, d: 1.2, h: 1.2, color: '#c98b52', solid: true, sight: true });
        parts.push({ kind: 'crate', shape: 'box', x: cx - 0.3, z: cz + 0.3, y: 1.2, w: 1.2, d: 1.2, h: 1.2, color: '#d9a066', solid: true, sight: true });
      } else {
        const h = Math.round(rng.range(BUILDING_MIN_H, BUILDING_MAX_H));
        const color = rng.pick(BUILDING_COLORS);
        parts.push({ kind: 'building', shape: 'box', x: x + w / 2, z: z + d / 2, y: 0, w, d, h, color, solid: true, sight: true, windows: true });
        // 屋上の縁取り
        parts.push({ kind: 'roof', shape: 'box', x: x + w / 2, z: z + d / 2, y: h, w: w + 0.3, d: d + 0.3, h: 0.35, color: '#fff4e6', solid: true, sight: true });
        // 高い建物は上をしぼった 2 段目を載せる
        if (h > 9 && rng.chance(0.55)) {
          const tw = w * rng.range(0.45, 0.65);
          const td = d * rng.range(0.45, 0.65);
          const th = Math.round(rng.range(2, 5));
          parts.push({ kind: 'tier', shape: 'box', x: x + w / 2, z: z + d / 2, y: h + 0.35, w: tw, d: td, h: th, color: rng.pick(ROOF_COLORS), solid: true, sight: true, windows: true });
        }
      }
      // 右どなりとの間の路地
      if (i < nx - 1) alleys.push({ x: x + w + ALLEY_WIDTH / 2, z: z + d / 2 });
      x += w + ALLEY_WIDTH;
    }
    if (j < nz - 1) alleys.push({ x: b.x0 + ws[0] / 2, z: z + ds[j] + ALLEY_WIDTH / 2 });
    z += ds[j] + ALLEY_WIDTH;
  }
}

function buildPark(rng: Rng, b: BlockInfo, parts: Part[]): void {
  // 縁の生け垣（ところどころ切れていて出入りできる）
  const hedgeH = 1.0;
  const edges: [number, number, number, number][] = [
    [b.x0 + b.size / 2, b.z0 + 0.5, b.size, 1],
    [b.x0 + b.size / 2, b.z0 + b.size - 0.5, b.size, 1],
    [b.x0 + 0.5, b.z0 + b.size / 2, 1, b.size],
    [b.x0 + b.size - 0.5, b.z0 + b.size / 2, 1, b.size],
  ];
  for (const [cx, cz, w, d] of edges) {
    // 真ん中に 4 m の出入り口
    const along = w > d;
    const len = (along ? w : d) / 2 - 2;
    for (const s of [-1, 1]) {
      const off = s * (2 + len / 2);
      parts.push({
        kind: 'hedge', shape: 'box',
        x: along ? cx + off : cx, z: along ? cz : cz + off, y: 0,
        w: along ? len : w, d: along ? d : len, h: hedgeH,
        color: '#40c057', solid: true, sight: false,
      });
    }
  }
  // 木（幹は体がぶつかる・葉っぱは視線をさえぎる）
  const count = rng.int(9, 13);
  const placed: Vec2[] = [];
  for (let k = 0; k < count * 4 && placed.length < count; k++) {
    const p = { x: rng.range(b.x0 + 3, b.x0 + b.size - 3), z: rng.range(b.z0 + 3, b.z0 + b.size - 3) };
    // 真ん中の十字の小道はあける
    if (Math.abs(p.x - (b.x0 + b.size / 2)) < 1.8 || Math.abs(p.z - (b.z0 + b.size / 2)) < 1.8) continue;
    if (placed.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 3.6)) continue;
    placed.push(p);
    const trunkH = rng.range(1.8, 2.6);
    const crown = rng.range(2.8, 3.8);
    parts.push({ kind: 'trunk', shape: 'cyl', x: p.x, z: p.z, y: 0, w: 0.7, d: 0.7, h: trunkH, color: '#a0703c', solid: true, sight: false });
    parts.push({ kind: 'canopy', shape: 'box', x: p.x, z: p.z, y: trunkH, w: crown, d: crown, h: crown * 0.8, color: rng.pick(['#51cf66', '#40c057', '#69db7c', '#37b24d']), solid: false, sight: true });
  }
}

function buildArcade(rng: Rng, b: BlockInfo, parts: Part[], alleys: Vec2[]): void {
  // 真ん中を屋根付きの通りが東西（または南北）に抜け、両側にお店が並ぶ
  const alongX = rng.chance(0.5);
  const walk = 5;
  const shopDepth = (b.size - walk) / 2;
  const nShops = 3;
  const shopLens = splitSpan(rng, b.size, nShops, ALLEY_WIDTH);
  const roofY = 4.4;
  for (const side of [0, 1]) {
    let t = 0;
    for (let k = 0; k < nShops; k++) {
      const len = shopLens[k];
      const h = Math.round(rng.range(5, 8));
      const across = side === 0 ? shopDepth / 2 : b.size - shopDepth / 2;
      const along = t + len / 2;
      const cx = alongX ? b.x0 + along : b.x0 + across;
      const cz = alongX ? b.z0 + across : b.z0 + along;
      parts.push({
        kind: 'building', shape: 'box', x: cx, z: cz, y: 0,
        w: alongX ? len : shopDepth, d: alongX ? shopDepth : len, h,
        color: rng.pick(BUILDING_COLORS), solid: true, sight: true, windows: true,
      });
      if (k < nShops - 1) {
        const a = t + len + ALLEY_WIDTH / 2;
        alleys.push(alongX ? { x: b.x0 + a, z: b.z0 + across } : { x: b.x0 + across, z: b.z0 + a });
      }
      t += len + ALLEY_WIDTH;
    }
  }
  // 通りの屋根（上からの視線をさえぎる。柱で支える）
  const mid = b.size / 2;
  const roofLen = b.size + 1;
  parts.push({
    kind: 'awning', shape: 'box',
    x: alongX ? b.x0 + mid : b.x0 + mid, z: alongX ? b.z0 + mid : b.z0 + mid, y: roofY,
    w: alongX ? roofLen : walk + 0.6, d: alongX ? walk + 0.6 : roofLen, h: 0.4,
    color: rng.pick(AWNING_COLORS), solid: true, sight: true,
  });
  for (let k = 0; k <= 4; k++) {
    const a = 1 + (k / 4) * (b.size - 2);
    for (const s of [-1, 1]) {
      const off = mid + s * (walk / 2 - 0.2);
      parts.push({
        kind: 'pillar', shape: 'box',
        x: alongX ? b.x0 + a : b.x0 + off, z: alongX ? b.z0 + off : b.z0 + a, y: 0,
        w: 0.35, d: 0.35, h: roofY, color: '#f8f9fa', solid: true, sight: false,
      });
    }
  }
}

function buildPlayground(rng: Rng, b: BlockInfo, parts: Part[]): void {
  const cx = b.x0 + b.size / 2;
  const cz = b.z0 + b.size / 2;
  // 低い塀で囲った迷路のような区画（跳んで越えられる高さ）
  const wallH = 1.1;
  const n = 4;
  const cell = b.size / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (!rng.chance(0.45)) continue;
      const horiz = rng.chance(0.5);
      const x = b.x0 + (i + 0.5) * cell;
      const z = b.z0 + (j + 0.5) * cell;
      parts.push({
        kind: 'wall', shape: 'box', x, z, y: 0,
        w: horiz ? cell * 0.8 : 0.5, d: horiz ? 0.5 : cell * 0.8, h: wallH,
        color: rng.pick(['#ffd8a8', '#ffc9c9', '#d0ebff', '#d3f9d8']), solid: true, sight: false,
      });
    }
  }
  // トンネル（くぐれる。上からは見えない）
  const tx = cx + rng.range(-4, 4);
  const tz = cz + rng.range(-4, 4);
  const along = rng.chance(0.5);
  const len = 6;
  for (const s of [-1, 1]) {
    parts.push({
      kind: 'tunnel', shape: 'box',
      x: along ? tx : tx + s * 1.25, z: along ? tz + s * 1.25 : tz, y: 0,
      w: along ? len : 0.5, d: along ? 0.5 : len, h: 1.9, color: '#ff922b', solid: true, sight: true,
    });
  }
  parts.push({ kind: 'tunnel', shape: 'box', x: tx, z: tz, y: 1.9, w: along ? len : 3, d: along ? 3 : len, h: 0.4, color: '#fd7e14', solid: true, sight: true });
  // すべり台の塔（登れる段々）
  const sx = b.x0 + rng.range(4, b.size - 4);
  const sz = b.z0 + rng.range(4, b.size - 4);
  for (let k = 0; k < 4; k++) {
    parts.push({ kind: 'slide', shape: 'box', x: sx + k * 1.1, z: sz, y: 0, w: 1.1, d: 2, h: 0.5 * (k + 1), color: '#4dabf7', solid: true, sight: false });
  }
}

/**
 * x, z の地面（いちばん上の固い面）の高さ。ハヤトの浮く高さや隕石の着弾点に使う。
 * 部品の格子の索引から引くので、毎フレーム何十回呼んでも軽い。
 */
export class HeightField {
  private readonly cell = 4;
  private readonly n: number;
  private readonly grid: Part[][];
  constructor(private readonly town: TownLayout, includeNonSolidSight = true) {
    this.n = Math.ceil(town.size / this.cell);
    this.grid = Array.from({ length: this.n * this.n }, () => []);
    for (const p of town.parts) {
      if (!p.solid && !(includeNonSolidSight && p.sight)) continue;
      const hw = p.w / 2;
      const hd = (p.shape === 'cyl' ? p.w : p.d) / 2;
      const i0 = this.clampI(Math.floor((p.x - hw) / this.cell));
      const i1 = this.clampI(Math.floor((p.x + hw) / this.cell));
      const j0 = this.clampI(Math.floor((p.z - hd) / this.cell));
      const j1 = this.clampI(Math.floor((p.z + hd) / this.cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.grid[j * this.n + i].push(p);
    }
  }
  private clampI(i: number): number {
    return Math.max(0, Math.min(this.n - 1, i));
  }
  /** (x, z) を半径 r の円で調べたときの、いちばん高い面の y */
  heightAt(x: number, z: number, r = 0): number {
    const i0 = this.clampI(Math.floor((x - r) / this.cell));
    const i1 = this.clampI(Math.floor((x + r) / this.cell));
    const j0 = this.clampI(Math.floor((z - r) / this.cell));
    const j1 = this.clampI(Math.floor((z + r) / this.cell));
    let top = 0;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        for (const p of this.grid[j * this.n + i]) {
          if (p.y + p.h <= top) continue;
          if (overlapsCircle(p, x, z, r)) top = p.y + p.h;
        }
      }
    }
    return top;
  }
  /** 点が固い部品の中にあるか */
  insideSolid(x: number, y: number, z: number, r = 0): boolean {
    const i = this.clampI(Math.floor(x / this.cell));
    const j = this.clampI(Math.floor(z / this.cell));
    for (const p of this.grid[j * this.n + i]) {
      if (!p.solid) continue;
      if (y < p.y || y > p.y + p.h) continue;
      if (overlapsCircle(p, x, z, r)) return true;
    }
    return false;
  }
  get layout(): TownLayout {
    return this.town;
  }
}

/** 部品の床の形（箱・円柱）が、点 (x, z) を中心とする半径 r の円と重なるか */
export function overlapsCircle(p: Part, x: number, z: number, r: number): boolean {
  if (p.shape === 'cyl') return Math.hypot(x - p.x, z - p.z) < p.w / 2 + r;
  const dx = Math.max(Math.abs(x - p.x) - p.w / 2, 0);
  const dz = Math.max(Math.abs(z - p.z) - p.d / 2, 0);
  return dx * dx + dz * dz < r * r || (dx === 0 && dz === 0);
}
