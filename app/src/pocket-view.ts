import type { Actor } from "./actor";

// ani_ポケットにしまう の紙ときらきら。閉じたウィンドウの場所は NEMU. から遠いことが多く、
// 体を描くキャンバス（NEMU. のまわりだけ）には入らないので、画面の上に HTML で重ねて描く。
// 紙は閉じたウィンドウの大きさで出て、ふくらんでから、ぽんっと粒になり、弧を描いてポーチへ飛びこむ。

/** 粒の大きさ（CSS ピクセル） */
const SPECK = 24;
/** 粒が飛ぶ弧の高さ（CSS ピクセル） */
const ARC = 140;
/** きらきらの数と、広がる半径（CSS ピクセル） */
const STARS = 10;
const RADIUS = 70;
const POUCH_STARS = 7;
const POUCH_RADIUS = 40;

export class PocketView {
  private readonly root = document.createElement("div");
  private readonly card = document.createElement("div");
  private readonly title = document.createElement("span");
  private readonly burst: HTMLDivElement;
  private readonly pouchBurst: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.root.className = "pocket-view";
    this.card.className = "pocket-card";
    const bar = document.createElement("div");
    bar.className = "pocket-card__bar";
    this.title.className = "pocket-card__title";
    const close = document.createElement("span");
    close.className = "pocket-card__close";
    close.textContent = "×";
    bar.append(this.title, close);
    const body = document.createElement("div");
    body.className = "pocket-card__body";
    body.innerHTML = '<i class="pocket-card__head"></i><i></i><i></i><i></i>';
    this.card.append(bar, body);
    this.burst = this.makeBurst(STARS);
    this.pouchBurst = this.makeBurst(POUCH_STARS);
    this.root.append(this.card, this.burst, this.pouchBurst);
    this.root.hidden = true;
    parent.append(this.root);
  }

  private makeBurst(count: number): HTMLDivElement {
    const el = document.createElement("div");
    el.className = "pocket-burst";
    for (let i = 0; i < count; i++) {
      const star = document.createElement("i");
      const a = (i / count) * Math.PI * 2 + (i % 2) * 0.3;
      const r = i % 2 ? 0.7 : 1;
      star.style.setProperty("--dx", `${Math.cos(a) * r}`);
      star.style.setProperty("--dy", `${Math.sin(a) * r}`);
      star.style.setProperty("--spin", `${(i % 2 ? 1 : -1) * (180 + i * 20)}deg`);
      star.dataset.color = String(i % 3);
      el.append(star);
    }
    return el;
  }

  private setBurst(el: HTMLDivElement, u: number, x: number, y: number, radius: number) {
    el.hidden = u <= 0 || u >= 1;
    if (el.hidden) return;
    const out = 1 - (1 - u) ** 3; // はじめに速く広がる
    el.style.transform = `translate(${x}px, ${y}px)`;
    el.style.setProperty("--r", `${radius * out}px`);
    el.style.setProperty("--u", `${u}`);
    el.style.setProperty("--size", `${Math.sin(Math.PI * Math.min(1, u * 1.6))}`);
    el.style.opacity = `${1 - u * u}`;
  }

  update(nemu: Actor) {
    const v = nemu.pocketView;
    this.root.hidden = !v;
    if (!v) return;
    const { pop, from, pouch } = v;
    this.title.textContent = v.title || "タブ";
    this.setBurst(this.burst, pop.burst, from.x, from.y, RADIUS);
    this.setBurst(this.pouchBurst, pop.pouchBurst, pouch.x, pouch.y, POUCH_RADIUS);
    this.card.hidden = pop.show <= 0;
    if (this.card.hidden) return;
    // ふくらむ（横に広がって縦につぶれる）→ 縮んで丸い粒になる → 弧を描いてポーチへ
    const w = Math.max(1, from.width);
    const h = Math.max(1, from.height);
    const k = pop.shrink;
    const sw = w * (1 + 0.14 * pop.squash) * (1 - k) + SPECK * k;
    const sh = h * (1 - 0.12 * pop.squash) * (1 - k) + SPECK * k;
    const x = from.x + (pouch.x - from.x) * pop.fly;
    const y = from.y + (pouch.y - from.y) * pop.fly - Math.sin(Math.PI * pop.fly) * ARC;
    const turn = k * 270 + pop.fly * 360;
    this.card.style.width = `${w}px`;
    this.card.style.height = `${h}px`;
    this.card.style.transform =
      `translate(${x - w / 2}px, ${y - h / 2}px) rotate(${turn}deg) scale(${sw / w}, ${sh / h})`;
    this.card.style.opacity = `${pop.show}`;
    // 縮むほど中身を消して、光る粒にする
    this.card.style.setProperty("--speck", `${k}`);
    this.card.style.borderRadius = `calc(${12 * (1 - k)}px + ${50 * k * k}%)`;
  }
}
