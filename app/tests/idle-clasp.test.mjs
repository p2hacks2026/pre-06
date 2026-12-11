import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

// 実行：app/ で `node --test tests/idle-clasp.test.mjs`
// 手を腰のうしろで組む待機の動きが続くとき、手を組んだまま次の動きへつなぐ（src/idle.ts の CLASPED）
const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, ws: false },
  appType: "custom",
});
after(() => vite.close());

const { IdleClock, CLASP_OUT } = await vite.ssrLoadModule("/src/idle.ts");

const CLASPED = ["claspBehind", "peekDown", "lookUpHigh"];
const DT = 1 / 60;
/** 段階 1（あくび・のびなどが出る待ち時間）まで待たせた時計。random は毎回 value を返す */
function clockAt(value) {
  const clock = new IdleClock(() => value);
  clock.idleFor = 30;
  return clock;
}
/** 次の待機の動きが始まるまで進める */
function untilStart(clock, acts) {
  for (let n = 0; n < 60 * 20; n++) {
    const m = clock.update(DT, false, acts);
    if (m) return m;
  }
  throw new Error("待機の動きが始まらない");
}
/** いまの動きが別の動きに替わるか、終わるまで進める。替わる直前の時刻と、替わったあとの動きを返す */
function untilChange(clock, acts) {
  const first = clock.motion;
  let t = first.t;
  for (let n = 0; n < 60 * 30; n++) {
    const m = clock.update(DT, false, acts);
    if (m !== first) return { t, next: m };
    t = m.t;
  }
  throw new Error("待機の動きが終わらない");
}

test("手を後ろで組む動きが続くときは、手を下ろし始めるところで、組んだまま次の動きへ替わる", () => {
  const clock = clockAt(0);
  const first = untilStart(clock, CLASPED);
  assert.ok(CLASPED.includes(first.act));
  assert.equal(first.clasped, undefined);
  const { t, next } = untilChange(clock, CLASPED);
  // 替わるのは、動きの最後の CLASP_OUT 秒に入ったところ（手を下ろす前）
  assert.ok(Math.abs(t - (first.time - CLASP_OUT)) < 2 * DT, `替わった時刻 ${t}`);
  assert.ok(next, "次の動きが始まっている");
  assert.notEqual(next.act, first.act);
  assert.ok(CLASPED.includes(next.act));
  assert.equal(next.clasped, true);
  assert.equal(next.t, 0);
});

test("手を組んだままつなぐのは 2 回まで。3 つ目の動きは、最後まで進んで手を下ろす", () => {
  const clock = clockAt(0);
  untilStart(clock, CLASPED);
  const second = untilChange(clock, CLASPED).next;
  assert.equal(second.clasped, true);
  const third = untilChange(clock, CLASPED).next;
  assert.equal(third.clasped, true);
  const end = untilChange(clock, CLASPED);
  assert.equal(end.next, null);
  assert.ok(end.t >= third.time - 2 * DT, `終わった時刻 ${end.t}`);
});

test("つながない回は、最後まで進んで手を下ろす", () => {
  const clock = clockAt(0.99);
  const first = untilStart(clock, CLASPED);
  const end = untilChange(clock, CLASPED);
  assert.equal(end.next, null);
  assert.ok(end.t >= first.time - 2 * DT);
});

test("手を組む動きがほかに選べないときは、つながない", () => {
  const clock = clockAt(0);
  const first = untilStart(clock, ["peekDown"]);
  assert.equal(first.act, "peekDown");
  assert.equal(untilChange(clock, ["peekDown"]).next, null);
});

test("確かめるために見せた動き（play）は、次の動きへつながない", () => {
  const clock = clockAt(0);
  clock.play("lookUpHigh");
  const first = clock.motion;
  const end = untilChange(clock, CLASPED);
  assert.equal(end.next, null);
  assert.ok(end.t >= first.time - 2 * DT);
});

test("ほかの動きが来たら、その場で眺める動きは 0.6 秒かけて戻す（ほかの待機の動きは 0.25 秒）", () => {
  const fade = (act) => {
    const clock = clockAt(0);
    clock.play(act);
    for (let n = 0; n < 120; n++) clock.update(DT, false, [act]);
    clock.wake();
    let t = 0;
    while (clock.update(DT, false, [act])) t += DT;
    return t;
  };
  assert.ok(Math.abs(fade("claspBehind") - 0.6) < 3 * DT);
  assert.ok(Math.abs(fade("crossLookUp") - 0.6) < 3 * DT);
  assert.ok(Math.abs(fade("yawn") - 0.25) < 3 * DT);
});
