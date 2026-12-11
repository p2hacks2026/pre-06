import { useLayoutEffect, useRef } from "react";
import * as THREE from "three";
import { PX_PER_METER } from "../../../app/src/stage";
import type { Baked } from "./bake";
import { STAGE } from "./bake";
import { HEIGHT, WIDTH, viewOf, type Cam } from "./camera";

// 3D は画面に置かない canvas に描いてから、見える 2D の canvas へ写す。
// WebGL の canvas をそのまま置くと、ソフトウェアの描画（swangle）で、描き終わる前のコマが写ることがあった
let gl: { renderer: THREE.WebGLRenderer; camera: THREE.OrthographicCamera } | null = null;
function getGl() {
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

/** 焼き出したネムを、frame コマ目のポーズで、cam の範囲を写して描く */
export const NemuCanvas: React.FC<{ baked: Baked; frame: number; cam: Cam }> = ({ baked, frame, cam }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const { renderer, camera } = getGl();
    const v = viewOf(cam);
    camera.left = v.left / PX_PER_METER;
    camera.right = (v.left + v.w) / PX_PER_METER;
    camera.top = (STAGE.height - v.top) / PX_PER_METER;
    camera.bottom = (STAGE.height - v.top - v.h) / PX_PER_METER;
    camera.updateProjectionMatrix();
    baked.pose(Math.min(frame, baked.frames - 1));
    renderer.render(baked.scene, camera);
    const g = canvas.current!.getContext("2d")!;
    g.clearRect(0, 0, WIDTH, HEIGHT);
    g.drawImage(renderer.domElement, 0, 0);
  });
  return <canvas ref={canvas} width={WIDTH} height={HEIGHT} style={{ position: "absolute", inset: 0, width: WIDTH, height: HEIGHT }} />;
};
