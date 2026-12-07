import * as THREE from "three";
import type { CharacterBody, Motion } from "../character";
import { clamp, PX_PER_METER } from "../stage";
import { addRotation, applyPose, bendLegs, type BoneName, type Pose, type Rig, walkPose } from "./motion";

// 人型のキャラの体：アプリから受け取った Motion を、VRM の humanoid と同じ決まりの骨の角度にする。
// NEMU.（VRM）も仮の体も、この体で動く。骨の決まりと動きの部品は motion.ts。

/** 1歩の長さ（メートル）。歩く速さに合わせて足を運ぶ */
const STEP = 0.5;
/** 歩くとき、進む向きへ体を回す角度（ラジアン。π/2 で真横） */
const WALK_TURN = 1.1;
/** しゃがむとき、横を向く角度（ラジアン） */
const CROUCH_TURN = 0.6;
/** 体の前で手を動かすとき（場所のないポチ、タイピング）、手が見えるよう横を向く角度（ラジアン） */
const HANDS_TURN = 0.55;
/** スクロールのとき、画面を見るために後ろを向く角度（ラジアン。π で真後ろ）。両手を左右そろえて見せるため、真後ろ */
const SCROLL_TURN = Math.PI;
/** その場で向きを変えるとき、1 歩で回る角度（ラジアン）。真後ろ（π）へは 3 歩で回る */
const TURN_STEP = Math.PI / 3;
/** ジャンプで押すとき、かがんでから跳ぶまで曲げておくひじの角度（ラジアン）。跳んでから頂点に近づくほど伸ばす */
const ELBOW_BENT = 1.3;
/** 跳んで押すいちばん上で、体を傾ける角度（ラジアン） */
const LEAN = 0.12;
/** 腕を上へ伸ばすとき、右肩を持ち上げる角度（ラジアン） */
const SHRUG = 0.3;
/** 床をけって足が離れるときの、腕を振り出した角度（ラジアン。0 が真下、π が真上） */
const SWING_AT_TAKEOFF = 0.9;
/** 後ろを向いて押すとき、画面の中の押す場所を見る：目から画面までの距離（メートル） */
const GAZE_DEPTH = 0.6;
/** キーを打った手が、はねて戻るまでの時間（秒） */
const KEY_BOUNCE = 0.1;
/** カーソルになる：指さす向き（ラジアン。左上） */
const POINT_ANGLE = (Math.PI * 3) / 4;
/** 腕を下ろした形（z の角度。右腕はプラス、左腕はマイナス） */
const ARM_DOWN = 1.2;

/** 人型のモデル。VRM（vrm.ts）か仮の体（placeholder.ts）から作る */
export interface HumanoidModel {
  object: THREE.Object3D;
  rig: Rig;
  /** 背の高さ、肩の高さ、腕の長さ（メートル） */
  height: number;
  shoulder: number;
  armLength: number;
  /** 肩が体の真ん中から横にずれている長さ（メートル） */
  shoulderX: number;
  /** 止まっているとき、ゆっくり左右に向きを変える（顔の表情がない仮の体を、生きているように見せる） */
  idleSway?: boolean;
  /** 骨にポーズを当て、足もとの位置に置いたあとに呼ぶ（表情、服、ゆれもの） */
  settle?(m: Motion, dx: number, dy: number): void;
  /** 置いた直後に1回呼ぶ（ゆれものを、いまの位置で止めておく） */
  reset?(): void;
  dispose(): void;
}

export class HumanoidBody implements CharacterBody {
  readonly object = new THREE.Group();
  readonly height: number;
  readonly reach: number;
  readonly pressOffset: number;
  readonly pointer: { x: number; y: number };
  readonly handHeight: number;
  drop = 0;
  rise = 0;
  top: number;

  private readonly rig: Rig;
  private readonly pose_: Pose = {};
  private readonly shoulder: number;
  private readonly armLength: number;
  private readonly shoulderX: number;
  /** 歩いている度合い（0〜1）と、足の運びの進み（ラジアン）、進む向き */
  private walkWeight = 0;
  private stepPhase = 0;
  private walkDir = 0;
  /** その場で向きを変えるときの足踏みの度合い（0〜1）と、足の運びの進み（ラジアン。π で 1 歩） */
  private turnWeight = 0;
  private turnPhase = 0;
  /** 体の前で手を動かしている度合い（0〜1）。横を向く角度に使う */
  private handsFront = 0;
  /** スクロールで後ろを向いている度合い（0〜1） */
  private facingScreen = 0;
  /** 体の向き（ラジアン。0 が正面、プラスで画面の右を向く） */
  private yaw = 0;
  /** 押す動きの進み（0 = 立っている、1 = 手が押す場所に届いている） */
  private reachK = 0;
  /** 後ろを向いてジャンプで押すとき、伸ばした指先の高さ（足もとから、浮いた分を除く。メートル） */
  private leapHand = 0;
  /**
   * 跳んで押すいちばん上で、指先を中心に体を傾ける角度（ラジアン。画面から見て時計回りがプラス）と、その中心（足もとから。メートル）。
   * 右肩・右腕を持ち上げると重心が左へ寄るので、足のほうが画面の左へ振れる
   */
  private lean = 0;
  private readonly leanPivot = new THREE.Vector2();

  constructor(private readonly model: HumanoidModel) {
    this.object.add(model.object);
    this.rig = model.rig;
    this.height = model.height;
    this.shoulder = model.shoulder;
    this.armLength = model.armLength;
    this.shoulderX = model.shoulderX;
    this.top = model.height;
    // 押すのは左腕（画面の右の肩）
    this.reach = model.shoulder + model.armLength;
    this.pressOffset = model.shoulderX;
    // カーソルになるときは、右腕（画面の左の肩）を POINT_ANGLE へ伸ばした指先をカーソルにつける
    this.pointer = {
      x: -model.shoulderX + Math.cos(POINT_ANGLE) * model.armLength,
      y: model.shoulder + Math.sin(POINT_ANGLE) * model.armLength,
    };
    this.handHeight = model.shoulder * 0.55;
  }

  /** ポーズを組み立てる：腕を下ろした形に、歩く・しゃがむ・ジャンプ・押す動きを重ねる */
  pose(m: Motion) {
    const pose = this.pose_;
    const dt = m.dt;
    for (const name of Object.keys(pose) as BoneName[]) pose[name]!.set(0, 0, 0);
    addRotation(pose, "rightUpperArm", 0, 0, ARM_DOWN);
    addRotation(pose, "leftUpperArm", 0, 0, -ARM_DOWN);
    // 呼吸
    addRotation(pose, "spine", Math.sin(m.time * 2) * 0.02, 0, 0);
    this.drop = 0;
    this.rise = 0;

    this.updateWalk(dt, m.stride);
    // カーソルになっているとき：浮かび、指さす腕をカーソルへ向け、足を少し曲げてぶらさげる（宙に浮いているので、腰は下げない）
    if (m.floating > 0) {
      this.pointArm(POINT_ANGLE, m.floating, m.floatLift);
      bendLegs(pose, this.rig, 0.25 * m.floating * Math.min(1, m.floatLift / 0.1));
    }
    this.poseHeld(m);
    if (m.crouch > 0) {
      this.drop += bendLegs(pose, this.rig, m.crouch);
      // ひざに手を近づける
      addRotation(pose, "rightUpperArm", -0.5 * m.crouch, 0, -0.25 * m.crouch);
      addRotation(pose, "leftUpperArm", -0.5 * m.crouch, 0, 0.25 * m.crouch);
    }
    this.poseJump(m);
    this.posePress(m);
    const back = this.poseLeap(m);
    const screen = Math.max(this.poseScroll(m), back);
    const front = Math.max(this.poseTap(m), this.poseTyping(m));
    this.handsFront += (front - this.handsFront) * Math.min(1, dt * 8);
    // 後ろを向くのは、くるりと回るので、手を出すより少しゆっくり
    this.facingScreen += (screen - this.facingScreen) * Math.min(1, dt * 6);

    // 体の向き：歩くときは進む向きへ、押すときは正面へ。
    // しゃがむときは曲げたひざが、体の前で手を動かすときは手が見えるよう、少し横を向く。
    // スクロールのときは、画面を見るために後ろを向く（使う人に背中を見せる）
    const still = 1 - this.walkWeight;
    const turn =
      this.reachK > 0
        ? 0
        : this.walkDir * WALK_TURN * this.walkWeight +
          (CROUCH_TURN * m.crouch + HANDS_TURN * this.handsFront + SCROLL_TURN * this.facingScreen) * still;
    const yawBefore = this.yaw;
    this.yaw += (turn - this.yaw) * Math.min(1, dt * 10);
    this.stepTurn(dt, this.yaw - yawBefore, still * (1 - m.floating) * (1 - m.held));
    this.lookAtCursor(m);
    this.object.rotation.y = this.yaw;
    this.applyLean();
    if (this.model.idleSway) {
      this.object.rotation.y +=
        Math.sin(m.time * 0.7) * 0.15 * (1 - this.walkWeight) * (1 - this.reachK) * (1 - this.facingScreen);
    }
    applyPose(this.rig, pose);

    const hand = this.reachK > 0 ? this.shoulder + this.armLength * this.reachK : 0;
    this.top = Math.max(this.height, hand, this.leapHand);
  }

  settle(m: Motion, dx: number, dy: number) {
    this.model.settle?.(m, dx, dy);
  }

  reset() {
    this.model.reset?.();
  }

  /** 右手の指先がいまある場所。前腕は T ポーズで -x（体の右）を向いている。その先、腕の長さの半分のところを指先とする */
  fingertip(): THREE.Vector3 | null {
    const arm = this.rig.bones.rightLowerArm;
    if (!arm) return null;
    arm.updateWorldMatrix(true, false);
    return arm.localToWorld(new THREE.Vector3(-this.armLength / 2, 0, 0));
  }

  dispose() {
    this.model.dispose();
  }

  /** 歩く動き。moved はこのフレームで横に動いた量（CSS ピクセル） */
  private updateWalk(dt: number, moved: number) {
    const speed = dt > 0 ? Math.abs(moved) / dt / PX_PER_METER : 0; // メートル/秒
    const target = speed > 0.15 ? 1 : 0;
    this.walkWeight += (target - this.walkWeight) * Math.min(1, dt * 8);
    if (Math.abs(moved) > 0.01) this.walkDir = Math.sign(moved);
    if (this.walkWeight < 0.01) {
      this.walkWeight = 0;
      this.stepPhase = 0;
      return;
    }
    // 1歩（STEP メートル）進むごとに、足の運びを π 進める。止まりかけたら、足をそろえる位置へ
    if (target) {
      this.stepPhase += (Math.PI * speed * dt) / STEP;
    } else {
      const rest = Math.round(this.stepPhase / Math.PI) * Math.PI;
      this.stepPhase += (rest - this.stepPhase) * Math.min(1, dt * 10);
    }
    this.drop += walkPose(this.pose_, this.stepPhase, this.walkWeight);
  }

  /**
   * 体全体を、指先（leanPivot）を中心に傾ける。指先は押す場所に残したまま、足のほうが画面の左へ振れる。
   * 体の向き（y）を回したあと、画面から見た向きで傾けたいので、z を最後に回す
   */
  private applyLean() {
    const o = this.object;
    o.rotation.order = "ZYX";
    o.rotation.z = -this.lean;
    const { x, y } = this.leanPivot;
    const c = Math.cos(this.lean);
    const sn = Math.sin(this.lean);
    // 中心が動かないよう、傾けた分だけ足もとをずらす（時計回りに回すと (x, y) は (x cos + y sin, -x sin + y cos) へ行く）
    o.position.set(x - (x * c + y * sn), y - (-x * sn + y * c), 0);
  }

  /**
   * その場で向きを変えるときの足踏み。人は体だけをひねらず、足を交互に上げて少しずつ向きを変える。
   * turned はこのフレームで回った角度、still は歩いていない度合い（歩いているときは歩く足に任せる）
   */
  private stepTurn(dt: number, turned: number, still: number) {
    const speed = dt > 0 ? Math.abs(turned) / dt : 0; // ラジアン/秒
    const target = speed > 0.6 ? still : 0;
    this.turnWeight += (target - this.turnWeight) * Math.min(1, dt * 12);
    if (this.turnWeight < 0.01) {
      this.turnWeight = 0;
      this.turnPhase = 0;
      return;
    }
    // TURN_STEP 回るごとに 1 歩。回り終わったら、足をそろえる位置へ
    if (target) this.turnPhase += (Math.PI * Math.abs(turned)) / TURN_STEP;
    else {
      const rest = Math.ceil(this.turnPhase / Math.PI) * Math.PI;
      this.turnPhase += (rest - this.turnPhase) * Math.min(1, dt * 10);
    }
    const s = Math.sin(this.turnPhase);
    const w = this.turnWeight;
    // 上げる足は、ももを少し前に上げて、ひざを曲げる（かかとが上がる）。もう片方の足で立つ
    const left = Math.max(0, s) * w;
    const right = Math.max(0, -s) * w;
    addRotation(this.pose_, "leftUpperLeg", -0.35 * left, 0, 0);
    addRotation(this.pose_, "leftLowerLeg", 0.75 * left, 0, 0);
    addRotation(this.pose_, "rightUpperLeg", -0.35 * right, 0, 0);
    addRotation(this.pose_, "rightLowerLeg", 0.75 * right, 0, 0);
    // 足を上げるたびに、体が少し上下する
    this.drop += 0.015 * Math.abs(s) * w;
  }

  /** つかまれているときのポーズ：両腕を上げ、足をぶらさげ、動かした向きと逆に体がゆれる */
  private poseHeld(m: Motion) {
    if (m.held < 0.01) return;
    const k = m.held;
    addRotation(this.pose_, "rightUpperArm", 0, 0, -1.5 * k);
    addRotation(this.pose_, "leftUpperArm", 0, 0, 1.5 * k);
    bendLegs(this.pose_, this.rig, 0.3 * k); // 宙に浮いているので、腰は下げない
    const speed = m.dt > 0 ? m.moved / m.dt / PX_PER_METER : 0;
    addRotation(this.pose_, "hips", 0, 0, clamp(-speed * 0.08, -0.4, 0.4) * k);
  }

  /** ジャンプ：かがんで腕を後ろに引く → 跳んで腕を上げ、少しひざをたたむ → 着地してひざで受けとめる */
  private poseJump(m: Motion) {
    const j = m.jump;
    if (!j) return;
    let bend: number;
    let arms = 0; // 腕を上げる度合い（0〜1）
    let grounded = true; // 足が床についているか（ついていれば、ひざを曲げた分だけ腰を下げる）
    if (j.phase === "crouch") {
      bend = 0.55 * j.k;
      addRotation(this.pose_, "rightUpperArm", 0.6 * j.k, 0, 0);
      addRotation(this.pose_, "leftUpperArm", 0.6 * j.k, 0, 0);
    } else if (j.phase === "air") {
      bend = 0.35 * Math.sin(j.k * Math.PI);
      arms = Math.sin(j.k * Math.PI);
      grounded = false;
    } else {
      bend = 0.5 * Math.sin((1 - j.k) * Math.PI * 0.5) * (1 - j.k * 0.2);
    }
    // 腕を上げて、ばんざいに近い形へ
    addRotation(this.pose_, "rightUpperArm", 0, 0, -2.2 * arms);
    addRotation(this.pose_, "leftUpperArm", 0, 0, 2.2 * arms);
    const drop = bendLegs(this.pose_, this.rig, bend);
    if (grounded) this.drop += drop;
  }

  /** 押す：左腕（画面の右の肩）を押す場所へ伸ばす。近ければ、ひじを曲げて指先をちょうど届かせる */
  private posePress(m: Motion) {
    const p = m.press;
    this.reachK = p ? p.k : 0;
    if (!p) return;
    // 手の届く高さ（肩＋腕）より上なら、アプリが足りない分だけ跳ばせている
    const jump = Math.max(0, p.above - (this.shoulder + this.armLength));
    const dx = p.dx - this.shoulderX;
    const dy = p.above - (this.shoulder + jump);
    this.pointArm(Math.atan2(dy, dx), p.k, m.lift, "left", Math.hypot(dx, dy));
  }

  /**
   * 後ろを向いてジャンプで押す（Motion.leap）。人の動きをまねる：
   * - stretch：右腕（後ろを向くと画面の右の肩）を押す場所へ伸ばし、つま先立ちを 2〜3 回すばやくくり返す。
   *   届かないので、腕を少し下ろして見上げる → かがんで両腕を後ろへ引く → 腕を振り上げて跳び、いちばん上で押す → ひざで受けとめる
   * - leap：最初から深くかがんで両腕を後ろへ引き、大きく跳ぶ
   * 腕は、腕を真下に下ろしてから x で前へ振り上げる角度（θ。0 が真下、π が真上）で動かす（スクロールと同じ）。
   * 後ろを向いている度合い（0〜1）を返す
   */
  private poseLeap(m: Motion): number {
    const l = m.leap;
    this.leapHand = 0;
    this.lean = 0;
    if (!l) return 0;
    const pose = this.pose_;
    const L = this.armLength;
    // 腕は、体が後ろを向ききってから上げる（スクロールと同じ）
    const arms = clamp((this.yaw / SCROLL_TURN - 0.8) / 0.15, 0, 1);
    // いちばん上で指先が押す場所に届く、押す腕の角度（跳ぶ高さが足りすぎるときは、腕を少し前に倒して合わせる）
    const need = l.above - (this.shoulder + l.height); // 肩から押す場所までの高さ
    const aim = Math.acos(clamp(-need / L, -1, 1));
    const ease = (t: number) => t * t * (3 - 2 * t);
    let press = 0; // 押す腕（右腕）の角度 θ
    let other = 0; // もう片方の腕（左腕）の角度 θ
    let otherOut = 0; // もう片方の腕を横に開く（バランスをとる）
    let bend = 0; // ひざを曲げる度合い
    let grounded = true;
    let tilt = 0; // 首を押す腕と反対へかしげる（頭やフードで腕が隠れないように。人も腕を上げると首をよける）
    let out = 0; // 押す腕を少し横へ開く
    let toes = 0; // つま先立ち（足首を伸ばす角度）
    let rightKnee = 0; // 右脚だけひざを曲げる度合い（いちばん上で、体を傾けるとき）
    let shrug = 0; // 右肩を持ち上げる度合い（腕を肩ごと伸ばす）
    let curl = -1; // ひじを前へ曲げる角度（両腕。マイナスなら、腕の角度に合わせて少しだけ曲げる）
    let fold = 0; // 上げた腕のひじを、頭のほうへたたむ角度（後ろから見て、ひじが横に張り出す）
    let spine = 0; // そる（マイナス）
    let back = 1;
    switch (l.phase) {
      case "turn":
        back = l.k;
        break;
      case "reach": {
        const e = ease(l.k);
        press = (Math.PI - 0.1) * e;
        otherOut = 0.35 * e;
        tilt = 0.2 * e;
        out = 0.12 * e;
        shrug = 0.6 * e;
        spine = -0.06 * e;
        break;
      }
      case "tiptoe":
        // つま先立ちに合わせて、腕も肩ごと伸びる。体をそらし、もう片方の腕でバランスをとる
        press = Math.PI - 0.1 + 0.08 * l.pop;
        otherOut = 0.35 + 0.25 * l.pop;
        other = 0.4 * l.pop;
        tilt = 0.2;
        out = 0.12;
        toes = 0.5 * l.pop;
        shrug = 0.6 + 0.4 * l.pop;
        spine = -0.08 - 0.06 * l.pop;
        break;
      case "giveup": {
        // 届かない。腕を肩の高さくらいまで下ろし、少し肩を落とす
        const e = ease(l.k);
        press = Math.PI - 0.1 - 1.0 * e;
        otherOut = 0.35 * (1 - e);
        tilt = 0.2 * (1 - e);
        out = 0.12 * (1 - e);
        shrug = 0.6 * (1 - e);
        spine = -0.08 + 0.12 * e;
        break;
      }
      case "crouch": {
        // かがんで、ひじを曲げたまま両腕を後ろへ引く（はずみをつける）
        const e = ease(l.k);
        const from = l.style === "stretch" ? Math.PI - 1.1 : 0;
        bend = (l.style === "leap" ? 0.85 : 0.6) * e;
        press = from + (-0.7 - from) * e;
        other = -0.7 * e;
        curl = ELBOW_BENT * e;
        break;
      }
      case "push": {
        // 曲げたひざを一気に伸ばして床をける（だんだん速く）。腕はひじを曲げたまま、後ろから前へ振り出す。最後につま先で押す
        const k = l.k;
        bend = (l.style === "leap" ? 0.85 : 0.6) * (1 - k * k);
        press = -0.7 + (SWING_AT_TAKEOFF + 0.7) * k * k;
        other = press;
        curl = ELBOW_BENT;
        toes = 0.5 * Math.max(0, (k - 0.5) / 0.5);
        break;
      }
      case "air": {
        // u：0（跳んだ）〜 0.5（いちばん上）〜 1（着地）
        const u = l.k;
        grounded = false;
        // ひざは伸びて床を離れる。空中では少したたみ、落ちながら着地に向けて伸ばす
        bend = 0.15 * Math.sin(Math.PI * u);
        // いちばん上では、右肩・右腕を持ち上げた分だけ重心が左へ寄る：右手の指先から左足までが一直線になるよう、
        // 指先を中心に体を少し傾け（足が画面の左へ）、左足は伸ばしたまま、右脚はひざを少し曲げる
        const top = Math.sin(Math.PI * clamp((u - 0.15) / 0.7, 0, 1));
        this.lean = LEAN * top * arms;
        this.leanPivot.set(l.dx, this.shoulder + L);
        rightKnee = top;
        shrug = top;
        // 押す腕：ひじを曲げたまま振り上げる。
        // 跳び上がって頂点に近づくほどひじを伸ばしていき、頂点で伸びきって押す。落ちながら少し下ろし、また少し曲げる
        if (u < 0.3) press = SWING_AT_TAKEOFF + (aim - SWING_AT_TAKEOFF) * ease(u / 0.3);
        else if (u < 0.6) press = aim;
        else press = aim + (2.2 - aim) * ease((u - 0.6) / 0.4);
        // かがんだときの前への曲げは、振り上げながら、頭のほうへたたむ曲げに替える
        const swap = ease(Math.min(1, u / 0.15));
        const open = u < 0.5 ? 1 - ease(u / 0.5) : 0; // 曲がっている度合い：跳んだとき 1 → 頂点で 0
        curl = ELBOW_BENT * open * (1 - swap);
        fold = u < 0.5 ? ELBOW_BENT * open * swap : u < 0.62 ? 0 : 0.5 * ease((u - 0.62) / 0.38);
        // もう片方の腕：一緒に振り上げてはずみをつけ、いちばん上の前から下ろしてバランスをとる
        other =
          u < 0.35
            ? SWING_AT_TAKEOFF + (2.3 - SWING_AT_TAKEOFF) * ease(u / 0.35)
            : 2.3 - 1.5 * ease((u - 0.35) / 0.65);
        // ひじを曲げているあいだは、ひじを横に張る（後ろから腕が見える）。伸ばすときに、押す場所の真下へ寄せる
        const wing = fold / ELBOW_BENT;
        otherOut = 0.3 * Math.sin(Math.PI * u) + 0.8 * wing;
        tilt = 0.2 * Math.sin(Math.PI * u);
        out = 0.12 * Math.sin(Math.PI * u) + 0.9 * wing;
        // 床をけったつま先は、空中でも伸びたまま。着地の前に戻す
        toes = 0.5 * Math.max(0, 1 - u / 0.7);
        spine = -0.12 * Math.sin(Math.PI * u);
        break;
      }
      case "land": {
        // ひざで受けとめる（高く跳んだほど深く）→ 立つ。腕は前に出してバランスをとり、下ろす
        const depth = clamp(0.35 + 0.45 * l.height, 0.4, 0.85);
        const k = l.k;
        bend = depth * (k < 0.3 ? Math.sin((k / 0.3) * (Math.PI / 2)) : 1 - ease((k - 0.3) / 0.7));
        press = 2.2 * (1 - ease(Math.min(1, k / 0.4))) + 0.6 * Math.sin(Math.PI * k);
        other = 0.8 * (1 - k) + 0.3 * Math.sin(Math.PI * k);
        break;
      }
      case "turnBack":
        back = 1 - l.k;
        break;
    }
    const down = Math.PI / 2 - ARM_DOWN; // 腕を真下にする z の量
    // 押す腕は右腕（後ろを向いたとき、画面の右の肩）
    addRotation(pose, "rightUpperArm", -press * arms, 0, (down - out) * arms);
    addRotation(pose, "leftUpperArm", -other * arms, 0, (-down + otherOut) * arms);
    // 伸ばしきった腕は、ひじを伸ばす。曲げ伸ばしの途中は少し曲げる（右腕は y をプラス、左腕はマイナスに回すと曲がる）
    // 上げた腕のひじを頭のほうへたたむのは z（右腕はプラス、左腕はマイナス）
    const bent = curl >= 0 ? curl : 0.25 * (1 - Math.min(1, Math.abs(press) / 2.5));
    addRotation(pose, "rightLowerArm", 0, bent * arms, fold * arms);
    if (curl >= 0) addRotation(pose, "leftLowerArm", 0, -curl * arms, -fold * arms);
    const legs = bendLegs(pose, this.rig, bend);
    if (grounded) this.drop += legs;
    // 見上げる向きは、押す場所を見続ける（lookAtCursor）。ここでは首をかしげるだけ
    addRotation(pose, "head", 0, 0, -tilt * arms);
    addRotation(pose, "spine", spine * arms, 0, 0);
    addRotation(pose, "leftFoot", toes * arms, 0, 0);
    addRotation(pose, "rightFoot", toes * arms, 0, 0);
    addRotation(pose, "rightUpperLeg", -0.45 * rightKnee * arms, 0, 0);
    addRotation(pose, "rightLowerLeg", 0.9 * rightKnee * arms, 0, 0);
    // 右肩（鎖骨）は z をマイナスに回すと上がる
    addRotation(pose, "rightShoulder", 0, 0, -SHRUG * shrug * arms);
    // 押す腕の指先の高さ（足もとから。浮いた分を除く）
    this.leapHand = this.shoulder - L * Math.cos(press) * Math.cos(fold / 2);
    return back;
  }

  /**
   * スクロール：後ろを向いて、シャッターを開け閉めするように全身を使う。
   * 下へは、両手を頭の上でつかんで、しゃがみながら引き下ろす。上へは、しゃがんでつかんで、立ち上がりながら押し上げる。
   * 後ろを向いている度合い（0〜1）を返す
   */
  private poseScroll(m: Motion): number {
    const s = m.scroll;
    if (!s) return 0;
    const k = s.k;
    const h = s.high * k + (1 - k) * 0.5;
    // 腕は、体が後ろを向ききってから上げる（回っているあいだに腕を前に出さない）。
    // 体の向き（yaw）は facingScreen を追いかけて遅れて回るので、実際の向きで見る
    const arms = k * clamp((this.yaw / SCROLL_TURN - 0.8) / 0.15, 0, 1);
    // 両腕：手の間を肩幅のまま、体の前（画面のほう）をまっすぐ上下に動かす。
    // 腕を真下に下ろしてから、x で前へ振り上げる（低いときは腰の前、高いときは頭の上）
    const swing = -(0.75 + 2.35 * h);
    const down = Math.PI / 2 - ARM_DOWN;
    addRotation(this.pose_, "rightUpperArm", swing * arms, 0, down * arms);
    addRotation(this.pose_, "leftUpperArm", swing * arms, 0, -down * arms);
    // 手の高さに合わせて、ひざを曲げてしゃがむ（毎回同じ深さ）。高いときは背伸びして、少しそる
    this.drop += bendLegs(this.pose_, this.rig, 0.85 * (1 - h) * arms);
    this.rise += 0.03 * Math.max(0, h - 0.85) * arms;
    addRotation(this.pose_, "spine", -0.12 * h * arms, 0, 0);
    // 手もと（シャッター）を見る：高いときは見上げる
    addRotation(this.pose_, "head", (0.15 - 0.45 * h) * arms, 0, 0);
    return k;
  }

  /** ポチ。体の前で手を出しているなら、その度合い（0〜1）を返す（横を向くのに使う） */
  private poseTap(m: Motion): number {
    const p = m.tap;
    // 押しているあいだ（pressAt）は、腕をそちらに使っているので重ねない
    if (!p || this.reachK > 0) return 0;
    const k = p.k;
    // 体を少し前に倒して、押す勢いを見せる
    addRotation(this.pose_, "spine", 0.08 * k, 0, 0);
    if (p.target) {
      this.pointArm(Math.atan2(p.target.above - this.shoulder, p.target.dx), k, m.lift + this.rise);
      return 0;
    }
    // 場所がなければ、右手で体の前を押す（腕を前に上げ、ひじを伸ばす）
    const r = this.pose_.rightUpperArm!;
    r.x += -1.35 * k;
    r.z += (0.35 - r.z) * k;
    this.pose_.rightLowerArm?.multiplyScalar(1 - k);
    return 1;
  }

  /** タイピング：両手を体の前に出し、ひじを曲げて、キーボードの上に置く。体の前で手を動かしている度合いを返す */
  private poseTyping(m: Motion): number {
    const p = m.typing;
    if (!p) return 0;
    const k = p.k;
    addRotation(this.pose_, "rightUpperArm", -0.45 * k, 0, 0.12 * k);
    addRotation(this.pose_, "leftUpperArm", -0.45 * k, 0, -0.12 * k);
    addRotation(this.pose_, "rightLowerArm", 0, 1.4 * k, 0);
    addRotation(this.pose_, "leftLowerArm", 0, -1.4 * k, 0);
    // キーを打った直後に、打った手をはねさせる
    if (p.sinceKey < KEY_BOUNCE) {
      const bounce = Math.sin((p.sinceKey / KEY_BOUNCE) * Math.PI) * k;
      addRotation(this.pose_, p.hand ? "rightLowerArm" : "leftLowerArm", -0.35 * bounce, 0, 0);
    }
    // 手もとを見る
    addRotation(this.pose_, "head", 0.3 * k, 0, 0);
    addRotation(this.pose_, "spine", 0.05 * k, 0, 0);
    return k;
  }

  /** 追いかけているときは、頭をカーソルのほうへ向ける */
  private lookAtCursor(m: Motion) {
    const c = m.look;
    if (!c) return;
    const headY = c.groundY - (this.height - this.drop + (m.lift + this.rise + m.hop)) * PX_PER_METER;
    const dx = (c.x - c.feetX) / PX_PER_METER;
    const dy = (headY + 40 - c.y) / PX_PER_METER; // 頭よりカーソルが上ならプラス
    if (c.screen) {
      // 画面の中の場所は、体の後ろ側（画面の奥）にあるとして、そちらへ顔を向ける。
      // 体が正面を向いていて首だけでは向けないあいだは、見上げるだけにする
      const want = Math.atan2(dx, -GAZE_DEPTH) - this.yaw;
      const yaw = Math.atan2(Math.sin(want), Math.cos(want)); // -π〜π
      const reachable = clamp((2.4 - Math.abs(yaw)) / 0.6, 0, 1);
      addRotation(
        this.pose_,
        "head",
        -clamp(Math.atan2(dy, GAZE_DEPTH), -0.3, 0.9),
        clamp(yaw, -0.9, 0.9) * reachable,
        0,
      );
      return;
    }
    // 体が回っている分は差し引く
    const yaw = clamp(Math.atan2(dx, 1.2), -0.9, 0.9) - this.yaw;
    addRotation(this.pose_, "head", -clamp(Math.atan2(dy, 1.5), -0.5, 0.6), clamp(yaw, -0.9, 0.9), 0);
  }

  /**
   * 腕を、下ろした形から angle の向き（ラジアン。右が 0、上が π/2）へ、k の度合いだけ回す。
   * 画面の右（+x）なら左腕、左なら右腕を使う（体の前で腕が交差しないように）。
   * lift はいま浮いている高さ（跳んでいるときは、少しひざをたたむ）
   */
  private pointArm(angle: number, k: number, lift: number, arm?: "left" | "right", distance?: number) {
    if (k <= 0) return;
    // 右か左か：決まっていなければ、角度が -π/2〜π/2 なら画面の右
    const right = arm ? arm === "left" : Math.cos(angle) >= 0;
    const bone = right ? "leftUpperArm" : "rightUpperArm";
    // 左腕は T ポーズで +x を向くので、z の角度がそのまま向き。右腕は -x を向くので π ずらす
    let target = right ? angle : angle - Math.PI;
    if (target > Math.PI) target -= Math.PI * 2;
    if (target < -Math.PI) target += Math.PI * 2;
    const r = this.pose_[bone]!;
    // 腕を伸ばすあいだは、歩く・しゃがむで足した前後の振りを消す
    r.x *= 1 - k;
    r.y *= 1 - k;
    r.z += (target - r.z) * k;
    const lower = this.pose_[right ? "leftLowerArm" : "rightLowerArm"];
    if (lower) {
      lower.multiplyScalar(1 - k);
      // 押す場所が腕の長さより近ければ、ひじを前に曲げて、画面の上で指先がちょうどそこに来るようにする
      // （上腕と前腕は同じ長さとみなす。前腕を前に θ 曲げると、見かけの腕の長さは半分＋半分×cos θ）
      if (distance !== undefined && distance < this.armLength) {
        const half = this.armLength / 2;
        const bend = Math.acos(clamp((distance - half) / half, 0, 1));
        // 前に曲げるのは、左腕は y が負、右腕は正（walkPose と同じ）
        lower.y += (right ? -bend : bend) * k;
      }
    }
    // ジャンプして押すときは、少しひざをたたむ（宙に浮いているので、腰は下げない）
    const tuck = Math.min(1, lift / 0.3) * 0.3;
    if (tuck > 0) bendLegs(this.pose_, this.rig, tuck);
  }
}
