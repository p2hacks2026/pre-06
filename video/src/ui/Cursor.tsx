// マウスのカーソル（矢印・撫でる手・つかむ手）。舞台の座標で受け取り、カメラに合わせて描く
import { toScreen, type Cam } from "../nemu/camera";

export type CursorKind = "arrow" | "hand" | "grab";

const ARROW = "M0 0 L0 22 L6 17 L10 26 L14 24 L10 15 L17 15 Z";

export const Cursor: React.FC<{ cam: Cam; x: number; y: number; kind?: CursorKind; press?: number }> = ({ cam, x, y, kind = "arrow", press = 0 }) => {
  const p = toScreen(cam, x, y);
  const s = Math.max(1.4, p.k * 1.15) * (1 - press * 0.12);
  if (kind === "arrow") {
    return (
      <svg style={{ position: "absolute", left: p.x, top: p.y, overflow: "visible" }} width={1} height={1}>
        <g transform={`scale(${s})`}>
          <path d={ARROW} fill="#fff" stroke="#231b3d" strokeWidth={1.6} strokeLinejoin="round" />
        </g>
      </svg>
    );
  }
  // 手：指先が (x, y)。撫でる手は開いた手のひら、つかむ手はにぎった手
  const emoji = kind === "hand" ? "🖐️" : "✊";
  const size = 30 * s;
  return (
    <div style={{ position: "absolute", left: p.x - size * 0.5, top: p.y - size * 0.35, width: size, height: size, fontSize: size * 0.9, lineHeight: 1,
      filter: "drop-shadow(0 3px 4px rgb(35 27 61 / 35%))", transform: `rotate(${kind === "hand" ? -12 : 0}deg)` }}>{emoji}</div>
  );
};
