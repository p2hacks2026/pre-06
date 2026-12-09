export const BUBBLE_STYLE_KEY = "nemu.bubble-style";
export const BUBBLE_TRANSPARENCY_KEY = "nemu.bubble-transparency";

export function readBubbleAppearance() {
  const saved = localStorage.getItem(BUBBLE_TRANSPARENCY_KEY);
  const transparency = saved !== null && /^\d{1,3}$/.test(saved) ? Math.min(100, Number(saved)) : 58;
  return {
    style: localStorage.getItem(BUBBLE_STYLE_KEY) === "glass" ? "glass" : "white",
    transparency,
  };
}
