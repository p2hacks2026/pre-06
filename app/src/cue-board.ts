import * as THREE from "three";
import { PX_PER_METER } from "./stage";

export type CuePose = { progress: number; raised: boolean; topic: string; flip: number };

/** フリップの寸法と位置を、フリップ本体と両手で共有する。 */
export function cueBoardLayout(height: number, cue: CuePose) {
  const k = cue.progress;
  return {
    width: height * 0.48,
    height: height * 0.30,
    x: height * (0.15 * (1 - k) - (cue.raised ? 0.32 : 0) * k),
    y: height * (0.40 * (1 - k) + (cue.raised ? 0.81 : 0.49) * k),
    z: height * (0.11 + 0.05 * k),
  };
}

/** NEMU. の体と同じ舞台で描く、厚みのあるフリップ。 */
export class CueBoard {
  readonly object = new THREE.Group();
  private readonly page = new THREE.Group();
  private readonly canvas = document.createElement("canvas");
  private readonly corner = new THREE.Vector3();
  private readonly texture = new THREE.CanvasTexture(this.canvas);
  private topic = "";

  constructor() {
    this.canvas.width = 768;
    this.canvas.height = 460;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.025), new THREE.MeshBasicMaterial({ color: 0x645547 }));
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.92), new THREE.MeshBasicMaterial({ map: this.texture, side: THREE.DoubleSide }));
    this.page.position.set(0, 0.46, 0.015);
    paper.position.y = -0.46;
    this.page.add(paper);
    this.object.add(frame, this.page);
    this.object.visible = false;
  }

  update(cue: CuePose | null, height: number) {
    this.object.visible = cue !== null;
    if (!cue) return;

    const layout = cueBoardLayout(height, cue);
    this.object.position.set(layout.x, layout.y, layout.z);
    this.object.scale.set(layout.width, layout.height, 1);
    this.object.rotation.y = -1.15 * (1 - cue.progress);
    this.page.rotation.x = -1.45 * Math.sin(Math.PI * cue.flip);
    if (cue.topic !== this.topic) this.draw(cue.topic);
  }

  bounds(screenHeight: number) {
    if (!this.object.visible) return null;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const x of [-0.5, 0.5]) {
      for (const y of [-0.5, 0.5]) {
        const p = this.object.localToWorld(this.corner.set(x, y, 0));
        const sx = p.x * PX_PER_METER;
        const sy = screenHeight - p.y * PX_PER_METER;
        left = Math.min(left, sx);
        right = Math.max(right, sx);
        top = Math.min(top, sy);
        bottom = Math.max(bottom, sy);
      }
    }
    return { left, top, width: right - left, height: bottom - top };
  }

  private draw(topic: string) {
    const ctx = this.canvas.getContext("2d")!;
    const { width, height } = this.canvas;
    ctx.fillStyle = "#fffdf7";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#2e2520";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let lines: string[] = [];
    let fontSize = 76;
    for (; fontSize >= 32; fontSize -= 4) {
      ctx.font = `700 ${fontSize}px "Yu Gothic UI", Meiryo, sans-serif`;
      lines = [""];
      for (const char of topic) {
        const last = lines.length - 1;
        if (ctx.measureText(lines[last] + char).width > width - 154) lines.push(char);
        else lines[last] += char;
      }
      if (lines.length * fontSize * 1.22 <= height - 72) break;
    }
    const spacing = Math.max(32, fontSize) * 1.22;
    lines.forEach((line, i) => ctx.fillText(line, width / 2, height / 2 + (i - (lines.length - 1) / 2) * spacing));
    this.topic = topic;
    this.texture.needsUpdate = true;
  }
}
