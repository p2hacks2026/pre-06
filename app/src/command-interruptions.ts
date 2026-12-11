import type { Actor } from "./actor";
import type { Bubble } from "./bubble";
import type { BodyCommand } from "./messages";
import type { ScenePlayer } from "./scenes";
import type { StrollDirector } from "./stroll";

interface CommandActivities {
  stopScript(): void;
  nemu: Actor;
  bubble: Bubble;
  scenes: ScenePlayer;
  stroll: StrollDirector;
}

/** 新しい指示に譲る動きだけを、指示の実行前に止める。 */
export function interruptForCommand(command: BodyCommand, { stopScript, nemu, bubble, scenes, stroll }: CommandActivities) {
  const { type } = command;
  // 影と動きの名前の表示を変えても、進行中の動きは続ける。
  if (type === "setShadow" || type === "motionLabel") return;

  stopScript();
  // idle・react は待機の動きを使う。作業表示の更新でも待機や隠れる動きを止めない。
  if (type !== "idle" && type !== "react" && type !== "task") nemu.wake();
  if (type !== "hideBehind" && type !== "task") nemu.hide.stop(true);
  if (type !== "strollNow") stroll.cancel("指示が来た");
  if (type === "scene") return;

  // 場面の途中で話しかけられたら、セリフを切り上げて相手に譲る。
  if (scenes.current && type === "status" && command.state === "thinking") {
    bubble.hush();
    nemu.talking = false;
    nemu.setEmotion("neutral");
  }
  scenes.cancel();
}
