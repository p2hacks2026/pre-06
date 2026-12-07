import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Scene, Vector3 } from "three";
import { createServer } from "vite";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  configFile: false,
  server: { middlewareMode: true },
  appType: "custom",
});
after(() => vite.close());

const { Actor } = await vite.ssrLoadModule("/src/actor.ts");
const { createPlaceholderBody } = await vite.ssrLoadModule("/src/characters/placeholder.ts");
const { createSlimeBody } = await vite.ssrLoadModule("/src/characters/slime.ts");
const { PX_PER_METER } = await vite.ssrLoadModule("/src/stage.ts");

function makeActor(body) {
  const stage = {
    width: 1200,
    height: 900,
    floorY: 850,
    scene: new Scene(),
    toWorld: (x, y) => new Vector3(x / PX_PER_METER, (900 - y) / PX_PER_METER, 0),
  };
  const actor = new Actor(stage, body);
  actor.update(1 / 60);
  return actor;
}

function advance(actor, frames) {
  for (let frame = 0; frame < frames; frame++) actor.update(1 / 60);
}

for (const [name, makeBody] of [["humanoid", createPlaceholderBody], ["slime", createSlimeBody]]) {
  test(`${name} stays upright when a rear-facing scroll is interrupted`, () => {
    const body = makeBody();
    const actor = makeActor(body);
    const notifications = [];
    actor.scroll(true, 4, (interrupted) => notifications.push(interrupted));
    advance(actor, 120);
    assert.ok(new Vector3(0, 0, 1).applyQuaternion(body.object.quaternion).z < -0.9);

    actor.tap();
    for (let frame = 0; frame < 60; frame++) {
      advance(actor, 1);
      assert.ok(new Vector3(0, 1, 0).applyQuaternion(body.object.quaternion).y > 0.99);
    }
    assert.deepEqual(notifications, [true]);
  });
}

test("grabbing in midair keeps the body at the cursor's height until it is moved", () => {
  const body = createPlaceholderBody();
  const actor = makeActor(body);
  const notifications = [];
  actor.jump((interrupted) => notifications.push(interrupted));
  advance(actor, 24);
  assert.ok(actor.liftHeight > 0.4);
  const pointer = { x: actor.x, y: actor.headY + 30 };
  const root = body.object.parent;
  const beforeGrab = root.position.y;

  actor.grab(pointer.x, pointer.y);
  advance(actor, 18);
  assert.ok(Math.abs(root.position.y - beforeGrab) < 0.02);
  assert.equal(actor.dragTo(pointer.x, pointer.y), 0);
  actor.dragTo(pointer.x - 60, pointer.y - 45);
  advance(actor, 1);
  assert.ok(Math.abs(root.position.y - beforeGrab - 45 / PX_PER_METER) < 0.02);
  assert.equal(actor.letGo(), true);
  advance(actor, 60);
  assert.deepEqual(notifications, [true]);
});

test("a click during a jump returns to the original ground height", () => {
  const body = createPlaceholderBody();
  const actor = makeActor(body);
  const floor = actor.groundY;
  actor.jump();
  advance(actor, 24);
  actor.grab(actor.x, actor.headY + 30);
  assert.equal(actor.letGo(), false);
  actor.hop();
  advance(actor, 60);
  assert.equal(actor.groundY, floor);
  assert.ok(actor.liftHeight < 0.01);
});
