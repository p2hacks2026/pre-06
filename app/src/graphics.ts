/**
 * グラフィックの設定（#346）：解像度とアンチエイリアス。設定画面（settings.ts）が localStorage に書き、
 * NEMU. のウィンドウ（main.ts）が読む。解像度は storage のイベントですぐ変わる。
 * アンチエイリアスは描き始めるとき（Stage を作るとき）にしか決められないので、次に起動したときから変わる。
 */
export const RESOLUTION_KEY = "nemu.resolution";
export const ANTIALIAS_KEY = "nemu.antialias";

/**
 * 解像度の段階と、画面の拡大率（2 倍まで）にかける倍率。high は前からの描き方と同じ。
 * 低いほど描く点の数が減って軽くなり、NEMU. の絵は少しぼやける
 */
export const RESOLUTIONS = { high: 1, middle: 0.75, low: 0.5 } as const;
export type Resolution = keyof typeof RESOLUTIONS;
export const RESOLUTION_DEFAULT: Resolution = "high";

export function readResolution(value = localStorage.getItem(RESOLUTION_KEY)): Resolution {
  return value !== null && value in RESOLUTIONS ? (value as Resolution) : RESOLUTION_DEFAULT;
}

/** アンチエイリアス（ふちのギザギザを消す）。はじめはオン */
export function readAntialias(): boolean {
  return localStorage.getItem(ANTIALIAS_KEY) !== "off";
}
