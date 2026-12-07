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
      this.placeholder.rotation.y = Math.sin(this.time * 0.7) * 0.15;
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
    g.add(body, head);
    this.placeholder = g;
    this.height = 1.58;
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

    this.vrm = loaded;
    this.root.add(loaded.scene);
  }
}
