import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRM, VRMExpressionTextureTransformBind, VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import { Coat } from "./coat";
import type { Emotion } from "./messages";
import { addRotation, applyPose, bendLegs, BONES, type BoneName, type Pose, type Rig, walkPose } from "./motion";
import { createPlaceholder, PLACEHOLDER_HEIGHT } from "./placeholder";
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
/** 1歩の長さ（メートル）。歩く速さに合わせて足を運ぶ */
const STEP = 0.5;
/** 歩くとき、進む向きへ体を回す角度（ラジアン。π/2 で真横） */
const WALK_TURN = 1.1;
/** ジャンプ：かがむ時間、跳んでいる時間、着地してから立つまでの時間（秒）と、跳ぶ高さ（メートル） */
const JUMP_CROUCH = 0.16;
const JUMP_AIR = 0.5;
const JUMP_LAND = 0.24;
const JUMP_HEIGHT = 0.45;
/** しゃがむ：下がる時間と立ち上がる時間（秒）、しゃがんでいる長さを指定しなかったときの長さ（秒） */
const CROUCH_DOWN = 0.28;
const CROUCH_UP = 0.32;
const CROUCH_HOLD = 1.5;
/** タブ・ウィンドウを手前で折りたたみ、ポケットへしまう動き（秒） */
const POCKET_DURATION = 2.25;
/** しゃがむとき、横を向く角度（ラジアン） */
const CROUCH_TURN = 0.6;
/** ポチ（クリック）：手を出す時間、止める時間、戻す時間（秒） */
const TAP_OUT = 0.14;
const TAP_HOLD = 0.08;
const TAP_BACK = 0.22;
/** スクロール：シャッターを1回動かす時間（秒）と、長さを指定しなかったときの長さ（秒） */
const SCROLL_STROKE = 0.9;
/** 後ろを向くのにかかる時間（秒）。このあいだは、シャッターを動かし始めない */
const SCROLL_TURN_TIME = 0.35;
const SCROLL_TIME = 1.8;
/** タイピング：1文字を打つ間隔（秒。少しばらつかせる）と、手を出す・戻す時間（秒） */
const KEY_INTERVAL = 0.13;
const TYPE_READY = 0.3;
/** キーを打った手が、はねて戻るまでの時間（秒） */
const KEY_BOUNCE = 0.1;
/** 体の前で手を動かすとき（場所のないポチ、タイピング）、手が見えるよう横を向く角度（ラジアン） */
const HANDS_TURN = 0.55;
/** スクロールのとき、画面を見るために後ろを向く角度（ラジアン。π で真後ろ）。両手を左右そろえて見せるため、真後ろ */
const SCROLL_TURN = Math.PI;
/** マウスを追いかける：カーソルとの横の距離がこれより離れたら歩き出す。カーソルのこれだけ手前で止まる（CSS ピクセル） */
const CHASE_START = 110;
const CHASE_STOP = 70;
/**
 * マウスを追いかけるときの速さ。人が何かに近づくときのように、
 * 加速して上限の速さ（WALK_SPEED）で歩き、近づいたら減速して、カーソルの CHASE_PAUSE 手前でいったん止まる。
 * CHASE_PAUSE_TIME だけ立ち止まってから、CHASE_CREEP の速さでゆっくり CHASE_STOP まで寄る
 */
const CHASE_ACCEL = 900; // 加速の度合い（CSS ピクセル/秒²）
const CHASE_DECEL = 800; // 減速の度合い（CSS ピクセル/秒²）
const CHASE_PAUSE = 170; // いったん止まる距離（CSS ピクセル）
const CHASE_PAUSE_TIME = 0.45; // 立ち止まる時間（秒）
const CHASE_CREEP = 70; // ゆっくり寄る速さ（CSS ピクセル/秒）
/** カーソルになる：指さす向き（ラジアン。左上）と、指先とカーソルのすきま（CSS ピクセル）、ついていく速さ（1/秒） */
const POINT_ANGLE = (Math.PI * 3) / 4;
const POINT_GAP = 0;
const FLOAT_FOLLOW = 9;
/** つかんでからこれだけ動かしたら、クリックでなくドラッグとみなす（CSS ピクセル） */
const DRAG_START = 6;
/** 腕を下ろした形（z の角度。右腕はプラス、左腕はマイナス） */
const ARM_DOWN = 1.2;
/** 横に移動したとき、髪や服のゆれに伝える割合。1 だと、歩いているあいだコートのすそが真後ろへ流れたままになる */
const SWAY = 0.25;
/** ゆれに伝える速さの上限（メートル/秒。横、縦）。つかんで急に動かしたときに、髪や服が暴れないようにする */
const SWAY_MAX_X = 1;
const SWAY_MAX_Y = 2;

/** まばたき：1回の長さ（秒） */
const BLINK_TIME = 0.16;
/** 2D の顔で、半目の絵に切り替える表情の名前（VRM の決まった表情にはないので、NEMU. のモデルに足してある） */
const HALF_CLOSED = "sleepy";

const EMOTIONS = ["happy", "angry", "sad", "relaxed", "surprised"] as const;

/** NEMU. の体。舞台の床の上に立ち、指示された動きをする */
export class Nemu {
  /** 足もとの位置（ウィンドウの左からの CSS ピクセル） */
  x = 0;

  private readonly root = new THREE.Group();
  private readonly loader = new GLTFLoader();
  private vrm: VRM | null = null;
  /** コートの形を腕に合わせる。コートの形が入っていない VRM なら null */
  private coat: Coat | null = null;
  /** 顔が 2D の絵の切り替えでできている VRM か */
  private flatFace = false;
  /** 髪や服のゆれ（spring bone）の基準。体といっしょに横へ動かした分は、ゆれに伝わらない */
  private readonly swayCenter = new THREE.Object3D();
  private placeholder: THREE.Group | null = null;
  /** いま出している体の骨（VRM でも仮の体でも同じ形） */
  private rig: Rig = { bones: {}, thigh: 0.4, shin: 0.4 };
  private readonly pose: Pose = {};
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
  /** 歩いている度合い（0〜1）と、足の運びの進み（ラジアン） */
  private walkWeight = 0;
  private stepPhase = 0;
  /** 体の向き（ラジアン。0 が正面、プラスで画面の右を向く） */
  private yaw = 0;
  private walkDir = 0;
  /** ジャンプ。t はジャンプを始めてからの時間（秒） */
  private jumping: {
    t: number;
    /** 別の高さへ跳び移るとき：跳ぶ前と着く先の、足もとの高さ（CSS ピクセル）。跳んでいる時間（秒） */
    fromY?: number;
    toY?: number;
    air: number;
    onDone?: (interrupted: boolean) => void;
  } | null = null;
  /** 立っている高さ（足もと。ウィンドウの上からの CSS ピクセル）。null なら床（タスクバーの上） */
  private ground: number | null = null;
  /** つかまれている（ドラッグされている）とき：つかんだ場所と足もとの差（CSS ピクセル）と、動かした量 */
  private drag: { offX: number; offY: number; moved: number } | null = null;
  /** つかまれている度合い（0〜1）。ぶらさがる形に使う */
  private held = 0;
  /** しゃがむ。t はしゃがみ始めてからの時間、hold はしゃがんでいる長さ（秒） */
  private crouching: { t: number; hold: number; onDone?: (interrupted: boolean) => void } | null = null;
  /** ポチ（クリック）。x・y があればそこへ手を向け、なければ体の前を押す */
  private tapping: {
    t: number;
    x?: number;
    y?: number;
    touched: boolean;
    onTouch?: () => void;
    onDone?: (interrupted: boolean) => void;
  } | null = null;
  /** スクロール。down が true なら下へ（手を下へなでる） */
  private scrolling: {
    t: number;
    time: number;
    down: boolean;
    onDone?: (interrupted: boolean) => void;
  } | null = null;
  /** タイピング。shown はもう打った文字数、next は次の文字を打つ時刻（秒） */
  private typing: {
    t: number;
    text: string;
    shown: number;
    next: number;
    /** 左右どちらの手で打っているか（1 文字ごとに替える） */
    hand: number;
    /** 最後に文字を打った時刻（秒） */
    lastKey: number;
    onKey?: (typed: string) => void;
    onDone?: (interrupted: boolean) => void;
  } | null = null;
  /** タブやウィンドウを折りたたんでポケットへしまう動き */
  private pocketing: { t: number; onDone?: (interrupted: boolean) => void } | null = null;
  /** マウスカーソルとのかかわり方。chase は追いかける、become はカーソルになる（指先がカーソルにつく） */
  private follow: "chase" | "become" | null = null;
  /** マウスカーソルの位置（ウィンドウの左上からの CSS ピクセル）。ウィンドウの外なら null */
  private cursor: { x: number; y: number } | null = null;
  /**
   * 追いかける動き。idle は止まっている、approach は大きく近づく、pause は手前で立ち止まる、creep はゆっくり寄る。
   * v は横の速さ（CSS ピクセル/秒。プラスで右）、t は立ち止まってからの時間（秒）
   */
  private chase: { phase: "idle" | "approach" | "pause" | "creep"; v: number; t: number } = {
    phase: "idle",
    v: 0,
    t: 0,
  };
  /** カーソルになって浮いている度合い（0〜1）と、床から浮いている高さ（メートル） */
  private floating = 0;
  private floatLift = 0;
  /** 体の前で手を動かしている度合い（0〜1）。横を向く角度に使う */
  private handsFront = 0;
  /** スクロールで後ろを向いている度合い（0〜1） */
  private facingScreen = 0;
  /** ひざを曲げている度合い（0〜1）。しゃがむときにだんだん変わる */
  private crouchAmount = 0;
  /** 腰が下がっている量（メートル） */
  private drop = 0;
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
  /** 肩の高さと腕の長さ（メートル。モデルに合わせて決める） */
  private shoulder = 1.05;
  private armLength = 0.55;
  /** 肩が体の真ん中から横にずれている長さ（メートル） */
  private shoulderX = 0.2;
  /** pressAt で、押す肩から押す場所までの距離（メートル） */
  private pressReach = 0;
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
    return this.groundY - (this.height - this.drop + this.lift) * PX_PER_METER;
  }

  /** 右手の指先がいまある場所（ウィンドウの左上からの CSS ピクセル）。腕の骨がなければ null */
  get fingertip(): { x: number; y: number } | null {
    const arm = this.rig.bones.rightLowerArm;
    if (!arm) return null;
    arm.updateWorldMatrix(true, false);
    // 前腕は T ポーズで -x（体の右）を向いている。その先、腕の長さの半分のところを指先とする
    const tip = arm.localToWorld(new THREE.Vector3(-this.armLength / 2, 0, 0));
    return { x: tip.x * PX_PER_METER, y: this.stage.height - tip.y * PX_PER_METER };
  }

  /** 体と伸ばした手のいちばん上（ウィンドウの上からの CSS ピクセル）。キャンバスをここまで写す */
  get topY(): number {
    const hand = this.reach > 0 ? this.shoulder + this.armLength * this.reach : 0;
    return this.groundY - (Math.max(this.height, hand) + this.lift) * PX_PER_METER;
  }

  /** 体の前の手より少し下の高さ（ウィンドウの上からの CSS ピクセル）。打った文字などを手もとに出すのに使う */
  get handY(): number {
    return this.groundY - (this.shoulder * 0.55 - this.drop + this.lift) * PX_PER_METER;
  }

  /**
   * クリックを下のアプリに通すか。押している途中（押す場所に NEMU. の手が重なる）と、
   * カーソルになっているあいだ（いつもカーソルのそばにいる）は、NEMU. の上でもクリックを通す
   */
  get passesClicks(): boolean {
    return this.press !== null || this.follow === "become";
  }

  /** マウスカーソルの位置を知らせる。ウィンドウの外なら null */
  setCursor(p: { x: number; y: number } | null) {
    this.cursor = p;
  }

  /**
   * マウスカーソルとのかかわり方を決める。"chase" はカーソルの下へ歩いて追いかけ、カーソルを見る。
   * "become" はカーソルのところへ浮かんでいき、指先をカーソルにつけて、いっしょに動く。null でやめる（その場に下りる）
   */
  setFollow(mode: "chase" | "become" | null) {
    this.follow = mode;
    this.atHome = false;
    if (mode === "become") {
      // 歩いている途中なら止める
      const w = this.walk;
      this.walk = null;
      w?.onArrive?.(true);
    }
  }

  /**
   * 画面の位置が NEMU. の近くか。動きではみ出す分の余白を含む。
   * 当たり判定でピクセルを読む前の下調べに使う（遠いところでは読まずに済む）。
   */
  isNear(x: number, y: number): boolean {
    const h = this.height * PX_PER_METER;
    return Math.abs(x - this.x) < h * 0.6 && y > this.headY - h * 0.3 && y < this.groundY + 10;
  }

  /** public/models/nemu.vrm があれば出す。なければ仮の体のまま */
  async loadDefault() {
    try {
      this.useVrm(await this.loader.loadAsync("/models/nemu.vrm"));
    } catch {
      // VRM を読めない（Git LFS から取っていないときは、小さなテキストのまま）。仮の体のままにする
    }
  }

  /** VRM ファイルに差し替える */
  async loadFile(file: File) {
    this.useVrm(await this.loader.parseAsync(await file.arrayBuffer(), ""));
  }

  /**
   * x の真下まで床の上を移動する。着いたら onArrive(false) を呼ぶ。
   * 着く前に次の walkTo が来たら、前の移動は onArrive(true)（途中で止められた）で終わる。
   * 歩くあいだは、進む向きへ体を回し、足を運ぶ。いま立っている高さのまま歩く（高さを変えるのは moveTo）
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
    // 押すのは左腕（画面の右の肩）。その肩が押す場所の真下に来るところまで歩く
    const to = x - this.shoulderX * PX_PER_METER;
    if (Math.abs(this.clampX(to) - this.x) > 4) {
      this.walkTo(to, (interrupted) => (interrupted ? onDone?.(true) : start()));
    } else {
      start();
    }
  }

  /** pressAt で押したまま待っている手を戻し、着地する */
  release() {
    if (this.press) this.press.released = true;
  }

  /**
   * ポチ：すばやく手を出して押し、戻す（クリックしているように見せる。本当にはクリックしない）。
   * x・y（CSS ピクセル）があればその向きへ手を出し、なければ体の前を押す。歩いて近づいたり、跳んだりはしない（それは pressAt）。
   * 手がいちばん出たときに onTouch、戻ったら onDone(false) を呼ぶ。終わる前に次の tap が来たら、前は onDone(true)
   */
  tap(x?: number, y?: number, onTouch?: () => void, onDone?: (interrupted: boolean) => void) {
    const t = this.tapping;
    this.tapping = { t: 0, x, y, touched: false, onTouch, onDone };
    t?.onDone?.(true);
  }

  /**
   * seconds 秒（省くと 1.8 秒）、後ろを向いて、シャッターを開け閉めするように全身を使って、スクロールしているように見せる。
   * down が true なら下へ、false なら上へ。終わったら onDone(false)。終わる前に次の scroll が来たら、前は onDone(true)
   */
  scroll(down: boolean, seconds = SCROLL_TIME, onDone?: (interrupted: boolean) => void) {
    const s = this.scrolling;
    this.scrolling = { t: 0, time: Math.max(SCROLL_STROKE, seconds), down, onDone };
    s?.onDone?.(true);
  }

  /**
   * text をキーボードで打っているように手を動かす（本当には打たない）。1文字打つたびに onKey(それまでに打った文字) を呼ぶ。
   * x があれば、先にその真下まで歩く（検索欄の下へ行って打つ）。打ち終わったら onDone(false)。
   * 終わる前に次の typeText が来たら、前は onDone(true)
   */
  typeText(
    text: string,
    x?: number,
    onKey?: (typed: string) => void,
    onDone?: (interrupted: boolean) => void,
  ) {
    const prev = this.typing;
    this.typing = null;
    prev?.onDone?.(true);
    const start = () => {
      this.typing = { t: 0, text, shown: 0, next: TYPE_READY, hand: 0, lastKey: -1, onKey, onDone };
    };
    if (x !== undefined && Math.abs(this.clampX(x) - this.x) > 4) {
      this.walkTo(x, (interrupted) => (interrupted ? onDone?.(true) : start()));
    } else {
      start();
    }
  }

  /** その場で小さくはねる */
  hop() {
    this.hopT = 0;
  }

  /**
   * その場でジャンプする（かがむ → 跳ぶ → 着地してひざを曲げる → 立つ）。立ったら onDone(false) を呼ぶ。
   * 終わる前に次の jump が来たら、前のジャンプは onDone(true) で終わる
   */
  jump(onDone?: (interrupted: boolean) => void) {
    const j = this.jumping;
    this.jumping = { t: 0, air: JUMP_AIR, onDone };
    j?.onDone?.(true);
  }

  /** 立っている高さ（足もと。ウィンドウの上からの CSS ピクセル）。床より下にはならない */
  get groundY(): number {
    return Math.min(this.ground ?? this.stage.floorY, this.stage.floorY);
  }

  /**
   * 画面の中の (x, y) へ移動する：いまの高さのまま x の真下（真上）まで歩き、y の高さへ跳び移る（上へも下へも）。
   * y は足もとの高さ（ウィンドウの上からの CSS ピクセル）。床より下なら床に下りる。着いて立ったら onDone(false)。
   * 着く前に次の moveTo・walkTo・jump が来たら、onDone(true)
   */
  moveTo(x: number, y: number, onDone?: (interrupted: boolean) => void) {
    const leap = () => {
      const from = this.groundY;
      // 頭が画面の上に出ない高さまで
      const to = clamp(y, this.height * PX_PER_METER + 10, this.stage.floorY);
      if (Math.abs(to - from) < 4) {
        onDone?.(false);
        return;
      }
      const meters = Math.abs(to - from) / PX_PER_METER;
      const j = this.jumping;
      this.jumping = { t: 0, fromY: from, toY: to, air: JUMP_AIR + 0.2 * Math.sqrt(meters), onDone };
      j?.onDone?.(true);
    };
    this.walkTo(x, (interrupted) => (interrupted ? onDone?.(true) : leap()));
  }

  /** つかまれているか。このあいだは、NEMU. の外でもクリックを受け取る（つかんだまま動かすため） */
  get holding(): boolean {
    return this.drag !== null;
  }

  /** (x, y)（CSS ピクセル）で NEMU. をつかむ。歩いている途中なら止める */
  grab(x: number, y: number) {
    const w = this.walk;
    this.walk = null;
    w?.onArrive?.(true);
    this.atHome = false;
    this.drag = { offX: x - this.x, offY: y - this.groundY, moved: 0 };
  }

  /** つかんだまま (x, y) へ動かす。動かした量（CSS ピクセル）を返す */
  dragTo(x: number, y: number): number {
    const d = this.drag;
    if (!d) return 0;
    const nx = this.clampX(x - d.offX);
    const ny = Math.min(Math.max(y - d.offY, this.height * PX_PER_METER), this.stage.floorY);
    d.moved += Math.hypot(nx - this.x, ny - this.groundY);
    this.x = nx;
    this.ground = ny;
    return d.moved;
  }

  /** はなす。はなした高さに立つ（床の近くなら床に下りる）。動かしていなければ false（クリックだった） */
  letGo(): boolean {
    const d = this.drag;
    this.drag = null;
    if (!d) return false;
    if (this.stage.floorY - this.groundY < 12) this.ground = null;
    if (d.moved < DRAG_START) return false;
    // 着地して、ひざで受けとめる
    this.jumping = { t: JUMP_CROUCH + JUMP_AIR, air: JUMP_AIR };
    return true;
  }

  /**
   * seconds 秒しゃがんで、立ち上がる。立ったら onDone(false) を呼ぶ。
   * 終わる前に次の crouch が来たら、前のしゃがむは onDone(true) で終わり、しゃがんだまま次の長さだけ続ける
   */
  crouch(seconds = CROUCH_HOLD, onDone?: (interrupted: boolean) => void) {
    const c = this.crouching;
    // しゃがんでいる途中なら、下がる動きをやり直さない
    const t = c ? Math.min(c.t, CROUCH_DOWN) : 0;
    this.crouching = { t, hold: Math.max(0, seconds), onDone };
    c?.onDone?.(true);
  }

  /** タブやウィンドウを折りたたんでポケットへしまう。終わったら onDone(false) を呼ぶ */
  pocket(onDone?: (interrupted: boolean) => void) {
    const w = this.walk;
    this.walk = null;
    w?.onArrive?.(true);
    this.setFollow(null);

    const j = this.jumping;
    this.jumping = null;
    j?.onDone?.(true);
    const c = this.crouching;
    this.crouching = null;
    c?.onDone?.(true);
    const p = this.press;
    this.press = null;
    p?.onDone?.(true);
    const t = this.tapping;
    this.tapping = null;
    t?.onDone?.(true);
    const s = this.scrolling;
    this.scrolling = null;
    s?.onDone?.(true);
    const typing = this.typing;
    this.typing = null;
    typing?.onDone?.(true);

    const previous = this.pocketing;
    this.pocketing = { t: 0, onDone };
    previous?.onDone?.(true);
  }

  setEmotion(emotion: Emotion) {
    this.emotion = emotion;
  }

  update(dt: number) {
    this.time += dt;
    const before = this.x;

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
    this.updateFollow(dt);
    this.x = this.clampX(this.x);

    // ---- ポーズを組み立てる：腕を下ろした形に、歩く・しゃがむ・ジャンプ・押す動きを重ねる ----
    const pose = this.pose;
    for (const name of Object.keys(pose) as BoneName[]) pose[name]!.set(0, 0, 0);
    addRotation(pose, "rightUpperArm", 0, 0, ARM_DOWN);
    addRotation(pose, "leftUpperArm", 0, 0, -ARM_DOWN);
    // 呼吸
    addRotation(pose, "spine", Math.sin(this.time * 2) * 0.02, 0, 0);
    this.lift = 0;
    this.drop = 0;

    // 浮いて動くとき・つかまれているときは、足を運ばない
    this.updateWalk(dt, this.floating > 0.3 || this.drag ? 0 : this.x - before);
    this.updateFloat();
    this.updateHeld(this.x - before, dt);
    this.updateCrouch(dt);
    this.updateJump(dt);
    this.pointArm(this.updatePress(dt), this.reach, "left", this.pressReach);
    const screen = this.updateScroll(dt);
    const front = Math.max(this.updateTap(dt), this.updateTyping(dt), this.updatePocket(dt));
    this.handsFront += (front - this.handsFront) * Math.min(1, dt * 8);
    // 後ろを向くのは、くるりと回るので、手を出すより少しゆっくり
    this.facingScreen += (screen - this.facingScreen) * Math.min(1, dt * 6);
    if (this.hopT >= 0) {
      this.hopT += dt;
      this.lift += Math.max(0, Math.sin((this.hopT / HOP_TIME) * Math.PI)) * HOP_HEIGHT;
      if (this.hopT > HOP_TIME) this.hopT = -1;
    }

    // 体の向き：歩くときは進む向きへ、押すときは正面へ。
    // しゃがむときは曲げたひざが、体の前で手を動かすときは手が見えるよう、少し横を向く。
    // スクロールのときは、画面を見るために後ろを向く（使う人に背中を見せる）
    const still = 1 - this.walkWeight;
    const turn =
      this.reach > 0
        ? 0
        : this.walkDir * WALK_TURN * this.walkWeight +
          (CROUCH_TURN * this.crouchAmount +
            HANDS_TURN * this.handsFront +
            SCROLL_TURN * this.facingScreen) *
            still;
    this.yaw += (turn - this.yaw) * Math.min(1, dt * 10);
    this.lookAtCursor();
    this.root.rotation.y = this.yaw;
    if (!this.vrm) {
      this.root.rotation.y +=
        Math.sin(this.time * 0.7) * 0.15 * (1 - this.walkWeight) * (1 - this.reach) * (1 - this.facingScreen);
    }

    applyPose(this.rig, pose);
    const feet = this.stage.toWorld(this.x, this.groundY);
    const { x: lastX, y: lastY } = this.root.position;
    this.root.position.set(feet.x, feet.y + this.lift - this.drop, 0);

    if (this.vrm) {
      this.updateFace(this.vrm);
      this.coat?.update(dt);
      // 体が動いた分のうち、ゆれに伝えない分だけ、ゆれの基準も動かす
      const dx = this.root.position.x - lastX;
      const dy = this.root.position.y - lastY;
      this.swayCenter.position.x += dx - clamp(dx * SWAY, -SWAY_MAX_X * dt, SWAY_MAX_X * dt);
      this.swayCenter.position.y += dy - clamp(dy, -SWAY_MAX_Y * dt, SWAY_MAX_Y * dt);
      this.swayCenter.updateMatrixWorld();
      // ゆれの計算は、骨の長さを前のコマの位置から測る。体を動かしたあとで位置をそろえておかないと、速く動いたときに長さがくるう
      this.root.updateMatrixWorld(true);
      this.vrm.update(dt);
    }
  }

  /** 表情とまばたき */
  private updateFace(vrm: VRM) {
    const em = vrm.expressionManager;
    if (!em) return;
    for (const name of EMOTIONS) em.setValue(name, name === this.emotion ? 1 : 0);

    const t = this.time - this.nextBlink; // まばたきを始めてからの時間
    const closed = t > 0 ? Math.max(0, 1 - Math.abs(t / (BLINK_TIME / 2) - 1)) : 0; // 0（開いている）〜1（閉じている）
    if (t > BLINK_TIME) this.nextBlink = this.time + 2 + Math.random() * 3;
    if (!this.flatFace) {
      em.setValue("blink", closed);
      return;
    }
    // 2D の顔は、開き → 半目 → 閉じ → 半目 → 開きの絵を1枚ずつ出す。
    // 2枚の絵を同時に選ぶと別の絵が出るので、表情で目の絵を替えているあいだは、まばたきしない
    const k = this.emotion === "neutral" ? closed : 0;
    em.setValue("blink", k > 0.6 ? 1 : 0);
    em.setValue(HALF_CLOSED, k > 0.1 && k <= 0.6 ? 1 : 0);
  }

  /** マウスカーソルを追いかける・カーソルになる。動く場所を決める（ポーズは updateFloat と lookAtCursor） */
  private updateFollow(dt: number) {
    // つかまれているときは、ほかのことをしない
    this.held += ((this.drag ? 1 : 0) - this.held) * Math.min(1, dt * 10);
    if (this.drag) return;
    const c = this.cursor;
    const become = this.follow === "become" && c !== null && !this.press;
    this.floating += ((become ? 1 : 0) - this.floating) * Math.min(1, dt * 6);
    if (this.floating < 0.01) this.floating = 0;

    if (become) {
      // 指先（肩から POINT_ANGLE の向きに腕の長さ）がカーソルのすぐ右下にくる場所へ、浮かんでいく
      // 指さすのは右腕（画面の左の肩）。肩は体の真ん中から shoulderX だけ左にある
      const reach = this.armLength * PX_PER_METER + POINT_GAP;
      const tx = c.x - Math.cos(POINT_ANGLE) * reach + this.shoulderX * PX_PER_METER;
      const feetY = c.y + Math.sin(POINT_ANGLE) * reach + this.shoulder * PX_PER_METER;
      const lift = Math.max(0, (this.groundY - feetY) / PX_PER_METER);
      const k = Math.min(1, dt * FLOAT_FOLLOW);
      this.x += (tx - this.x) * k;
      this.floatLift += (lift - this.floatLift) * k;
      return;
    }
    // 下りる
    this.floatLift += (0 - this.floatLift) * Math.min(1, dt * 4);

    if (this.follow === "chase" && c && !this.press && !this.typing && !this.walk) {
      this.updateChase(c.x, dt);
    } else {
      this.chase = { phase: "idle", v: 0, t: 0 };
    }
  }

  /**
   * カーソルを追いかける。速さを持って動かし、加速 → 上限の速さ → 減速 → 手前で立ち止まる → ゆっくり寄る、の順に近づく。
   * カーソルが途中で動いても、いまの速さを引き継いで行き先を変える
   */
  private updateChase(cx: number, dt: number) {
    const ch = this.chase;
    const dist = Math.abs(cx - this.x);
    // 立ち止まる場所より十分遠くへカーソルが離れたら、もう一度大きく近づく
    const far = dist > CHASE_PAUSE + 60;
    switch (ch.phase) {
      case "idle":
        if (dist > CHASE_START) ch.phase = far ? "approach" : "creep";
        break;
      case "pause":
        ch.t += dt;
        if (far) ch.phase = "approach";
        else if (ch.t >= CHASE_PAUSE_TIME) ch.phase = dist > CHASE_STOP + 4 ? "creep" : "idle";
        break;
      case "creep":
        if (far) ch.phase = "approach";
        break;
    }
    if (ch.phase === "idle" || ch.phase === "pause") {
      this.chaseStep(this.x, 0, dt);
      return;
    }
    const gap = ch.phase === "approach" ? CHASE_PAUSE : CHASE_STOP;
    // カーソルのほうから近づいてきて、もう止まる距離より近いなら、後ずさりせずにその場で止まる
    const to = dist <= gap ? this.x : this.clampX(cx - Math.sign(cx - this.x) * gap);
    const left = this.chaseStep(to, ch.phase === "approach" ? WALK_SPEED : CHASE_CREEP, dt);
    if (left < 2 && Math.abs(ch.v) < 40) {
      ch.v = 0;
      if (ch.phase === "approach") {
        ch.phase = "pause";
        ch.t = 0;
      } else {
        ch.phase = "idle";
      }
    }
  }

  /**
   * to へ向けて、上限 max の速さで1コマ動く。止まるまでに要る距離を見て、行きすぎないように早めに減速する。
   * 残りの距離（CSS ピクセル）を返す
   */
  private chaseStep(to: number, max: number, dt: number): number {
    const ch = this.chase;
    const d = to - this.x;
    // 残りの距離で止まれる速さ（v² = 2 a d）より速くならないようにする
    const want = Math.sign(d) * Math.min(max, Math.sqrt(2 * CHASE_DECEL * Math.abs(d)));
    const speedUp = Math.abs(want) > Math.abs(ch.v) && Math.sign(want) === Math.sign(ch.v || want);
    const rate = (speedUp ? CHASE_ACCEL : CHASE_DECEL) * dt;
    ch.v += clamp(want - ch.v, -rate, rate);
    let step = ch.v * dt;
    // 近いときは、行きすぎないように残りの距離で止める
    if (Math.sign(step) === Math.sign(d) && Math.abs(step) > Math.abs(d)) {
      step = d;
      ch.v = 0;
    }
    this.x = this.clampX(this.x + step);
    if (ch.v !== 0 && this.clampX(this.x + Math.sign(ch.v)) === this.x) ch.v = 0; // 画面の端で止まった
    this.atHome = false;
    return Math.abs(to - this.x);
  }

  /** つかまれているときのポーズ：両腕を上げ、足をぶらさげ、動かした向きと逆に体がゆれる */
  private updateHeld(moved: number, dt: number) {
    if (this.held < 0.01) return;
    const k = this.held;
    addRotation(this.pose, "rightUpperArm", 0, 0, -1.5 * k);
    addRotation(this.pose, "leftUpperArm", 0, 0, 1.5 * k);
    bendLegs(this.pose, this.rig, 0.3 * k); // 宙に浮いているので、腰は下げない
    const speed = dt > 0 ? moved / dt / PX_PER_METER : 0;
    addRotation(this.pose, "hips", 0, 0, clamp(-speed * 0.08, -0.4, 0.4) * k);
  }

  /** カーソルになっているときのポーズ：浮かび、指さす腕をカーソルへ向け、足をぶらさげる */
  private updateFloat() {
    this.lift += this.floatLift;
    if (this.floating <= 0) return;
    this.pointArm(POINT_ANGLE, this.floating);
    // 足は少し曲げてぶらさげる（宙に浮いているので、腰は下げない）
    bendLegs(this.pose, this.rig, 0.25 * this.floating * Math.min(1, this.floatLift / 0.1));
  }

  /** 追いかけているときは、頭をカーソルのほうへ向ける */
  private lookAtCursor() {
    const c = this.cursor;
    if (!c || this.follow !== "chase") return;
    const dx = (c.x - this.x) / PX_PER_METER;
    const dy = (this.headY + 40 - c.y) / PX_PER_METER; // 頭よりカーソルが上ならプラス
    // 体が回っている分は差し引く
    const yaw = clamp(Math.atan2(dx, 1.2), -0.9, 0.9) - this.yaw;
    addRotation(this.pose, "head", -clamp(Math.atan2(dy, 1.5), -0.5, 0.6), clamp(yaw, -0.9, 0.9), 0);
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
    this.drop += walkPose(this.pose, this.stepPhase, this.walkWeight);
  }

  /** しゃがむ動き */
  private updateCrouch(dt: number) {
    const c = this.crouching;
    let target = 0;
    if (c) {
      c.t += dt;
      const up = c.t - CROUCH_DOWN - c.hold; // 立ち上がり始めてからの時間
      if (up < 0) {
        target = Math.min(1, c.t / CROUCH_DOWN);
      } else {
        target = Math.max(0, 1 - up / CROUCH_UP);
        if (up >= CROUCH_UP) {
          this.crouching = null;
          c.onDone?.(false);
        }
      }
      target = target * target * (3 - 2 * target);
      this.crouchAmount = target;
    } else {
      // 止められたときは、ゆっくり立つ
      this.crouchAmount = Math.max(0, this.crouchAmount - dt / CROUCH_UP);
      target = this.crouchAmount;
    }
    if (target > 0) {
      this.drop += bendLegs(this.pose, this.rig, target);
      // ひざに手を近づける
      addRotation(this.pose, "rightUpperArm", -0.5 * target, 0, -0.25 * target);
      addRotation(this.pose, "leftUpperArm", -0.5 * target, 0, 0.25 * target);
    }
  }

  /** ジャンプの動き */
  private updateJump(dt: number) {
    const j = this.jumping;
    if (!j) return;
    j.t += dt;
    let bend: number;
    let arms = 0; // 腕を上げる度合い（0〜1）
    let grounded = true; // 足が床についているか（ついていれば、ひざを曲げた分だけ腰を下げる）
    if (j.t < JUMP_CROUCH) {
      // かがんで、腕を後ろに引く
      const k = j.t / JUMP_CROUCH;
      bend = 0.55 * k;
      addRotation(this.pose, "rightUpperArm", 0.6 * k, 0, 0);
      addRotation(this.pose, "leftUpperArm", 0.6 * k, 0, 0);
    } else if (j.t < JUMP_CROUCH + j.air) {
      // 跳ぶ。放物線で上がって下りる。上では少しひざをたたむ。別の高さへ跳び移るときは、足もとの高さも移していく
      const k = (j.t - JUMP_CROUCH) / j.air;
      if (j.fromY !== undefined && j.toY !== undefined) {
        const e = k * k * (3 - 2 * k);
        this.ground = j.fromY + (j.toY - j.fromY) * e;
        this.lift += 4 * (JUMP_HEIGHT * 0.6) * k * (1 - k);
      } else {
        this.lift += 4 * JUMP_HEIGHT * k * (1 - k);
      }
      bend = 0.35 * Math.sin(k * Math.PI);
      arms = Math.sin(k * Math.PI);
      grounded = false;
    } else {
      // 着地して、ひざで受けとめてから立つ
      if (j.toY !== undefined) {
        this.ground = j.toY >= this.stage.floorY - 1 ? null : j.toY;
        j.fromY = j.toY = undefined;
      }
      const k = Math.min(1, (j.t - JUMP_CROUCH - j.air) / JUMP_LAND);
      bend = 0.5 * Math.sin((1 - k) * Math.PI * 0.5) * (1 - k * 0.2);
      if (k >= 1) {
        this.jumping = null;
        j.onDone?.(false);
        return;
      }
    }
    // 腕を上げて、ばんざいに近い形へ
    addRotation(this.pose, "rightUpperArm", 0, 0, -2.2 * arms);
    addRotation(this.pose, "leftUpperArm", 0, 0, 2.2 * arms);
    const drop = bendLegs(this.pose, this.rig, bend);
    if (grounded) this.drop += drop;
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
    const above = (this.groundY - p.y) / PX_PER_METER;
    const jump = Math.max(0, above - (this.shoulder + this.armLength));
    this.lift += jump * this.reach;
    // 左肩から押す場所への向きと距離。近ければ、ひじを曲げて指先をちょうど届かせる
    const dx = (p.x - this.x) / PX_PER_METER - this.shoulderX;
    const dy = above - (this.shoulder + jump);
    this.pressReach = Math.hypot(dx, dy);
    return Math.atan2(dy, dx);
  }

  /**
   * 押す場所の側の腕を、下ろした形から angle の向きへ、押す動きの進みに合わせて回す。
   * 画面の右（+x）なら左腕、左なら右腕を使う（体の前で腕が交差しないように）
   */
  private pointArm(angle: number | null, k: number, arm?: "left" | "right", distance?: number) {
    if (angle === null || k <= 0) return;
    // 右か左か：決まっていなければ、角度が -π/2〜π/2 なら画面の右
    const right = arm ? arm === "left" : Math.cos(angle) >= 0;
    const bone = right ? "leftUpperArm" : "rightUpperArm";
    // 左腕は T ポーズで +x を向くので、z の角度がそのまま向き。右腕は -x を向くので π ずらす
    let target = right ? angle : angle - Math.PI;
    if (target > Math.PI) target -= Math.PI * 2;
    if (target < -Math.PI) target += Math.PI * 2;
    const r = this.pose[bone]!;
    // 腕を伸ばすあいだは、歩く・しゃがむで足した前後の振りを消す
    r.x *= 1 - k;
    r.y *= 1 - k;
    r.z += (target - r.z) * k;
    const lower = this.pose[right ? "leftLowerArm" : "rightLowerArm"];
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
    // ジャンプして押すときは、少しひざをたたむ
    // （宙に浮いているので、腰は下げない）
    const tuck = Math.min(1, this.lift / 0.3) * 0.3;
    if (tuck > 0) bendLegs(this.pose, this.rig, tuck);
  }

  /** ポチの動き。体の前で手を出しているなら、その度合い（0〜1）を返す（横を向くのに使う） */
  private updateTap(dt: number): number {
    const p = this.tapping;
    if (!p) return 0;
    p.t += dt;
    let k: number; // 手が出ている度合い
    if (p.t < TAP_OUT) {
      k = 1 - (1 - p.t / TAP_OUT) ** 2;
    } else if (p.t < TAP_OUT + TAP_HOLD) {
      k = 1;
      if (!p.touched) {
        p.touched = true;
        p.onTouch?.();
      }
    } else {
      const b = Math.min(1, (p.t - TAP_OUT - TAP_HOLD) / TAP_BACK);
      k = 1 - b * b;
      if (b >= 1) {
        this.tapping = null;
        p.onDone?.(false);
        return 0;
      }
    }
    // 押しているあいだ（pressAt）は、腕をそちらに使っているので重ねない
    if (this.reach > 0) return 0;
    // 体を少し前に倒して、押す勢いを見せる
    addRotation(this.pose, "spine", 0.08 * k, 0, 0);
    if (p.x !== undefined && p.y !== undefined) {
      const dx = (p.x - this.x) / PX_PER_METER;
      const dy = (this.groundY - p.y) / PX_PER_METER - this.shoulder;
      this.pointArm(Math.atan2(dy, dx), k);
      return 0;
    }
    // 場所がなければ、右手で体の前を押す（腕を前に上げ、ひじを伸ばす）
    const r = this.pose.rightUpperArm!;
    r.x += -1.35 * k;
    r.z += (0.35 - r.z) * k;
    this.pose.rightLowerArm?.multiplyScalar(1 - k);
    return 1;
  }

  /** タイピングの動き。体の前で手を動かしている度合い（0〜1）を返す */
  private updateTyping(dt: number): number {
    const p = this.typing;
    if (!p) return 0;
    p.t += dt;
    const chars = [...p.text];
    if (p.shown < chars.length && p.t >= p.next) {
      p.shown++;
      p.hand = 1 - p.hand;
      p.lastKey = p.t;
      p.next = p.t + KEY_INTERVAL * (0.7 + Math.random() * 0.6);
      p.onKey?.(chars.slice(0, p.shown).join(""));
    }
    // 打ち終わったら（最後の文字から1文字分たったら）、手を戻す
    const back = p.shown >= chars.length ? (p.t - p.next) / TYPE_READY : 0;
    if (back >= 1) {
      this.typing = null;
      p.onDone?.(false);
      return 0;
    }
    const k = Math.min(1, p.t / TYPE_READY, 1 - Math.max(0, back));
    // 両手を体の前に出し、ひじを曲げて、キーボードの上に置く
    addRotation(this.pose, "rightUpperArm", -0.45 * k, 0, 0.12 * k);
    addRotation(this.pose, "leftUpperArm", -0.45 * k, 0, -0.12 * k);
    addRotation(this.pose, "rightLowerArm", 0, 1.4 * k, 0);
    addRotation(this.pose, "leftLowerArm", 0, -1.4 * k, 0);
    // キーを打った直後に、打った手をはねさせる
    const since = p.t - p.lastKey;
    if (since < KEY_BOUNCE) {
      const bounce = Math.sin((since / KEY_BOUNCE) * Math.PI) * k;
      addRotation(this.pose, p.hand ? "rightLowerArm" : "leftLowerArm", -0.35 * bounce, 0, 0);
    }
    // 手もとを見る
    addRotation(this.pose, "head", 0.3 * k, 0, 0);
    addRotation(this.pose, "spine", 0.05 * k, 0, 0);
    return k;
  }

  /**
   * 窓を手前で受け取り、両手で折って片手をポケットへ入れてから立ち直る。
   * 動きの素材は使わず、既存の VRM・仮の体で同じ骨ポーズを作る。
   */
  private updatePocket(dt: number): number {
    const p = this.pocketing;
    if (!p) return 0;
    p.t += dt;
    const reach = smooth(clamp(p.t / 0.32, 0, 1)) * (1 - smooth(clamp((p.t - 1.35) / 0.35, 0, 1)));
    const fold = smooth(clamp((p.t - 0.2) / 0.45, 0, 1)) * (1 - smooth(clamp((p.t - 1.48) / 0.35, 0, 1)));
    const tuck = smooth(clamp((p.t - 0.78) / 0.32, 0, 1)) * (1 - smooth(clamp((p.t - 1.55) / 0.55, 0, 1)));
    const recover = smooth(clamp((p.t - 1.7) / 0.5, 0, 1));

    // まず両手を前へ出し、肘を曲げて窓を二つ折りにする。
    addRotation(this.pose, "spine", 0.13 * reach + 0.09 * tuck - 0.05 * recover, 0, 0);
    addRotation(this.pose, "head", 0.12 * fold + 0.18 * tuck - 0.08 * recover, 0, 0);
    addRotation(this.pose, "leftUpperArm", -1.05 * reach - 0.2 * fold, 0, -0.2 * reach);
    addRotation(this.pose, "rightUpperArm", -1.05 * reach - 0.2 * fold - 0.25 * tuck, 0, 0.2 * reach + 0.28 * tuck);
    addRotation(this.pose, "leftLowerArm", 0, -0.95 * fold, 0);
    addRotation(this.pose, "rightLowerArm", 0, 0.95 * fold + 0.35 * tuck, 0);

    // 片手で折った窓を支え、もう片方の手をポケットへ。ひざも少し曲げて視線を落とす。
    const bend = 0.12 * reach * (1 - tuck) + 0.48 * tuck * (1 - recover);
    this.drop += bendLegs(this.pose, this.rig, bend);
    if (p.t >= POCKET_DURATION) {
      this.pocketing = null;
      p.onDone?.(false);
      return 0;
    }
    return reach * (1 - recover);
  }

  /**
   * スクロールの動き。後ろを向いて、シャッターを開け閉めするように全身を使う。
   * 下へ（down）は、両手を頭の上でつかんで、しゃがみながら引き下ろす。上へ（up）は、しゃがんでつかんで、立ち上がりながら押し上げる。
   * 1回動かしたら、手をもとの高さに戻してつかみ直し、くり返す。後ろを向いている度合い（0〜1）を返す（向きを変えるのは update）
   */
  private updateScroll(dt: number): number {
    const s = this.scrolling;
    if (!s) return 0;
    s.t += dt;
    if (s.t >= s.time) {
      this.scrolling = null;
      s.onDone?.(false);
      return 0;
    }
    // 始めと終わりは、構える・戻る
    const k = Math.min(1, s.t / 0.25, (s.time - s.t) / 0.3);
    // 1回のあいだ：はじめの 6 割で力をこめて動かし（だんだん速く、最後はゆっくり）、残りでつかみ直しに戻る
    // 後ろを向くあいだ（SCROLL_TURN_TIME）は、つかむ前の構えのまま
    const u = (Math.max(0, s.t - SCROLL_TURN_TIME) % SCROLL_STROKE) / SCROLL_STROKE;
    const move = u < 0.6 ? smooth(u / 0.6) : 1 - smooth((u - 0.6) / 0.4);
    // 手の高さ（0 = ひざの前、1 = 頭の上）。下へは高いところから、上へは低いところから動かす
    const high = s.down ? 1 - move : move;
    const h = high * k + (1 - k) * 0.5;
    // 腕は、体が後ろを向ききってから上げる（回っているあいだに腕を前に出さない）。
    // 体の向き（yaw）は facingScreen を追いかけて遅れて回るので、実際の向きで見る
    const arms = k * clamp((this.yaw / SCROLL_TURN - 0.8) / 0.15, 0, 1);
    // 両腕：手の間を肩幅のまま、体の前（画面のほう）をまっすぐ上下に動かす。
    // 腕を真下に下ろしてから、x で前へ振り上げる（低いときは腰の前、高いときは頭の上）
    const swing = -(0.75 + 2.35 * h);
    const down = Math.PI / 2 - ARM_DOWN;
    addRotation(this.pose, "rightUpperArm", swing * arms, 0, down * arms);
    addRotation(this.pose, "leftUpperArm", swing * arms, 0, -down * arms);
    // 手の高さに合わせて、ひざを曲げてしゃがむ（毎回同じ深さ）。高いときは背伸びして、少しそる
    this.drop += bendLegs(this.pose, this.rig, 0.85 * (1 - h) * arms);
    this.lift += 0.03 * Math.max(0, h - 0.85) * arms;
    addRotation(this.pose, "spine", -0.12 * h * arms, 0, 0);
    // 手もと（シャッター）を見る：高いときは見上げる
    addRotation(this.pose, "head", (0.15 - 0.45 * h) * arms, 0, 0);
    return k;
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
      this.coat = null;
    }
    if (this.placeholder) {
      this.root.remove(this.placeholder);
      this.placeholder = null;
    }
    this.rig = { bones: {}, thigh: 0.4, shin: 0.4 };
  }

  /** VRM がないときの仮の体（骨のある、青い体と頭） */
  private usePlaceholder() {
    this.clearModel();
    const p = createPlaceholder();
    this.placeholder = p.group;
    this.rig = p.rig;
    this.height = p.height;
    this.shoulder = p.shoulder;
    this.armLength = p.armLength;
    this.shoulderX = p.shoulderX;
    this.root.add(p.group);
  }

  private useVrm(gltf: { userData: { vrm?: VRM } }) {
    const loaded = gltf.userData.vrm;
    if (!loaded) throw new Error("VRM ではないファイルです");
    this.clearModel();
    VRMUtils.removeUnnecessaryVertices(loaded.scene);
    VRMUtils.combineSkeletons(loaded.scene);
    VRMUtils.rotateVRM0(loaded); // VRM 0.x は向きが逆なので合わせる

    // T ポーズのまま測る。どのモデルも、仮の体と同じ背の高さにそろえる（動きの大きさは、この背の高さに合わせてある）
    const h = loaded.humanoid;
    loaded.scene.updateMatrixWorld(true);
    const top = new THREE.Box3().setFromObject(loaded.scene).max.y;
    this.height = PLACEHOLDER_HEIGHT;
    if (Number.isFinite(top) && top > 0.2) scaleVrm(loaded, PLACEHOLDER_HEIGHT / top);
    const at = (bone: BoneName | "rightHand" | "rightFoot") => {
      const node = h.getNormalizedBoneNode(bone);
      return node ? new THREE.Vector3().setFromMatrixPosition(node.matrixWorld) : null;
    };
    // 肩の高さと、腕（上腕＋前腕＋手）の長さ。骨の位置から測る。測れなければ背の高さからの目安
    const shoulder = at("rightUpperArm");
    const hand = at("rightHand");
    this.shoulder = shoulder ? shoulder.y : this.height * 0.82;
    this.armLength = shoulder && hand ? shoulder.distanceTo(hand) * 1.15 : this.height * 0.38;
    const hips = at("hips");
    this.shoulderX = shoulder && hips ? Math.abs(shoulder.x - hips.x) : this.height * 0.1;
    // もも・すねの長さ
    const hip = at("rightUpperLeg");
    const knee = at("rightLowerLeg");
    const ankle = at("rightFoot");
    const legs = hip && knee && ankle;
    const bones: Rig["bones"] = {};
    for (const name of BONES) {
      bones[name] = h.getNormalizedBoneNode(name) ?? undefined;
    }
    this.rig = {
      bones,
      thigh: legs ? hip.distanceTo(knee) : this.height * 0.25,
      shin: legs ? knee.distanceTo(ankle) : this.height * 0.25,
    };

    this.vrm = loaded;
    this.coat = Coat.from(loaded);
    this.flatFace =
      loaded.expressionManager
        ?.getExpression("blink")
        ?.binds.some((bind) => bind instanceof VRMExpressionTextureTransformBind) ?? false;
    for (const joint of loaded.springBoneManager?.joints ?? []) joint.center ??= this.swayCenter;
    this.root.add(loaded.scene);
    this.root.updateMatrixWorld(true);
    loaded.springBoneManager?.reset();
  }
}

/** 0〜1 を、動き始めと止まる前がゆっくりになるように曲げる */
function smooth(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

/** VRM の大きさを変える。髪や服のゆれ（spring bone）の長さ・力は倍率が自動でかからないので、いっしょに変える */
function scaleVrm(vrm: VRM, scale: number) {
  vrm.scene.scale.multiplyScalar(scale);
  vrm.scene.updateMatrixWorld(true);
  const springs = vrm.springBoneManager;
  if (!springs) return;
  for (const { settings } of springs.joints) {
    settings.hitRadius *= scale;
    settings.stiffness *= scale;
    settings.gravityPower *= scale;
  }
  for (const { shape } of springs.colliders) {
    if ("radius" in shape && typeof shape.radius === "number") shape.radius *= scale;
  }
  springs.setInitState();
}
