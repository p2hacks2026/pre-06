import * as THREE from "three";
import { PX_PER_METER, SIZE, type Stage } from "./stage";

// NEMU. の影。Desktop Mate のように、キャラの形の影がうしろのデスクトップに落ちる。
// 光を左上の手前から当て、キャラのうしろ（奥）にある見えない壁に影だけを描く。
// 影は体の形から作るので、人型でもスライムでも、ポーズや動きに合わせて形が変わる。

/** 光が進む向き（右へ・下へ・奥へ）。影は体から、この向きにずれて落ちる */
const LIGHT_DIR = new THREE.Vector3(0.55, -0.22, -1).normalize();
/** 影が落ちる壁（デスクトップ）が、体の真ん中からどれだけ奥にあるか（メートル）。大きいほど影が体から離れる */
const WALL_DEPTH = 0.3;
/** 影の濃さ（0〜1）。クリックを受け取るか決める濃さ（stage.ts の HIT_ALPHA）より薄くして、影の上のクリックは下に通す */
const SHADOW_OPACITY = 0.3;
/** 影のふちのぼかし（影を作る絵のピクセル数） */
const SHADOW_BLUR = 2;
/** 影を作る範囲（足もとの真ん中から、メートル）。跳んだときや手を伸ばしたときもはみ出さない広さ */
const RANGE_SIDE = 1.2;
const RANGE_UP = 2.6;
const RANGE_DOWN = 0.6;

/**
 * 体の影。enabled でつける・消す。消しているあいだは影を作らないので、描く負荷は影をつける前と同じ。
 * 体のメッシュは castShadow にしておく（actor.ts の setBody でしている）。
 */
export class Shadow {
  private readonly light = new THREE.DirectionalLight(0xffffff, 0);
  private readonly wall = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShadowMaterial({ color: 0x000000, opacity: SHADOW_OPACITY, depthWrite: false }),
  );

  constructor(private readonly stage: Stage) {
    const map = stage.renderer.shadowMap;
    map.enabled = true;
    map.type = THREE.PCFShadowMap;

    // 光の強さは 0：体の色（明るさ）は変えず、影を作るだけに使う
    const shadow = this.light.shadow;
    shadow.mapSize.set(1024, 1024);
    shadow.radius = SHADOW_BLUR;
    shadow.bias = -0.002;
    const cam = shadow.camera;
    cam.left = -RANGE_SIDE;
    cam.right = RANGE_SIDE;
    cam.top = RANGE_UP;
    cam.bottom = -RANGE_DOWN;
    cam.near = 0.1;
    cam.far = 10;
    cam.updateProjectionMatrix();
    this.light.castShadow = false;

    this.wall.receiveShadow = true;
    this.wall.visible = false;
    // 体より奥に描くので、体と重なったところは体が前に出る
    this.wall.renderOrder = -1;
    stage.scene.add(this.light, this.light.target, this.wall);
  }

  get enabled(): boolean {
    return this.light.castShadow;
  }

  set enabled(on: boolean) {
    this.light.castShadow = on;
    this.wall.visible = on;
  }

  /** 毎フレーム、描く前に呼ぶ。x・groundY は足もと（CSS ピクセル）、lift は浮いている高さ（メートル） */
  update(x: number, groundY: number, lift: number) {
    if (!this.enabled) return;
    const stage = this.stage;
    // 影を作る絵の細かさ。NEMU. を大きくしたときは細かくして、影のふちがぼやけすぎないようにする
    const mapSize = SIZE > 1.5 ? 2048 : 1024;
    const shadow = this.light.shadow;
    if (shadow.mapSize.x !== mapSize) {
      shadow.mapSize.set(mapSize, mapSize);
      shadow.map?.dispose();
      shadow.map = null;
    }
    const feet = stage.toWorld(x, groundY);
    feet.y += lift;
    this.light.target.position.copy(feet);
    this.light.position.copy(feet).addScaledVector(LIGHT_DIR, -5);
    this.light.target.updateMatrixWorld();

    // 壁はウィンドウの横いっぱい、床（タスクバーの上の端）から上。タスクバーには影を落とさない
    const width = stage.width / PX_PER_METER;
    const top = stage.height / PX_PER_METER;
    const floor = (stage.height - stage.floorY) / PX_PER_METER;
    this.wall.scale.set(width, top - floor, 1);
    this.wall.position.set(width / 2, (top + floor) / 2, -WALL_DEPTH);
  }
}
