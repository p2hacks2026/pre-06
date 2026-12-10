import type { Backend } from "./backend";
import type { Actor } from "./actor";
import type { Stage } from "./stage";

/**
 * マウスが NEMU. の上にあるときだけ、NEMU. がクリックを受け取る。それ以外は下のアプリに通す。
 *
 * Tauri には Electron の setIgnoreMouseEvents(true, { forward: true }) にあたる機能がなく、
 * クリックを下に通しているあいだは WebView にマウスの動きが届かない。
 * そこで Rust（src-tauri/src/cursor.rs）がマウスの位置を送り、ここでその位置のピクセルが
 * 透明かどうかを見て切り替える。
 */
export class ClickThrough {
  /** いまマウスが NEMU. の上にあるか */
  hit = false;
  /** デバッグ用の「クリックを試す」で、押す場所を選んでもらっているあいだ true。画面のどこでもクリックを受け取る */
  picking = false;
  /** 切り替えた回数（確かめるときの表示用） */
  toggles = 0;

  private cursor: { x: number; y: number } | null = null;
  private candidate = false;
  private streak = 0;

  constructor(
    private readonly stage: Stage,
    private readonly nemu: Actor,
    private readonly backend: Backend,
  ) {}

  async start() {
    await this.backend.setClickThrough(true);
    await this.backend.onCursor((x, y, inside) => {
      this.cursor = inside ? { x, y } : null;
    });
  }

  /** 毎フレーム、描いた直後に呼ぶ（描いた直後でないとピクセルを読めない） */
  update(active: boolean, ...notices: HTMLButtonElement[]) {
    const c = this.cursor;
    const overNotice = c !== null && notices.some((notice) => {
      // 「！」は吹き出しが出ているあいだ visibility で隠す。隠れているところは、下のアプリに通す
      if (notice.hidden || notice.style.visibility === "hidden") return false;
      const bounds = notice.getBoundingClientRect();
      return c.x >= bounds.left && c.x < bounds.right && c.y >= bounds.top && c.y < bounds.bottom;
    });
    // 押す場所の近くは、NEMU. の手が重なっても下のアプリに通す。それ以外では NEMU. をつかめる
    // つかまれているあいだは、マウスが NEMU. から外れても受け取り続ける（ドラッグを続けるため）
    const hit =
      active &&
      (this.picking ||
        this.nemu.holding ||
        this.nemu.spinning ||
        overNotice ||
        // 撫でられているあいだは、頭がゆれて手が NEMU. から外れても受け取り続ける（カーソルが手の形のまま）
        this.nemu.patted ||
        (c !== null && !this.nemu.passesClicksAt(c.x, c.y) && this.nemu.isNear(c.x, c.y) && this.stage.isOpaqueAt(c.x, c.y)));

    // 切り替えすぎると Windows 10 で透明な部分が黒くなる報告（tauri#15947）があるので、
    // 同じ判定が 2 回続いたときだけ切り替える
    if (hit === this.candidate) {
      this.streak++;
    } else {
      this.candidate = hit;
      this.streak = 1;
    }
    if (this.streak < 2 || hit === this.hit) return;

    this.hit = hit;
    this.toggles++;
    void this.backend.setClickThrough(!hit);
  }
}
