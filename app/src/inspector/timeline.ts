import type { VRM } from "@pixiv/three-vrm";
import type { Material, Mesh, Object3D } from "three";
import type { Actor } from "../actor";

export const FPS = 30;
const STRIDE = 11; // position (3), quaternion (4), scale (3), visible

/**
 * 本体の物理とポーズを固定刻みで一度だけ計算する。逆送りや手動編集は計算済みの姿勢にだけ適用する。
 * onFrame は各コマを進めたあと・姿勢を記録する前に呼ぶ（動画づくり video/ が、そのコマで指示を送ったり頭の位置を控えたりする）
 */
export async function record(actor: Actor, root: Object3D, vrm: VRM, seconds: number, onFrame?: (frame: number) => void) {
  const nodes: Object3D[] = [];
  const known = new Set<Object3D>();
  const materials = new Set<Material>();
  const expressions = vrm.expressionManager?.expressions ?? [];
  const frames: { transforms: Float32Array; weights: number[]; morphs: Map<Mesh, number[]>; opacity: number[] }[] = [];
  const last = Math.round(seconds * FPS);
  for (let frame = 0; frame <= last; frame++) {
    if (frame) actor.update(1 / FPS);
    onFrame?.(frame);
    // 小道具には、動きの途中で初めて作られるものもある。
    root.traverse(node => {
      if (known.has(node)) return;
      known.add(node);
      nodes.push(node);
      const material = (node as Mesh).material;
      if (material) for (const m of [material].flat()) materials.add(m);
    });
    const transforms = new Float32Array(nodes.length * STRIDE);
    nodes.forEach((node, index) => {
      const offset = index * STRIDE;
      node.position.toArray(transforms, offset);
      node.quaternion.toArray(transforms, offset + 3);
      node.scale.toArray(transforms, offset + 7);
      transforms[offset + 10] = Number(node.visible && (node === root || node.parent !== null));
    });
    // 形のキー（morph）も控える。コートの形を腕に合わせる（coat.ts）・首にかけたヘッドホンなどは、骨ではなく形のキーで動く
    const morphs = new Map<Mesh, number[]>();
    for (const node of nodes) {
      const influences = (node as Mesh).morphTargetInfluences;
      if (influences?.length) morphs.set(node as Mesh, influences.slice());
    }
    frames.push({ morphs, transforms, weights: expressions.map(e => e.weight), opacity: Array.from(materials, m => m.opacity) });
    if (frame % 12 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return (frame: number) => {
    const { transforms, weights, opacity, morphs } = frames[frame];
    nodes.forEach((node, index) => {
      const offset = index * STRIDE;
      node.visible = transforms[offset + 10] === 1;
      if (offset >= transforms.length) return;
      node.position.fromArray(transforms, offset);
      node.quaternion.fromArray(transforms, offset + 3);
      node.scale.fromArray(transforms, offset + 7);
      // ゆれの骨（spring bone）は matrixAutoUpdate が切ってあり、位置と向きを戻しただけでは描く形が変わらない
      if (!node.matrixAutoUpdate) node.updateMatrix();
    });
    expressions.forEach((e, index) => { e.weight = weights[index]; });
    vrm.expressionManager?.update();
    // 表情も形のキーで動くので、表情を当てたあとに、控えた形のキーをそのまま戻す
    for (const [mesh, values] of morphs) {
      const influences = mesh.morphTargetInfluences!;
      for (let i = 0; i < values.length; i++) influences[i] = values[i];
    }
    let index = 0;
    for (const m of materials) m.opacity = opacity[index++] ?? 1;
  };
}
