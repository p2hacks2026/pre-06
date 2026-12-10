// 柵の試験物（要望38）。本番のデスクトップに柵と分かるものはまだないので、デバッグの「柵をまたぐ」のときだけ出す。
import * as THREE from "three";

export const FENCE_HEIGHT = 0.13;

/** 低い柵を、x（メートル）・床の高さ y に置く。返した関数で消す */
export function placeFence(scene: THREE.Scene, x: number, y: number, height = FENCE_HEIGHT): () => void {
  const group = new THREE.Group();
  const wood = new THREE.MeshBasicMaterial({ color: 0xb79bd8 });
  const dark = new THREE.MeshBasicMaterial({ color: 0x8468ad });
  const parts: THREE.BufferGeometry[] = [];
  const bar = (w: number, h: number, d: number, px: number, py: number, pz: number, m: THREE.Material) => {
    const g = new THREE.BoxGeometry(w, h, d);
    parts.push(g);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(px, py, pz);
    group.add(mesh);
  };
  for (const z of [-0.2, 0.2]) bar(0.025, height, 0.025, 0, height / 2, z, dark);
  for (const k of [0.45, 0.9]) bar(0.014, 0.022, 0.46, 0, height * k, 0, wood);
  // 真横からだと 1 本の棒に見えるので、少しだけ斜めに置く
  group.rotation.y = 0.2;
  group.position.set(x, y, 0);
  scene.add(group);
  return () => {
    scene.remove(group);
    for (const g of parts) g.dispose();
    wood.dispose();
    dark.dispose();
  };
}
