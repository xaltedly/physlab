// Hand-drawn drawing kit: Rough.js shapes with fixed seeds (so moving shapes keep their wobble instead of
// shimmering every frame), labels in Hanken Grotesk, crisp ink lines where accuracy matters.
import rough from "/vendor/rough.js";

// Notebook palette, mirrored from style.css :root.
export const COLORS = {
  paper: "#F2F7FC",
  sheet: "#FFFFFF",
  sky: "#E4EFFA",
  grid: "#D6E4F2",
  rule: "#D9E5F1",
  ink: "#12233A",
  pencil: "#4A5D75",
  faint: "#A7B9CE",
  red: "#C2255C", // raspberry: object A, "Disproved"
  blue: "#1D63CF", // object B
  marker: "#C5EE3A", // chartreuse highlighter: fills only
  leaf: "#4B7000", // olive text for chartreuse-family meaning
  amber: "#94580A",
  heat: "#C26A0E",
  halo: "rgba(255, 255, 255, 0.92)",
};

/** Every canvas label is Hanken Grotesk. */
export const FONT = '"Hanken Grotesk", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
export const HAND_FONT = FONT;
/** Scenes size "hand" labels in the old handwriting's px; Hanken is wider, so those draw a little smaller. */
export const HAND_SCALE = 0.82;
export function canvasFont(weight, size, hand = false) {
  const px = hand ? Math.max(14, Math.round(size * HAND_SCALE * 2) / 2) : size;
  return `${Math.min(700, hand ? weight : Math.max(500, weight))} ${px}px ${FONT}`;
}

export function createSketch(canvas) {
  const ctx = canvas.getContext("2d");
  const rc = rough.canvas(canvas);
  const S = { ctx, rc, W: 0, H: 0, colors: COLORS };

  S.resize = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    S.W = rect.width; S.H = rect.height;
    canvas.width = Math.max(1, Math.round(S.W * dpr));
    canvas.height = Math.max(1, Math.round(S.H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  S.clear = () => ctx.clearRect(0, 0, S.W, S.H);

  const base = (o) => ({ roughness: 1.1, bowing: 0.8, stroke: COLORS.ink, strokeWidth: 1.6, ...o });
  S.rect = (x, y, w, h, o = {}) => rc.rectangle(x, y, w, h, base(o));
  S.circle = (x, y, d, o = {}) => rc.circle(x, y, d, base(o));
  S.line = (x1, y1, x2, y2, o = {}) => rc.line(x1, y1, x2, y2, base(o));
  S.poly = (pts, o = {}) => rc.polygon(pts, base(o));
  S.path = (pts, o = {}) => rc.linearPath(pts, base(o));

  /** Label sized like the old handwriting (see HAND_SCALE). */
  S.hand = (str, x, y, { size = 20, color = COLORS.ink, align = "left", weight = 600, baseline = "alphabetic" } = {}) => {
    ctx.fillStyle = color;
    ctx.font = canvasFont(weight, size, true);
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    ctx.fillText(str, x, y);
  };

  /** Plain UI label (numbers, axes). */
  S.text = (str, x, y, { size = 15, color = COLORS.pencil, align = "left", weight = 400, baseline = "alphabetic" } = {}) => {
    ctx.fillStyle = color;
    ctx.font = canvasFont(weight, size);
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    ctx.fillText(str, x, y);
  };

  /** Crisp ink stroke through points. */
  S.ink = (pts, { color = COLORS.ink, width = 2.5, dash = null, alpha = 1 } = {}) => {
    if (pts.length < 2) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.restore();
  };

  /** Arrow with a pen-style open head. */
  S.arrow = (x1, y1, x2, y2, { color = COLORS.ink, width = 2.5, head = 11 } = {}) => {
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 2) return;
    const a = Math.atan2(y2 - y1, x2 - x1);
    const h = Math.min(head, len * 0.6);
    S.ink([[x1, y1], [x2, y2]], { color, width });
    S.ink([[x2 - h * Math.cos(a - 0.5), y2 - h * Math.sin(a - 0.5)], [x2, y2], [x2 - h * Math.cos(a + 0.5), y2 - h * Math.sin(a + 0.5)]], { color, width });
  };

  /** Dimension line with end ticks and a centered handwritten label (like a textbook diagram). */
  S.dimension = (x1, y1, x2, y2, label, { color = COLORS.pencil, offset = 0, size = 20 } = {}) => {
    const a = Math.atan2(y2 - y1, x2 - x1);
    const nx = -Math.sin(a) * offset, ny = Math.cos(a) * offset;
    const [ax, ay, bx, by] = [x1 + nx, y1 + ny, x2 + nx, y2 + ny];
    S.ink([[ax, ay], [bx, by]], { color, width: 1.4 });
    for (const [px, py] of [[ax, ay], [bx, by]]) {
      S.ink([[px - Math.sin(a) * 6, py + Math.cos(a) * 6], [px + Math.sin(a) * 6, py - Math.cos(a) * 6]], { color, width: 1.4 });
    }
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    ctx.save();
    ctx.translate(mx, my);
    let rot = a;
    if (rot > Math.PI / 2 || rot < -Math.PI / 2) rot += Math.PI;
    ctx.rotate(rot);
    S.hand(label, 0, offset >= 0 ? 20 : -8, { size, color, align: "center" });
    ctx.restore();
  };

  /** Yellow highlighter swipe behind a region. */
  S.highlight = (x, y, w, h) => {
    ctx.save();
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = COLORS.marker;
    ctx.beginPath();
    ctx.moveTo(x - 4, y + 3); ctx.lineTo(x + w + 2, y); ctx.lineTo(x + w + 5, y + h - 2); ctx.lineTo(x - 2, y + h + 1);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  };

  /** Width of a hand-sized label, for placing highlights. */
  S.handWidth = (str, size = 20, weight = 600) => {
    ctx.font = canvasFont(weight, size, true);
    return ctx.measureText(str).width;
  };

  return S;
}

/** 1, 2, 5 x 10^n tick spacing for roughly `target` ticks over `span`. */
export function niceStep(span, target = 8) {
  const raw = Math.max(span, 1e-9) / target;
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) if (m * pow >= raw) return m * pow;
  return 10 * pow;
}
