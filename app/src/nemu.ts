import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRM, VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import type { Emotion } from "./messages";
import { clamp, PX_PER_METER, Stage } from "./stage";

/** 移動の速さ（CSS ピクセル/秒） */
const WALK_SPEED = 500;
/** 画面の左右の端から、これより外には出ない（CSS ピクセル） */
const EDGE = 60;
/** はねる時間（秒）と高さ（メートル） */
const HOP_TIME = 0.45;
const HOP_HEIGHT = 0.18;
/** 押すときの、手を伸ばす（ジャンプする）時間と着地する時間（秒）。#85 のモックと同じ */
const PRESS_RISE = 0.58;
const PRESS_LAND = 0.49;
/** release が来なくても、押したまま待つのはここまで（秒） */
const PRESS_HOLD_MAX = 5;
/** release が来てから、最低これだけは押したままにする（秒）。すぐ戻ると押したように見えない */
const PRESS_HOLD_MIN = 0.2;

const EMOTIONS = ["happy", "angry", "sad", "relaxed", "surprised"] as const;

/** NEMU. の体。舞台の床の上に立ち、指示された動きをする */
export class Nemu {
  /** 足もとの位置（ウィンドウの左からの CSS ピクセル） */
  x = 0;

  private readonly root = new THREE.Group();
  private readonly loader = new GLTFLoader();
  private vrm: VRM | null = null;
  private placeholder: THREE.Group | null = null;
  /** モデルの背の高さ（メートル） */
  private height = 1.6;
  /** まだどこにも動かされていない（最初の場所にいる） */
  private atHome = true;
  private walk: {
    from: number;
    to: number;
    t: number;
    time: number;
    onArrive?: (interrupted: boolean) => void;
  } | null = null;
  private hopT = -1; // -1 ははねていない
  /** 押す動き。phase は rise（手を伸ばす・跳ぶ）→ hold（押したまま）→ land（戻る） */
  private press: {
    x: number;
    y: number;
    phase: "rise" | "hold" | "land";
    t: number;
    released: boolean;
    onTouch?: () => void;
    onDone?: (interrupted: boolean) => void;
  } | null = null;
  /** 押す動きの進み（0 = 立っている、1 = 手が押す場所に届いている） */
  private reach = 0;
  /** 仮の体の腕（肩を軸に回す） */
  private arm: THREE.Group | null = null;
  /** 肩の高さと腕の長さ（メートル。モデルに合わせて決める） */
  private shoulder = 1.05;
  private armLength = 0.55;
  private lift = 0; // 床からの高さ（メートル）
  private emotion: Emotion = "neutral";
  private time = 0;
  private nextBlink = 2;

  constructor(private readonly stage: Stage) {
    this.loader.register((parser) => new VRMLoaderPlugin(parser));
    stage.scene.add(this.root);
    this.usePlaceholder();
  }

  /** 頭の上の高さ（ウィンドウの上からの CSS ピクセル） */
  get headY(): number {
    return this.stage.floorY - (this.height + this.lift) * PX_PER_METER;
  }

  /** 体と伸ばした手のいちばん上（ウィンドウの上からの CSS ピクセル）。キャンバスをここまで写す */
  get topY(): number {
    const hand = this.reach > 0 ? this.shoulder + this.armLength * this.reach : 0;
    return this.stage.floorY - (Math.max(this.height, hand) + this.lift) * PX_PER_METER;
  }

  /** 押している途中か。このあいだは、クリックを下のアプリに通す（押す場所に NEMU. の手が重なるため） */
  get pressing(): boolean {
    return this.press !== null;
  }

  /**
   * 画面の位置が NEMU. の近くか。動きではみ出す分の余白を含む。
   * 当たり判定でピクセルを読む前の下調べに使う（遠いところでは読まずに済む）。
   */
  isNear(x: number, y: number): boolean {
    const h = this.height * PX_PER_METER;
    return Math.abs(x - this.x) < h * 0.6 && y > this.headY - h * 0.3 && y < this.stage.floorY + 10;
  }

  /** public/models/nemu.vrm があれば出す。なければ仮の体のまま */
  async loadDefault() {
    try {
      this.useVrm(await this.loader.loadAsync("/models/nemu.vrm"));
    } catch {
      // VRM を置いていない
    }
  }

  /** VRM ファイルに差し替える */
  async loadFile(file: File) {
    this.useVrm(await this.loader.parseAsync(await file.arrayBuffer(), ""));
  }

  /**
   * x の真下まで床の上を移動する。着いたら onArrive(false) を呼ぶ。
   * 着く前に次の walkTo が来たら、前の移動は onArrive(true)（途中で止められた）で終わる。歩く動きは #26 で作る
   */
  walkTo(x: number, onArrive?: (interrupted: boolean) => void) {
    this.walk?.onArrive?.(true);
    this.atHome = false;
    const to = this.clampX(x);
    const time = Math.max(0.25, Math.abs(to - this.x) / WALK_SPEED);
    this.walk = { from: this.x, to, t: 0, time, onArrive };
  }

  /**
   * (x, y)（CSS ピクセル）に手を伸ばして押す。真下にいなければ、先に歩いていく。
   * 手が届かない高さならジャンプする。手が届いたら onTouch を呼び、release() まで押したまま待つ。
   * 着地したら onDone(false) を呼ぶ。
   * 終わる前に次の pressAt が来たら、前の押す動きは onDone(true) で終わる
   */
  pressAt(
    x: number,
    y: number,
    onTouch?: () => void,
    onDone?: (interrupted: boolean) => void,
  ) {
    const p = this.press;
    this.press = null;
    p?.onDone?.(true);
    const start = () => {
      this.press = { x, y, phase: "rise", t: 0, released: false, onTouch, onDone };
    };
    if (Math.abs(this.clampX(x) - this.x) > 4) {
      this.walkTo(x, (interrupted) => (interrupted ? onDone?.(true) : start()));
    } else {
      start();
    }
  }

  /** pressAt で押したまま待っている手を戻し、着地する */
  release() {
    if (this.press) this.press.released = true;
  }

  /** その場で小さくはねる */
  hop() {
    this.hopT = 0;
  }

  setEmotion(emotion: Emotion) {
    this.emotion = emotion;
  }

  update(dt: number) {
    this.time += dt;

    if (this.walk) {
      const w = this.walk;
      w.t += dt;
      const k = Math.min(w.t / w.time, 1);
      this.x = w.from + (w.to - w.from) * (k * k * (3 - 2 * k)); // 動き始めと止まる前をゆっくりに
      if (k >= 1) {
        this.walk = null;
        w.onArrive?.(false);
      }
    } else if (this.atHome) {
      this.x = Math.max(this.stage.width - 200, this.stage.width / 2);
    }
    this.x = this.clampX(this.x);

    // 呼吸のようにゆっくり上下
    this.lift = Math.sin(this.time * 2) * 0.01;
    this.pointArm(this.updatePress(dt));
    if (this.hopT >= 0) {
      this.hopT += dt;
      this.lift += Math.max(0, Math.sin((this.hopT / HOP_TIME) * Math.PI)) * HOP_HEIGHT;
      if (this.hopT > HOP_TIME) this.hopT = -1;
    }
    const feet = this.stage.toWorld(this.x, this.stage.floorY);
    this.root.position.set(feet.x, feet.y + this.lift, 0);

    if (this.vrm) {
      const em = this.vrm.expressionManager;
      if (em) {
        // まばたき
        if (this.time > this.nextBlink) {
          const k = this.time - this.nextBlink;
          em.setValue("blink", k < 0.08 ? k / 0.08 : Math.max(0, 1 - (k - 0.08) / 0.08));
          if (k > 0.16) this.nextBlink = this.time + 2 + Math.random() * 3;
        }
        for (const name of EMOTIONS) em.setValue(name, name === this.emotion ? 1 : 0);
      }
      this.vrm.update(dt);
    } else if (this.placeholder) {
      // 押しているあいだは、正面を向いたまま
      this.placeholder.rotation.y = this.reach > 0 ? 0 : Math.sin(this.time * 0.7) * 0.15;
    }
  }

  /**
   * 押す動きを進め、床からの高さ（lift）を足す。腕を向ける角度（ラジアン。右が 0、上が π/2）を返す。
   * 動きの形は #85 のモック（desktop-motion.mjs）と同じ：伸ばすときは速く始まってゆっくり届き、戻るときはその逆
   */
  private updatePress(dt: number): number | null {
    const p = this.press;
    if (!p) {
      this.reach = 0;
      return null;
    }
    p.t += dt;
    if (p.phase === "rise") {
      const k = Math.min(p.t / PRESS_RISE, 1);
      this.reach = 1 - (1 - k) ** 2;
      if (k >= 1) {
        p.phase = "hold";
        p.t = 0;
        p.onTouch?.();
      }
    } else if (p.phase === "hold") {
      this.reach = 1;
      if ((p.released && p.t >= PRESS_HOLD_MIN) || p.t >= PRESS_HOLD_MAX) {
        p.phase = "land";
        p.t = 0;
      }
    } else {
      const k = Math.min(p.t / PRESS_LAND, 1);
      this.reach = 1 - k * k;
      if (k >= 1) {
        this.press = null;
        this.reach = 0;
        p.onDone?.(false);
        return null;
      }
    }

    // 押す場所の床からの高さ（メートル）。手の届く高さ（肩＋腕）より上なら、足りない分だけ跳ぶ
    const above = (this.stage.floorY - p.y) / PX_PER_METER;
    const jump = Math.max(0, above - (this.shoulder + this.armLength));
    this.lift += jump * this.reach;
    // 肩から押す場所への向き
    const dx = (p.x - this.x) / PX_PER_METER;
    const dy = above - (this.shoulder + jump);
    return Math.atan2(dy, dx);
  }

  /** 腕を、下ろした形から angle の向きへ、押す動きの進みに合わせて回す */
  private pointArm(angle: number | null) {
    const k = angle === null ? 0 : this.reach;
    const a = angle ?? -Math.PI / 2;
    if (this.arm) {
      // 仮の体の腕は、肩から真下に下がっている（回す角度 0 が真下、π が真上）
      this.arm.rotation.z = (a + Math.PI / 2) * k;
    }
    if (this.vrm) {
      // VRM の右腕は、T ポーズでは画面の左（-x）を向く。1.2 で下ろした形にしてある（useVrm）
      const arm = this.vrm.humanoid.getNormalizedBoneNode("rightUpperArm");
      if (arm) {
        let target = a - Math.PI;
        if (target < -Math.PI) target += Math.PI * 2;
        arm.rotation.z = 1.2 + (target - 1.2) * k;
      }
    }
  }

  private clampX(x: number): number {
    const w = this.stage.width;
    return clamp(x, Math.min(EDGE, w / 2), Math.max(w - EDGE, w / 2));
  }

  private clearModel() {
    if (this.vrm) {
      this.root.remove(this.vrm.scene);
      VRMUtils.deepDispose(this.vrm.scene);
      this.vrm = null;
    }
    if (this.placeholder) {
      this.root.remove(this.placeholder);
      this.placeholder = null;
      this.arm = null;
    }
  }

  /** VRM がないときの仮の体（青いカプセルと頭） */
  private usePlaceholder() {
    this.clearModel();
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.28, 0.6, 8, 16),
      new THREE.MeshStandardMaterial({ color: 0x8fb8ff, roughness: 0.6 }),
    );
    body.position.y = 0.6;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.26, 24, 16),
      new THREE.MeshStandardMaterial({ color: 0xffe0c8, roughness: 0.7 }),
    );
    head.position.y = 1.32;
    // 腕：肩を軸にして回せるよう、肩の位置に置いたグループに、下に垂れる棒を入れる
    const arm = new THREE.Group();
    arm.position.set(0.3, 1.0, 0.05);
    const stick = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.06, 0.45, 4, 8),
      new THREE.MeshStandardMaterial({ color: 0x8fb8ff, roughness: 0.6 }),
    );
    stick.position.y = -0.27;
    arm.add(stick);
    g.add(body, head, arm);
    this.placeholder = g;
    this.arm = arm;
    this.height = 1.58;
    this.shoulder = 1.0;
    this.armLength = 0.55;
    this.root.add(g);
  }

  private useVrm(gltf: { userData: { vrm?: VRM } }) {
    const loaded = gltf.userData.vrm;
    if (!loaded) throw new Error("VRM ではないファイルです");
    this.clearModel();
    VRMUtils.removeUnnecessaryVertices(loaded.scene);
    VRMUtils.combineSkeletons(loaded.scene);
    VRMUtils.rotateVRM0(loaded); // VRM 0.x は向きが逆なので合わせる
    // 腕を下ろす（初期の T ポーズのままだと横に広がる）
    const h = loaded.humanoid;
    h.getNormalizedBoneNode("leftUpperArm")?.rotation.set(0, 0, -1.2);
    h.getNormalizedBoneNode("rightUpperArm")?.rotation.set(0, 0, 1.2);

    loaded.scene.updateMatrixWorld(true);
    const top = new THREE.Box3().setFromObject(loaded.scene).max.y;
    this.height = Number.isFinite(top) && top > 0.2 ? top : 1.6;
    // 肩の高さと、腕（上腕＋前腕＋手）の長さ。骨の位置から測る。測れなければ背の高さからの目安
    const at = (bone: "rightUpperArm" | "rightHand") => {
      const node = h.getNormalizedBoneNode(bone);
      return node ? new THREE.Vector3().setFromMatrixPosition(node.matrixWorld) : null;
    };
    const shoulder = at("rightUpperArm");
    const hand = at("rightHand");
    this.shoulder = shoulder ? shoulder.y : this.height * 0.82;
    this.armLength = shoulder && hand ? shoulder.distanceTo(hand) * 1.15 : this.height * 0.38;

    this.vrm = loaded;
    this.root.add(loaded.scene);
  }
}
