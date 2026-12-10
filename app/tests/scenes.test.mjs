import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

// 実行：app/ で `node --test tests/scenes.test.mjs`
// 性格の出る短い場面（要望45・47、src/scenes.ts）
const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, ws: false },
  appType: "custom",
});
after(() => vite.close());

const { answersNow, ScenePlayer, pickWakeScene, sceneLength } = await vite.ssrLoadModule("/src/scenes.ts");

/** 時計を手で進める偽のタイマー */
function fakeTimers() {
  let now = 0;
  let next = 1;
  const queue = new Map();
  return {
    set: (fn, ms) => {
      const id = next++;
      queue.set(id, { at: now + ms, fn });
      return id;
    },
    clear: (id) => queue.delete(id),
    clock: () => now / 1000,
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...queue.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        queue.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = until;
    },
  };
}

function recorder() {
  const log = [];
  return {
    log,
    stage: {
      say: (text, emotion) => log.push(["say", text, emotion]),
      emotion: (e) => log.push(["emotion", e]),
      lookAside: (side) => log.push(["look", side]),
      act: (name) => log.push(["act", name]),
      draft: (text) => log.push(["draft", text]),
    },
  };
}

test("起こされた：とげ → 相手を見る → 目をそらして謝る → 笑顔に飛ばずふだんの顔へ。最後は目を戻す", () => {
  const t = fakeTimers();
  const r = recorder();
  const player = new ScenePlayer(r.stage, t.set, t.clear, t.clock);
  // 時計が 0 のままだと「前のとげ」から時間がたっていないことになるので、十分進めてから
  t.advance(700_000);
  player.wake();
  t.advance(sceneLength("grumpyWake") * 1000);
  const says = r.log.filter((e) => e[0] === "say");
  assert.equal(says.length, 2);
  assert.equal(says[0][2], "angry");
  assert.equal(says[1][2], "sad");
  assert.ok(says[1][1].includes("ごめん"));
  const emotions = r.log.filter((e) => e[0] === "emotion").map((e) => e[1]);
  assert.ok(!emotions.includes("happy"), "謝った直後に笑顔へ飛ばない");
  assert.equal(emotions.at(-1), "neutral");
  assert.deepEqual(r.log.filter((e) => e[0] === "look").at(-1), ["look", 0]);
  assert.equal(player.current, null);
});

test("続けて起こしても、とげのある返事を繰り返さない（10 分あける）", () => {
  assert.equal(pickWakeScene(1000, -Infinity), "grumpyWake");
  assert.equal(pickWakeScene(1000, 900), "softWake");
  assert.equal(pickWakeScene(1000, 400), "grumpyWake");
  const t = fakeTimers();
  const r = recorder();
  const player = new ScenePlayer(r.stage, t.set, t.clear, t.clock);
  t.advance(700_000);
  player.wake();
  t.advance(10_000);
  player.wake();
  assert.equal(player.current, "softWake");
});

test("途中でつかまれた・指示が来たら、その場でやめて目線を戻し、残りのセリフを出さない", () => {
  const t = fakeTimers();
  const r = recorder();
  const player = new ScenePlayer(r.stage, t.set, t.clear, t.clock);
  t.advance(700_000);
  player.play("grumpyWake");
  t.advance(3500); // 目をそらしたところ
  player.cancel();
  const before = r.log.length;
  t.advance(10_000);
  assert.deepEqual(r.log.at(before - 1), ["look", 0]);
  assert.equal(r.log.length, before);
  assert.equal(r.log.filter((e) => e[0] === "say").length, 1);
});

test("気まずい返事：目をそらしてから少し遅れて「あー」、そのあと「うん」、言い終わりに目を戻す", () => {
  const t = fakeTimers();
  const r = recorder();
  const player = new ScenePlayer(r.stage, t.set, t.clear, t.clock);
  player.play("awkward");
  t.advance(sceneLength("awkward") * 1000);
  const kinds = r.log.map((e) => e[0] + (e[0] === "say" ? `:${e[1]}` : ""));
  assert.ok(kinds.indexOf("look") < kinds.indexOf("say:あー……"));
  assert.ok(kinds.indexOf("say:あー……") < kinds.indexOf("say:……うん。"));
  assert.deepEqual(r.log.at(-1), ["look", 0]);
});

test("作業中は、1 回目は目だけ。続けて呼ばれたら応じる。作業中でなければすぐ応じる", () => {
  assert.equal(answersNow(false, Infinity), true);
  assert.equal(answersNow(true, Infinity), false);
  assert.equal(answersNow(true, 2), true);
});

test("会話中：手で待ってもらい、一区切りしてから返事をする", () => {
  const t = fakeTimers();
  const r = recorder();
  const player = new ScenePlayer(r.stage, t.set, t.clear, t.clock);
  player.play("talkWait");
  t.advance(5000);
  assert.ok(r.log.some((e) => e[0] === "act" && e[1] === "palmWait"));
  assert.ok(!r.log.some((e) => e[0] === "say"));
  t.advance(5000);
  assert.ok(r.log.some((e) => e[0] === "say"));
  assert.equal(player.current, null);
});

test("返しかけた文は、最後に消す。途中でやめても残さない", () => {
  for (const stop of [4000, 20000]) {
    const t = fakeTimers();
    const r = recorder();
    const player = new ScenePlayer(r.stage, t.set, t.clear, t.clock);
    player.play("quarrel");
    t.advance(stop);
    player.cancel();
    assert.deepEqual(r.log.filter((e) => e[0] === "draft").at(-1), ["draft", null]);
  }
});
