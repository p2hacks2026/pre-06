import * as THREE from "three";
import { PX_PER_METER } from "./stage";

export type CuePose = { progress: number; raised: boolean; topic: string; flip: number };

/** フリップの寸法と位置を、フリップ本体と両手で共有する。 */
export function cueBoardLayout(height: number, cue: CuePose) {
  const k = cue.progress;
  return {
    width: height * (cue.raised ? 0.34 : 0.48),
    height: height * (cue.raised ? 0.48 : 0.30),
    x: height * (0.15 * (1 - k) - (cue.raised ? 0.29 : 0) * k),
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
  private vertical = false;

  constructor() {
    this.canvas.width = 768;
    this.canvas.height = 768;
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
    if (cue.topic !== this.topic || cue.raised !== this.vertical) this.draw(cue.topic, cue.raised);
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

  private draw(topic: string, vertical: boolean) {
    const ctx = this.canvas.getContext("2d")!;
    const width = vertical ? 540 : 768;
    const height = vertical ? 768 : 460;
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    ctx.fillStyle = "#fffdf7";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#2e2520";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (vertical) this.drawVertical(ctx, topic, width, height);
    else this.drawHorizontal(ctx, topic, width, height);
    this.topic = topic;
    this.vertical = vertical;
    this.texture.needsUpdate = true;
  }

  private drawHorizontal(ctx: CanvasRenderingContext2D, topic: string, width: number, height: number) {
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
  }

  private drawVertical(ctx: CanvasRenderingContext2D, topic: string, width: number, height: number) {
    const chars = Array.from(topic.replace(/\s+/g, "　"));
    const upright: Record<string, string> = { "「": "﹁", "」": "﹂", "『": "﹃", "』": "﹄", "（": "︵", "）": "︶" };
    const rotate = /[\u0020-\u007eー]/;
    const startsWithPunctuation = /[、。！？!?」』）]/;
    let fontSize = 74;
    let step = fontSize * 1.08;
    let rows = Math.floor((height - 96) / step);
    while (Math.ceil(chars.length / rows) * step * 1.16 > width - 82 ||
      (fontSize > 40 && chars.some((char, i) => i > 0 && i % rows === 0 && startsWithPunctuation.test(char)))) {
      fontSize -= 2;
      step = fontSize * 1.08;
      rows = Math.floor((height - 96) / step);
    }
    ctx.font = `700 ${fontSize}px "Yu Gothic UI", Meiryo, sans-serif`;
    const columns = Math.ceil(chars.length / rows);
    const lineHeight = Math.min(rows, chars.length) * step;
    const x = width / 2 + (columns - 1) * step * 0.58;
    const y = (height - lineHeight + step) / 2;
    chars.forEach((char, i) => {
      ctx.save();
      ctx.translate(x - Math.floor(i / rows) * step * 1.16, y + (i % rows) * step);
      if (rotate.test(char) && !"?!".includes(char)) ctx.rotate(Math.PI / 2);
      if (char === "、" || char === "。") ctx.translate(step * 0.18, -step * 0.18);
      ctx.fillText(upright[char] ?? char, 0, 0);
      ctx.restore();
    });
  }
}
