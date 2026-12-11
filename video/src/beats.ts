// BGM「Bouncy Bubblegum Bass」（Suno）の拍。Suno の audio-analysis で測った値
export const FPS = 30;
export const BPM = 150.1;
/** 1 拍（秒）。30fps でほぼ 12 コマ */
export const BEAT = 60 / BPM;
/** 最初の小節の頭（秒） */
export const FIRST_DOWNBEAT = 0.209;
/** 曲の区切り（秒）。ベースが入る・サビ・ブレイク */
export const SONG = {
  bassIn: 13.01,
  chorus1: 25.4,
  chorus2: 31.6,
  breakdown: 37.04,
} as const;
/** 曲の t 秒が、拍のどこか（0 で拍ちょうど） */
export const beatPhase = (t: number) => ((((t - FIRST_DOWNBEAT) / BEAT) % 1) + 1) % 1;
/** 曲の秒 → 動画のコマ（動画の 0 コマ目が曲の from 秒のとき） */
export const frameOf = (songSeconds: number, from: number) => Math.round((songSeconds - from) * FPS);
/** 曲の大きさが、ここ十数秒の平均の何倍か（アプリの Music.energy と同じ意味）。サビだけ 1 を超える */
export const energyAt = (t: number) => ((t >= SONG.chorus1 && t < SONG.breakdown) || (t >= 46.56 && t < 68.92) ? 1.25 : 1);
