// 左上の「いま見せている機能」の札。場面が変わるたびに、ぽんっと入れ替わる
import { interpolate, spring } from "remotion";

export const FeatureTag: React.FC<{ frame: number; fps: number; no: number; title: string; sub?: string; dur: number }> = ({ frame, fps, no, title, sub, dur }) => {
  if (frame < 0 || frame > dur) return null;
  const pop = spring({ frame, fps, config: { damping: 11, stiffness: 180 } });
  const out = interpolate(frame, [dur - 8, dur], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <div style={{ position: "absolute", left: 60, top: 54, display: "flex", alignItems: "center", gap: 16, opacity: out,
      transform: `translateX(${(1 - pop) * -60}px) rotate(${(1 - pop) * -6}deg)` }}>
      <div style={{ width: 74, height: 74, borderRadius: "50%", background: "var(--color-attention)", color: "var(--color-on-attention)", display: "grid", placeItems: "center",
        font: "900 38px/1 var(--font-ui)", boxShadow: "0 6px 16px rgb(60 40 120 / 25%)", border: "4px solid #fff" }}>{no}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ font: "900 44px/1 var(--font-ui)", color: "#fff", background: "var(--color-primary)", padding: "12px 24px", borderRadius: 999,
          boxShadow: "0 8px 22px rgb(98 70 201 / 35%)", border: "4px solid #fff" }}>{title}</div>
        {sub && <div style={{ font: "800 24px/1 var(--font-ui)", color: "var(--color-primary)", background: "rgb(255 255 255 / 90%)", padding: "8px 18px", borderRadius: 999, alignSelf: "flex-start" }}>{sub}</div>}
      </div>
    </div>
  );
};
