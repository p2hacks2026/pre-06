import * as THREE from "three";
import { BakedClip, type ClipData } from "./baked-clip";
import walkData from "./clips/slow-walk.json";
import type { FootSpot, Gait, GaitInput } from "./gait";
import { legsOf, type Leg } from "./leap-feet";
import { soleOf, type BoneName, type Pose, type Rig } from "./motion";

// ani_ゆっくり歩く の、歩いている途中の形。MotionBricks で作った 1 周（左右 1 歩ずつ）のデータをくり返す。
// 歩き始め・止まるところ・向きを変える足踏みは gait.ts が動かし、一定の速さで歩いているあいだだけ、この形に替わる。
// 替わるのは、片足が着いて両足が床にあるとき。データの時間は、体が進んだ距離で進める。
// 足の場所もデータから決まるが、床についているあいだは、着いた場所に残す（体によって脚や靴の形がちがっても、すべらず、床に沈まないように）。
// 作り方は tools/motionbricks-walk/README.md、決めた理由は docs/decisions/025-slow-walk-baked-motionbricks.md

interface WalkData extends ClipData {
  /** 1 周で進む距離（メートル）と、それを測った体の脚の長さ（もも＋すね。メートル） */
  distance: number;
  leg: number;
}
const DATA = walkData as WalkData;
/** 左足・右足が床に着くとき・離れるとき（1 周を 1 とした進み） */
const LAND = [6 / 33, 22 / 33] as const;
const LIFT = [27 / 33, 10.5 / 33] as const;
/** 床についていた足が離れたあと、データの場所へ寄る速さ（1 秒あたりの割合） */
const RELEASE = 8;
/** 床に残した足のかかとを上げてよい角度。これでも脚が届かなければ、腰を下げる */
const ROLL_MAX = 1.1;
/** 余分に下げた腰を、もとへ戻す速さ（メートル/秒） */
const RISE = 0.12;
/** 振り出す足を、床から離しておく高さ（メートル） */
const CLEAR = 0.02;
/** 形を入れ替える時間（秒） */
const BLEND = 0.2;
/** 入るとき：着くまでの時間がこれより長く（秒）、速さがふつうの速さのこの割合より速い */
const ENTER_ETA = 1.8;
const ENTER_SPEED = 0.75;
/** 出るとき：着くまでの時間がこれより短くなったら（秒）、次に足が着いたところで止まる形へ渡す。LAST より短ければすぐ渡す */
const EXIT_ETA = 1.0;
const EXIT_LAST = 0.45;

const LEG_BONES = [
  "leftUpperLeg", "leftLowerLeg", "leftFoot", "rightUpperLeg", "rightLowerLeg", "rightFoot",
] as const satisfies readonly BoneName[];
const LEGS: ReadonlySet<string> = new Set(LEG_BONES);

const UP = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
const q = new THREE.Quaternion();
const euler = new THREE.Euler();
const v = new THREE.Vector3();
const identity = new THREE.Quaternion();
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** 片足：床に残している場所（足もとから。床を離れていれば null）と、データの場所からのずれ */
interface Step {
  spot: FootSpot | null;
  x: number;
  z: number;
  yaw: number;
  /** 脚が届かないときに、データより余分にかかとを上げる角度 */
  roll: number;
}

export class SlowWalk {
  /** すべらずに歩ける速さ（メートル/秒） */
  readonly speed: number;
  /** この形で歩いている（止まる形へ渡したら false。そのあとも少しのあいだ、形を混ぜる） */
  on = false;
  private readonly clip: BakedClip;
  private readonly legs: Leg[];
  private readonly sole: NonNullable<Rig["sole"]>;
  private readonly distance: number;
  private weight = 0;
  private phase = 0;
  private dt = 0;
  /** 脚が届くように、データより余分に腰を下げている量 */
  private more = 0;
  private readonly steps: Step[] = [0, 1].map(() => ({ spot: null, x: 0, z: 0, yaw: 0, roll: 0 }));
  /** 前のコマの足の場所。gait に渡すときに使う */
  private spots: FootSpot[] | null = null;

  constructor(private readonly rig: Rig, body: THREE.Object3D, private readonly hipsY: number) {
    this.clip = new BakedClip(DATA, hipsY);
    this.legs = legsOf(rig, body);
    this.sole = soleOf(rig);
    this.distance = DATA.distance * ((rig.thigh + rig.shin) / DATA.leg);
    this.speed = this.distance / DATA.duration;
  }

  /** この形になっている度合い（0〜1） */
  private get w(): number {
    return THREE.MathUtils.smoothstep(this.weight, 0, 1);
  }

  private get t(): number {
    return this.phase * this.clip.duration;
  }

  reset() {
    this.on = false;
    this.weight = this.phase = this.more = 0;
    this.spots = null;
  }

  /**
   * 1 コマ進める。gait の advance の代わりに呼ぶ（形がすっかり替わっているあいだは gait を止め、足の場所だけ覚えさせておく）。
   * eta は着くまでの時間（秒）。この形で歩かないなら null
   */
  advance(f: GaitInput, gait: Gait, eta: number | null) {
    const following = this.on && this.weight >= 1 && this.spots;
    if (following) gait.follow(f, following);
    else gait.advance(f);
    this.dt = f.dt;
    for (const step of this.steps) {
      if (!step.spot) continue;
      step.spot.x -= f.moveX;
      step.spot.z -= f.moveZ;
    }
    const before = this.phase;
    const to = before + Math.hypot(f.moveX, f.moveZ) / this.distance;
    const passed = (at: number) => (before < at && to >= at) || to >= at + 1;
    this.phase = to % 1;
    if (this.on) {
      if (eta === null || eta < EXIT_LAST || (eta < EXIT_ETA && LAND.some(passed))) this.on = false;
    } else if (eta !== null && eta > ENTER_ETA && this.weight === 0 && gait.landed >= 0 && gait.speed > this.speed * ENTER_SPEED) {
      // gait が足を置いたところから、その足が着いたところのデータにつなぐ
      this.on = true;
      this.phase = LAND[gait.landed];
      gait.spots.forEach((spot, i) => Object.assign(this.steps[i], { spot, x: 0, z: 0, yaw: 0, roll: 0 }));
    }
    this.steps.forEach((step, i) => {
      // 離れるときを過ぎた足は、床から離す
      if (step.spot && !this.down(i)) step.spot = null;
    });
    this.weight = THREE.MathUtils.clamp(this.weight + (this.on ? f.dt : -f.dt) / BLEND, 0, 1);
    if (this.weight === 0) this.reset();
  }

  /** その足が床についているところか */
  private down(index: number): boolean {
    return (this.phase - LAND[index] + 1) % 1 < (LIFT[index] - LAND[index] + 1) % 1;
  }

  /** 足の裏を、床から少なくともどれだけ離すか（メートル）。床についているところでは 0 */
  private clearance(index: number): number {
    const swing = (LAND[index] - LIFT[index] + 1) % 1;
    const u = ((this.phase - LIFT[index] + 1) % 1) / swing;
    if (u >= 1) return 0;
    return CLEAR * THREE.MathUtils.smoothstep(Math.min(u, 1 - u), 0, 0.2);
  }

  /** 上半身と腰の形を、ポーズに混ぜる。脚は applyLegs で入れるので、ここでは腰の傾きが脚に出ないように打ち消しておく */
  addTo(pose: Pose) {
    const w = this.w;
    if (w === 0) return;
    this.clip.addTo(pose, this.t, w, (bone) => !LEGS.has(bone));
    const hips = pose.hips!;
    euler.setFromQuaternion(q.setFromEuler(euler.set(hips.x, hips.y, hips.z, "XYZ")).invert().slerp(identity, 1 - w), "XYZ");
    for (const side of ["leftUpperLeg", "rightUpperLeg"] as const) {
      (pose[side] ??= new THREE.Vector3()).set(euler.x, euler.y, euler.z);
    }
  }

  /** 腰の左右・前後の揺れの分、体をずらす（yaw は体の向き） */
  sway(position: THREE.Vector3, yaw: number) {
    const w = this.w;
    if (w === 0) return;
    const { x, z } = this.clip.sway(this.t);
    position.x += (x * Math.cos(yaw) + z * Math.sin(yaw)) * w;
    position.z += (-x * Math.sin(yaw) + z * Math.cos(yaw)) * w;
  }

  /** gait が脚の形を決めたあとに、この形の脚を混ぜる。drop は gait が決めた腰を下げる量で、混ぜたあとの量（メートル）を返す */
  applyLegs(root: THREE.Object3D, yaw: number, drop: number): number {
    const w = this.w;
    if (w === 0) return drop;
    const solved = LEG_BONES.map((bone) => this.rig.bones[bone]!.quaternion.clone());
    for (const bone of LEG_BONES) this.clip.rotation(bone, this.t, this.rig.bones[bone]!.quaternion);
    const own = this.placeFeet(root, yaw);
    if (w < 1) LEG_BONES.forEach((bone, i) => this.rig.bones[bone]!.quaternion.slerp(solved[i], 1 - w));
    return drop + (own - drop) * w;
  }

  /** データの脚の形から、足を床に合わせる。腰を下げる量を返す */
  private placeFeet(root: THREE.Object3D, yaw: number): number {
    const drop = this.hipsY - this.clip.hipsHeight(this.t);
    const rootFacing = root.getWorldQuaternion(new THREE.Quaternion());
    const rootInverse = rootFacing.clone().invert();
    const reach = this.legs[0].thigh + this.legs[0].shin - 0.0005;
    let more = 0;
    const targets = this.legs.map((leg, i) => {
      const step = this.steps[i];
      const at = root.worldToLocal(leg.foot.getWorldPosition(new THREE.Vector3()));
      const facing = rootInverse.clone().multiply(leg.foot.getWorldQuaternion(new THREE.Quaternion()));
      v.set(0, 0, 1).applyQuaternion(facing);
      const footYaw = Math.atan2(v.x, v.z);
      const tilt = Math.asin(THREE.MathUtils.clamp(-v.y, -1, 1));
      // 足首の高さに合わせて、つま先・かかとが床に沈まない傾きまで、足を寝かせる
      const base = this.level(tilt, at.y - drop, this.clearance(i));
      const flatAt = this.place(at, footYaw, base.pitch);
      if (step.spot) {
        step.x = step.spot.x - flatAt.x;
        step.z = step.spot.z - flatAt.z;
        step.yaw = wrap(step.spot.yaw - footYaw);
      } else {
        const k = Math.max(0, 1 - this.dt * RELEASE);
        step.x *= k;
        step.z *= k;
        step.yaw *= k;
        // 床に着いたら、次に離れるまでそこに残す
        if (this.on && this.down(i)) step.spot = { x: flatAt.x + step.x, z: flatAt.z + step.z, yaw: footYaw + step.yaw, pitch: 0 };
      }
      const toward = footYaw + step.yaw;
      const hip = root.worldToLocal(leg.upper.getWorldPosition(new THREE.Vector3()));
      const aim = (roll: number) => {
        const pitch = base.pitch + roll;
        const target = this.ankleAt(flatAt.x + step.x, flatAt.z + step.z, toward, pitch);
        target.y = Math.max(base.high, this.lowest(pitch) + this.clearance(i));
        const flat = (hip.x - target.x) ** 2 + (hip.z - target.z) ** 2;
        return { pitch, target, short: hip.y - drop - target.y - Math.sqrt(Math.max(0, reach * reach - flat)) };
      };
      // 床に残した足に脚が届かないときは、まず、つま先を床に残したままかかとを上げる
      step.roll *= Math.max(0, 1 - this.dt * RELEASE);
      let best = aim(step.roll);
      while (step.spot && base.pitch >= 0 && best.short > this.more && best.pitch < ROLL_MAX) best = aim((step.roll += 0.01));
      more = Math.max(more, best.short);
      facing.premultiply(new THREE.Quaternion().setFromAxisAngle(UP, step.yaw))
        .multiply(new THREE.Quaternion().setFromAxisAngle(X, best.pitch - tilt));
      const spot: FootSpot = { x: flatAt.x + step.x, z: flatAt.z + step.z, yaw: toward, pitch: best.pitch };
      return { leg, target: best.target, facing, spot };
    });
    // 腰は、届かなくなる分だけすぐ下げ、戻すときはゆっくり戻す
    more = this.more = Math.max(more, this.more - RISE * this.dt);
    const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)).applyQuaternion(rootFacing);
    for (const { leg, target, facing } of targets) {
      // Actor があとで腰を下げる分を、足首の高さに織り込む
      target.y += drop + more;
      leg.solve(root.localToWorld(target), facing.premultiply(rootFacing), forward, 1);
    }
    this.spots = targets.map((target) => target.spot);
    return drop + more;
  }

  /** 足の裏を pitch 傾けたときの、平らな足の場所（足首の真下）から足首までの前後のずれ */
  private along(pitch: number): number {
    const tip = pitch >= 0 ? this.sole.toe : -this.sole.heel;
    return tip * (1 - Math.cos(pitch)) + this.sole.ankle * Math.sin(pitch);
  }

  /** 足首の場所から、平らに置いたときの足の場所を出す */
  private place(ankle: THREE.Vector3, yaw: number, pitch: number) {
    const along = this.along(pitch);
    return { x: ankle.x - Math.sin(yaw) * along, z: ankle.z - Math.cos(yaw) * along };
  }

  /** place の逆 */
  private ankleAt(x: number, z: number, yaw: number, pitch: number): THREE.Vector3 {
    const along = this.along(pitch);
    return new THREE.Vector3(x + Math.sin(yaw) * along, 0, z + Math.cos(yaw) * along);
  }

  /** 足の裏を pitch 傾けて床につけたときの、足首の高さ */
  private lowest(pitch: number): number {
    const { toe, heel, ankle } = this.sole;
    return ankle * Math.cos(pitch) + (pitch >= 0 ? toe : heel) * Math.abs(Math.sin(pitch));
  }

  /**
   * 足首が床から high の高さにあるときの、足の傾き（tilt より寝かせる。プラスでかかとが上がる）と、足首の高さ。
   * 靴の裏のいちばん低いところを、床から clear だけ離す。clear が 0（床についている）なら、ちょうど床につける
   */
  private level(tilt: number, high: number, clear: number): { pitch: number; high: number } {
    const { toe, heel, ankle } = this.sole;
    const tip = tilt >= 0 ? toe : heel;
    const height = (angle: number) => ankle * Math.cos(angle) + tip * Math.sin(angle) + clear;
    const top = Math.atan2(tip, ankle);
    let angle = Math.min(Math.abs(tilt), top);
    if (height(angle) > high) {
      angle = Math.max(0, top - Math.acos(THREE.MathUtils.clamp((high - clear) / Math.hypot(ankle, tip), -1, 1)));
    }
    const floor = height(angle);
    return { pitch: Math.sign(tilt) * angle, high: clear === 0 ? floor : Math.max(high, floor) };
  }
}
