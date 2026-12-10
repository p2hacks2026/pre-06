import type { SlowGait } from "../character";
import { addRotation, type Pose } from "./motion";

// ani_ゆっくり歩く の、上半身と腰の動き。足の運びは ani_歩く と同じ gait.ts が決め、歩幅だけ広げる。
// cycle は足の運びの進み（1 で左右 1 歩ずつ。0 で左足が、0.5 で右足が床に着く）。角度はラジアン（y をプラスに回すと体の左へ向く）。

/** ani_ゆっくり歩く の速さと形。ほかの歩きは、startWalk に値の一部を渡して上書きする */
export const SLOW_WALK: SlowGait = {
  speed: 223,
  stride: 1.15,
  hipRoll: 0.075,
  spineRoll: 0.07,
  hipYaw: 0.07,
  spineYaw: 0.075,
  chestYaw: 0.06,
  shoulder: 0.07,
  arm: 0.16,
  elbow: 0.4,
  elbowSwing: 0.08,
  nod: 0.022,
  sway: 0.016,
  bob: 0.012,
};

/** 足から遅れる割合（1 周との比）：胸、腕、ひじ */
const CHEST_LAG = 0.03;
const ARM_LAG = 0.04;
const ELBOW_LAG = 0.08;
/** 体重が片足にいちばんのるとき（左足が着いてから。1 周との比） */
const STANCE = 0.26;

const wave = (cycle: number, peak: number, times = 1) => Math.cos(2 * Math.PI * times * (cycle - peak));

/** 歩きの形 g の、上半身と腰の角度を、w（0〜1）の分だけ足す */
export function poseSlowWalk(pose: Pose, g: SlowGait, cycle: number, w: number) {
  const roll = wave(cycle, STANCE) * w;
  const hip = wave(cycle, 0) * w;
  const chest = wave(cycle, CHEST_LAG) * w;
  const arm = g.arm * wave(cycle, ARM_LAG) * w;
  const elbow = g.elbowSwing * wave(cycle, ELBOW_LAG) * w;
  const nod = g.nod * wave(cycle, 0.3, 2) * w;
  // 腰は体重をのせた脚の側が上がる。背中は逆へ傾けて、肩をほぼ水平に残す
  addRotation(pose, "hips", 0, -g.hipYaw * hip, g.hipRoll * roll);
  addRotation(pose, "spine", nod, g.spineYaw * hip, -g.spineRoll * 0.7 * roll);
  addRotation(pose, "chest", 0, g.chestYaw * chest, -g.spineRoll * 0.3 * roll);
  // 顔は、進む向きに残す
  addRotation(pose, "head", -nod, (g.hipYaw - g.spineYaw) * hip - g.chestYaw * chest, 0);
  addRotation(pose, "leftShoulder", 0, g.shoulder * chest, 0);
  addRotation(pose, "rightShoulder", 0, g.shoulder * chest, 0);
  // 腕は脚と逆に振る
  addRotation(pose, "leftUpperArm", arm, 0, 0);
  addRotation(pose, "rightUpperArm", -arm, 0, 0);
  // ひじは、右腕は y をプラス、左腕はマイナスに回すと前に曲がる
  addRotation(pose, "leftLowerArm", 0, -g.elbow * w + elbow, 0);
  addRotation(pose, "rightLowerArm", 0, g.elbow * w + elbow, 0);
}

/** 腰の揺れ（メートル）：x は体の左へのずれ、drop は下がる量 */
export function slowWalkSway(g: SlowGait, cycle: number, w: number): { x: number; drop: number } {
  return { x: g.sway * wave(cycle, STANCE) * w, drop: g.bob * 0.5 * (1 - wave(cycle, STANCE, 2)) * w };
}
