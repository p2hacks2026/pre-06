import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Group, Scene, Vector3 } from "three";
import { createServer } from "vite";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, ws: false },
  appType: "custom",
});
after(() => vite.close());

const { Actor } = await vite.ssrLoadModule("/src/actor.ts");
const { CUE_PICKUP, cueBoardLayout, cueGripOffset } = await vite.ssrLoadModule("/src/cue-board.ts");
const { createPlaceholderBody } = await vite.ssrLoadModule("/src/characters/placeholder.ts");
const { createSlimeBody } = await vite.ssrLoadModule("/src/characters/slime.ts");
const { PX_PER_METER } = await vite.ssrLoadModule("/src/stage.ts");

function makeActor(body) {
  const stage = {
    width: 1200,
    height: 900,
    floorY: 850,
    scene: new Scene(),
    clipInside() {},
    toWorld: (x, y) => new Vector3(x / PX_PER_METER, (900 - y) / PX_PER_METER, 0),
  };
  const actor = new Actor(stage, body);
  actor.update(1 / 60);
  return actor;
}

function advance(actor, frames) {
  for (let frame = 0; frame < frames; frame++) actor.update(1 / 60);
}

for (const raised of [false, true]) {
  test(`${raised ? "portrait" : "landscape"} cue is picked up edge-on behind the actor and shown in front`, () => {
    const body = createPlaceholderBody();
    // The placeholder ends at the forearm. Give this fixture wrists like a VRM rig.
    for (const [side, direction] of [["left", 1], ["right", -1]]) {
      const wrist = new Group();
      wrist.position.x = direction * 0.26;
      body.rig.bones[`${side}LowerArm`].add(wrist);
      body.rig.bones[`${side}Hand`] = wrist;
    }
    const actor = makeActor(body);
    actor.update(1 / 60, { progress: CUE_PICKUP - 0.01, raised, flip: 0 });
    assert.equal(actor.cueBounds, null);

    actor.update(1 / 60, { progress: CUE_PICKUP, raised, flip: 0 });
    const board = actor.cueBoard.object;
    assert.ok(board.getWorldPosition(new Vector3()).z < 0, "pickup should be farther from the viewer than the actor");
    assert.ok(actor.cueBounds.width < 2, "only the edge should be visible at pickup");

    actor.update(1 / 60, { progress: 0.69, raised, flip: 0 });
    assert.ok(Math.abs(Math.cos(board.parent.rotation.y)) < 0.01, "the actor should be in profile on the way back");
    assert.ok(actor.cueBounds.width < 2, "the board should turn with the actor in profile");

    actor.update(1 / 60, { progress: 1, raised, flip: 0 });
    assert.ok(board.getWorldPosition(new Vector3()).z > 0, "the board should finish between the viewer and the actor");
    assert.ok(actor.cueBounds.width > 2, "the front of the board should be visible");
    const wrist = board.worldToLocal(board.parent.localToWorld(body.cueWrist()));
    assert.ok(Math.abs(wrist.x) > 0.5 && wrist.z < -0.05, "the wrist belongs outside the edge and behind the face");
    const layout = cueBoardLayout(body.height, { progress: 1, raised, flip: 0 });
    const support = board.parent.localToWorld(cueGripOffset(layout, 1, raised).add(board.position));
    assert.ok(body.rig.bones.leftHand.getWorldPosition(new Vector3()).distanceTo(support) < 0.015);
  });
}

function advanceUntil(actor, predicate, message) {
  for (let frame = 0; frame < 360 && !predicate(); frame++) advance(actor, 1);
  assert.ok(predicate(), message);
}

function lowPress(how, onTouch, onDone, id) {
  const body = createPlaceholderBody();
  const actor = makeActor(body);
  const pose = body.pose.bind(body);
  let motion;
  body.pose = (value) => {
    motion = value;
    pose(value);
  };
  const aboveFloor = actor.sampleLowStart(how);
  if (aboveFloor) {
    actor.moveTo(aboveFloor.x, aboveFloor.y);
    advance(actor, 180);
  }
  const at = actor.sampleLow(how);
  actor.pressAt(at.x, at.y, onTouch, onDone, undefined, id);
  const ready = () => {
    if (how === "squat") return motion?.low?.kind === "squat" && motion.low.squat > 0.4;
    if (how === "prone") return motion?.low?.kind === "edge" && motion.low.prone > 0.8;
    return motion?.low?.drop?.phase === "air" && actor.liftHeight > 0.35;
  };
  advanceUntil(actor, ready, `expected a ${how} press before interrupting`);
  return { actor, body, motion: () => motion, at };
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

for (const how of ["squat", "prone", "drop"]) {
  test(`${how} press stops and notifies once when grabbed`, () => {
    const interrupted = [];
    const { actor, body, motion, at } = lowPress(how, undefined, (value) => interrupted.push(value));
    const pointer = { x: actor.x, y: actor.headY + 30 };
    assert.equal(actor.passesClicksAt(at.x, at.y), true);
    assert.equal(actor.passesClicksAt(pointer.x, pointer.y), false);
    const before = body.object.parent.position.y;
    actor.grab(pointer.x, pointer.y);
    advance(actor, 1);
    assert.ok(Math.abs(body.object.parent.position.y - before) < 0.04);
    assert.equal(motion().low, null);
    assert.equal(actor.footing, null);
    actor.dragTo(pointer.x - 50, pointer.y - 40);
    assert.equal(actor.letGo(), true);
    advance(actor, 60);
    assert.deepEqual(interrupted, [true]);
  });

  test(`${how} press stops before a replacement scroll starts`, () => {
    const interrupted = [];
    const done = [];
    const { actor, motion } = lowPress(how, undefined, (value) => interrupted.push(value));
    actor.scroll(true, 1, (value) => done.push(value));
    advance(actor, 1);
    assert.equal(motion().low, null);
    assert.ok(motion().scroll);
    advance(actor, 100);
    assert.deepEqual(interrupted, [true]);
    assert.deepEqual(done, [false]);
  });
}

test("an identified low press responds only to its own release", () => {
  let touches = 0;
  const done = [];
  const { actor } = lowPress("squat", () => touches++, (value) => done.push(value), 42);
  actor.setState("done");
  actor.release(41);
  advance(actor, 100);
  assert.equal(touches, 1);
  assert.deepEqual(done, []);
  actor.release(42);
  advance(actor, 100);
  assert.deepEqual(done, [false]);
});

test("an explicit motion replaces the idle pose on its first frame", () => {
  const actor = makeActor(createPlaceholderBody());
  actor.playIdle("doze");
  advance(actor, 90);
  assert.equal(actor.idleMotion?.act, "doze");
  actor.jump();
  advance(actor, 1);
  assert.equal(actor.idleMotion, null);
});

test("an AI press chosen by height finishes on its own identified release", () => {
  const actor = makeActor(createPlaceholderBody());
  let touches = 0;
  const done = [];
  actor.pressForAction(actor.x + 80, 850 - 60, () => touches++, (value) => done.push(value), 7);
  actor.setState("done");
  advanceUntil(actor, () => touches === 1, "the finger should reach the target");
  actor.release(7);
  // 押しっぱなしの上限（5 秒）を待たずに、離してから 2 秒以内に終わる
  advance(actor, 120);
  assert.deepEqual(done, [false]);
});
