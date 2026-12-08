import type { Ledge } from "./actor/sit";
import type { BodyCommand, BodyEvent } from "./messages";

/** 舞台の情報 */
export interface StageInfo {
  /** 床（タスクバーの上の端）の高さ。ウィンドウの上からの CSS ピクセル。null ならウィンドウの下の端 */
  floorY: number | null;
}

/**
 * 体から見たバックエンド。Tauri の中では Rust（backend-tauri.ts）、
 * ブラウザだけで開いたときはダミー（backend-mock.ts）につながる。
 */
export interface Backend {
  readonly name: "tauri" | "browser";
  stageInfo(): Promise<StageInfo>;
  /**
   * NEMU. が腰かけられるウィンドウの上のふち（ウィンドウの左上からの CSS ピクセル）。前にあるウィンドウから順に。
   * 調べられないとき（Windows でない・バックエンドがまだ知らない）は空
   */
  ledges(): Promise<Ledge[]>;
  /** バックエンドからの指示を受け取る */
  onCommand(handler: (command: BodyCommand) => void): Promise<void>;
  /** 体で起きたことをバックエンドに知らせる */
  send(event: BodyEvent): Promise<void>;
  /**
   * マウスの位置（ウィンドウの左上からの CSS ピクセル）を受け取る。inside はウィンドウの中にあるか。
   * button はマウスのボタンを押しているか（ほかのアプリの上でも。何かをドラッグしているか見るのに使う）
   */
  onCursor(handler: (x: number, y: number, inside: boolean, button: boolean) => void): Promise<void>;
  /** true でクリックを下のアプリに通し、false で NEMU. が受け取る */
  setClickThrough(through: boolean): Promise<void>;
}

export async function connectBackend(): Promise<Backend> {
  if ("__TAURI_INTERNALS__" in window) {
    return (await import("./backend-tauri")).connect();
  }
  return (await import("./backend-mock")).connect();
}
