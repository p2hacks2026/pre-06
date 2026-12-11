import * as THREE from "three";
import { HEIGHT, WIDTH } from "./camera";

// 3D は画面に置かない canvas に描いてから、見える 2D の canvas へ写す。
// WebGL の canvas をそのまま置くと、ソフトウェアの描画（swangle）で、描き終わる前のコマが写ることがあった
let gl: { renderer: THREE.WebGLRenderer; camera: THREE.OrthographicCamera } | null = null;
export function getGl() {
  if (gl) return gl;
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, stencil: true, preserveDrawingBuffer: true });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(1);
  renderer.setSize(WIDTH, HEIGHT, false);
  renderer.localClippingEnabled = true;
  const camera = new THREE.OrthographicCamera(0, 1, 1, 0, 0.1, 100);
  camera.position.z = 10;
  gl = { renderer, camera };
  return gl;
}
