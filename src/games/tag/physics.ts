/**
 * 鬼ごっこの物理（Rapier）。町の部品を静的なコライダーにし、
 * かぶくん・青鬼をキャラクターコントローラーで動かす。視線（レイ）もここで調べる。
 *
 * 当たりのグループ:
 *  - SOLID: 体がぶつかる（建物・塀・幹など）
 *  - SIGHT: ハヤトの視線をさえぎる（建物・葉っぱ・屋根など）
 *  - ACTOR: かぶくん・青鬼（町の部品とだけ当たり判定を取る。人どうしは sim で押し合う）
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { PLAYER_HALF_HEIGHT, PLAYER_RADIUS, STEP_HEIGHT, BLUE_RADIUS } from './config';
import { HeightField, type TownLayout } from './town';

export const GROUP_SOLID = 0x0001;
export const GROUP_SIGHT = 0x0002;
export const GROUP_ACTOR = 0x0004;

/** membership（上位 16 ビット）と filter（下位 16 ビット）から InteractionGroups を作る */
function groups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}
/** 問い合わせ用: SOLID を持つコライダーだけを対象にする */
const QUERY_SOLID = groups(0xffff, GROUP_SOLID);
const QUERY_SIGHT = groups(0xffff, GROUP_SIGHT);

let initPromise: Promise<void> | null = null;
/** Rapier（WASM）の読み込み。何度呼んでも 1 回だけ */
export function initRapier(): Promise<void> {
  initPromise ??= RAPIER.init();
  return initPromise;
}

export interface MoveResult {
  x: number;
  y: number;
  z: number;
  grounded: boolean;
}

export class TagPhysics {
  readonly world: RAPIER.World;
  readonly heights: HeightField;
  private readonly playerCtl: RAPIER.KinematicCharacterController;
  private readonly blueCtl: RAPIER.KinematicCharacterController;
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });

  /** initRapier() を待ってから作ること */
  constructor(readonly town: TownLayout) {
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.heights = new HeightField(town);

    for (const p of town.parts) {
      const member = (p.solid ? GROUP_SOLID : 0) | (p.sight ? GROUP_SIGHT : 0);
      if (!member) continue;
      const desc =
        p.shape === 'cyl'
          ? RAPIER.ColliderDesc.cylinder(p.h / 2, p.w / 2)
          : RAPIER.ColliderDesc.cuboid(p.w / 2, p.h / 2, p.d / 2);
      desc.setTranslation(p.x, p.y + p.h / 2, p.z).setCollisionGroups(groups(member, 0xffff));
      if (!p.solid) desc.setSensor(true);
      this.world.createCollider(desc);
    }
    // 地面と島の縁の見えない壁
    const s = town.size;
    const ground = RAPIER.ColliderDesc.cuboid(s, 1, s).setTranslation(s / 2, -1, s / 2);
    ground.setCollisionGroups(groups(GROUP_SOLID, 0xffff));
    this.world.createCollider(ground);
    const wallH = 80;
    const walls: [number, number, number, number][] = [
      [s / 2, -0.5, s + 2, 1],
      [s / 2, s + 0.5, s + 2, 1],
      [-0.5, s / 2, 1, s + 2],
      [s + 0.5, s / 2, 1, s + 2],
    ];
    for (const [x, z, w, d] of walls) {
      const desc = RAPIER.ColliderDesc.cuboid(w / 2, wallH / 2, d / 2).setTranslation(x, wallH / 2, z);
      desc.setCollisionGroups(groups(GROUP_SOLID, 0xffff));
      this.world.createCollider(desc);
    }
    // 問い合わせの索引を作るために 1 回だけ進める（動く剛体はないので以後は不要）
    this.world.step();

    this.playerCtl = this.makeController(town.stepHeight ?? STEP_HEIGHT);
    this.blueCtl = this.makeController(1.25);
  }

  private makeController(step: number): RAPIER.KinematicCharacterController {
    const c = this.world.createCharacterController(0.02);
    c.setUp({ x: 0, y: 1, z: 0 });
    c.enableAutostep(step, 0.25, false);
    c.enableSnapToGround(0.3);
    c.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    c.setMinSlopeSlideAngle((60 * Math.PI) / 180);
    c.setSlideEnabled(true);
    return c;
  }

  /** かぶくんのカプセル（足もとが y） */
  addPlayer(x: number, y: number, z: number): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.capsule(PLAYER_HALF_HEIGHT, PLAYER_RADIUS)
      .setTranslation(x, y + PLAYER_HALF_HEIGHT + PLAYER_RADIUS, z)
      .setCollisionGroups(groups(GROUP_ACTOR, 0));
    return this.world.createCollider(desc);
  }

  /** 青鬼の球（足もとが y） */
  addBlue(x: number, y: number, z: number): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.ball(BLUE_RADIUS)
      .setTranslation(x, y + BLUE_RADIUS, z)
      .setCollisionGroups(groups(GROUP_ACTOR, 0));
    return this.world.createCollider(desc);
  }

  removeCollider(c: RAPIER.Collider): void {
    this.world.removeCollider(c, false);
  }

  /**
   * 足もとの位置 (x, y, z) にいる体を (dx, dy, dz) だけ動かそうとしたときの、実際の足もとの位置。
   * centerOffset は足もとからコライダーの中心までの高さ。
   */
  move(kind: 'player' | 'blue', c: RAPIER.Collider, x: number, y: number, z: number, dx: number, dy: number, dz: number, centerOffset: number): MoveResult {
    const ctl = kind === 'player' ? this.playerCtl : this.blueCtl;
    c.setTranslation({ x, y: y + centerOffset, z });
    ctl.computeColliderMovement(c, { x: dx, y: dy, z: dz }, undefined, QUERY_SOLID);
    const m = ctl.computedMovement();
    const nx = x + m.x;
    const ny = y + m.y;
    const nz = z + m.z;
    c.setTranslation({ x: nx, y: ny + centerOffset, z: nz });
    return { x: nx, y: ny, z: nz, grounded: ctl.computedGrounded() };
  }

  /** a から b へのレイが固い部品に当たる割合（0〜1）。当たらなければ null */
  raySolid(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number | null {
    return this.cast(ax, ay, az, bx, by, bz, QUERY_SOLID);
  }

  /** a から b が見通せるか（視線をさえぎる部品がない） */
  clearSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    return this.cast(ax, ay, az, bx, by, bz, QUERY_SIGHT) === null;
  }

  private cast(ax: number, ay: number, az: number, bx: number, by: number, bz: number, filter: number): number | null {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return null;
    this.ray.origin = { x: ax, y: ay, z: az };
    this.ray.dir = { x: dx / len, y: dy / len, z: dz / len };
    // センサー（葉っぱ）も視線の問い合わせでは拾う
    const hit = this.world.castRay(this.ray, len, true, undefined, filter);
    return hit ? hit.timeOfImpact / len : null;
  }

  dispose(): void {
    this.world.free();
  }
}
