import { Img, interpolate, spring } from "remotion";
import avatar from "../../../app/public/nemu-avatar.png";
import { Sparkles } from "./Sparkles";

/**
 * ネムの発言（アプリのチャットの .message と同じ色・形）が、頭の横から、はね返りながら出る。
 * 文字は 1 文字ずつ、ぽんっと出る。出たところで、きらきらが散る
 */
export const ChatPop: React.FC<{ frame: number; fps: number; x: number; y: number; k: number; name: string; text: string; cps?: number }> = ({ frame, fps, x, y, k, name, text, cps = 30 }) => {
  if (frame < 0) return null;
  const pop = spring({ frame, fps, config: { damping: 11, stiffness: 170, mass: 0.8 } });
  const tilt = interpolate(pop, [0, 1], [-7, 0]);
  const lift = interpolate(pop, [0, 1], [26, 0]);
  const glow = interpolate(frame, [0, 6, 30], [0, 0.85, 0.35], { extrapolateRight: "clamp" });
  const chars = Array.from(text);
  const shown = (frame - 2) * (cps / fps);
  return (
    <>
      <div style={{
        position: "absolute", left: x, top: y, transform: `translate(0, -100%) translateY(${lift * k}px) rotate(${tilt}deg) scale(${pop})`, transformOrigin: "0% 100%",
        display: "grid", gridTemplateColumns: `${52 * k}px auto`, columnGap: 10 * k, rowGap: 4 * k, alignItems: "start",
      }}>
        <Img src={avatar} style={{ gridRow: "1 / span 2", width: 52 * k, height: 52 * k, borderRadius: "50%", objectFit: "cover", background: "var(--color-primary-container)", outline: `${2 * k}px solid var(--color-bubble)` }} />
        <div style={{ color: "var(--color-primary)", font: `800 ${17 * k}px/1.2 var(--font-ui)`, paddingLeft: 4 * k }}>{name}</div>
        <p style={{
          margin: 0, maxWidth: 440 * k, padding: `${12 * k}px ${18 * k}px`, borderRadius: `${6 * k}px ${22 * k}px ${22 * k}px ${22 * k}px`,
          background: "var(--color-bubble)", color: "var(--color-on-bubble)", font: `700 ${23 * k}px/1.5 var(--font-ui)`,
          boxShadow: `0 ${8 * k}px ${28 * k}px rgb(10 8 30 / 28%), 0 0 ${34 * k}px rgb(185 164 255 / ${glow})`,
        }}>
          {chars.map((c, i) => {
            const age = shown - i;
            if (age < 0) return <span key={i} style={{ opacity: 0 }}>{c}</span>;
            const s = interpolate(age, [0, 1.2, 3], [1.5, 0.92, 1], { extrapolateRight: "clamp" });
            return <span key={i} style={{ display: "inline-block", transform: `scale(${s})`, transformOrigin: "50% 80%" }}>{c}</span>;
          })}
        </p>
      </div>
      <Sparkles frame={frame - 3} x={x + 230 * k} y={y - 50 * k} k={k} count={9} radius={210} inner={0.75} color="var(--color-primary)" seed={5} />
    </>
  );
};
