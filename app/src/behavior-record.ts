import data from "./behavior-record.json";

// 行動記録ファイル（docs/glossary.md）を読む。
// 動きと中間アニメーション（つなぎ）の組み合わせと、その評価（重み）の表。行は「状況 × 向きの差 × 距離」で、
// 行ごとに、つなぎ方の候補（links）と重みを持つ。NEMU. は、いまの状況に合う行から、重みで 1 つ選ぶ。
// 表は開発のときに scripts/links/sweep.mjs が測って書き、人が見比べた点（human）を足して、アプリに同梱する。
// アプリが動いているあいだは書きかえない（会話や出来事を覚える記憶とは別のもの）。
// 決めた理由は docs/decisions/027-foot-planted-gait.md。

/** 状況。command は指示あり、purpose は指示なしで目的あり、free は目的なし */
export type Situation = "command" | "purpose" | "free";

/**
 * つなぎ方の候補。id と weight のほかの数は、つなぎ方ごとに意味が決まっている（秒・メートル・ラジアン。[小さいほう, 大きいほう] の幅のこともある）。
 * time・slide・jump・head・ai は測った値、human は人が見比べた点（まだなら null）
 */
export interface Link {
  id: string;
  /** 選ばれやすさ。0 は選ばない */
  weight: number;
  [key: string]: unknown;
}

export interface Row {
  situation: Situation;
  /**
   * 向きの差（ラジアン。下の値以上、上の値未満）。指示あり・目的ありでは、いまの体の向きと、次の動きに要る向きの差。
   * 目的なしでは、体の向きがモニター側（正面）からどれだけ離れているか
   */
  turn: readonly [number, number];
  /** 次の動きをする場所までの横の距離（メートル。下の値以上、上の値未満。上が null なら、いくらでも） */
  distance: readonly [number, number | null];
  links: readonly Link[];
}

export class BehaviorRecord {
  constructor(readonly rows: readonly Row[] = (data as unknown as { rows: Row[] }).rows) {}

  /** 状況・向きの差・距離に合う行。なければ null */
  row(situation: Situation, turn: number, distance: number): Row | null {
    const t = Math.min(Math.abs(turn), Math.PI);
    return (
      this.rows.find(
        (r) =>
          r.situation === situation &&
          t >= r.turn[0] &&
          (t < r.turn[1] || r.turn[1] >= Math.PI) &&
          distance >= r.distance[0] &&
          (r.distance[1] === null || distance < r.distance[1]),
      ) ?? null
    );
  }

  /** 合う行の候補から、重みで 1 つ選ぶ。行がない・選べる候補がなければ null */
  pick(situation: Situation, turn: number, distance: number, random: () => number = Math.random): Link | null {
    const links = this.row(situation, turn, distance)?.links.filter((l) => l.weight > 0) ?? [];
    const total = links.reduce((sum, l) => sum + l.weight, 0);
    let r = random() * total;
    for (const l of links) {
      r -= l.weight;
      if (r <= 0) return l;
    }
    return links.at(-1) ?? null;
  }
}

/** つなぎ方の数。なければ fallback */
export function linkNumber(link: Link | null | undefined, key: string, fallback: number): number {
  const v = link?.[key];
  return typeof v === "number" ? v : fallback;
}

/** つなぎ方の幅（[小さいほう, 大きいほう]）から、1 つ選ぶ。1 つの数なら、その数 */
export function linkBetween(
  link: Link | null | undefined,
  key: string,
  fallback: readonly [number, number],
  random: () => number = Math.random,
): number {
  const v = link?.[key];
  if (typeof v === "number") return v;
  const [a, b] = Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number") ? (v as number[]) : fallback;
  return a + random() * (b - a);
}
