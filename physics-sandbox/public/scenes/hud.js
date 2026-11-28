// Shared layout helpers for the lab scenes: corner readouts that leave the top-center free for the caption,
// and labels with a paper-colored halo so they stay legible over hatching, grid lines and arrows.
import { COLORS } from "../sketch.js";

const EDGE = 8; // keep labels this far inside the stage

/**
 * The canvas font for a label, taken from sketch.js (S.hand / S.text set it), so a restyle of the
 * sketch fonts reaches every label without touching the scenes.
 */
function fontOf(S, hand, size, weight) {
  const { ctx } = S;
  ctx.save();
  if (hand) S.handWidth("", size, weight);
  else S.text("", 0, 0, { size, weight });
  const font = ctx.font;
  ctx.restore();
  return font;
}

/** Stages narrower than this stack the two readout blocks instead of putting them side by side. */
export const isNarrow = (S) => S.W < 560;

/**
 * A label (hand-sized by default, see HAND_SCALE in sketch.js) with a soft halo, nudged to stay inside the stage.
 * Returns its box { x0, x1, y0, y1 } so callers can avoid it.
 */
export function label(S, str, x, y, { size = 18, color = COLORS.ink, align = "left", weight = 600, hand = true, halo = true, baseline = "alphabetic", clamp = true } = {}) {
  const { ctx, W, H } = S;
  ctx.save();
  ctx.font = fontOf(S, hand, size, weight);
  ctx.textAlign = "left";
  ctx.textBaseline = baseline;
  const w = ctx.measureText(str).width;
  let x0 = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
  if (clamp) x0 = Math.max(EDGE, Math.min(W - EDGE - w, x0));
  const asc = baseline === "middle" ? size * 0.5 : baseline === "top" ? 0 : size * 0.8;
  const yy = clamp ? Math.max(EDGE + asc, Math.min(H - EDGE, y)) : y;
  if (halo) {
    ctx.lineJoin = "round";
    ctx.strokeStyle = COLORS.halo;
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
  S.ctx.font = fontOf(S, hand, size, weight);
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
  S.ctx.fillStyle = COLORS.track;
  S.ctx.fillRect(x, y, w, h);
  S.ctx.fillStyle = color;
  S.ctx.fillRect(x, y, w * Math.min(1, Math.max(0, frac)), h);
}

// ---------- Live vector diagrams (shared by the four labs) ----------
// Forces are solid arrows, velocities are dashed (components) or solid leaf-green (the resultant), so a glance
// tells "push" from "motion". Colors: weight = ink, normal/tension = blue, friction/impulse = red, velocity = leaf.
// Getters, so the vector colours follow a theme switch.
export const VEC = {
  get weight() { return COLORS.ink; },
  get normal() { return COLORS.blue; },
  get friction() { return COLORS.red; },
  get velocity() { return COLORS.leaf; },
};

/** Stages so small (e.g. a compare panel) that secondary labels are skipped. */
export const isTiny = (S) => S.W < 400 || S.H < 320;

/** Font size for diagram labels: never below 14 px. */
export const vecSize = (S) => (isTiny(S) ? 15 : isNarrow(S) ? 17 : Math.round(20 * vecGrow(S)));

/** Diagrams grow a little on big stages (1.0 at 768p, up to 1.25 at 1080p and above). */
export const vecGrow = (S) => (isNarrow(S) ? 1 : Math.min(1.25, Math.max(1, S.H / 680)));

/** Arrow with an optional dashed shaft (the head stays solid), alpha, and a white halo for busy backgrounds. */
export function vector(S, x1, y1, x2, y2, { color = COLORS.ink, width = 2.4, dash = null, alpha = 1, head = 11, halo = false } = {}) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 3) return false;
  const a = Math.atan2(y2 - y1, x2 - x1);
  const h = Math.min(head, len * 0.55);
  const headPts = [[x2 - h * Math.cos(a - 0.5), y2 - h * Math.sin(a - 0.5)], [x2, y2], [x2 - h * Math.cos(a + 0.5), y2 - h * Math.sin(a + 0.5)]];
  if (halo) {
    S.ink([[x1, y1], [x2, y2]], { color: COLORS.paper, width: width + 5, alpha: alpha * 0.9 });
    S.ink(headPts, { color: COLORS.paper, width: width + 5, alpha: alpha * 0.9 });
  }
  S.ink([[x1, y1], [x2, y2]], { color, width, dash, alpha });
  S.ink([[x2 - h * Math.cos(a - 0.5), y2 - h * Math.sin(a - 0.5)], [x2, y2], [x2 - h * Math.cos(a + 0.5), y2 - h * Math.sin(a + 0.5)]], { color, width, alpha });
  return true;
}

/**
 * Hand-sized label where "_x" makes a one-character subscript ("v_x = 14.1 m/s"), with the same halo and
 * stage clamping as label(). Returns its box.
 */
export function mathLabel(S, str, x, y, { size = 18, color = COLORS.ink, align = "left", weight = 700, alpha = 1, clamp = true } = {}) {
  const { ctx, W, H } = S;
  const parts = [];
  str.split(/(_.)/).forEach((p) => p && parts.push(p.startsWith("_") && p.length === 2 ? { t: p[1], sub: true } : { t: p, sub: false }));
  const subSize = Math.max(14, Math.round(size * 0.72));
  const fonts = [fontOf(S, true, size, weight), fontOf(S, true, subSize, weight)];
  const font = (sub) => fonts[sub ? 1 : 0];
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const widths = parts.map((p) => { ctx.font = font(p.sub); return ctx.measureText(p.t).width + (p.sub ? 1 : 0); });
  const w = widths.reduce((s, v) => s + v, 0);
  let x0 = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
  if (clamp) x0 = Math.max(EDGE, Math.min(W - EDGE - w, x0));
  const yy = clamp ? Math.max(EDGE + size * 0.8, Math.min(H - EDGE, y)) : y;
  for (const pass of ["halo", "fill"]) {
    let cx = x0;
    parts.forEach((p, i) => {
      ctx.font = font(p.sub);
      const py = p.sub ? yy + size * 0.22 : yy;
      if (pass === "halo") {
        ctx.lineJoin = "round";
        ctx.strokeStyle = COLORS.paper;
        ctx.lineWidth = Math.max(4, size * 0.28);
        ctx.strokeText(p.t, cx, py);
      } else {
        ctx.fillStyle = color;
        ctx.fillText(p.t, cx, py);
      }
      cx += widths[i];
    });
  }
  ctx.restore();
  return { x0, x1: x0 + w, y0: yy - size * 0.8, y1: yy + size * 0.3 };
}

/** Width of a mathLabel. */
export function mathLabelWidth(S, str, { size = 18, weight = 700 } = {}) {
  const subSize = Math.max(14, Math.round(size * 0.72));
  let w = 0;
  const fonts = [fontOf(S, true, size, weight), fontOf(S, true, subSize, weight)];
  S.ctx.save();
  str.split(/(_.)/).forEach((p) => {
    if (!p) return;
    const sub = p.startsWith("_") && p.length === 2;
    S.ctx.font = fonts[sub ? 1 : 0];
    w += S.ctx.measureText(sub ? p[1] : p).width + (sub ? 1 : 0);
  });
  S.ctx.restore();
  return w;
}

/** A mathLabel just past the tip of the arrow (x1,y1)->(x2,y2), on the side the arrow points to. */
export function tipLabel(S, str, x1, y1, x2, y2, { size = 18, color = COLORS.ink, gap = 7, alpha = 1 } = {}) {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const align = ux > 0.35 ? "left" : ux < -0.35 ? "right" : "center";
  const tx = x2 + ux * gap;
  // text sits above an upward tip, below a downward one, centered on a sideways one
  const ty = uy < -0.35 ? y2 + uy * gap - 2 : uy > 0.35 ? y2 + uy * gap + size * 0.78 : y2 + size * 0.32;
  return mathLabel(S, str, tx, ty, { size, color, align, alpha });
}
