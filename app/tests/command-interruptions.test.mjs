import assert from "node:assert/strict";
import { test } from "node:test";
import { interruptForCommand } from "../src/command-interruptions.ts";

function record(command, scene = "talkWait", onStrollCancel) {
  const calls = [];
  const scenes = { current: scene, cancel: () => calls.push("cancelScene") };
  interruptForCommand(command, {
    stopScript: () => calls.push("stopScript"),
    nemu: {
      wake: () => calls.push("wake"),
      hide: { stop: (interrupted) => calls.push(`stopHiding:${interrupted}`) },
      set talking(value) { calls.push(`talking:${value}`); },
      setEmotion: (emotion) => calls.push(`emotion:${emotion}`),
    },
    stroll: { cancel(reason) {
      calls.push(`cancelStroll:${reason}`);
      onStrollCancel?.(scenes);
    } },
    bubble: { hush: () => calls.push("hush") },
    scenes,
  });
  return calls;
}

const hide = "stopHiding:true";
const stroll = "cancelStroll:指示が来た";
const usual = ["stopScript", "wake", hide, stroll, "cancelScene"];
for (const [command, expected] of [
  [{ type: "jump" }, usual],
  [{ type: "setShadow", on: false }, []],
  [{ type: "motionLabel", on: true }, []],
  [{ type: "idle" }, ["stopScript", hide, stroll, "cancelScene"]],
  [{ type: "react", kind: "success" }, ["stopScript", hide, stroll, "cancelScene"]],
  [{ type: "task", doing: null }, ["stopScript", stroll, "cancelScene"]],
  [{ type: "hideBehind" }, ["stopScript", "wake", stroll, "cancelScene"]],
  [{ type: "strollNow" }, ["stopScript", "wake", hide, "cancelScene"]],
  [{ type: "scene", name: "softWake" }, ["stopScript", "wake", hide, stroll]],
  [{ type: "status", state: "working" }, usual],
]) {
  test(`${command.type} を受けたときの中断対象と順序`, () => {
    assert.deepEqual(record(command), expected);
  });
}

test("考え始めたら、場面のセリフと表情を戻してから場面を止める", () => {
  const command = { type: "status", state: "thinking" };
  assert.deepEqual(record(command), [
    "stopScript", "wake", hide, stroll, "hush", "talking:false", "emotion:neutral", "cancelScene",
  ]);
  assert.deepEqual(record(command, null), usual);
});

test("先の中断処理で場面が終わっていれば、セリフには触れない", () => {
  assert.deepEqual(record({ type: "status", state: "thinking" }, "talkWait", (scenes) => {
    scenes.current = null;
  }), usual);
});
