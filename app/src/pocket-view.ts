import type { Actor } from "./actor";
import type { OpenTabPop } from "./characters/open-tab-pose";
import { CARD_H, CARD_W } from "./characters/pocket-card";
import { PX_PER_METER } from "./stage";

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

  /**
   * ani_たたんでしまう：閉じた場所の紙が、手に持つ大きさまで縮みながら、両手のあいだへ弧を描いて飛ぶ。
   * 届いたら（fly が 1）消して、体が 3D の紙を持つ
   */
  private flyToHands(fly: number, from: { x: number; y: number; width: number; height: number }, hands: { x: number; y: number }) {
    this.burst.hidden = this.pouchBurst.hidden = true;
    this.card.hidden = fly >= 1;
    if (this.card.hidden) return;
    const k = fly * fly * (3 - 2 * fly);
    const w = Math.max(1, from.width);
    const h = Math.max(1, from.height);
    const sw = w + (CARD_W * PX_PER_METER - w) * k;
    const sh = h + (CARD_H * PX_PER_METER - h) * k;
    const x = from.x + (hands.x - from.x) * k;
    const y = from.y + (hands.y - from.y) * k - Math.sin(Math.PI * k) * ARC * 0.5;
    this.card.style.width = `${w}px`;
    this.card.style.height = `${h}px`;
    this.card.style.transform =
      `translate(${x - w / 2}px, ${y - h / 2}px) rotate(${Math.sin(Math.PI * k) * 12}deg) scale(${sw / w}, ${sh / h})`;
    this.card.style.opacity = "1";
    this.card.style.setProperty("--speck", "0");
    this.card.style.borderRadius = "12px";
  }

  /**
   * openTab（#344）：ポーチから出た光る粒が、弧を描いて新しいタブの場所（to）へ飛び、着いたらぽんっとはじけて紙のタブに広がる。
   * ani_ポケットにしまう の逆の向き
   */
  private throwOut(out: OpenTabPop, to: { x: number; y: number; width: number; height: number }, pouch: { x: number; y: number }) {
    this.setBurst(this.pouchBurst, out.pouchBurst, pouch.x, pouch.y, POUCH_RADIUS);
    this.setBurst(this.burst, out.burst, to.x, to.y, RADIUS);
    this.card.hidden = out.show <= 0;
    if (this.card.hidden) return;
    const w = Math.max(1, to.width);
    const h = Math.max(1, to.height);
    const k = out.speck;
    // 広がった紙は、一度少し大きくなってから落ち着く
    const grow = 1 + 0.1 * out.squash;
    const sw = w * (1 - k) * grow + SPECK * k;
    const sh = h * (1 - k) * grow + SPECK * k;
    const x = pouch.x + (to.x - pouch.x) * out.fly;
    const y = pouch.y + (to.y - pouch.y) * out.fly - Math.sin(Math.PI * out.fly) * ARC;
    const turn = (1 - out.fly) * -360 + k * 90 * out.fly;
    this.card.style.width = `${w}px`;
    this.card.style.height = `${h}px`;
    this.card.style.transform =
      `translate(${x - w / 2}px, ${y - h / 2}px) rotate(${turn}deg) scale(${sw / w}, ${sh / h})`;
    this.card.style.opacity = `${out.show}`;
    this.card.style.setProperty("--speck", `${k}`);
    this.card.style.borderRadius = `calc(${12 * (1 - k)}px + ${50 * k * k}%)`;
  }

  update(nemu: Actor) {
    const v = nemu.pocketView;
    this.root.hidden = !v;
    if (!v) return;
    const { pop, fold, out, from, pouch } = v;
    this.title.textContent = v.title || "タブ";
    if (fold) {
      this.flyToHands(fold.fly, from, fold.hands);
      return;
    }
    if (out) {
      this.throwOut(out, from, pouch);
      return;
    }
    if (!pop) return;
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
