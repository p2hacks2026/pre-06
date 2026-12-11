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
const { createPlaceholderBody } = await vite.ssrLoadModule("/src/characters/placeholder.ts");
const { PX_PER_METER } = await vite.ssrLoadModule("/src/stage.ts");

const DT = 1 / 60;

function stand(facing = 0) {
  const stage = {
    width: 3000,
    height: 1000,
    floorY: 950,
    scene: new Scene(),
    clipInside() {},
    toWorld: (x, y) => new Vector3(x / PX_PER_METER, (1000 - y) / PX_PER_METER, 0),
  };
  const body = createPlaceholderBody();
  const actor = new Actor(stage, body, () => 0.5);
  actor.x = 1500;
  body.setFacing(facing);
  for (let i = 0; i < 40; i++) actor.update(DT);
  return { actor, body };
}

/** seconds 秒動かして、関節（腰から見た場所）の速さが 1 コマで変わった大きさの、いちばん大きいもの（cm）を返す */
function jerk({ actor, body }, names, seconds, change) {
  const at = (name) => body.rig.bones[name].getWorldPosition(new Vector3());
  const read = () => names.map((name) => (name === "hips" ? at("hips") : at(name).sub(at("hips"))));
  let last = read();
  let speed = null;
  let worst = 0;
  change?.();
  for (let i = 0; i < seconds / DT; i++) {
    actor.update(DT);
    const now = read();
    const next = now.map((p, k) => p.clone().sub(last[k]));
    if (speed) next.forEach((v, k) => { worst = Math.max(worst, v.clone().sub(speed[k]).length() * 100); });
    last = now;
    speed = next;
  }
  return worst;
}

test("starting to walk while facing away: the knees do not jump sideways", () => {
  for (const facing of [2.02, -2.4, 1.39, 2.7]) {
    const scene = stand(facing);
    const worst = jerk(scene, ["leftLowerLeg", "rightLowerLeg"], 2, () => scene.actor.walkTo(1950));
    assert.ok(worst < 8, `facing ${facing}: ${worst.toFixed(1)} cm`);
  }
});

test("crouching to press right after a slow walk: the feet stay on the floor", () => {
  const { actor, body } = stand(-0.98);
  const floor = body.rig.bones.leftFoot.getWorldPosition(new Vector3()).y;
  let lowest = Infinity;
  actor.walkTo(actor.x + 60, () => actor.pressForAction(actor.x + 60, actor.groundY - 12, () => actor.release(1), () => {}, 1), true);
  for (let i = 0; i < 4 / DT; i++) {
    actor.update(DT);
    for (const foot of ["leftFoot", "rightFoot"]) lowest = Math.min(lowest, body.rig.bones[foot].getWorldPosition(new Vector3()).y);
  }
  assert.ok(floor - lowest < 0.1, `${((floor - lowest) * 100).toFixed(1)} cm`);
});

test("the end of a jump press: the arms do not snap to the standing pose", () => {
  const { actor, body } = stand(1.2);
  let before = null;
  let worst = 0;
  let pressing = false;
  let after = 0;
  actor.pressForAction(actor.x + 60, actor.groundY - 420, () => actor.release(1), () => {}, 1);
  for (let i = 0; i < 12 / DT && after < 20; i++) {
    actor.update(DT);
    const now = ["leftHand", "rightHand"].map((name) => body.rig.bones[name].getWorldPosition(new Vector3()));
    const leaping = actor.motionNames.includes("ani_背伸びジャンプで押す");
    if (pressing && !leaping) after++;
    if (after > 0) worst = Math.max(worst, ...now.map((p, j) => p.distanceTo(before[j])));
    pressing ||= leaping;
    before = now;
  }
  assert.ok(after > 0, "the press ended");
  assert.ok(worst < 0.1, `${(worst * 100).toFixed(1)} cm in one frame`);
});

test("changing one idle motion to another does not make the hands jump", () => {
  const scene = stand();
  scene.actor.playIdle("stretch");
  for (let i = 0; i < 1.8 / DT; i++) scene.actor.update(DT);
  const worst = jerk(scene, ["leftHand", "rightHand"], 1.2, () => scene.actor.playIdle("cough"));
  assert.ok(worst < 14, `${worst.toFixed(1)} cm`);
});

test("standing up while still sitting down, and the other way round, does not drop the hips", () => {
  for (const wait of [0.2, 0.4, 0.6]) {
    const down = stand();
    down.actor.sit(true);
    for (let i = 0; i < (1 + wait) / DT; i++) down.actor.update(DT);
    const up = jerk(down, ["hips"], 0.4, () => down.actor.sit(false));
    assert.ok(up < 5, `up at ${wait}: ${up.toFixed(1)} cm`);
    const again = jerk(down, ["hips"], 1, () => down.actor.sit(true));
    assert.ok(again < 5, `down at ${wait}: ${again.toFixed(1)} cm`);
  }
});
