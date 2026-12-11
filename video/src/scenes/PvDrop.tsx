import { AbsoluteFill, Audio, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BEAT, BPM, beatPhase, energyAt, frameOf, SONG } from "../beats";
import { ChatPop } from "../fx/ChatPop";
import { NoticePop } from "../fx/NoticePop";
import { TypingBubble } from "../fx/TypingBubble";
import type { Cue } from "../nemu/bake";
import { toScreen, type Cam } from "../nemu/camera";
import { NemuCanvas } from "../nemu/NemuCanvas";
import { useBaked } from "../nemu/useBaked";
import { Desktop } from "./Desktop";

/**
 * PV の 0:09〜0:17 の試作：スマホを見ているネムが、曲のベースが入る 13.0 秒で、はっと顔を上げて「！」。
 * 次の小節で入力中の「…」、その次の拍でネムの発言が出る。
 * ネムの動きはアプリの Actor そのもの（スマホの待機の動き → 曲が鳴ると、はっと気づいてノる）
 */
/** この動画の 0 コマ目は、曲の何秒目か（小節の頭） */
export const SONG_FROM = 9.81;
export const DURATION = 8;
/** スマホを取り出し終わっているように、動画の頭より前から動かしておく（秒） */
const PREROLL = 3;
const START_X = 500;
const TEXT = "ネルカがまた卵焦がしてたんだけど〜〜、ネムのせいじゃないからね";

const songAt = (bakeSeconds: number) => bakeSeconds - PREROLL + SONG_FROM;
const bakeAt = (songSeconds: number) => songSeconds - SONG_FROM + PREROLL;

// 自分から歩き回る待機の動きは止めて、立ち位置をそろえる
const cues: Cue[] = [{ at: 0, run: (a) => { a.setDynamicIdle(false); a.playIdle("phone"); } }];
// 曲が鳴っていることを、アプリのバックエンドと同じく 0.1 秒ごとに体へ伝える（拍の位置は Suno の解析から）
for (let t = bakeAt(SONG.bassIn); t < PREROLL + DURATION; t += 0.1) {
  const song = songAt(t);
  cues.push({ at: t, run: (a) => a.setMusic({ playing: true, song: 1, bpm: BPM, phase: beatPhase(song), confidence: 0.9, energy: energyAt(song) }) });
}

const F = {
  drop: frameOf(SONG.bassIn, SONG_FROM),
  typing: frameOf(14.61, SONG_FROM),
  chat: frameOf(15.41, SONG_FROM),
};

export const PvDrop: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const baked = useBaked("pv-drop", PREROLL + DURATION, cues, { startX: START_X });
  if (!baked) return null;
  const pre = Math.round(PREROLL * fps);
  const head = baked.heads[Math.min(frame + pre, baked.frames - 1)];
  const song = SONG_FROM + frame / fps;

  // カメラ：ゆっくり寄っていき、ベースが入った瞬間にぐっと寄る
  const ease = (v: number) => 1 - (1 - v) ** 3;
  const slow = interpolate(frame, [0, F.drop], [1, 1.1], { extrapolateRight: "clamp" });
  const punch = interpolate(frame, [F.drop, F.drop + 7], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: ease });
  const settle = interpolate(frame, [F.chat - 6, F.chat + 10], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: ease });
  const cam: Cam = {
    zoom: slow + punch * 0.32 - settle * 0.12,
    cx: head.x + 40 + settle * 120,
    cy: 400 - punch * 40 + settle * 25,
  };
  const pulse = frame >= F.drop ? Math.exp(-beatPhase(song) * BEAT * 9) : 0;

  // 「！」は耳・フードより上に出す（アプリは頭のてっぺんの 12px 上。動画では大きく写すぶん少し上げる）
  const top = toScreen(cam, head.x, head.crown - head.r * 0.55);
  const side = toScreen(cam, head.x + head.r * 1.5, head.crown + head.r * 0.9);
  return (
    <AbsoluteFill style={{ background: "#0f1330", overflow: "hidden" }}>
      <Audio src={staticFile("bgm.mp3")} trimBefore={Math.round(SONG_FROM * fps)} />
      <Desktop cam={cam} frame={frame} pulse={pulse} />
      <NemuCanvas baked={baked} frame={frame + pre} cam={cam} />
      <NoticePop frame={frame - (F.drop + 5)} fps={fps} x={top.x} y={top.y} k={top.k} beat={beatPhase(song)} gone={F.chat - (F.drop + 5)} to={side} />
      <TypingBubble frame={frame - F.typing} fps={fps} x={side.x} y={side.y} k={side.k * 1.4} end={F.chat - F.typing} />
      <ChatPop frame={frame - F.chat} fps={fps} x={side.x} y={side.y} k={side.k} name="ネム" text={TEXT} />
    </AbsoluteFill>
  );
};
