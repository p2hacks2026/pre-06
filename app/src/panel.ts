import { SIZE } from "./stage";

/**
 * 裏操作モードで AI に任せているあいだ（#187）、NEMU. の体の前に浮かぶ透明なパネル。
 * NEMU. が指でちょんちょん押すと、押したところが光る。中の線は、何かを操作しているように流れる（中身に意味はない）。
 * 位置は毎フレーム main.ts が NEMU. に合わせて動かす。押した指先の位置へ少しずつ寄せて、指がパネルに届いて見えるようにする
 */
/** パネルの真ん中を、指先からどれだけ外へずらすか（CSS ピクセル。NEMU. の大きさ 100% のとき） */
const PANEL_OUTSIDE = 30;
/** まだ押していないときの、パネルの真ん中の NEMU. の真ん中からの横のずれ（CSS ピクセル。NEMU. の大きさ 100% のとき） */
const PANEL_SIDE = 100;
/** 体の横にあるパネルを傾ける角度（度）。0 なら使う人に正面を向ける */
const TILT = 35;

export class Panel {
  /** パネルの真ん中の、NEMU. の足もとからのずれ（CSS ピクセル） */
  private offset: { x: number; y: number } | null = null;

  constructor(private readonly el: HTMLElement) {
    for (let i = 0; i < 5; i++) {
      const line = document.createElement("span");
      line.className = "panel-line";
      line.style.setProperty("--i", String(i));
      el.append(line);
    }
  }

  /**
   * NEMU. に合わせて置く。x は NEMU. の真ん中、headY・handY は頭と手もとの高さ、amount は見えている度合い（0〜1）
   */
  place(x: number, headY: number, handY: number, amount: number) {
    this.el.hidden = amount < 0.02;
    if (this.el.hidden) {
      // しまったら、つついた場所を忘れる（次に出すときは、そのときの NEMU. の場所でつつく側が決まる）
      this.offset = null;
      return;
    }
    // まだ押していないうちは、つつく側の体の横で、頭より手もとに近い高さに出す（体の前に重ねない）。
    // つつくのは画面のまん中の側の手（actor.ts の updatePoke）
    const toward = x < window.innerWidth / 2 ? 1 : -1;
    const off = this.offset ?? { x: toward * PANEL_SIDE * SIZE, y: (headY - handY) * 0.25 };
    this.el.style.left = `${x + off.x}px`;
    this.el.style.top = `${handY + off.y}px`;
    this.el.style.opacity = String(amount);
    // 体の横にあるときは、NEMU. に近い側のふちを長く（手前に）、遠い側のふちを短く（奥に）見せる。
    // きんぐだむさんがこの向きのほうが自然と見た（#368）。パネルの大きさは NEMU. の大きさに合わせる
    const side = Math.sign(off.x);
    this.el.style.transform = `translate(-50%, -50%) perspective(400px) rotateY(${side * TILT}deg) scale(${SIZE * (0.85 + 0.15 * amount)})`;
  }

  /** 指がパネルに届いた。届いたところ（x, y）を光らせ、パネルをそこへ少し寄せる */
  poke(x: number, y: number, nemuX: number, handY: number) {
    // 指先がパネルの体に近いほうに届くよう、パネルは指先より少し外へ置く（顔や髪に重ねない）
    const side = Math.sign(x - nemuX) || -1;
    const want = { x: x - nemuX + side * PANEL_OUTSIDE * SIZE, y: y - handY };
    this.offset = this.offset
      ? { x: this.offset.x + (want.x - this.offset.x) * 0.5, y: this.offset.y + (want.y - this.offset.y) * 0.5 }
      : want;
    const glow = document.createElement("div");
    glow.className = "panel-poke";
    glow.style.left = `${x}px`;
    glow.style.top = `${y}px`;
    document.body.append(glow);
    glow.addEventListener("animationend", () => glow.remove());
  }
}
