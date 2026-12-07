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
  /** 体の前で手を動かしている度合い（0〜1）。横を向く角度に使う */
  private handsFront = 0;
  /** スクロールで後ろを向いている度合い（0〜1） */
  private facingScreen = 0;
  /** 体の向き（ラジアン。0 が正面、プラスで画面の右を向く） */
  private yaw = 0;
  /** 押す動きの進み（0 = 立っている、1 = 手が押す場所に届いている） */
  private reachK = 0;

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
    const screen = this.poseScroll(m);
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
    this.yaw += (turn - this.yaw) * Math.min(1, dt * 10);
    this.lookAtCursor(m);
    this.object.rotation.y = this.yaw;
    if (this.model.idleSway) {
      this.object.rotation.y +=
        Math.sin(m.time * 0.7) * 0.15 * (1 - this.walkWeight) * (1 - this.reachK) * (1 - this.facingScreen);
    }
    applyPose(this.rig, pose);

    const hand = this.reachK > 0 ? this.shoulder + this.armLength * this.reachK : 0;
    this.top = Math.max(this.height, hand);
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
