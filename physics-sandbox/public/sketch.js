// Hand-drawn drawing kit: Rough.js shapes with fixed seeds (so moving shapes keep their wobble instead of
// shimmering every frame), labels in the theme's fonts, crisp ink lines where accuracy matters.
import rough from "/vendor/rough.js";

// Canvas colours come from the active theme's CSS tokens (style.css). The object is mutated in place on a theme
// change, so every module that imported it sees the new values on its next draw. Defaults are the Chalkboard theme.
export const COLORS = {
  paper: "#1F2A26",
  sheet: "#26332E",
  sky: "#2E3B36",
  grid: "#33443D",
  rule: "#2D3B35",
  ink: "#F2F0E6",
  pencil: "#BFC6BC",
  faint: "#7E8A82",
  red: "#FF8A80",
  blue: "#8EC5FF",
  marker: "#FFF176",
  leaf: "#A5E6A0",
  amber: "#FFC46B",
  heat: "#F5A54A",
  halo: "rgba(38, 51, 46, 0.92)", // label halo: the sheet colour, slightly see-through
  track: "#3A4842",               // empty part of a bar meter
};

const TOKENS = ["paper", "sheet", "sky", "grid", "rule", "ink", "pencil", "faint", "red", "blue", "marker", "leaf", "amber", "heat"];
const isHex = (v) => /^#[0-9a-f]{3,8}$/i.test(v);
function rgb(hex) {
  const h = hex.replace("#", "");
  const f = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16));
}
function mix(a, b, t) {
  const [x, y] = [rgb(a), rgb(b)];
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

const listeners = new Set();
/** Run fn after the theme's colours change (e.g. to rebuild cached drawings). */
export function onColorsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Re-read the palette from the CSS custom properties on <html>. */
export function refreshColors() {
  if (typeof document === "undefined") return;
  const css = getComputedStyle(document.documentElement);
  for (const k of TOKENS) {
    const v = css.getPropertyValue("--" + k).trim();
    if (isHex(v)) COLORS[k] = v;
    else if (k === "sky") COLORS.sky = mix(COLORS.sheet, COLORS.ink, 0.06); // most themes derive --sky with color-mix()
  }
  const [r, g, b] = rgb(COLORS.sheet);
  COLORS.halo = `rgba(${r}, ${g}, ${b}, 0.92)`;
  COLORS.track = mix(COLORS.sheet, COLORS.ink, 0.12);
  refreshFonts(css);
  listeners.forEach((fn) => fn(COLORS));
}

/** Canvas fonts follow the theme: --head for labels, --hand for "hand" labels (Caveat in the notebook themes,
 * Hanken Grotesk in Waves, where hand labels draw a little smaller because Hanken is wider than the handwriting). */
let uiFont = '"Atkinson Hyperlegible", "Segoe UI", system-ui, sans-serif';
let handFont = '"Caveat", "Segoe Print", "Comic Sans MS", cursive';
let handScale = 1;
function refreshFonts(css) {
  const head = css.getPropertyValue("--head").trim();
  const hand = css.getPropertyValue("--hand").trim();
  if (head) uiFont = head;
  if (hand) handFont = hand;
  handScale = /caveat/i.test(handFont) ? 1 : 0.82;
}
export function canvasFont(weight, size, hand = false) {
  if (!hand) return `${weight} ${size}px ${uiFont}`;
  const px = handScale === 1 ? size : Math.max(14, Math.round(size * handScale * 2) / 2);
  return `${handScale === 1 ? weight : Math.min(700, weight)} ${px}px ${handFont}`;
}

refreshColors();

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
