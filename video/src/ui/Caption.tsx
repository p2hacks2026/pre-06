// 画面下の字幕。話している人のアイコン・名前と、声に合わせて出る文字
import { Img, interpolate, spring } from "remotion";
import nelkaAvatar from "../../../app/public/nelka-avatar.png";
import nemuAvatar from "../../../app/public/nemu-avatar.png";
import type { Line } from "../tour/lines";

const NAME = { nemu: "ネム", nelka: "ネルカ" } as const;
const COLOR = { nemu: "var(--color-primary)", nelka: "#4f6fd8" } as const;

export const Caption: React.FC<{ line: Line; t: number; fps: number; next?: number }> = ({ line, t, fps, next }) => {
  const local = t - line.at;
  // 次の台詞が始まるときは、それより前に消す（字幕が重ならないように）
  const end = Math.min(line.dur + 0.35, next !== undefined ? next - line.at - 0.25 : Infinity);
  if (local < -0.1 || local > end + 0.3) return null;
  const frame = Math.round(local * fps);
  const pop = spring({ frame: frame + 3, fps, config: { damping: 12, stiffness: 200 } });
  const out = interpolate(local, [end, end + 0.25], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  // 何文字目まで出すか：言葉ごとの始まりがあれば、それに合わせる
  const chars = Array.from(line.text);
  let shown = chars.length;
  if (line.words) {
    let n = 0;
    shown = 0;
    for (const [w, s] of line.words) {
      const len = Array.from(w).length;
      if (local >= s) shown = n + Math.min(len, Math.ceil((local - s) * 16));
      n += len;
    }
  } else {
    shown = Math.floor((local / Math.max(0.5, line.dur * 0.85)) * chars.length);
  }
  const left = line.who === "nemu";
  return (
    <div style={{
      position: "absolute", left: "50%", bottom: 34, transform: `translateX(-50%) translateY(${(1 - pop) * 30}px) scale(${0.9 + 0.1 * pop})`, opacity: Math.min(pop * 1.4, 1) * out,
      display: "flex", flexDirection: left ? "row" : "row-reverse", alignItems: "center", gap: 18, maxWidth: 1500,
    }}>
      <Img src={line.who === "nemu" ? nemuAvatar : nelkaAvatar} style={{ width: 96, height: 96, borderRadius: "50%", objectFit: "cover", background: "#fff", border: `5px solid #fff`, boxShadow: `0 6px 18px rgb(60 40 120 / 25%), 0 0 0 4px ${COLOR[line.who]}` }} />
      <div style={{ display: "flex", flexDirection: "column", alignItems: left ? "flex-start" : "flex-end", gap: 6 }}>
        <div style={{ font: "800 26px/1 var(--font-ui)", color: "#fff", background: COLOR[line.who], padding: "6px 16px", borderRadius: 999 }}>{NAME[line.who]}</div>
        <div style={{ font: "800 40px/1.35 var(--font-ui)", color: "var(--color-on-bubble)", background: "rgb(255 255 255 / 94%)", padding: "14px 28px",
          borderRadius: left ? "8px 30px 30px 30px" : "30px 8px 30px 30px", boxShadow: "0 10px 30px rgb(60 40 120 / 22%)", letterSpacing: "0.01em" }}>
          {chars.map((c, i) => <span key={i} style={{ opacity: i < shown ? 1 : 0 }}>{c}</span>)}
        </div>
      </div>
    </div>
  );
};
