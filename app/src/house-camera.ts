/** 家の絵の座標で見る場所を決め、描画と当たり判定に共通の変換を返す。 */
export function createHouseCamera(w: number, h: number) {
  const wholeScale = (width: number, height: number) => Math.min(width / w, height / h) / 1.02;
  let scale = 0;
  let targetScale = 0;
  let x = w / 2;
  let y = h / 2;
  let focus: [number, number] | null = null;

  return {
    // 最初から細い箱庭が開いても家全体を詰め込まない。その後のリサイズでは倍率を保つ。
    resize(width: number, height: number) {
      if (!targetScale) scale = targetScale = wholeScale(Math.max(width, 640), height);
    },

    /** 寄るときはカーソルの下の点、引くときは家全体。 */
    zoom(width: number, height: number, point: [number, number] | null) {
      focus = point;
      targetScale = point
        ? Math.max(targetScale, Math.min(width / 560, height / 420))
        : wholeScale(width, height);
    },

    frame(dt: number, canvas: { width: number; height: number }, pixelRatio: number) {
      const k = Math.min(1, dt * 3);
      scale += (targetScale - scale) * k;
      x += ((focus?.[0] ?? w / 2) - x) * k;
      y += ((focus?.[1] ?? h / 2) - y) * k;
      const pixels = scale * pixelRatio;
      return {
        scale: pixels,
        offX: offset(canvas.width, w * pixels, x * pixels),
        offY: offset(canvas.height, h * pixels, y * pixels),
      };
    },
  };
}

// 絵が収まる方向は中央のまま。はみ出す方向は、絵の端より先に余白を作らない。
function offset(view: number, size: number, center: number) {
  if (size <= view) return (view - size) / 2;
  return Math.max(view - size, Math.min(0, view / 2 - center));
}
