import * as THREE from "three";
import type { Leap } from "../character";
import { soleOf, type Rig } from "./motion";

const UP = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
const STEP_HEIGHT = 0.12;
const CLICK_STEP_HEIGHT = 0.045;
const AIR_BLEND = 0.15;
const EPSILON = 0.00001;

class Leg {
  readonly rest: THREE.Vector3;
  readonly thigh: number;
  readonly shin: number;
  readonly target = new THREE.Vector3();
  readonly facing = new THREE.Quaternion();

  constructor(
    readonly upper: THREE.Object3D,
    readonly lower: THREE.Object3D,
    readonly foot: THREE.Object3D,
    readonly index: number,
    body: THREE.Object3D,
  ) {
    this.rest = body.worldToLocal(foot.getWorldPosition(new THREE.Vector3()));
    const knee = lower.getWorldPosition(new THREE.Vector3());
    this.thigh = knee.distanceTo(upper.getWorldPosition(new THREE.Vector3()));
    this.shin = knee.distanceTo(foot.getWorldPosition(new THREE.Vector3()));
  }

  // ひざは元のポーズが曲がる向きに残し、ももとすねの長さから足首に届く場所を求める。
  solve(target: THREE.Vector3, facing: THREE.Quaternion, forward: THREE.Vector3, weight: number) {
    const hip = this.upper.getWorldPosition(new THREE.Vector3());
    const knee = this.lower.getWorldPosition(new THREE.Vector3());
    const axis = target.clone().sub(hip);
    const distance = THREE.MathUtils.clamp(axis.length(), Math.abs(this.thigh - this.shin) + EPSILON, this.thigh + this.shin - EPSILON);
    axis.normalize();
    const along = (this.thigh ** 2 - this.shin ** 2 + distance ** 2) / (2 * distance);
    const bend = knee.clone().sub(hip);
    bend.addScaledVector(axis, -bend.dot(axis));
    // ほぼ直立なら、内またのひねりを保ったまま体の前へ曲げる。
    if (bend.lengthSq() < 0.0004) bend.addScaledVector(forward, 0.02).addScaledVector(axis, -0.02 * forward.dot(axis));
    // ひざがつま先と反対（後ろ）へ向いていたら（歩いている途中の形から解き始めたときなど）、前へ折り返す。ひざは前にしか曲がらない
    const toe = new THREE.Vector3(0, 0, 1).applyQuaternion(facing);
    const front = toe.addScaledVector(axis, -toe.dot(axis));
    if (front.lengthSq() > EPSILON && bend.dot(front) < 0) {
      front.normalize();
      bend.addScaledVector(front, -2 * bend.dot(front));
    }
    const kneeTarget = hip.clone().addScaledVector(axis, along)
      .addScaledVector(bend.normalize(), Math.sqrt(Math.max(0, this.thigh ** 2 - along ** 2)));
    const upperPose = this.upper.quaternion.clone();
    const lowerPose = this.lower.quaternion.clone();
    const footPose = this.foot.quaternion.clone();
    this.aim(this.upper, this.lower, kneeTarget);
    this.aim(this.lower, this.foot, target);
    this.foot.quaternion.copy(this.foot.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(facing));
    this.upper.quaternion.slerp(upperPose, 1 - weight);
    this.lower.quaternion.slerp(lowerPose, 1 - weight);
    this.foot.quaternion.slerp(footPose, 1 - weight);
  }

  private aim(joint: THREE.Object3D, child: THREE.Object3D, target: THREE.Vector3) {
    const from = joint.worldToLocal(child.getWorldPosition(new THREE.Vector3())).normalize();
    const to = joint.worldToLocal(target.clone()).normalize();
    joint.quaternion.multiply(new THREE.Quaternion().setFromUnitVectors(from, to));
  }
}

/** 足首の位置を決めてから、ジャンプや方向転換の脚のポーズを解く。 */
export class LeapFeet {
  private readonly legs: Leg[] = [];
  private readonly sole: NonNullable<Rig["sole"]>;

  constructor(rig: Rig, body: THREE.Object3D) {
    this.sole = soleOf(rig);
    for (const [index, side] of (["left", "right"] as const).entries()) {
      const upper = rig.bones[`${side}UpperLeg`];
      const lower = rig.bones[`${side}LowerLeg`];
      const foot = rig.bones[`${side}Foot`];
      if (upper && lower && foot && lower.parent && foot.parent) {
        const leg = new Leg(upper, lower, foot, index, body);
        if (leg.thigh > EPSILON && leg.shin > EPSILON) this.legs.push(leg);
      }
    }
  }

  apply(root: THREE.Object3D, leap: Leap, offsetY: number, pitch: number): number {
    const air = leap.phase === "air";
    // 踏み切りと着地の直前だけ、空中のポーズを床側のポーズへつなぐ。
    const weight = air
      ? 1 - THREE.MathUtils.smoothstep(Math.min(leap.k, 1 - leap.k), 0, AIR_BLEND)
      : 1;
    if (weight === 0 || this.legs.length === 0) return 0;
    if (air) offsetY -= leap.height * 4 * leap.k * (1 - leap.k);
    const turn = THREE.MathUtils.smoothstep(leap.k, 0, 1);
    const yaw = leap.phase === "turn" ? Math.PI * turn : leap.phase === "turnBack" ? Math.PI * (1 - turn) : Math.PI;
    return this.solve(root, yaw, offsetY, weight, (leg) => this.placeLeap(leg, leap, pitch));
  }

  /** クリックの方向転換は、行きも戻りも一度に片足だけを置き直す。pitch はつま先立ちで上げたかかとの角度 */
  applyClick(root: THREE.Object3D, side: 1 | -1, turn: number, offsetY: number, pitch = 0): number {
    const angle = side * Math.PI / 2;
    const leading = side === 1 ? 0 : 1;
    return this.solve(root, angle * turn, offsetY, 1, (leg) => {
      const step = THREE.MathUtils.clamp(turn * 2 - (leg.index === leading ? 0 : 1), 0, 1);
      this.place(leg, angle * THREE.MathUtils.smoothstep(step, 0, 1), CLICK_STEP_HEIGHT * Math.sin(Math.PI * step), pitch);
    });
  }

  private solve(root: THREE.Object3D, yaw: number, offsetY: number, weight: number, place: (leg: Leg) => void): number {
    const rootFacing = root.getWorldQuaternion(new THREE.Quaternion());
    const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)).applyQuaternion(rootFacing);
    let drop = 0;
    for (const leg of this.legs) {
      place(leg);
      leg.target.y -= offsetY;
      const hip = root.worldToLocal(leg.upper.getWorldPosition(new THREE.Vector3()));
      const distance = leg.thigh + leg.shin - EPSILON;
      const horizontal = (hip.x - leg.target.x) ** 2 + (hip.z - leg.target.z) ** 2;
      const reach = Math.sqrt(Math.max(0, distance ** 2 - horizontal));
      drop = Math.max(drop, hip.y - leg.target.y - reach);
    }
    for (const leg of this.legs) {
      // Actor があとで腰を下げる分を、いま解く足首の座標に織り込む。
      leg.target.y += drop;
      leg.solve(root.localToWorld(leg.target), leg.facing.premultiply(rootFacing), forward, weight);
    }
    return drop * weight;
  }

  private placeLeap(leg: Leg, leap: Leap, pitch: number) {
    if (leap.phase === "turn" || leap.phase === "turnBack") {
      this.placeTurn(leg, leap.phase === "turnBack" ? 1 - leap.k : leap.k);
    } else {
      this.place(leg, Math.PI, 0, pitch);
    }
  }

  applyScroll(root: THREE.Object3D, yaw: number, offsetY: number): number {
    return this.solve(root, yaw, offsetY, 1, leg => this.placeTurn(leg, yaw / Math.PI));
  }

  // 半回転を左右交互の4歩に分け、床にある足の位置と向きを保つ。
  private placeTurn(leg: Leg, progress: number) {
    const step = progress * 4 - leg.index;
    const first = THREE.MathUtils.clamp(step, 0, 1);
    const second = THREE.MathUtils.clamp(step - 2, 0, 1);
    const angle = (THREE.MathUtils.smoothstep(first, 0, 1) + THREE.MathUtils.smoothstep(second, 0, 1)) * Math.PI / 2;
    const lift = STEP_HEIGHT * (Math.sin(Math.PI * first) + Math.sin(Math.PI * second));
    this.place(leg, angle, lift, 0);
  }

  private place(leg: Leg, angle: number, lift: number, pitch: number) {
    leg.target.copy(leg.rest);
    // かかとを上げるとき、つま先はその場に置く。
    const { toe, ankle } = this.sole;
    leg.target.y += lift + toe * Math.sin(pitch) - ankle * (1 - Math.cos(pitch));
    leg.target.z += toe * (1 - Math.cos(pitch)) + ankle * Math.sin(pitch);
    leg.target.applyAxisAngle(UP, angle);
    leg.facing.setFromAxisAngle(UP, angle).multiply(new THREE.Quaternion().setFromAxisAngle(X, pitch));
  }
}
