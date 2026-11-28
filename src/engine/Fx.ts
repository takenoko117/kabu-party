/**
 * 粒子の演出（Babylon の ParticleSystem）。爆発・火花・土ぼこり・きらきら・紙吹雪・煙の尾など。
 * 同じ種類の粒子は数個の使い回しで、呼ばれるたびに場所を変えて一気に出す。
 */
import {
  Color4,
  ParticleSystem,
  Vector3,
  type AbstractMesh,
  type Scene,
  type Texture,
} from '@babylonjs/core';
import { puff, softDot, star } from './textures';

export type BurstKind = 'fire' | 'smoke' | 'spark' | 'dust' | 'sparkle' | 'confetti' | 'pow' | 'shock';

interface BurstDef {
  tex: 'dot' | 'puff' | 'star';
  count: number;
  life: [number, number];
  size: [number, number];
  speed: [number, number];
  colors: [Color4, Color4, Color4];
  gravity: number;
  additive: boolean;
  /** 出る向き（上向きの強さ） */
  up: number;
  spread: number;
  drag?: number;
}

const DEFS: Record<BurstKind, BurstDef> = {
  fire: {
    tex: 'dot', count: 60, life: [0.25, 0.6], size: [0.8, 2.4], speed: [4, 12],
    colors: [new Color4(1, 0.95, 0.5, 1), new Color4(1, 0.45, 0.1, 1), new Color4(0.6, 0.1, 0.05, 0)],
    gravity: 2, additive: true, up: 0.4, spread: 1,
  },
  smoke: {
    tex: 'puff', count: 26, life: [0.9, 1.8], size: [1.4, 3.2], speed: [1.5, 4],
    colors: [new Color4(0.55, 0.52, 0.58, 0.8), new Color4(0.75, 0.74, 0.8, 0.5), new Color4(0.9, 0.9, 0.95, 0)],
    gravity: -2.5, additive: false, up: 0.7, spread: 1, drag: 0.9,
  },
  spark: {
    tex: 'dot', count: 18, life: [0.15, 0.4], size: [0.15, 0.35], speed: [5, 12],
    colors: [new Color4(1, 0.9, 0.95, 1), new Color4(1, 0.3, 0.45, 1), new Color4(1, 0.1, 0.2, 0)],
    gravity: 12, additive: true, up: 0.3, spread: 1,
  },
  dust: {
    tex: 'puff', count: 10, life: [0.4, 0.8], size: [0.5, 1.1], speed: [1.5, 3.5],
    colors: [new Color4(1, 1, 1, 0.75), new Color4(0.95, 0.93, 0.9, 0.45), new Color4(0.9, 0.9, 0.9, 0)],
    gravity: -0.5, additive: false, up: 0.1, spread: 1, drag: 0.85,
  },
  sparkle: {
    tex: 'star', count: 14, life: [0.5, 0.9], size: [0.25, 0.5], speed: [2, 5],
    colors: [new Color4(1, 1, 0.7, 1), new Color4(1, 0.85, 0.3, 1), new Color4(1, 0.8, 0.2, 0)],
    gravity: -1, additive: false, up: 0.9, spread: 0.7,
  },
  confetti: {
    tex: 'dot', count: 80, life: [1.2, 2.2], size: [0.2, 0.4], speed: [6, 12],
    colors: [new Color4(1, 0.4, 0.5, 1), new Color4(0.3, 0.7, 1, 1), new Color4(1, 0.85, 0.2, 1)],
    gravity: 9, additive: false, up: 1, spread: 0.6,
  },
  pow: {
    tex: 'star', count: 10, life: [0.25, 0.45], size: [0.35, 0.7], speed: [5, 9],
    colors: [new Color4(1, 1, 1, 1), new Color4(1, 0.9, 0.3, 1), new Color4(1, 0.8, 0.2, 0)],
    gravity: 0, additive: false, up: 0.2, spread: 1,
  },
  shock: {
    tex: 'dot', count: 40, life: [0.2, 0.35], size: [0.6, 1.2], speed: [14, 22],
    colors: [new Color4(1, 1, 1, 0.9), new Color4(1, 0.8, 0.6, 0.6), new Color4(1, 0.6, 0.4, 0)],
    gravity: 0, additive: true, up: 0, spread: 1,
  },
};

const POOL = 4;

export class Fx {
  private readonly pools = new Map<BurstKind, { list: ParticleSystem[]; next: number }>();
  private readonly trails: ParticleSystem[] = [];

  constructor(private readonly scene: Scene) {
    for (const kind of Object.keys(DEFS) as BurstKind[]) {
      const list: ParticleSystem[] = [];
      for (let i = 0; i < POOL; i++) list.push(this.makeBurst(DEFS[kind]));
      this.pools.set(kind, { list, next: 0 });
    }
  }

  private tex(name: BurstDef['tex']): Texture {
    return name === 'puff' ? puff(this.scene) : name === 'star' ? star(this.scene) : softDot(this.scene);
  }

  private makeBurst(d: BurstDef): ParticleSystem {
    const ps = new ParticleSystem('burst', d.count * 2, this.scene);
    ps.particleTexture = this.tex(d.tex);
    ps.emitter = new Vector3(0, -100, 0);
    ps.createSphereEmitter(0.3, d.spread);
    ps.minLifeTime = d.life[0];
    ps.maxLifeTime = d.life[1];
    ps.minSize = d.size[0];
    ps.maxSize = d.size[1];
    ps.minEmitPower = d.speed[0];
    ps.maxEmitPower = d.speed[1];
    ps.color1 = d.colors[0];
    ps.color2 = d.colors[1];
    ps.colorDead = d.colors[2];
    ps.gravity = new Vector3(0, -d.gravity, 0);
    ps.blendMode = d.additive ? ParticleSystem.BLENDMODE_ADD : ParticleSystem.BLENDMODE_STANDARD;
    ps.minAngularSpeed = -3;
    ps.maxAngularSpeed = 3;
    ps.minInitialRotation = 0;
    ps.maxInitialRotation = Math.PI * 2;
    ps.emitRate = 0;
    ps.updateSpeed = 1 / 60;
    if (d.drag) ps.addVelocityGradient(0, 1).addVelocityGradient(1, d.drag * 0.3);
    if (d.up) {
      ps.direction1 = new Vector3(-1, d.up * 2, -1);
      ps.direction2 = new Vector3(1, d.up * 2 + 0.5, 1);
    }
    ps.start();
    return ps;
  }

  /** その場所に一気に粒子を出す（scale で数と大きさを変える） */
  burst(kind: BurstKind, x: number, y: number, z: number, scale = 1): void {
    const pool = this.pools.get(kind)!;
    const ps = pool.list[pool.next];
    pool.next = (pool.next + 1) % pool.list.length;
    (ps.emitter as Vector3).set(x, y, z);
    const d = DEFS[kind];
    ps.minSize = d.size[0] * scale;
    ps.maxSize = d.size[1] * scale;
    ps.minEmitPower = d.speed[0] * Math.sqrt(scale);
    ps.maxEmitPower = d.speed[1] * Math.sqrt(scale);
    ps.manualEmitCount = Math.round(d.count * Math.min(2, scale));
  }

  /** 爆発（火・煙・衝撃） */
  explosion(x: number, y: number, z: number, scale = 1): void {
    this.burst('shock', x, y, z, scale);
    this.burst('fire', x, y, z, scale);
    this.burst('smoke', x, y + 0.5, z, scale);
  }

  /** 物の後ろに出し続ける煙・火の尾 */
  trail(emitter: AbstractMesh, fire: boolean, size = 1): ParticleSystem {
    const ps = new ParticleSystem('trail', 300, this.scene);
    ps.particleTexture = fire ? softDot(this.scene) : puff(this.scene);
    ps.emitter = emitter;
    ps.createPointEmitter(new Vector3(-0.1, -0.1, -0.1), new Vector3(0.1, 0.1, 0.1));
    ps.minLifeTime = fire ? 0.15 : 0.5;
    ps.maxLifeTime = fire ? 0.35 : 1.0;
    ps.minSize = 0.3 * size;
    ps.maxSize = 0.8 * size;
    ps.minEmitPower = 0.2;
    ps.maxEmitPower = 0.8;
    ps.emitRate = fire ? 120 : 60;
    ps.color1 = fire ? new Color4(1, 0.9, 0.4, 1) : new Color4(0.95, 0.95, 1, 0.7);
    ps.color2 = fire ? new Color4(1, 0.4, 0.1, 1) : new Color4(0.8, 0.8, 0.85, 0.5);
    ps.colorDead = fire ? new Color4(0.5, 0.1, 0, 0) : new Color4(0.9, 0.9, 0.95, 0);
    ps.blendMode = fire ? ParticleSystem.BLENDMODE_ADD : ParticleSystem.BLENDMODE_STANDARD;
    ps.gravity = new Vector3(0, fire ? 0 : 1, 0);
    ps.start();
    this.trails.push(ps);
    return ps;
  }

  stopTrail(ps: ParticleSystem): void {
    ps.stop();
    ps.emitter = (ps.emitter as AbstractMesh).position?.clone?.() ?? ps.emitter;
    const i = this.trails.indexOf(ps);
    if (i >= 0) this.trails.splice(i, 1);
    setTimeout(() => {
      try {
        ps.dispose();
      } catch {
        // シーンごと捨てられたあと
      }
    }, 1500);
  }

  dispose(): void {
    for (const p of this.pools.values()) for (const ps of p.list) ps.dispose();
    for (const t of this.trails) t.dispose();
  }
}
