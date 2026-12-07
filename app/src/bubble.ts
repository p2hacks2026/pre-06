/** NEMU. の頭の上に出る吹き出し */
export class Bubble {
  private timer = 0;
  private onHide: ((interrupted: boolean) => void) | undefined;

  constructor(private readonly el: HTMLElement) {}

  /**
   * セリフを出す。長さに合わせた時間がたつと消え、onHide(false) を呼ぶ。
   * 消える前に次のセリフが来たら、前のセリフは onHide(true)（途中で止められた）で終わる
   */
  show(text: string, onHide?: (interrupted: boolean) => void) {
    this.finish(true);
    this.el.textContent = text;
    this.el.hidden = false;
    this.onHide = onHide;
    const ms = Math.min(1200 + text.length * 120, 6000);
    this.timer = window.setTimeout(() => this.finish(false), ms);
  }

  /** 吹き出しの下の端の真ん中を、画面の位置（CSS ピクセル）に合わせる */
  place(x: number, y: number) {
    this.el.style.left = `${x}px`;
    this.el.style.top = `${Math.max(y, 48)}px`;
  }

  private finish(interrupted: boolean) {
    window.clearTimeout(this.timer);
    this.el.hidden = true;
    const done = this.onHide;
    this.onHide = undefined;
    done?.(interrupted);
  }
}

/** タイピングのとき、NEMU. の手もとに出る検索欄。打った文字が1文字ずつ出る */
export class Typed {
  private timer = 0;

  constructor(private readonly el: HTMLElement) {}

  show(text: string) {
    window.clearTimeout(this.timer);
    this.el.textContent = text;
    this.el.hidden = false;
  }

  /** 打ち終わったら、少し見せてから消す */
  hide() {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => (this.el.hidden = true), 1200);
  }

  /** 上の端の真ん中を、画面の位置（CSS ピクセル）に合わせる */
  place(x: number, y: number) {
    this.el.style.left = `${x}px`;
    this.el.style.top = `${y}px`;
  }
}
