// 機能紹介動画（約 76 秒）：ネムとネルカの掛け合いで、NEMU. のできることをひととおり見せる。
// 曲（kawaii future bass）の区切りに場面を合わせる。声は ElevenLabs（ネム・ネルカ）
import { AbsoluteFill, Audio, interpolate, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { Caption } from "../ui/Caption";
import { FeatureTag } from "../ui/FeatureTag";
import { LINES, PARTS, VOICED } from "./lines";
import { SceneA } from "./SceneA";
import { SceneB } from "./SceneB";
import { SceneHouse } from "./SceneHouse";

export const TOUR_SECONDS = PARTS.total;

const TAGS: { at: number; to: number; no: number; title: string; sub?: string }[] = [
  { at: PARTS.touch, to: PARTS.music, no: 1, title: "撫でる・つまむ", sub: "頭を撫でると喜ぶ／つまんで運べる" },
  { at: PARTS.music, to: PARTS.house, no: 2, title: "曲にノる・腰かける", sub: "流れている曲を聞いて体でリズム" },
  { at: PARTS.house, to: PARTS.notice, no: 3, title: "箱庭", sub: "アプリの中で、ネムとネルカが暮らす" },
  { at: PARTS.notice, to: PARTS.ai, no: 4, title: "ネムの「！」", sub: "心が動いたら、自分から話しかける" },
  { at: PARTS.ai, to: PARTS.useful, no: 5, title: "声でパソコン操作", sub: "頼んだことを、ネムが実際にやる" },
  { at: PARTS.useful, to: PARTS.end, no: 6, title: "予定・記憶・カンペ", sub: "暮らしと通話を、そっと手伝う" },
];

export const Tour: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  // かわいい雰囲気にそろえるため、アプリのライトテーマの色で描く
  document.documentElement.dataset.scheme = "light";
  const at = (s: number) => Math.round(s * fps);
  // 曲は声のあいだだけ下げ（ダッキング）、最後に少しずつ小さく。声は tools/voice_norm.py で -14 LUFS にそろえてある
  const bgmVolume = (f: number) => {
    const s = f / fps;
    const duck = Math.max(0, ...LINES.filter((l) => VOICED.has(l.id)).map((l) =>
      interpolate(s, [l.at - 0.15, l.at, l.at + l.dur, l.at + l.dur + 0.3], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })));
    const end = interpolate(s, [70.4, 71.44], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
    return (0.5 - 0.22 * duck) * end;
  };
  return (
    <AbsoluteFill style={{ background: "#e7dcff", overflow: "hidden" }}>
      <Audio src={staticFile("bgm.mp3")} volume={bgmVolume} />
      {LINES.filter((l) => VOICED.has(l.id)).map((l) => (
        <Sequence key={l.id} from={at(l.at)} layout="none">
          <Audio src={staticFile(`voice/${l.id}-${l.who}.mp3`)} />
        </Sequence>
      ))}
      <Sequence from={0} durationInFrames={at(PARTS.house + 0.5)}>
        <SceneA />
      </Sequence>
      <Sequence from={at(PARTS.house)} durationInFrames={at(PARTS.notice) - at(PARTS.house)}>
        <SceneHouse />
      </Sequence>
      <Sequence from={at(PARTS.notice)}>
        <SceneB />
      </Sequence>
      {TAGS.map((g) => <FeatureTag key={g.no} frame={frame - at(g.at)} fps={fps} no={g.no} title={g.title} sub={g.sub} dur={at(g.to - g.at)} />)}
      {LINES.map((l, i) => <Caption key={l.id} line={l} t={t} fps={fps} next={LINES[i + 1]?.at} />)}
    </AbsoluteFill>
  );
};
