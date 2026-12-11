import { interpolate } from "remotion";

/** ぱっと散るきらきら（4 つ角の星）。アプリの漫符の「きらきら」と同じ形 */
export const Sparkles: React.FC<{ frame: number; x: number; y: number; k: number; count?: number; radius?: number; color?: string; seed?: number; inner?: number }> = ({ frame, x, y, k, count = 6, radius = 70, color = "var(--color-attention)", seed = 1, inner = 0.35 }) => {
  if (frame < 0 || frame > 26) return null;
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const a = ((i + 0.5) / count) * Math.PI * 2 + seed;
        const delay = (i * 7 + seed * 3) % 5;
        const t = frame - delay;
        if (t < 0) return null;
        const dist = interpolate(t, [0, 14], [inner, 1], { extrapolateRight: "clamp", easing: (v) => 1 - (1 - v) ** 3 }) * radius * (0.8 + ((i * 37) % 10) / 25);
        const size = interpolate(t, [0, 5, 14, 21], [0, 1.15, 0.8, 0], { extrapolateRight: "clamp" }) * (14 + ((i * 13) % 8)) * k;
        return (
          <svg key={i} width={size * 2} height={size * 2} viewBox="-1 -1 2 2"
            style={{ position: "absolute", left: x + Math.cos(a) * dist * k - size, top: y + Math.sin(a) * dist * k - size, overflow: "visible", rotate: `${t * 4}deg` }}>
            <path d="M0,-1 L0.22,-0.22 L1,0 L0.22,0.22 L0,1 L-0.22,0.22 L-1,0 L-0.22,-0.22 Z" fill={color} stroke="rgba(58,40,92,0.5)" strokeWidth={0.08} />
          </svg>
        );
      })}
    </>
  );
};
