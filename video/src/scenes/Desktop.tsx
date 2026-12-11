import { AbsoluteFill } from "remotion";
import { STAGE } from "../nemu/bake";
import { HEIGHT, toScreen, WIDTH, type Cam } from "../nemu/camera";

const BOKEH = [
  [170, 160, 120, 0.16], [1040, 120, 160, 0.12], [880, 420, 90, 0.1], [320, 470, 140, 0.09], [620, 90, 70, 0.12], [1180, 520, 110, 0.08],
] as const;

/**
 * 落ち着いた暗めの壁紙のデスクトップ（会場の後ろからでもネムが見えるように）。
 * 舞台の座標の物をカメラに合わせて置くが、どの要素も動画の大きさ（1920×1080）を超えないようにする
 * （大きすぎる要素を拡大すると、ソフトウェアの描画で、書き出したコマが欠けることがあった）。
 * pulse（0〜1）で、拍に合わせて光の玉が少しふくらむ（点滅はさせない）
 */
export const Desktop: React.FC<{ cam: Cam; frame: number; pulse: number }> = ({ cam, frame, pulse }) => {
  const floor = toScreen(cam, 0, STAGE.floorY);
  const center = toScreen(cam, STAGE.width / 2, STAGE.height * 0.3);
  return (
    <AbsoluteFill style={{ background: `radial-gradient(ellipse 120% 100% at ${center.x}px ${center.y}px, #2c2d63 0%, var(--color-sky-bottom) 35%, var(--color-sky-top) 80%)` }}>
      {BOKEH.map(([x, y, r, a], i) => {
        const drift = Math.sin(frame / 90 + i) * 12;
        const p = toScreen(cam, x + drift, y - drift * 0.5);
        const s = r * p.k * (1 + pulse * 0.06 * (i % 2 ? 1 : 0.6));
        if (p.x + s < 0 || p.x - s > WIDTH || p.y + s < 0 || p.y - s > HEIGHT) return null;
        return <div key={i} style={{ position: "absolute", left: p.x - s, top: p.y - s, width: s * 2, height: s * 2, borderRadius: "50%", background: `radial-gradient(circle, rgb(185 164 255 / ${a}) 0%, rgb(185 164 255 / 0) 70%)` }} />;
      })}
      {/* タスクバー。ネムはこの上に立つ */}
      {floor.y < HEIGHT && (
        <div style={{ position: "absolute", left: 0, right: 0, top: floor.y, bottom: 0, background: "rgb(12 12 30 / 88%)", borderTop: "1px solid rgb(255 255 255 / 8%)" }}>
          <div style={{ position: "absolute", left: toScreen(cam, STAGE.width / 2 - 110, 0).x, top: 12 * floor.k, display: "flex", gap: 14 * floor.k }}>
            {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} style={{ width: 24 * floor.k, height: 24 * floor.k, borderRadius: 6 * floor.k, background: i === 0 ? "#5b8cff" : "rgb(255 255 255 / 18%)" }} />)}
          </div>
        </div>
      )}
    </AbsoluteFill>
  );
};
