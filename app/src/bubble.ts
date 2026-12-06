/** NEMU. の頭の上に出る吹き出し */
export class Bubble {
  private timer = 0;
  private onHide: (() => void) | undefined;

  constructor(private readonly el: HTMLElement) {}

  /** セリフを出す。長さに合わせた時間がたつと消え、onHide を呼ぶ */
  show(text: string, onHide?: () => void) {
    this.finish(); // 前のセリフは、ここで終わったことにする
    this.el.textContent = text;
    this.el.hidden = false;
    this.onHide = onHide;
    const ms = Math.min(1200 + text.length * 120, 6000);
    this.timer = window.setTimeout(() => this.finish(), ms);
  }

  /** 吹き出しの下の端の真ん中を、画面の位置（CSS ピクセル）に合わせる */
  place(x: number, y: number) {
    this.el.style.left = `${x}px`;
    this.el.style.top = `${Math.max(y, 48)}px`;
  }

  private finish() {
    window.clearTimeout(this.timer);
    this.el.hidden = true;
    const done = this.onHide;
    this.onHide = undefined;
    done?.();
  }
}
