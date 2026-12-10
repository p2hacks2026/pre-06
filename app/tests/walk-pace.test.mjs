import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Scene, Vector3 } from "three";
import { createServer } from "vite";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, ws: false },
  appType: "custom",
});
after(() => vite.close());

const { Actor } = await vite.ssrLoadModule("/src/actor.ts");
const { walkPace, HURRY_DISTANCE } = await vite.ssrLoadModule("/src/actor/base.ts");
const { createPlaceholderBody } = await vite.ssrLoadModule("/src/characters/placeholder.ts");
const { PX_PER_METER } = await vite.ssrLoadModule("/src/stage.ts");

function stand() {
  const stage = {
    width: 3200,
    height: 900,
    floorY: 850,
    scene: new Scene(),
    clipInside() {},
    toWorld: (x, y) => new Vector3(x / PX_PER_METER, (900 - y) / PX_PER_METER, 0),
  };
  const actor = new Actor(stage, createPlaceholderBody());
  actor.x = 400;
  return actor;
}

test("指示があって遠いときだけ ani_歩く", () => {
  assert.equal(walkPace(true, HURRY_DISTANCE + 1), false);
  assert.equal(walkPace(true, HURRY_DISTANCE), true);
  assert.equal(walkPace(true, 50), true);
});

test("指示がないときは、遠くても ani_ゆっくり歩く", () => {
  assert.equal(walkPace(false, 50), true);
  assert.equal(walkPace(false, HURRY_DISTANCE * 5), true);
});

test("walkTo は、何も渡さなければ指示で歩くときの決め方を使う", () => {
  const near = stand();
  near.walkTo(near.x + HURRY_DISTANCE - 40);
  near.update(1 / 60);
  assert.ok(near.walk?.slow, "近いときは ani_ゆっくり歩く");
  const far = stand();
  far.walkTo(far.x + HURRY_DISTANCE + 200);
  far.update(1 / 60);
  assert.equal(far.walk?.slow, undefined, "遠いときは ani_歩く");
  const free = stand();
  free.walkTo(free.x + HURRY_DISTANCE + 200, undefined, "free");
  free.update(1 / 60);
  assert.ok(free.walk?.slow, "指示なしなら遠くても ani_ゆっくり歩く");
  const forced = stand();
  forced.walkTo(forced.x + 100, undefined, false);
  forced.update(1 / 60);
  assert.equal(forced.walk?.slow, undefined, "false なら必ず ani_歩く");
});
