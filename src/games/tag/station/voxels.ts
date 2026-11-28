/**
 * 岐阜駅のステージを組み立てるためのブロック（ボクセル）。参照元のゲームのブロックの番号と色をそのまま使う。
 * 組み立てたあとは、物理用の箱（stationLayout.ts）と描画用の面（engine/VoxelMesh.ts）に焼き直す。
 */

export const B = {
  AIR: 0,
  BEDROCK: 1,
  STONE: 2,
  DIRT: 3,
  GRASS: 4,
  SAND: 5,
  WATER: 6,
  ASPHALT: 7,
  ROAD_LINE: 8,
  SIDEWALK: 9,
  CONCRETE: 10,
  CONCRETE_DARK: 11,
  BRICK: 12,
  GLASS: 13,
  WOOD: 14,
  LEAVES: 15,
  METAL: 16,
  ROOF: 17,
  PLASTER: 18,
  ROOF_RED: 19,
  LAMP: 20,
  WALL_BLUE: 21,
  WALL_TAN: 22,
  WALL_GREEN: 23,
  PLANK: 24,
  SNOW: 25,
  /** 金（信長像） */
  GOLD: 26,
  /** 瓦 */
  TILE: 27,
} as const;

/**
 * ブロックの色（添字が番号）。参照元より少しだけ明るく、おもちゃの町に合わせる。
 */
export const BLOCK_COLORS: readonly number[] = [
  0x000000, // 空気
  0x2b2b30, // 岩盤
  0x8a8d94, // 石
  0x8a5e3a, // 土
  0x6cc04a, // 草
  0xe6d49a, // 砂
  0x4c95ec, // 水
  0x4a4d55, // アスファルト
  0xf2eee2, // 白線
  0xc7c1b6, // 歩道
  0xd3d0c8, // コンクリート
  0x7b7f88, // 黒いコンクリート
  0xc0623f, // レンガ
  0xa9def5, // ガラス
  0x7e5636, // 木
  0x4fae45, // 葉
  0xaab4bf, // 鉄
  0x6a6e78, // 屋上
  0xf4efe2, // 白壁
  0xd2533a, // 赤い屋根
  0xffe08a, // 街灯
  0x6b93c4, // 青い壁
  0xe0bb78, // 黄土の壁
  0x84b87d, // 緑の壁
  0xcf9c5e, // 板
  0xf6f8fa, // 雪
  0xf2c53d, // 金
  0x46506a, // 瓦
];

/** 当たり判定があるか（空気と水以外） */
export function isSolid(id: number): boolean {
  return id !== B.AIR && id !== B.WATER;
}

/** 光るブロック（夜でなくても少し光らせる） */
export function isGlowing(id: number): boolean {
  return id === B.LAMP || id === B.GOLD;
}

export interface V3 {
  x: number;
  y: number;
  z: number;
}

/** ブロックの箱。x が東、y が上、z が南。範囲外は空気（y < 0 は岩盤） */
export class VoxelGrid {
  readonly data: Uint8Array;

  constructor(
    readonly sizeX: number,
    readonly sizeY: number,
    readonly sizeZ: number,
  ) {
    this.data = new Uint8Array(sizeX * sizeY * sizeZ);
  }

  inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.sizeX && y < this.sizeY && z < this.sizeZ;
  }

  index(x: number, y: number, z: number): number {
    return x + this.sizeX * (z + this.sizeZ * y);
  }

  get(x: number, y: number, z: number): number {
    if (y < 0) return B.BEDROCK;
    if (!this.inBounds(x, y, z)) return B.AIR;
    return this.data[this.index(x, y, z)];
  }

  solidAt(x: number, y: number, z: number): boolean {
    return isSolid(this.get(x, y, z));
  }

  /** 組み立て中の書き込み */
  setRaw(x: number, y: number, z: number, id: number): void {
    if (!this.inBounds(x, y, z)) return;
    this.data[this.index(x, y, z)] = id;
  }

  /** 列のいちばん上の固いブロックの y（無ければ -1） */
  topSolidY(x: number, z: number, fromY = this.sizeY - 1): number {
    if (x < 0 || z < 0 || x >= this.sizeX || z >= this.sizeZ) return -1;
    for (let y = Math.min(fromY, this.sizeY - 1); y >= 0; y--) {
      if (isSolid(this.data[this.index(x, y, z)])) return y;
    }
    return -1;
  }
}
