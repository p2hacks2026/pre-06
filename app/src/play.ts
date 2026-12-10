// 気になったアプリを開いて短い操作をする（指示書 E）を、いつ始めるか。操作そのものはバックエンド（play.rs）。
// 使う人が設定で選ぶまでは、しない

/** 設定（localStorage）。off・low・mid */
export const PLAY_KEY = "nemu.play";
export type PlayLevel = "off" | "low" | "mid";

export function readPlayLevel(value: string | null): PlayLevel {
  return value === "low" || value === "mid" ? value : "off";
}

/** 始めるまでに、何もしないで待っている時間（秒）と、次までの最短の間（秒）、1 秒ごとの始めやすさ */
const LEVELS: Record<Exclude<PlayLevel, "off">, { idle: number; cooldown: number; chance: number }> = {
  low: { idle: 120, cooldown: 3600, chance: 0.01 },
  mid: { idle: 60, cooldown: 1200, chance: 0.02 },
};

export class PlayClock {
  private since = Infinity;
  private second = 0;
  constructor(private readonly random: () => number = Math.random) {}

  /** 1 コマ進める。始めるときだけ true を返す。ready は、何もしていなくて始めてよいか */
  tick(dt: number, level: PlayLevel, ready: boolean, idleSeconds: number): boolean {
    this.since += dt;
    this.second += dt;
    if (this.second < 1) return false;
    this.second = 0;
    if (level === "off" || !ready) return false;
    const l = LEVELS[level];
    if (idleSeconds < l.idle || this.since < l.cooldown || this.random() >= l.chance) return false;
    this.since = 0;
    return true;
  }
}
