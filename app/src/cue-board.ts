import * as THREE from "three";
import { PX_PER_METER } from "./stage";

export type CuePose = { progress: number; raised: boolean; flip: number };

export const CUE_REACH_START = 0.20;
export const CUE_PICKUP = 0.43;
export const CUE_SHOW_TEXT = 0.93;

const CUE_BACK = 0.32;
const CUE_SWING_START = 0.48;
const CUE_AT_SIDE = 0.62;
const CUE_AT_FRONT = 0.79;
const CUE_FACE_FRONT = 0.90;

export function cueEase(progress: number, start: number, end: number) {
  const k = THREE.MathUtils.clamp((progress - start) / (end - start), 0, 1);
  return k * k * (3 - 2 * k);
}

/** 背を向けて板をつかむ間は止まり、板を運び始めるのと一緒に正面へ戻る。 */
export function cueFacing(cue: CuePose | null) {
  if (!cue) return 0;
  return Math.PI * (
    cueEase(cue.progress, 0, CUE_BACK) - cueEase(cue.progress, CUE_SWING_START, CUE_FACE_FRONT)
  );
}

export function cueBoardLayout(height: number, cue: CuePose) {
  // 背を向けている間の +Z は画面の奥。板の細い縁を画面に向けてつかみ、右脇から運び出す。
  const edgeOn = cue.raised ? Math.PI / 2 : -Math.PI / 2;
  const pickup = [-0.13, 0.39, cue.raised ? 0.35 : 0.41, edgeOn] as const;
  // 引き出した板は体と同じ方向のまま運び、横向きのときは板も縁だけが見える。
  const side = [-0.26, 0.40, 0.29, 0] as const;
  const forward = [-0.27, 0.45, 0.27, 0] as const;
  const front = [cue.raised ? -0.235 : -0.03, cue.raised ? 0.80 : 0.51, cue.raised ? 0.27 : 0.28, 0] as const;
  const progress = cue.progress;
  const [from, to, start, end] = progress < CUE_AT_SIDE
    ? [pickup, side, CUE_SWING_START, CUE_AT_SIDE] as const
    : progress < CUE_AT_FRONT
      ? [side, forward, CUE_AT_SIDE, CUE_AT_FRONT] as const
      : [forward, front, CUE_AT_FRONT, 1] as const;
  const blend = cueEase(progress, start, end);
  const mix = (index: 0 | 1 | 2 | 3) => THREE.MathUtils.lerp(from[index], to[index], blend);
  return {
    width: height * (cue.raised ? 0.34 : 0.48),
    height: height * (cue.raised ? 0.48 : 0.30),
    x: height * mix(0),
    y: height * mix(1),
    z: height * mix(2),
    yaw: mix(3),
  };
}

/** 板の中心から、手首を置く縁までの差。板の向きが変わっても同じ場所をつかむ。 */
export function cueGripOffset(board: ReturnType<typeof cueBoardLayout>, side: -1 | 1, raised: boolean) {
  // 左手は横長なら上辺、縦長なら体に近い側の下寄りを取る。
  const edge = board.width * (raised ? 0.53 : side < 0 ? -0.53 : 0.19);
  const gripHeight = board.height * (raised ? (side < 0 ? 0.14 : -0.19) : side < 0 ? 0.34 : 0.53);
  // 手首と袖口は板の裏に置き、指先が縁にかかる余裕を残す。
  const face = -0.065;
  const cos = Math.cos(board.yaw);
  const sin = Math.sin(board.yaw);
  return new THREE.Vector3(edge * cos + face * sin, gripHeight, face * cos - edge * sin);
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
    frame.castShadow = true;
    paper.castShadow = true;
    this.page.position.set(0, 0.46, 0.015);
    paper.position.y = -0.46;
    this.page.add(paper);
    this.object.add(frame, this.page);
    this.object.visible = false;
  }

  update(cue: CuePose | null, height: number, rightWrist?: THREE.Vector3 | null) {
    this.object.visible = cue !== null && cue.progress >= CUE_PICKUP;
    if (!cue || !this.object.visible) return;

    const layout = cueBoardLayout(height, cue);
    this.object.position.set(layout.x, layout.y, layout.z);
    if (rightWrist) this.object.position.copy(rightWrist).sub(cueGripOffset(layout, -1, cue.raised));
    this.object.scale.set(layout.width, layout.height, 1);
    this.object.rotation.y = layout.yaw;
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
