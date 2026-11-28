/**
 * キャンバスに描いて作るテクスチャ（画像ファイルを持たない）。
 * 粒子の丸・星・ハート・隕石の印・ぼかした影など。
 */
import { DynamicTexture, Texture, type Scene } from '@babylonjs/core';

const cache = new WeakMap<Scene, Map<string, DynamicTexture>>();

function make(scene: Scene, key: string, size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): DynamicTexture {
  let m = cache.get(scene);
  if (!m) {
    m = new Map();
    cache.set(scene, m);
  }
  const hit = m.get(key);
  if (hit) return hit;
  const tex = new DynamicTexture(`tex-${key}`, { width: size, height: size }, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  const g = tex.getContext() as unknown as CanvasRenderingContext2D;
  g.clearRect(0, 0, size, size);
  draw(g, size);
  tex.hasAlpha = true;
  tex.update(true);
  m.set(key, tex);
  return tex;
}

/** ふんわりした丸（粒子・光） */
export function softDot(scene: Scene): DynamicTexture {
  return make(scene, 'dot', 64, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.4, 'rgba(255,255,255,0.8)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, s, s);
  });
}

/** もくもくの煙 */
export function puff(scene: Scene): DynamicTexture {
  return make(scene, 'puff', 64, (g, s) => {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const x = s / 2 + Math.cos(a) * s * 0.16;
      const y = s / 2 + Math.sin(a) * s * 0.16;
      const r = g.createRadialGradient(x, y, 0, x, y, s * 0.3);
      r.addColorStop(0, 'rgba(255,255,255,0.9)');
      r.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = r;
      g.fillRect(0, 0, s, s);
    }
  });
}

/** 縁取りした星（スタンの頭の上・きらきら） */
export function star(scene: Scene): DynamicTexture {
  return make(scene, 'star', 128, (g, s) => {
    g.translate(s / 2, s / 2);
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? s * 0.42 : s * 0.19;
      const a = -Math.PI / 2 + (i / 10) * Math.PI * 2;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    g.lineJoin = 'round';
    g.lineWidth = s * 0.07;
    g.strokeStyle = '#1d2546';
    g.stroke();
    g.fillStyle = '#ffd43b';
    g.fill();
  });
}

/** 縁取りしたハート */
export function heart(scene: Scene): DynamicTexture {
  return make(scene, 'heart', 128, (g, s) => {
    const path = (): void => {
      g.beginPath();
      g.moveTo(s * 0.5, s * 0.86);
      g.bezierCurveTo(s * 0.1, s * 0.6, s * 0.04, s * 0.34, s * 0.2, s * 0.2);
      g.bezierCurveTo(s * 0.34, s * 0.08, s * 0.47, s * 0.16, s * 0.5, s * 0.28);
      g.bezierCurveTo(s * 0.53, s * 0.16, s * 0.66, s * 0.08, s * 0.8, s * 0.2);
      g.bezierCurveTo(s * 0.96, s * 0.34, s * 0.9, s * 0.6, s * 0.5, s * 0.86);
      g.closePath();
    };
    path();
    g.lineJoin = 'round';
    g.lineWidth = s * 0.08;
    g.strokeStyle = '#1d2546';
    g.stroke();
    g.fillStyle = '#ff5a7a';
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.7)';
    g.beginPath();
    g.ellipse(s * 0.3, s * 0.3, s * 0.07, s * 0.05, -0.6, 0, Math.PI * 2);
    g.fill();
  });
}

/** 隕石の落ちる所の赤い四角の印 */
export function marker(scene: Scene): DynamicTexture {
  return make(scene, 'marker', 128, (g, s) => {
    g.strokeStyle = '#ff2d2d';
    g.lineWidth = s * 0.08;
    g.strokeRect(s * 0.08, s * 0.08, s * 0.84, s * 0.84);
    g.fillStyle = 'rgba(255,45,45,0.28)';
    g.fillRect(s * 0.08, s * 0.08, s * 0.84, s * 0.84);
    g.lineWidth = s * 0.06;
    g.beginPath();
    g.moveTo(s * 0.3, s * 0.3);
    g.lineTo(s * 0.7, s * 0.7);
    g.moveTo(s * 0.7, s * 0.3);
    g.lineTo(s * 0.3, s * 0.7);
    g.stroke();
  });
}

/** 足もとの丸い影 */
export function blobShadow(scene: Scene): DynamicTexture {
  return make(scene, 'blob', 64, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    r.addColorStop(0, 'rgba(20,24,60,0.55)');
    r.addColorStop(0.6, 'rgba(20,24,60,0.3)');
    r.addColorStop(1, 'rgba(20,24,60,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, s, s);
  });
}

/** 焦げ跡 */
export function scorch(scene: Scene): DynamicTexture {
  return make(scene, 'scorch', 128, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    r.addColorStop(0, 'rgba(30,20,20,0.85)');
    r.addColorStop(0.5, 'rgba(50,30,25,0.5)');
    r.addColorStop(1, 'rgba(50,30,25,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, s, s);
  });
}

/** ミサイルの壁（下が濃く、上へ透ける縦の縞） */
export function zoneWall(scene: Scene): DynamicTexture {
  return make(scene, 'zone', 128, (g, s) => {
    const lg = g.createLinearGradient(0, s, 0, 0);
    lg.addColorStop(0, 'rgba(255,40,60,0.75)');
    lg.addColorStop(1, 'rgba(255,40,60,0)');
    g.fillStyle = lg;
    g.fillRect(0, 0, s, s);
    g.fillStyle = 'rgba(255,255,255,0.18)';
    for (let x = 0; x < s; x += 32) g.fillRect(x, 0, 12, s);
  });
}
