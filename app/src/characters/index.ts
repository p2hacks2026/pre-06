import type { CharacterDef } from "../character";
import { createPlaceholderBody } from "./placeholder";
import { createSlimeBody } from "./slime";
import { loadVrmBody } from "./vrm";

// キャラの一覧。ここに足すと、切り替えのメニュー（ブラウザのボタン）に出る。
// タスクトレイのメニューは Rust 側（src-tauri/src/tray.rs の CHARACTERS）にも同じ id と名前を足す。
// 足し方は app/README.md の「キャラを足す」。

export const CHARACTERS: CharacterDef[] = [
  {
    id: "nemu",
    name: "NEMU.",
    // public/models/nemu.vrm を読む。読めなければ（Git LFS から取っていないなど）仮の体
    create: () => loadVrmBody("/models/nemu.vrm").catch(() => createPlaceholderBody()),
  },
  { id: "dummy", name: "仮の体", create: async () => createPlaceholderBody() },
  { id: "slime", name: "スライム", create: async () => createSlimeBody() },
];

/** 最初に出すキャラ */
export const DEFAULT_CHARACTER = "nemu";

export function findCharacter(id: string): CharacterDef | undefined {
  return CHARACTERS.find((c) => c.id === id);
}
