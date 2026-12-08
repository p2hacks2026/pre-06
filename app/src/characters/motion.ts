import * as THREE from "three";

// NEMU. の動きは、コードで骨を回して作る（動きのファイル VRMA は使わない）。
// 決めた理由は docs/decisions/008-motion-by-code.md。

/** 動かす骨。名前は VRM の humanoid の骨と同じ */
export const BONES = [
  "hips",
  "spine",
  "chest",
  "head",
  "leftShoulder",
  "rightShoulder",
  "leftUpperArm",
  "leftLowerArm",
  "rightUpperArm",
  "rightLowerArm",
  "leftHand",
  "rightHand",
  "leftUpperLeg",
  "leftLowerLeg",
  "rightUpperLeg",
  "rightLowerLeg",
  "leftFoot",
  "rightFoot",
] as const;
export type BoneName = (typeof BONES)[number];

/**
 * 体の骨。VRM の正規化した骨と同じ決まりにする：T ポーズで回転が 0、回す軸は体の向きにそろう（正面は +z、上は +y）。
 * 仮の体（placeholder.ts）も同じ決まりで作ってあるので、同じ動きのコードで動く。
 *
 * - 右腕は T ポーズで -x（画面の左）、左腕は +x を向く。z で回すと上下に、x で回すと前後に振れる
 * - 脚は真下を向く。x をマイナスに回すと前へ上がり、ひざ（LowerLeg）はプラスに回すと後ろへ曲がる
 * - 背骨（spine）は x をプラスに回すと前にかがむ
 * - 足（Foot）は x をプラスに回すとつま先が下がる（かかとが上がる）
 */
export interface Rig {
  bones: Partial<Record<BoneName, THREE.Object3D>>;
  /** ももとすねの長さ（メートル）。しゃがんでも足が床から離れないよう、腰を下げる量を計算するのに使う */
  thigh: number;
  shin: number;
}

/** 骨の角度（ラジアン。x・y・z の順に回す）。入っていない骨は T ポーズのまま */
export type Pose = Partial<Record<BoneName, THREE.Vector3>>;

/** 骨の角度を足す */
export function addRotation(pose: Pose, bone: BoneName, x: number, y: number, z: number) {
  const r = pose[bone] ?? (pose[bone] = new THREE.Vector3());
  r.x += x;
  r.y += y;
  r.z += z;
}

/** ポーズを骨に当てる。ポーズにない骨は T ポーズに戻す */
export function applyPose(rig: Rig, pose: Pose) {
  for (const name of BONES) {
    const node = rig.bones[name];
    const r = pose[name];
    if (node) node.rotation.set(r?.x ?? 0, r?.y ?? 0, r?.z ?? 0);
  }
}

/**
 * ひざを曲げる。amount は 0（立っている）〜 1（いちばん深くしゃがむ）。
 * 足が腰の真下に残るように、もも・すねの角度を決める。腰が下がる量（メートル）を返す
 */
export function bendLegs(pose: Pose, rig: Rig, amount: number): number {
  if (amount <= 0) return 0;
  const a = amount * 1.15; // ももを前に上げる角度
  const b = Math.asin(Math.min(1, (rig.thigh * Math.sin(a)) / rig.shin)); // すねを後ろに傾ける角度
  for (const side of ["left", "right"] as const) {
    addRotation(pose, `${side}UpperLeg`, -a, 0, 0);
    addRotation(pose, `${side}LowerLeg`, a + b, 0, 0);
  }
  // 前にかがんでバランスをとり、顔は前に向けたまま
  addRotation(pose, "spine", amount * 0.45, 0, 0);
  addRotation(pose, "head", -amount * 0.3, 0, 0);
  return rig.thigh * (1 - Math.cos(a)) + rig.shin * (1 - Math.cos(b));
}

/**
 * 深くしゃがむ：ももを前へ thigh、すねを前へ shin だけ傾ける（ラジアン）。足の裏は床につけたままにする（かかとを上げない）。
 * 腰は足首より後ろへ下がる。腰が下がる量（drop）と、後ろへ下がる量（back）を返す（メートル）。
 * 足を動かさないよう、呼ぶ側が体を back だけ後ろへずらす
 */
export function squatLegs(pose: Pose, rig: Rig, thigh: number, shin: number): { drop: number; back: number } {
  for (const side of ["left", "right"] as const) {
    addRotation(pose, `${side}UpperLeg`, -thigh, 0, 0);
    addRotation(pose, `${side}LowerLeg`, thigh + shin, 0, 0);
    addRotation(pose, `${side}Foot`, -shin, 0, 0);
  }
  return {
    drop: rig.thigh * (1 - Math.cos(thigh)) + rig.shin * (1 - Math.cos(shin)),
    back: rig.thigh * Math.sin(thigh) - rig.shin * Math.sin(shin),
  };
}

/**
 * 歩く動きを足す。phase は足の運びの進み（ラジアン。π で1歩）、weight は 0〜1 の歩いている度合い。
 * 腰が上下する量（メートル。下がる向き）を返す
 */
export function walkPose(pose: Pose, phase: number, weight: number): number {
  if (weight <= 0) return 0;
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  const w = weight;
  // 脚を前後に振る。前に振り出している脚のひざを曲げる
  addRotation(pose, "leftUpperLeg", -0.55 * s * w, 0, 0);
  addRotation(pose, "rightUpperLeg", 0.55 * s * w, 0, 0);
  addRotation(pose, "leftLowerLeg", (0.15 + 0.8 * Math.max(0, c)) * w, 0, 0);
  addRotation(pose, "rightLowerLeg", (0.15 + 0.8 * Math.max(0, -c)) * w, 0, 0);
  // 腕は脚と逆に振る
  addRotation(pose, "leftUpperArm", 0.5 * s * w, 0, 0);
  addRotation(pose, "rightUpperArm", -0.5 * s * w, 0, 0);
  // ひじを曲げる（右腕は y をプラス、左腕はマイナスに回すと前に曲がる）
  addRotation(pose, "leftLowerArm", 0, -0.4 * w, 0);
  addRotation(pose, "rightLowerArm", 0, 0.4 * w, 0);
  // 腰を少しひねり、前に傾ける
  addRotation(pose, "hips", 0, 0.12 * s * w, 0);
  addRotation(pose, "spine", 0.08 * w, -0.12 * s * w, 0);
  // 脚が開いたときに腰が下がる
  return 0.03 * w * Math.abs(s);
}
