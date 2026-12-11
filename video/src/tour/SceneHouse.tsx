// 0:25〜0:37「箱庭」：アプリを閉じているあいだも、ネムとネルカは家で暮らしている。
// ネルカは台所でごはん、ネムは机でガチャ（アプリの箱庭の絵と同じ）
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Sparkles } from "../fx/Sparkles";
import { HouseCanvas, type HouseCam } from "./HouseCanvas";
import { PARTS } from "./lines";

const FROM = PARTS.house;
type Key = { t: number; cam: HouseCam };
const KEYS: Key[] = [
  { t: 0, cam: { cx: 768, cy: 520, scale: 1.25 } },
  { t: 5.6, cam: { cx: 905, cy: 560, scale: 2.3 } },
  { t: 6.5, cam: { cx: 905, cy: 560, scale: 2.3 } },
  { t: 7.2, cam: { cx: 430, cy: 350, scale: 2.5 } },
  { t: 10.0, cam: { cx: 430, cy: 350, scale: 2.5 } },
  { t: 11.6, cam: { cx: 640, cy: 470, scale: 1.55 } },
];
const smooth = (v: number) => v * v * (3 - 2 * v);
function camAt(t: number): HouseCam {
  let i = 0;
  while (i + 1 < KEYS.length && KEYS[i + 1].t <= t) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  if (!b) return a.cam;
  const u = smooth((t - a.t) / (b.t - a.t));
  return { cx: a.cam.cx + (b.cam.cx - a.cam.cx) * u, cy: a.cam.cy + (b.cam.cy - a.cam.cy) * u, scale: a.cam.scale + (b.cam.scale - a.cam.scale) * u };
}

const FX = [
  { who: "nelka" as const, kind: "note" as const, at: 1.2 },
  { who: "nelka" as const, kind: "sparkle" as const, at: 3.6 },
  { who: "nemu" as const, kind: "shock" as const, at: 7.9 },
  { who: "nemu" as const, kind: "gloom" as const, at: 9.0 },
  { who: "nelka" as const, kind: "sweat" as const, at: 9.2 },
];

export const SceneHouse: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  // デスクトップから家へ：丸くひらいて入る
  const iris = interpolate(t, [0, 0.45], [0, 1300], { extrapolateRight: "clamp", easing: (v) => 1 - (1 - v) ** 3 });
  return (
    <AbsoluteFill style={{ background: "#ffe9f3", clipPath: `circle(${iris}px at 50% 55%)` }}>
      <HouseCanvas cam={camAt(t)} sec={t} fx={FX} />
      <Gacha frame={frame - Math.round((32.7 - FROM) * fps)} fps={fps} />
    </AbsoluteFill>
  );
};

/** ネムの画面の、10 連ガチャ（ぜんぶはずれ）と「今月 ◯ 回目」 */
const Gacha: React.FC<{ frame: number; fps: number }> = ({ frame, fps }) => {
  if (frame < 0) return null;
  const pop = spring({ frame, fps, config: { damping: 12, stiffness: 180 } });
  const out = interpolate(frame, [Math.round(4.0 * fps), Math.round(4.3 * fps)], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const counter = Math.min(47, Math.floor(interpolate(frame, [Math.round(1.6 * fps), Math.round(2.4 * fps)], [12, 47], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })));
  return (
    <div style={{ position: "absolute", right: 110, top: 190, width: 560, padding: 26, borderRadius: 34, background: "linear-gradient(160deg, #fff 0%, #f3eef9 100%)",
      boxShadow: "0 20px 50px rgb(60 40 120 / 30%)", border: "6px solid #fff", transform: `scale(${pop}) rotate(${(1 - pop) * 8 + 2}deg)`, opacity: out, transformOrigin: "70% 30%" }}>
      <div style={{ font: "900 34px/1 var(--font-ui)", color: "var(--color-primary)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>✨ 10連ガチャ ✨</span>
        <span style={{ font: "800 22px/1 var(--font-ui)", color: "#fff", background: "#ff6f9f", padding: "8px 14px", borderRadius: 999 }}>今月 {counter} 回目</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 12, marginTop: 22 }}>
        {Array.from({ length: 10 }, (_, i) => {
          const f = frame - 4 - i * 2;
          const flip = interpolate(f, [0, 5], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
          const rainbow = f >= 0 && f < 4;
          return (
            <div key={i} style={{ height: 120, borderRadius: 14, display: "grid", placeItems: "center", font: "900 30px/1 var(--font-ui)",
              background: flip < 1 ? (rainbow ? "linear-gradient(135deg,#ff9ccc,#ffe27a,#9be3b8,#7fc8ff,#b9a4ff)" : "#d9d2ea") : "#c9c4d6",
              color: "#8b84a0", transform: `scaleX(${Math.abs(Math.cos(flip * Math.PI))})` }}>{flip >= 0.5 ? "R" : ""}</div>
          );
        })}
      </div>
      <div style={{ marginTop: 18, textAlign: "center", font: "900 44px/1 var(--font-ui)", color: "#8b84a0", opacity: interpolate(frame, [28, 34], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) }}>ぜんぶ R …</div>
      <Sparkles frame={frame - 2} x={280} y={60} k={1} count={8} radius={260} seed={11} />
    </div>
  );
};
