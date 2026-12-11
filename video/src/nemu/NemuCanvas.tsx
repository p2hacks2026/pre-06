import { useLayoutEffect, useRef } from "react";
import { PX_PER_METER } from "../../../app/src/stage";
import type { Baked } from "./bake";
import { STAGE } from "./bake";
import { HEIGHT, WIDTH, viewOf, type Cam } from "./camera";
import { getGl } from "./gl";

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
