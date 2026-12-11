import { interpolate, spring } from "remotion";

/** 入力中の「…」。3 つの点が順にはずむ。end で、ちぢんで消える */
export const TypingBubble: React.FC<{ frame: number; fps: number; x: number; y: number; k: number; end: number }> = ({ frame, fps, x, y, k, end }) => {
  if (frame < 0 || frame > end + 5) return null;
  const pop = spring({ frame, fps, config: { damping: 10, stiffness: 260 } });
  const out = interpolate(frame, [end, end + 5], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const s = pop * out;
  return (
    <div style={{
      position: "absolute", left: x, top: y, transform: `translate(-0%, -100%) scale(${s})`, transformOrigin: "0% 100%",
      display: "flex", gap: 7 * k, padding: `${12 * k}px ${16 * k}px`, borderRadius: `${20 * k}px ${20 * k}px ${20 * k}px ${6 * k}px`,
      background: "var(--color-bubble)", boxShadow: "var(--shadow-float)",
    }}>
      {[0, 1, 2].map((i) => (
        <span key={i} style={{
          width: 10 * k, height: 10 * k, borderRadius: "50%", background: "var(--color-primary)",
          translate: `0 ${-Math.max(0, Math.sin(((frame - i * 3) / 9) * Math.PI)) * 7 * k}px`,
        }} />
      ))}
    </div>
  );
};
