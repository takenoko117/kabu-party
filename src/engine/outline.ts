/**
 * まんがっぽい黒いふちどり（裏返しの殻）。
 * 形を法線の向きへ少しふくらませて、その裏面だけを黒く描く。表には何も重ねないので、顔の目や口を隠さない。
 * （Babylon の renderOutline は表側にも深さを書くので、顔のパーツが消えてしまう）
 */
import { Color3, Material, MaterialPluginBase, StandardMaterial, type Scene } from '@babylonjs/core';
import { INK } from './Stage3D';

/** 次に作る InflatePlugin の太さ（親のコンストラクタの中で getCustomCode が呼ばれるので、先に置いておく） */
let pendingWidth = 0.03;

/** 頂点を法線の向きへふくらませる。骨やモーフで動かす前にふくらませるので、動いてもずれない */
class InflatePlugin extends MaterialPluginBase {
  private readonly width: number;

  constructor(material: Material) {
    super(material, 'Inflate', 200, { INFLATE: false });
    this.width = pendingWidth;
    this._enable(true);
  }

  override prepareDefines(defines: Record<string, unknown>): void {
    defines.INFLATE = true;
  }

  override getClassName(): string {
    return 'InflatePlugin';
  }

  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType !== 'vertex') return null;
    const w = (this.width ?? pendingWidth).toFixed(4);
    return { CUSTOM_VERTEX_UPDATE_POSITION: `positionUpdated += normalUpdated * ${w};` };
  }
}

const cache = new WeakMap<Scene, Map<string, StandardMaterial>>();

/**
 * ふちどりの材質（シーンと太さごとに 1 つ）。width は模型の座標での太さ。
 * これを付けた殻の模型には `sideOrientation` で裏面だけを描くよう指定すること（outlineShell を使う）。
 */
export function outlineMaterial(scene: Scene, width: number, color: Color3 = INK): StandardMaterial {
  let byKey = cache.get(scene);
  if (!byKey) {
    byKey = new Map();
    cache.set(scene, byKey);
  }
  const key = `${width.toFixed(4)}-${color.toHexString()}`;
  const had = byKey.get(key);
  if (had) return had;
  const m = new StandardMaterial(`outline-${key}`, scene);
  // 法線を使うので光の計算は残し、色は黒にして自分で光らせる
  m.diffuseColor = Color3.Black();
  m.specularColor = Color3.Black();
  m.emissiveColor = color;
  m.backFaceCulling = true;
  pendingWidth = width;
  new InflatePlugin(m);
  byKey.set(key, m);
  return m;
}

/**
 * 殻の模型を裏面だけ描くようにする。glTF から読んだ模型は左右が反転して置かれる（行列式が負）ので、
 * 反転しているかどうかで表と裏の決め方を変える。
 */
export function setBackOnly(mesh: { sideOrientation: number }, mirrored: boolean): void {
  mesh.sideOrientation = mirrored ? Material.CounterClockWiseSideOrientation : Material.ClockWiseSideOrientation;
}
