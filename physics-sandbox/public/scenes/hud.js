// Shared layout helpers for the lab scenes: corner readouts that leave the top-center free for the caption,
// and labels with a paper-colored halo so they stay legible over hatching, grid lines and arrows.
import { COLORS } from "../sketch.js";

const HAND = '"Caveat", "Segoe Print", "Comic Sans MS", cursive';
const UI = '"Atkinson Hyperlegible", "Segoe UI", system-ui, sans-serif';
const EDGE = 8; // keep labels this far inside the stage

/** Stages narrower than this stack the two readout blocks instead of putting them side by side. */
export const isNarrow = (S) => S.W < 560;

/**
 * A label (handwritten by default) with a soft halo, nudged to stay inside the stage.
 * Returns its box { x0, x1, y0, y1 } so callers can avoid it.
 */
export function label(S, str, x, y, { size = 18, color = COLORS.ink, align = "left", weight = 600, hand = true, halo = true, baseline = "alphabetic", clamp = true } = {}) {
  const { ctx, W, H } = S;
  ctx.save();
  ctx.font = `${weight} ${size}px ${hand ? HAND : UI}`;
  ctx.textAlign = "left";
  ctx.textBaseline = baseline;
  const w = ctx.measureText(str).width;
  let x0 = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
  if (clamp) x0 = Math.max(EDGE, Math.min(W - EDGE - w, x0));
  const asc = baseline === "middle" ? size * 0.5 : baseline === "top" ? 0 : size * 0.8;
  const yy = clamp ? Math.max(EDGE + asc, Math.min(H - EDGE, y)) : y;
  if (halo) {
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
    ctx.lineWidth = Math.max(4, size * 0.28);
    ctx.strokeText(str, x0, yy);
  }
  ctx.fillStyle = color;
  ctx.fillText(str, x0, yy);
  ctx.restore();
  return { x0, x1: x0 + w, y0: yy - asc, y1: yy + size * 0.25 };
}

/** Width of a label in the given style. */
export function labelWidth(S, str, { size = 18, weight = 600, hand = true } = {}) {
  S.ctx.save();
  S.ctx.font = `${weight} ${size}px ${hand ? HAND : UI}`;
  const w = S.ctx.measureText(str).width;
  S.ctx.restore();
  return w;
}

/**
 * Readouts in the top corners. Each line is a string or { text, size, color, weight, hand }.
 * The caption sits between the two blocks, so keep each line short (one quantity per line).
 * Returns the y just below each block, and where the right block starts, so scenes can stack bars under them.
 */
export function hud(S, left = [], right = []) {
  const narrow = isNarrow(S);
  const base = narrow ? 13 : 16;
  const pad = narrow ? 12 : 20;
  const norm = (l) => (typeof l === "string" ? { text: l } : l);
  const draw = (lines, x, y, align) => {
    for (const l of lines.map(norm)) {
      const size = l.size ?? (l.hand ? base + 7 : base);
      y += size * (l.hand ? 1.1 : 1.35);
      label(S, l.text, x, y - size * 0.3, { size, color: l.color ?? COLORS.ink, weight: l.weight ?? (l.hand ? 700 : 400), hand: !!l.hand, align, halo: true });
    }
    return y;
  };
  const top = narrow ? 6 : 12;
  const leftBottom = draw(left, pad, top, "left");
  if (narrow) {
    const b = draw(right, pad, leftBottom, "left");
    return { left: b, right: b, rightX: pad, rightAlign: "left", pad, narrow };
  }
  return { left: leftBottom, right: draw(right, S.W - pad, top, "right"), rightX: S.W - pad, rightAlign: "right", pad, narrow };
}

/** Horizontal bar meter used for energy and momentum. */
export function bar(S, x, y, w, h, frac, color) {
  S.ctx.fillStyle = "#E8EEF6";
  S.ctx.fillRect(x, y, w, h);
  S.ctx.fillStyle = color;
  S.ctx.fillRect(x, y, w * Math.min(1, Math.max(0, frac)), h);
}
