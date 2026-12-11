// デスクトップに置くウィンドウ（ライトテーマのアプリの見た目）。舞台の座標で置き、中身には長さの倍率 k を渡す
import { spring } from "remotion";
import { toScreen, type Cam } from "../nemu/camera";

export type Rect = { x: number; y: number; w: number; h: number };

export const AppWindow: React.FC<{
  cam: Cam; rect: Rect; title: string; icon?: string; frame: number; fps: number; children?: (k: number) => React.ReactNode; accent?: string; close?: number;
}> = ({ cam, rect, title, icon, frame, fps, children, accent = "var(--color-primary)", close }) => {
  if (frame < 0) return null;
  const open = spring({ frame, fps, config: { damping: 13, stiffness: 190 } });
  const shut = close !== undefined && frame >= close ? spring({ frame: frame - close, fps, config: { damping: 20, stiffness: 260 } }) : 0;
  const s = open * (1 - shut);
  if (s <= 0.01 && shut > 0) return null;
  const p = toScreen(cam, rect.x, rect.y);
  const k = p.k;
  const bar = 30 * k;
  return (
    <div style={{
      position: "absolute", left: p.x, top: p.y, width: rect.w * k, height: rect.h * k, borderRadius: 12 * k, overflow: "hidden",
      background: "var(--color-surface)", boxShadow: `0 ${14 * k}px ${40 * k}px rgb(60 40 120 / 22%), 0 0 0 ${1 * k}px rgb(98 70 201 / 14%)`,
      transform: `scale(${0.85 + 0.15 * s})`, opacity: s, transformOrigin: "50% 60%",
    }}>
      <div style={{ height: bar, display: "flex", alignItems: "center", gap: 8 * k, padding: `0 ${10 * k}px`, background: "var(--color-surface-container)", borderBottom: `${1 * k}px solid var(--color-outline-variant)` }}>
        {icon && <span style={{ fontSize: 15 * k }}>{icon}</span>}
        <span style={{ font: `700 ${13 * k}px/1 var(--font-ui)`, color: "var(--color-on-surface)", flex: 1, whiteSpace: "nowrap", overflow: "hidden" }}>{title}</span>
        {["—", "▢", "✕"].map((c, i) => <span key={i} style={{ width: 22 * k, textAlign: "center", font: `500 ${11 * k}px/1 var(--font-ui)`, color: "var(--color-on-surface-variant)" }}>{c}</span>)}
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: bar, bottom: 0, ["--accent" as string]: accent }}>{children?.(k)}</div>
    </div>
  );
};
