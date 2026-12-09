// NEMU. 図鑑（tools/nemu-zukan/index.html）が読む data.json を作る。GitHub Pages に置くとき（.github/workflows/issue-canvas.yml）に動かす。
// 使い方：node tools/nemu-zukan/build.mjs <出力先の data.json>
// 動きの一覧（app/src/motions.json）に、それぞれの動きが main に入った日と PR の番号を足す。
// main の履歴が要る（checkout の fetch-depth: 0）。履歴が足りないと日付は空になり、ページは「追加日なし」で出す。
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const out = process.argv[2];
if (!out) throw new Error("出力先の data.json を渡す");

const MOTIONS = "app/src/motions.json";
const motions = JSON.parse(readFileSync(MOTIONS, "utf8"));
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

/** その文字列が motions.json に初めて入った main のコミット（マージなら PR の番号も） */
function firstAdded(needle) {
  const log = git(
    "log", "--first-parent", "--diff-merges=first-parent", "--reverse", "--no-patch",
    `-S${needle}`, "--format=%cI\t%s", "--", MOTIONS,
  );
  const line = log.split("\n").find(Boolean);
  if (!line) return { added: null, pr: null };
  const [added, subject] = line.split("\t");
  const pr = subject.match(/#(\d+)/)?.[1];
  return { added, pr: pr ? Number(pr) : null };
}

const data = {
  builtAt: new Date().toISOString(),
  commit: git("rev-parse", "--short", "HEAD"),
  // motions.json ができた日。これより前からある動きは、この日に入ったことになる（「新しい動き」には数えない）
  registryAdded: git("log", "--first-parent", "--reverse", "--format=%cI", "--", MOTIONS).split("\n")[0] || null,
  motions: motions.map((m) => ({ ...m, ...firstAdded(`"id": "${m.id}"`) })),
};
writeFileSync(out, JSON.stringify(data, null, 1));
console.log(`${data.motions.length} 件の動きを ${out} に書いた`);
