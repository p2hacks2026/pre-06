import { interpolate, spring } from "remotion";
import { Sparkles } from "./Sparkles";

/**
 * 頭の上の「！」（アプリの #notice と同じ色・形）が、ぽんっと出る。
 * 出るとき：はね返りながらふくらむ・波紋・放射の線・きらきら。そのあとは拍に合わせてはずむ。
 * gone から先は、chat のほうへ吸いこまれて消える
 */
export const NoticePop: React.FC<{
  frame: number; fps: number; x: number; y: number; k: number; beat: number; gone?: number; to?: { x: number; y: number };
}> = ({ frame, fps, x, y, k, beat, gone, to }) => {
  if (frame < 0) return null;
  const size = 46 * k;
  const pop = spring({ frame, fps, config: { damping: 8, stiffness: 240, mass: 0.6 } });
  // ふくらむときに縦にのびて、横につぶれてから戻る
  const stretch = interpolate(frame, [0, 3, 7, 12], [1.35, 0.82, 1.08, 1], { extrapolateRight: "clamp" });
  const bob = frame > 12 ? Math.pow(Math.sin(Math.PI * beat), 2) * -7 * k : 0;
  let gx = x, gy = y + bob, gs = pop;
  if (gone !== undefined && to && frame >= gone) {
    const t = interpolate(frame, [gone, gone + 7], [0, 1], { extrapolateRight: "clamp", easing: (v) => v * v });
    gx = x + (to.x - x) * t;
    gy = y + (to.y - y) * t;
    gs = pop * (1 - t);
    if (t >= 1) return null;
  }
  const ring = interpolate(frame, [0, 16], [0.4, 2.6], { extrapolateRight: "clamp", easing: (v) => 1 - (1 - v) ** 2 });
  const ringAlpha = interpolate(frame, [0, 4, 16], [0, 0.9, 0], { extrapolateRight: "clamp" });
  const lines = interpolate(frame, [0, 10], [0, 1], { extrapolateRight: "clamp", easing: (v) => 1 - (1 - v) ** 2 });
  const linesAlpha = interpolate(frame, [0, 2, 10], [0, 1, 0], { extrapolateRight: "clamp" });
  return (
    <>
      <div style={{ position: "absolute", left: x - (size * ring) / 2, top: y - size / 2 - (size * ring) / 2, width: size * ring, height: size * ring, borderRadius: "50%", border: `${4 * k}px solid var(--color-attention)`, opacity: ringAlpha }} />
      <svg width={size * 4} height={size * 4} viewBox="-2 -2 4 4" style={{ position: "absolute", left: x - size * 2, top: y - size / 2 - size * 2, opacity: linesAlpha, overflow: "visible" }}>
        {Array.from({ length: 10 }, (_, i) => {
          const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
          const r0 = 0.7 + lines * 0.6, r1 = r0 + 0.35 * (1 - lines * 0.6);
          return <line key={i} x1={Math.cos(a) * r0} y1={Math.sin(a) * r0} x2={Math.cos(a) * r1} y2={Math.sin(a) * r1} stroke="var(--color-attention)" strokeWidth={0.09} strokeLinecap="round" />;
        })}
      </svg>
      <Sparkles frame={frame - 2} x={x} y={y - size / 2} k={k} count={5} radius={62} seed={2} />
      <div
        style={{
          position: "absolute", left: gx - size / 2, top: gy - size, width: size, height: size,
          display: "grid", placeItems: "center", boxSizing: "border-box",
          border: `${2 * k}px solid var(--color-bubble)`, borderRadius: "50%",
          background: "var(--color-attention)", color: "var(--color-on-attention)",
          font: `800 ${30 * k}px/1 var(--font-ui)`, boxShadow: "var(--shadow-float)",
          transform: `scale(${gs * (2 - stretch)}, ${gs * stretch})`, transformOrigin: "50% 100%",
        }}
      >
        ！
      </div>
    </>
  );
};
