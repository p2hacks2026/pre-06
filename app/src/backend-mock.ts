import type { Backend } from "./backend";
import type { BodyCommand } from "./messages";

/**
 * ブラウザだけで開いたとき（npm run dev）のダミーのバックエンド。
 * Rust を入れていなくても、3D・動き・吹き出しを確かめられる。
 * 返事のしかたは src-tauri/src/brain.rs と同じにしておく。
 */
export function connect(): Backend {
  let toBody: (command: BodyCommand) => void = () => {};
  return {
    name: "browser",
    stageInfo: async () => ({ floorY: null }),
    async onCommand(handler) {
      toBody = handler;
    },
    async send(event) {
      // quitFinished のあともブラウザのタブは開いたままにする。
      if (event.type === "clicked") {
        toBody({ type: "say", text: "！", emotion: "surprised" });
      }
      // 押す動き：ブラウザでは本当にはクリックしないので、手が届いたらすぐ戻す
      if (event.type === "touched") {
        toBody({ type: "release", id: event.id });
      }
    },
    async onCursor(handler) {
      window.addEventListener("pointermove", (e) => handler(e.clientX, e.clientY, true));
      document.documentElement.addEventListener("pointerleave", () => handler(0, 0, false));
    },
    // ブラウザではクリックを下に通せないので、何もしない
    setClickThrough: async () => {},
  };
}
