import * as THREE from "three";
import { PX_PER_METER } from "./stage";

export type CuePose = { progress: number; raised: boolean; flip: number };

export function cueBoardLayout(height: number, cue: CuePose) {
  const k = cue.progress;
  return {
    width: height * (cue.raised ? 0.34 : 0.48),
    height: height * (cue.raised ? 0.48 : 0.30),
    x: height * (0.15 * (1 - k) - (cue.raised ? 0.29 : 0) * k),
    y: height * (0.40 * (1 - k) + (cue.raised ? 0.81 : 0.49) * k),
    z: height * (0.11 + 0.05 * k),
  };
}

export function cuePageAngle(flip: number) {
  return -1.45 * Math.sin(Math.PI * flip);
}

/** フリップ本体は3Dで描き、文字は画面上で鮮明なまま重ねる。 */
export class CueBoard {
  readonly object = new THREE.Group();
  private readonly page = new THREE.Group();
  private readonly corner = new THREE.Vector3();
  private readonly boundsResult = { left: 0, top: 0, width: 0, height: 0 };

  constructor() {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.025), new THREE.MeshBasicMaterial({ color: 0x645547 }));
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.92), new THREE.MeshBasicMaterial({ color: 0xfffdf7, side: THREE.DoubleSide }));
    this.page.position.set(0, 0.46, 0.015);
    paper.position.y = -0.46;
    this.page.add(paper);
    this.object.add(frame, this.page);
    this.object.visible = false;
  }

  update(cue: CuePose | null, height: number) {
    this.object.visible = cue !== null;
    if (!cue) return;

    const layout = cueBoardLayout(height, cue);
    this.object.position.set(layout.x, layout.y, layout.z);
    this.object.scale.set(layout.width, layout.height, 1);
    this.object.rotation.y = -1.15 * (1 - cue.progress);
    this.page.rotation.x = cuePageAngle(cue.flip);
  }

  bounds(screenHeight: number) {
    if (!this.object.visible) return null;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    this.object.updateWorldMatrix(true, false);
    for (const x of [-0.5, 0.5]) {
      for (const y of [-0.5, 0.5]) {
        const p = this.corner.set(x, y, 0).applyMatrix4(this.object.matrixWorld);
        const sx = p.x * PX_PER_METER;
        const sy = screenHeight - p.y * PX_PER_METER;
        left = Math.min(left, sx);
        right = Math.max(right, sx);
        top = Math.min(top, sy);
        bottom = Math.max(bottom, sy);
      }
    }
    this.boundsResult.left = left;
    this.boundsResult.top = top;
    this.boundsResult.width = right - left;
    this.boundsResult.height = bottom - top;
    return this.boundsResult;
  }
}
