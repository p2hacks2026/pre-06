import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

// 実行：app/ で `node --test tests/reading.test.mjs`
// 片手で紙を読み、押す用事が消えたら続きに戻る（依頼文の第1 PR の場面、テスト07・08・09）
const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, ws: false },
  appType: "custom",
});
after(() => vite.close());
const { ReadingClock } = await vite.ssrLoadModule("/src/actor/reading.ts");

const run = (clock, seconds, errand, dt = 1 / 60) => {
  let last = null;
  for (let t = 0; t < seconds; t += dt) last = clock.update(dt, errand);
  return last;
};

test("押す相手が消えても、同じ手の同じ紙が開いたまま、同じ行へ目が戻る（07）", () => {
  for (const errand of ["early", "gone"]) {
    const clock = new ReadingClock();
    clock.open("記事", -1);
    const before = run(clock, 4, "no");
    const line = clock.lineIndex;
    assert.equal(before.k, 1);
    assert.equal(before.eyes, 1);
    assert.equal(before.fold, 0);
    const out = run(clock, 1, "out");
    assert.equal(out.eyes, 0, "押しに行くあいだ、目は紙にない");
    assert.equal(out.k, 1, "紙は手に残る");
    const first = clock.update(1 / 60, errand);
    assert.ok(first.eyes < 0.1 && first.k === 1 && first.fold === 0, "消えた瞬間に紙を出し直さない");
    const after = run(clock, 2, "no");
    assert.equal(after.eyes, 1);
    assert.equal(after.hand, -1);
    assert.equal(clock.lineIndex, line, "先頭から読み直さない");
  }
});

test("伸ばした後に消えたときは、消えた場所に少し目が残ってから戻る。直前なら短い", () => {
  const delay = (errand) => {
    const clock = new ReadingClock();
    clock.open("記事", 1);
    run(clock, 3, "no");
    run(clock, 1, "out");
    let t = 0;
    while (clock.update(1 / 60, errand).eyes <= 0) t += 1 / 60;
    return t;
  };
  assert.ok(delay("gone") > delay("early") + 0.2);
  assert.ok(delay("gone") < 0.7, "探し続けない");
});

test("紙もなくなったら、すぐ見えなくなり、目を残さず、手を下ろす（08）", () => {
  const clock = new ReadingClock();
  clock.open("記事", 1);
  run(clock, 3, "no");
  clock.lose();
  const lost = clock.update(1 / 60, "no");
  assert.equal(lost.show, 0);
  assert.equal(lost.eyes, 0);
  assert.equal(run(clock, 0.5, "no"), null);
  assert.equal(clock.active, false);
  clock.open("次の紙", -1);
  assert.equal(run(clock, 2, "no").show, 1, "次の紙は読める");
});

test("つかまれたら、すぐ引っこめる（09）", () => {
  const clock = new ReadingClock();
  clock.open("記事", 1);
  run(clock, 3, "no");
  clock.close(true);
  assert.equal(run(clock, 0.35, "no"), null);
});

test("持ち替えは続きもので、途中で戻しても飛ばない（A5）", () => {
  const clock = new ReadingClock();
  clock.open("記事", 1);
  run(clock, 3, "no");
  const side = (r) => r.hand * (2 * r.pass - 1);
  let last = 1;
  clock.passTo(-1);
  for (let i = 0; i < 200; i++) {
    if (i === 12) clock.passTo(1);
    const now = side(clock.update(1 / 60, "no"));
    assert.ok(Math.abs(now - last) < 0.1, `飛んだ ${last} → ${now}`);
    last = now;
  }
  assert.equal(last, 1);
});

test("コマの長さが違っても、戻る順番と場所は同じ", () => {
  const at = (dt) => {
    const clock = new ReadingClock();
    clock.open("記事", 1);
    run(clock, 3, "no", dt);
    run(clock, 1, "out", dt);
    run(clock, 0.4, "gone", dt);
    const mid = clock.update(dt, "gone").eyes;
    return [mid, run(clock, 2, "no", dt).eyes, clock.lineIndex];
  };
  const [a, b] = [at(1 / 30), at(1 / 144)];
  assert.ok(a[0] < 0.2 && b[0] < 0.2);
  assert.deepEqual(a.slice(1), b.slice(1));
});
