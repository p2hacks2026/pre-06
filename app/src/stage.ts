import * as THREE from "three";

/** 1 メートルを何 CSS ピクセルで描くか。NEMU. の大きさはここで決まる */
export const PX_PER_METER = 220;

/**
 * NEMU. が動く舞台。ウィンドウ全体を1枚の透明なキャンバスにする。
 * 画面の位置（CSS ピクセル。左上が原点で y は下向き）と 3D の位置（メートル。左下が原点で y は上向き）を、
 * 平行投影のカメラでまっすぐ対応させる。画面のどこにいても、NEMU. の見え方と大きさは変わらない。
 */
export class Stage {
  readonly scene = new THREE.Scene();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera = new THREE.OrthographicCamera(0, 1, 1, 0, 0.1, 100);
  private readonly pixel = new Uint8Array(4);
  private floor: number | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setClearColor(0x000000, 0);
    this.camera.position.z = 10;

    this.scene.add(new THREE.AmbientLight(0xffffff, 1.2));
    const light = new THREE.DirectionalLight(0xffffff, 1.6);
    light.position.set(1, 2, 2);
    this.scene.add(light);

    window.addEventListener("resize", () => this.resize());
    this.resize();
  }

  get width(): number {
    return window.innerWidth;
  }

  get height(): number {
    return window.innerHeight;
  }

  /** 床の高さ（ウィンドウの上からの CSS ピクセル）。NEMU. はここに立つ */
  get floorY(): number {
    return Math.min(this.floor ?? this.height, this.height);
  }

  /** 床の高さを決める。null ならウィンドウの下の端 */
  setFloor(y: number | null) {
    this.floor = y;
  }

  /** 画面の位置（CSS ピクセル）を 3D の位置（メートル）にする */
  toWorld(x: number, y: number): THREE.Vector3 {
    return new THREE.Vector3(x / PX_PER_METER, (this.height - y) / PX_PER_METER, 0);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * 画面の位置に何か描かれているか（透明でないか）。
   * 描いた絵はフレームが終わると消えるので、render() の直後に呼ぶ。
   */
  isOpaqueAt(x: number, y: number): boolean {
    const gl = this.renderer.getContext();
    const ratio = this.renderer.getPixelRatio();
    const px = Math.floor(x * ratio);
    const py = gl.drawingBufferHeight - Math.floor(y * ratio) - 1;
    if (px < 0 || py < 0 || px >= gl.drawingBufferWidth || py >= gl.drawingBufferHeight) {
      return false;
    }
    gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel);
    return this.pixel[3] > 10;
  }

  private resize() {
    // 拡大率が高い画面でも重くなりすぎないよう、2 倍で止める
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(this.width, this.height, false);
    this.camera.right = this.width / PX_PER_METER;
    this.camera.top = this.height / PX_PER_METER;
    this.camera.updateProjectionMatrix();
  }
}
