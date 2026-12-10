import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Scene, Vector3 } from "three";
import { createServer } from "vite";

// 実行：app/ で `node --test tests/press-cancel.test.mjs`
// 押す途中で相手が消えたときに、伸ばしかけた手を引く（依頼文 A1、src/actor/press-cancel.ts と Actor.cancelPress）
const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, ws: false },
  appType: "custom",
});
after(() => vite.close());

const { cancelPlan, cancelState, NEAR_CONTACT, NOT_RAISED } = await vite.ssrLoadModule("/src/actor/press-cancel.ts");
const { Actor } = await vite.ssrLoadModule("/src/actor.ts");
const { createPlaceholderBody } = await vite.ssrLoadModule("/src/characters/placeholder.ts");
const { PX_PER_METER } = await vite.ssrLoadModule("/src/stage.ts");

test("気づいた時点で引き方が変わる：出す前はすぐ、途中は減速、届く直前は間を置いてから", () => {
  const before = cancelPlan(NOT_RAISED / 2);
  const middle = cancelPlan(0.5);
  const near = cancelPlan(NEAR_CONTACT + 0.05);
  assert.equal(before.hold, 0);
  assert.equal(middle.hold, 0);
  assert.ok(near.hold > 0, "届く直前は、目と指がその場所に少し残る");
  assert.ok(before.fade < middle.fade && middle.fade < near.fade, "出していた分だけ、下ろすのに時間がかかる");
  // おかしな値でも止まらない
  assert.equal(cancelPlan(Number.NaN).progress, 0);
  assert.equal(cancelPlan(5).progress, 1);
});

test("引くあいだ腕は戻る一方で、伸び切ることはない。終わったら done", () => {
  for (const progress of [0.05, 0.5, 0.95]) {
    const plan = cancelPlan(progress);
    let last = 1;
    for (let t = 0; t <= plan.hold + plan.fade + plan.turnBack + 0.1; t += 1 / 60) {
      const s = cancelState(plan, t);
      assert.ok(s.arm <= last + 1e-9, `腕が出なおしている（progress ${progress}, t ${t.toFixed(2)}）`);
      assert.ok(s.arm >= 0 && s.arm <= 1);
      last = s.arm;
    }
    const end = cancelState(plan, plan.hold + plan.fade + plan.turnBack);
    assert.equal(end.done, true);
    assert.equal(end.arm, 0);
    // 間のあいだは止めた姿勢のまま
    if (plan.hold > 0) assert.equal(cancelState(plan, plan.hold / 2).arm, 1);
  }
});

test("フレームの長さが違っても、引き終わる時刻は同じ", () => {
  const plan = cancelPlan(0.6);
  const finish = (dt) => {
    let t = 0;
    while (!cancelState(plan, t).done) t += dt;
    return t;
  };
  assert.ok(Math.abs(finish(1 / 30) - finish(1 / 144)) < 1 / 30 + 1e-9);
});

function makeActor() {
  const stage = {
    width: 1200,
    height: 900,
    floorY: 850,
    scene: new Scene(),
    clipInside() {},
    toWorld: (x, y) => new Vector3(x / PX_PER_METER, (900 - y) / PX_PER_METER, 0),
  };
  const body = createPlaceholderBody();
  const actor = new Actor(stage, body);
  actor.update(1 / 60);
  return { actor, body };
}

test("体：途中で取り消すと、指が届いたことにならず、done(true) で戻る。違う id の取り消しでは止まらない", (t) => {
  const { actor, body } = makeActor();
  const x = actor.x + 40;
  const y = actor.groundY - body.height * PX_PER_METER * 0.6;
  let touches = 0;
  const dones = [];
  actor.pressForAction(x, y, () => touches++, (interrupted) => dones.push(interrupted), 9);
  for (let i = 0; i < 240 && !actor.tapping; i++) actor.update(1 / 60);
  if (!actor.tapping?.target) {
    t.skip("この体は横を向いて指で押さない（pointTapOffset がない）");
    return;
  }
  // 少し手を伸ばしたところ
  for (let i = 0; i < 10; i++) actor.update(1 / 60);
  // 遅れて届いた、前の指示の取り消しでは止まらない
  actor.cancelPress(8);
  assert.equal(actor.tapping.cancel, undefined);
  actor.cancelPress(9);
  assert.ok(actor.tapping.cancel, "取り消しを受けた");
  for (let i = 0; i < 240 && actor.tapping; i++) actor.update(1 / 60);
  assert.equal(touches, 0, "消えた相手に指が届いたことにしない");
  assert.deepEqual(dones, [true]);
  assert.equal(actor.tapping, null);
});
