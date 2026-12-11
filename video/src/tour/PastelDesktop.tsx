// 機能紹介動画のデスクトップ：パステルの壁紙（かわいい雰囲気）。舞台の座標の物をカメラに合わせて置く。
// どの要素も動画の大きさ（1920×1080）を超えないようにする（大きすぎる要素を拡大すると、書き出したコマが欠けることがあった）
import { AbsoluteFill } from "remotion";
import { STAGE } from "../nemu/bake";
import { HEIGHT, toScreen, WIDTH, type Cam } from "../nemu/camera";

const BUBBLES = [
  [150, 140, 110, "255 255 255", 0.5], [1050, 110, 150, "255 214 236", 0.55], [860, 430, 90, "255 255 255", 0.4], [330, 480, 130, "214 205 255", 0.5],
  [620, 80, 70, "255 255 255", 0.5], [1190, 520, 100, "255 214 236", 0.45], [470, 260, 60, "214 205 255", 0.4],
] as const;
const STARS = [[240, 300], [700, 210], [980, 300], [1130, 180], [90, 560], [560, 520], [400, 90]] as const;
const ICONS = [["🗂️", "発表資料"], ["🎵", "ミュージック"], ["🗑️", "ごみ箱"]] as const;

export const PastelDesktop: React.FC<{ cam: Cam; frame: number; pulse: number; icons?: boolean }> = ({ cam, frame, pulse, icons = true }) => {
  const floor = toScreen(cam, 0, STAGE.floorY);
  const top = toScreen(cam, 0, 0);
  const k = floor.k;
  return (
    <AbsoluteFill style={{ background: `linear-gradient(180deg, #cfe3ff ${Math.min(0, top.y)}px, #e7dcff ${top.y + 360 * k}px, #ffe0ef ${floor.y}px)` }}>
      {BUBBLES.map(([x, y, r, c, a], i) => {
        const drift = Math.sin(frame / 80 + i * 1.7) * 14;
        const p = toScreen(cam, x + drift, y - drift * 0.6);
        const s = r * p.k * (1 + pulse * 0.07 * (i % 2 ? 1 : 0.5));
        if (p.x + s < 0 || p.x - s > WIDTH || p.y + s < 0 || p.y - s > HEIGHT) return null;
        return <div key={i} style={{ position: "absolute", left: p.x - s, top: p.y - s, width: s * 2, height: s * 2, borderRadius: "50%", background: `radial-gradient(circle, rgb(${c} / ${a}) 0%, rgb(${c} / 0) 70%)` }} />;
      })}
      {STARS.map(([x, y], i) => {
        const p = toScreen(cam, x, y);
        const tw = 0.55 + 0.45 * Math.sin(frame / 9 + i * 2.1);
        const s = 9 * p.k * (0.7 + tw * 0.5 + pulse * 0.3);
        if (p.x < -20 || p.x > WIDTH + 20 || p.y < -20 || p.y > HEIGHT + 20) return null;
        return <svg key={i} style={{ position: "absolute", left: p.x - s, top: p.y - s, opacity: 0.5 + tw * 0.4 }} width={s * 2} height={s * 2} viewBox="-1 -1 2 2">
          <path d="M0 -1 Q0.12 -0.12 1 0 Q0.12 0.12 0 1 Q-0.12 0.12 -1 0 Q-0.12 -0.12 0 -1Z" fill="#fff" />
        </svg>;
      })}
      {icons && ICONS.map(([emoji, label], i) => {
        const p = toScreen(cam, 34, 30 + i * 86);
        if (p.y > HEIGHT || p.x > WIDTH) return null;
        return <div key={i} style={{ position: "absolute", left: p.x, top: p.y, width: 64 * k, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 * k }}>
          <div style={{ width: 46 * k, height: 46 * k, borderRadius: 12 * k, background: "rgb(255 255 255 / 70%)", display: "grid", placeItems: "center", fontSize: 26 * k, boxShadow: `0 ${3 * k}px ${8 * k}px rgb(98 70 201 / 15%)` }}>{emoji}</div>
          <div style={{ font: `700 ${10 * k}px/1.2 var(--font-ui)`, color: "#4a3f72", textShadow: "0 1px 2px rgb(255 255 255 / 80%)", whiteSpace: "nowrap" }}>{label}</div>
        </div>;
      })}
      {floor.y < HEIGHT && (
        <div style={{ position: "absolute", left: 0, right: 0, top: floor.y, bottom: 0, background: "rgb(255 255 255 / 72%)", borderTop: "1px solid rgb(98 70 201 / 12%)", backdropFilter: "blur(4px)" }}>
          <div style={{ position: "absolute", left: toScreen(cam, STAGE.width / 2 - 110, 0).x, top: 12 * k, display: "flex", gap: 14 * k }}>
            {["#6246c9", "#ff8fbf", "#7fc8ff", "#ffcf7a", "#9be3b8", "#c7b8ff"].map((c, i) => <div key={i} style={{ width: 24 * k, height: 24 * k, borderRadius: 7 * k, background: c, opacity: i === 0 ? 1 : 0.75 }} />)}
          </div>
          <div style={{ position: "absolute", right: 24 * k, top: 10 * k, font: `700 ${12 * k}px/1.2 var(--font-ui)`, color: "#4a3f72", textAlign: "right" }}>23:58<br />2026/12/11</div>
        </div>
      )}
    </AbsoluteFill>
  );
};
