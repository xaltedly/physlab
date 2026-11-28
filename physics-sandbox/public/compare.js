// Side-by-side view for the Counterexample Engine: 2-3 controlled trials drawn in panels at one shared clock,
// a bar chart on one honest scale, a verdict stamp, and the experiment card for the notebook margin.
// Each panel reuses the lab's own scene drawing; projectile and pendulum panels are also given a shared
// meters-per-pixel so "farther" or "longer" really looks farther or longer.
import { MAX_PLAY_SECONDS, sig } from "./physics.js";
import { COLORS, canvasFont } from "./sketch.js";
import { drawProjectile } from "./scenes/projectile.js";
import { drawIncline } from "./scenes/incline.js";
import { drawCollision } from "./scenes/collision.js";
import { drawPendulum } from "./scenes/pendulum.js";

const BOTTOM_CLEAR = 56; // replay buttons + speed badge
const DRAW = { projectile: drawProjectile, incline: drawIncline, collision: drawCollision, pendulum: drawPendulum };
// The smallest virtual stage each scene is comfortable in; smaller panels are drawn at this size and scaled down.
const MIN_VIEW = {
  projectile: { w: 330, h: 300 },
  pendulum: { w: 300, h: 330 },
  incline: { w: 560, h: 420 }, // wide enough for the side-by-side readouts, which leaves the ramp more height
  collision: { w: 360, h: 320 },
};
const MAX_SHRINK = 3.4; // only tiny (phone) panels get near this; there the motion matters more than the scene's small print

export const VERDICTS = {
  refuted: { word: "Disproved", color: COLORS.red },
  supported: { word: "Confirmed", color: COLORS.leaf },
  partly: { word: "Partly true", color: COLORS.amber },
};

const reducedMotion = () => {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};

// ---------- timing ----------

const finite = (x) => typeof x === "number" && Number.isFinite(x);
const durationOf = (sol) => (finite(sol?.duration) ? sol.duration : finite(sol?.eventTime) ? sol.eventTime + 1 : 4);
/** When a trial's result is known: its event (landing, bottom of the ramp, impact, first full swing), else its end. */
const doneAt = (sol) => (finite(sol?.eventTime) ? Math.min(sol.eventTime, durationOf(sol)) : durationOf(sol));
const solsOf = (report) => (report?.results ?? []).filter((r) => r?.sol && DRAW[r.sol.type]);

/** Seconds of sim time to play every trial: the longest trial's duration. */
export function comparisonDuration(report) {
  const d = solsOf(report).map((r) => durationOf(r.sol));
  return d.length ? Math.max(...d) : 0;
}

/** Real-time multiplier so the longest trial still finishes within MAX_PLAY_SECONDS at 1x (like baseRate). */
export function comparisonRate(report) {
  const d = comparisonDuration(report);
  return d > MAX_PLAY_SECONDS ? d / MAX_PLAY_SECONDS : 1;
}

// ---------- text helpers ----------

function font(S, size, { hand = true, weight = 700 } = {}) {
  S.ctx.font = canvasFont(weight, size, hand);
}
function measure(S, str, size, opts) {
  S.ctx.save(); font(S, size, opts);
  const w = S.ctx.measureText(str).width;
  S.ctx.restore();
  return w;
}
/** Largest size in [min, max] that fits `maxW`; below that, the text is shortened with an ellipsis. */
function fit(S, str, maxW, max, min, opts) {
  for (let s = max; s >= min; s -= 1) if (measure(S, str, s, opts) <= maxW) return { text: str, size: s };
  let t = str;
  while (t.length > 1 && measure(S, `${t}…`, min, opts) > maxW) t = t.slice(0, -1);
  return { text: t.length < str.length ? `${t.trimEnd()}…` : t, size: min };
}
function write(S, str, x, y, { size = 20, color = COLORS.ink, align = "left", hand = true, weight = 700, halo = true, baseline = "alphabetic" } = {}) {
  const { ctx } = S;
  ctx.save();
  font(S, size, { hand, weight });
  ctx.textAlign = align; ctx.textBaseline = baseline;
  if (halo) {
    ctx.lineJoin = "round"; ctx.strokeStyle = COLORS.halo; ctx.lineWidth = Math.max(4, size * 0.3);
    ctx.strokeText(str, x, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
  ctx.restore();
}

const withUnit = (v, unit) => (!unit ? v : unit === "°" || unit === "%" ? `${v}${unit}` : `${v} ${unit}`);
const num = (v) => (typeof v === "number" ? sig(v) : String(v ?? ""));

function trialName(report, r) {
  const label = String(r.label ?? "").trim();
  if (label && label.toUpperCase().startsWith(`${r.id} `.toUpperCase())) return label;
  if (label && label.toUpperCase().startsWith(`${r.id}·`.toUpperCase())) return label;
  const v = label || withUnit(num(r.value), report.variableUnit);
  return `${r.id} · ${v}`;
}

function outcomeText(report, r, { withLabel = true } = {}) {
  let txt = String(r.outcomeText ?? "").trim();
  if (!txt) txt = finite(r.outcomeValue) ? withUnit(sig(r.outcomeValue), report.outcomeUnit) : "never";
  let lab = String(report.outcomeLabel ?? "").trim();
  if (/^[A-Z][a-z]/.test(lab)) lab = lab[0].toLowerCase() + lab.slice(1); // "Range" -> "range", but keep "B's speed"
  if (withLabel && lab && !txt.toLowerCase().includes(lab.toLowerCase())) txt = `${lab} ${txt}`;
  return txt;
}

/** Index set of the winners: the max outcome, or everyone when the outcomes are (practically) equal. */
function winners(report) {
  const res = report?.results ?? [];
  const vals = res.map((r) => (finite(r.outcomeValue) ? r.outcomeValue : -Infinity));
  if (!vals.some(Number.isFinite)) return new Set();
  const hi = Math.max(...vals), lo = Math.min(...vals.filter(Number.isFinite));
  const tol = 1e-9 + 1e-3 * Math.max(Math.abs(hi), Math.abs(lo));
  if (hi - lo <= tol && vals.every(Number.isFinite)) return new Set(res.map((r) => r.id));
  return new Set(res.filter((r, i) => Math.abs(vals[i] - hi) <= tol).map((r) => r.id));
}

// ---------- shared scales (mirror the scenes' own layout math) ----------

/** Virtual stage width per projectile trial so all trials share the tightest meters-per-pixel. */
function projectileWidths(sols, W, H) {
  const pads = (sol, w) => {
    const narrow = w < 560, cliff = sol.height > 0;
    const padL = cliff ? (narrow ? 86 : 118) : narrow ? 40 : 64;
    const padR = narrow ? 16 : 40;
    const padT = (narrow ? 6 + 4 * 13 * 1.35 : 12 + 3 * 16 * 1.35) + (narrow ? 30 : 24);
    const padB = narrow ? 76 : 92;
    return { padL, padR, padT, padB };
  };
  const ext = (sol) => ({ xmax: Math.max(sol.range, 5) * 1.08, ymax: Math.max(sol.maxHeight, sol.height, 3) * 1.12 });
  const natural = (sol, w, h) => {
    const p = pads(sol, w), e = ext(sol);
    return Math.min((w - p.padL - p.padR) / e.xmax, (h - p.padT - p.padB) / e.ymax);
  };
  const s = Math.min(...sols.map((sol) => natural(sol, W, H)));
  return sols.map((sol) => {
    const e = ext(sol);
    let p = pads(sol, W);
    let w = s * e.xmax + p.padL + p.padR;
    if (W >= 560 && w < 560) { p = pads(sol, 0); w = Math.min(559, s * e.xmax + p.padL + p.padR); }
    return { w: Math.min(W, Math.max(60, w)), groundY: H - pads(sol, Math.min(W, w)).padB };
  });
}

/** Virtual stage height per pendulum trial so string lengths are drawn to one scale. */
function pendulumHeights(sols, W, H) {
  const narrow = W < 560;
  const py = narrow ? 6 + 3 * 13 * 1.35 + 13 * 1.35 + 22 * 1.1 + 13 * 1.35 + 28 : 124;
  const padB = narrow ? 40 : 58;
  const geo = sols.map((sol) => {
    const d = Math.max(26, Math.min(54, 24 + 10 * Math.log10(sol.mass + 1) * 3));
    const halfW = W * (narrow ? 0.44 : 0.4) - 24;
    const widest = Math.sin((sol.amplitude * Math.PI) / 180);
    const maxPx = Math.min(H - py - padB - d / 2, halfW / Math.max(widest, 0.25));
    return { d, maxPx };
  });
  const s = Math.min(...sols.map((sol, i) => geo[i].maxPx / sol.length));
  return sols.map((sol, i) => {
    const target = s * sol.length;
    return Math.min(H, Math.max(target, 40) + py + padB + geo[i].d / 2 + 0.5);
  });
}

// ---------- layout ----------

function layout(S, n) {
  const { W, H } = S;
  const small = W < 560;
  const bannerH = small ? 46 : 54;
  const rowH = small ? 22 : 25;
  const chartH = n * rowH + 18;
  const headH = small ? 30 : 36;
  const top = bannerH;
  const bottom = H - BOTTOM_CLEAR - chartH;
  const avail = Math.max(60, bottom - top);
  // a row reads best; stack only when each panel in a row would be far taller than wide
  const row = n <= 3 && (W >= 900 || W / n / avail >= 0.62);
  const panels = [];
  for (let i = 0; i < n; i++) {
    if (row) {
      const pw = W / n;
      panels.push({ x: i * pw, y: top, w: pw, h: avail });
    } else {
      const ph = avail / n;
      panels.push({ x: 0, y: top + i * ph, w: W, h: ph });
    }
  }
  return { row, panels, bannerH, chartTop: bottom + 6, rowH, headH, small };
}

// ---------- drawing ----------

/**
 * Draw every trial side by side at shared sim time t (each trial clamps t to its own duration).
 * opts.highlightId outlines one panel (e.g. while its table row is hovered).
 */
export function drawComparison(S, report, t, opts = {}) {
  const rows = solsOf(report);
  if (!rows.length || !(S.W > 0 && S.H > 0)) return;
  const { ctx } = S;
  const L = layout(S, rows.length);
  const win = winners(report);
  const rate = comparisonRate(report);
  const total = comparisonDuration(report);
  const animate = !reducedMotion();
  // how far (0..1) an "it just happened" flourish has got: ~0.35 s of real time, always complete at the end
  const grow = (since) => {
    if (since < 0) return 0;
    if (!animate || t >= total - 1e-9) return 1;
    const span = Math.min(0.35 * rate, Math.max(1e-6, total - (t - since)));
    return Math.min(1, since / span);
  };

  // Each scene keeps its own layout; a panel smaller than the scene likes is drawn larger and scaled down.
  const type = rows[0].sol.type;
  const sameType = rows.every((r) => r.sol.type === type);
  const p0 = L.panels[0];
  const bodyW = p0.w, bodyH = p0.h - L.headH;
  const min = MIN_VIEW[type] ?? { w: 320, h: 300 };
  const k = Math.min(MAX_SHRINK, Math.max(1, min.w / bodyW, min.h / bodyH));
  const vw = bodyW * k, vh = bodyH * k;
  const projW = sameType && type === "projectile" ? projectileWidths(rows.map((r) => r.sol), vw, vh) : null;
  const pendH = sameType && type === "pendulum" ? pendulumHeights(rows.map((r) => r.sol), vw, vh) : null;

  rows.forEach((r, i) => {
    const p = L.panels[i];
    const sol = r.sol;
    const tt = Math.min(Math.max(t, 0), durationOf(sol));
    const W0 = S.W, H0 = S.H;
    ctx.save();
    ctx.beginPath(); ctx.rect(p.x, p.y + L.headH, p.w, p.h - L.headH); ctx.clip();
    ctx.translate(p.x, p.y + L.headH);
    ctx.scale(1 / k, 1 / k);
    try {
      S.W = projW ? projW[i].w : vw;
      S.H = pendH ? pendH[i] : vh;
      DRAW[sol.type](S, sol, tt, { prev: null });
      S.W = vw; S.H = vh;
      // a shorter throw gets a shorter plot on the same scale: carry the ground on to the panel's edge
      if (projW && projW[i].w < vw - 1) S.line(projW[i].w - 2, projW[i].groundY, vw, projW[i].groundY, { seed: 61 + i, strokeWidth: 2.2, roughness: 0.9 });
    } catch (err) {
      console.warn("comparison panel failed:", err);
    } finally {
      S.W = W0; S.H = H0;
      ctx.restore();
    }
  });

  // pencil separators between panels
  for (let i = 1; i < L.panels.length; i++) {
    const p = L.panels[i];
    if (L.row) S.line(p.x, p.y + 4, p.x, p.y + p.h - 4, { seed: 70 + i, stroke: COLORS.faint, strokeWidth: 1.3, roughness: 1.3, bowing: 1.5 });
    else S.line(8, p.y, S.W - 8, p.y, { seed: 70 + i, stroke: COLORS.faint, strokeWidth: 1.3, roughness: 1.3, bowing: 1.5 });
  }

  // panel headers: "A · 1 kg" and, once known, the result with a highlighter swipe on the winner
  rows.forEach((r, i) => {
    const p = L.panels[i];
    const known = t >= doneAt(r.sol) - 1e-9;
    const cy = p.y + L.headH * 0.5 + 2;
    const name = trialName(report, r);
    const maxW = p.w - 20;
    let nameSize = L.small ? 21 : 24;
    let badge = known ? outcomeText(report, r) : "";
    let badgeSize = L.small ? 20 : 23;
    const gap = 14;
    let nw = measure(S, name, nameSize), bw = badge ? measure(S, badge, badgeSize) : 0;
    if (badge && nw + gap + bw > maxW) { badge = outcomeText(report, r, { withLabel: false }); bw = measure(S, badge, badgeSize); }
    if (nw + (badge ? gap + bw : 0) > maxW) {
      const f = fit(S, name, Math.max(40, maxW - (badge ? gap + bw : 0)), nameSize, 18);
      nameSize = f.size; nw = measure(S, f.text, nameSize);
    }
    const shown = fit(S, name, Math.max(40, maxW - (badge ? gap + bw : 0)), nameSize, 18).text;
    const lineW = nw + (badge ? gap + bw : 0);
    const x0 = p.x + p.w / 2 - lineW / 2;
    if (opts.highlightId && opts.highlightId === r.id) {
      S.rect(p.x + 5, p.y + 3, p.w - 10, p.h - 6, { seed: 80 + i, stroke: COLORS.blue, strokeWidth: 2, roughness: 1.2 });
    }
    write(S, shown, x0, cy, { size: nameSize, color: COLORS.ink, baseline: "middle" });
    if (badge) {
      const bx = x0 + nw + gap;
      const g = grow(t - doneAt(r.sol));
      if (win.has(r.id)) S.highlight(bx - 3, cy - badgeSize * 0.48, (bw + 6) * g, badgeSize * 0.98);
      write(S, badge, bx, cy, { size: badgeSize, color: win.has(r.id) ? COLORS.ink : COLORS.pencil, baseline: "middle", halo: !win.has(r.id) });
    }
  });

  drawBars(S, report, rows, L, t, win, grow);
  drawBanner(S, report, rows, L, t, grow);
}

function drawBars(S, report, rows, L, t, win, grow) {
  const { W } = S;
  const pad = L.small ? 12 : 24;
  const labSize = L.small ? 18 : 20, valSize = L.small ? 14 : 15;
  const names = rows.map((r) => trialName(report, r));
  const labW = Math.min(W * 0.32, Math.max(...names.map((n) => measure(S, n, labSize))) + 12);
  const vals = rows.map((r) => (finite(r.outcomeValue) ? r.outcomeValue : null));
  const texts = rows.map((r) => outcomeText(report, r, { withLabel: false }));
  const valW = Math.max(70, ...texts.map((s) => measure(S, s, valSize, { hand: false }))) + 12;
  const chartW = Math.min(W - 2 * pad, 720);
  const x0 = (W - chartW) / 2;
  const lo = Math.min(0, ...vals.filter((v) => v !== null)), hi = Math.max(0, ...vals.filter((v) => v !== null));
  // negative values write their number left of the bar, so they get their own gutter after the trial names
  const negW = lo < 0 ? Math.max(...texts.filter((_, i) => vals[i] < 0).map((s) => measure(S, s, valSize, { hand: false }))) + 16 : 0;
  const nameX = x0 + labW - 10;
  const barX = x0 + labW + negW, barMax = Math.max(40, chartW - labW - valW - negW);
  const span = hi - lo || 1;
  const zeroX = barX + ((0 - lo) / span) * barMax;
  const top = L.chartTop + 4;

  // a ruled line across the page, then the axis title in the margin of the chart
  S.ink([[pad, L.chartTop - 2], [W - pad, L.chartTop - 2]], { color: COLORS.grid, width: 1.4 });
  const title = String(report.outcomeLabel ?? "result").trim();
  const unit = report.outcomeUnit ? ` (${report.outcomeUnit})` : "";
  write(S, `${title}${unit}, same scale`, barX, top + 10, { size: 14, color: COLORS.pencil, hand: false, weight: 400, halo: false });

  rows.forEach((r, i) => {
    const y = top + 18 + i * L.rowH;
    const known = t >= doneAt(r.sol) - 1e-9;
    const isWin = win.has(r.id);
    write(S, fit(S, names[i], labW - 10, labSize, 16).text, nameX, y + L.rowH / 2, { size: labSize, color: known ? COLORS.ink : COLORS.pencil, align: "right", baseline: "middle", halo: false });
    // the empty track first, so the eye sees how much room each bar can use
    const bh = L.small ? 11 : 13, by = y + (L.rowH - bh) / 2;
    S.ctx.fillStyle = COLORS.sky;
    S.ctx.fillRect(barX, by, barMax, bh);
    if (!known) return;
    const v = vals[i];
    if (v === null) {
      write(S, texts[i], barX + 6, y + L.rowH / 2 + 1, { size: valSize, color: COLORS.pencil, hand: false, weight: 700, baseline: "middle", halo: false });
      return;
    }
    const g = grow(t - doneAt(r.sol));
    const end = zeroX + ((v / span) * barMax) * g;
    const [a, b] = [Math.min(zeroX, end), Math.max(zeroX, end)];
    if (b - a > 0.5) {
      S.rect(a, by, b - a, bh, {
        seed: 90 + i, fill: isWin ? COLORS.red : COLORS.pencil, fillStyle: "hachure", hachureGap: 4, fillWeight: 1.3,
        stroke: COLORS.ink, strokeWidth: 1.3, roughness: 0.8, bowing: 0.4,
      });
    }
    const tx = (v >= 0 ? b : a) + (v >= 0 ? 8 : -8);
    const tw = measure(S, texts[i], valSize, { hand: false });
    if (isWin) S.highlight(v >= 0 ? tx - 3 : tx - tw - 3, by - 2, tw + 6, bh + 4);
    write(S, texts[i], tx, y + L.rowH / 2 + 1, { size: valSize, color: COLORS.ink, hand: false, weight: 700, align: v >= 0 ? "left" : "right", baseline: "middle", halo: false });
  });
  if (lo < 0) S.ink([[zeroX, top + 16], [zeroX, top + 18 + rows.length * L.rowH]], { color: COLORS.pencil, width: 1.2 });
}

function drawBanner(S, report, rows, L, t, grow) {
  const { W, ctx } = S;
  const cy = L.bannerH / 2 + 2;
  const allDone = Math.max(...rows.map((r) => doneAt(r.sol)));
  const v = VERDICTS[report.verdict];
  if (t < allDone - 1e-9 || !v) {
    // while it runs: what is being tested
    const claim = String(report.claim?.text ?? "").trim();
    const what = claim ? `Testing: “${claim}”` : `Changing ${report.variableLabel ?? "one thing"}, keeping the rest the same`;
    const f = fit(S, what, W - 40, L.small ? 20 : 25, 17);
    write(S, f.text, W / 2, cy, { size: f.size, color: COLORS.pencil, align: "center", baseline: "middle" });
    return;
  }
  // the verdict, stamped, with the headline beside it
  const g = grow(t - allDone);
  const stampSize = L.small ? 24 : 30;
  const sw = measure(S, v.word, stampSize) + 22, sh = stampSize + 6;
  const head = String(report.headline ?? "").trim();
  const gap = 16;
  const hf = head ? fit(S, head, Math.max(80, W - 40 - sw - gap), L.small ? 20 : 26, 17) : null;
  const hw = hf ? measure(S, hf.text, hf.size) : 0;
  const total = sw + (hf ? gap + hw : 0);
  const sx = W / 2 - total / 2;
  ctx.save();
  ctx.globalAlpha = Math.min(1, 0.2 + g);
  ctx.translate(sx + sw / 2, cy);
  ctx.rotate(-0.045);
  const sc = 1 + 0.3 * (1 - g);
  ctx.scale(sc, sc);
  ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
  ctx.fillRect(-sw / 2, -sh / 2, sw, sh);
  S.rect(-sw / 2, -sh / 2, sw, sh, { seed: 99, stroke: v.color, strokeWidth: 2.2, roughness: 1.4, bowing: 0.6 });
  write(S, v.word, 0, 2, { size: stampSize, color: v.color, align: "center", baseline: "middle", halo: false });
  ctx.restore();
  if (hf) write(S, hf.text, sx + sw + gap, cy + 1, { size: hf.size, color: COLORS.ink, baseline: "middle" });
}

// ---------- notebook cards (DOM; text only through textContent) ----------

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
}
function row(key, valueNode, extra = "") {
  const p = el("div", `xp-row ${extra}`.trim());
  p.append(el("span", "xp-k", key));
  if (typeof valueNode === "string") p.append(el("span", "xp-v", valueNode));
  else p.append(valueNode);
  return p;
}

/** Fill `container` with the experiment card. The section around it supplies the "Experiment" title. */
export function renderExperimentCard(container, report) {
  if (!container) return;
  if (!report) { clearExperimentCard(container); return; }
  const v = VERDICTS[report.verdict];
  const win = winners(report);
  const card = el("div", "xp");

  const top = el("div", "xp-top");
  if (v) top.append(el("span", `xp-verdict ${report.verdict}`, v.word));
  if (report.headline) top.append(el("p", "xp-headline", report.headline));
  card.append(top);

  if (report.claim?.text) card.append(row("Your idea:", el("p", "xp-claim", `“${report.claim.text}”`)));

  const trials = report.trials?.length ? report.trials : report.results ?? [];
  const vals = trials.map((tr) => (typeof tr.value === "number" ? withUnit(sig(tr.value), report.variableUnit) : String(tr.label ?? tr.value ?? "")));
  const changed = el("span", "xp-v");
  changed.append(el("b", "", report.variableLabel ?? "variable"), `: ${vals.join(", ")}`);
  card.append(row("Changed:", changed));

  const held = (report.held ?? []).map((h) => `${h.label ?? h.param} ${withUnit(num(h.value), h.unit)}`.trim());
  if (held.length) card.append(row("Kept the same:", held.join(", ")));

  const results = report.results ?? [];
  if (results.length) {
    const table = el("table", "xp-table");
    const unitOf = (u) => (u ? ` (${u})` : "");
    const head = el("tr");
    head.append(el("th", "", "Trial"), el("th", "", `${report.variableLabel ?? "value"}${unitOf(report.variableUnit)}`), el("th", "", `${report.outcomeLabel ?? "result"}${unitOf(report.outcomeUnit)}`));
    const thead = el("thead"); thead.append(head);
    const tbody = el("tbody");
    for (const r of results) {
      const tr = el("tr", win.has(r.id) ? "win" : "");
      tr.dataset.trial = r.id;
      tr.append(
        el("td", "", r.id),
        el("td", "", typeof r.value === "number" ? sig(r.value) : String(r.value ?? r.label ?? "")),
        el("td", "out"),
      );
      tr.lastChild.append(el("span", "", finite(r.outcomeValue) ? sig(r.outcomeValue) : String(r.outcomeText || "—")));
      tbody.append(tr);
    }
    table.append(thead, tbody);
    const wrap = el("div", "xp-row");
    wrap.append(table);
    card.append(wrap);
  }

  if (report.why) card.append(row("Why:", report.why, "xp-why"));
  if (report.sensitivity?.text) card.append(el("p", "xp-sens", report.sensitivity.text));
  container.replaceChildren(card);
}

export function clearExperimentCard(container) {
  container?.replaceChildren();
}

/** Fill `container` with a Reverse Physics result ("make it land at 50 m"). */
export function renderGoalCard(container, solution) {
  if (!container) return;
  if (!solution) { container.replaceChildren(); return; }
  const card = el("div", "xp");
  const top = el("div", "xp-top");
  top.append(el("span", `xp-verdict ${solution.ok ? "supported" : "partly"}`, solution.ok ? "Goal reached" : "Closest possible"));
  card.append(top);

  const goalWords = solution.goal?.utterance || solution.goal?.text;
  if (goalWords) card.append(row("Your goal:", el("p", "xp-claim", `“${goalWords}”`)));

  const changes = solution.changed ?? [];
  if (changes.length) {
    const list = el("ul", "xp-list");
    for (const c of changes) {
      const li = el("li", "xp-v");
      li.append(el("b", "", c.label ?? c.param), " ", el("span", "xp-from", withUnit(num(c.from), c.unit)), el("span", "xp-arrow", "→"), el("b", "", withUnit(num(c.to), c.unit)));
      list.append(li);
    }
    card.append(row("Changed:", list));
  }

  const achieved = solution.achievedText || (finite(solution.achieved) ? sig(solution.achieved) : "");
  if (achieved) {
    const res = el("span", "xp-v");
    res.append(el("b", "", achieved));
    card.append(row("Result:", res));
  }

  const sens = (solution.sensitivity ?? []).map((s) => s?.text).filter(Boolean).slice(0, 2);
  if (sens.length) {
    const list = el("ul", "xp-list");
    for (const s of sens) list.append(el("li", "xp-sens", s));
    card.append(row("How sensitive:", list));
  }

  if (!solution.ok && solution.reason) card.append(el("p", "xp-reason", solution.reason));
  if (solution.method) card.append(el("p", "xp-method", `found by ${String(solution.method).replace(/^found by\s+/i, "")}`));
  container.replaceChildren(card);
}
