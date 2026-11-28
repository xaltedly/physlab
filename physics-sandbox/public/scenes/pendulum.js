import { pendulumState, sig } from "../physics.js";
import { COLORS } from "../sketch.js";
import { VEC, hud, isNarrow, isTiny, label, labelWidth, mathLabel, tipLabel, vecGrow, vecSize, vector } from "./hud.js";

export function drawPendulum(S, sol, t, { prev }) {
  const { W, H } = S;
  const narrow = isNarrow(S);
  const th0 = (sol.amplitude * Math.PI) / 180;
  const [th, w] = pendulumState(sol, t);
  const speed = Math.abs(w) * sol.length;

  // readouts
  const swings = Math.min(3, Math.floor(t / sol.period + 1e-9));
  const top = hud(
    S,
    [{ text: `t = ${sig(t)} s`, weight: 700 }, `angle ${sig((th * 180) / Math.PI)}°`, `speed ${sig(speed)} m/s`],
    [
      `${sol.planet === "custom gravity" ? "Custom gravity" : sol.planet} · g = ${sig(sol.g)} m/s²`,
      { text: `period ${sig(sol.period)} s`, hand: true, color: COLORS.red, size: narrow ? 22 : 28 },
      { text: `full swings: ${swings}`, color: COLORS.pencil, size: narrow ? 13 : 15 },
      ...(prev?.type === "pendulum" && Math.abs(prev.period - sol.period) > 1e-3
        ? [{ text: `before: ${sig(prev.period)} s${prev.planet !== sol.planet ? ` (${prev.planet})` : ""}`, hand: true, color: COLORS.pencil, size: narrow ? 18 : 21 }]
        : []),
    ],
  );

  // The pivot hangs below the caption band; the bottom 56 px belong to the buttons.
  const d = Math.max(26, Math.min(54, 24 + 10 * Math.log10(sol.mass + 1) * 3));
  const py = narrow ? Math.max(top.right, top.left) + 28 : 124;
  // Force arrows share one scale (px per newton) set by the largest tension of the swing, at the bottom:
  // T = mg(3 - 2 cos θ0). The weight arrow hangs below the bob, so the bottom keeps room for it.
  const tiny = isTiny(S);
  const Tmax = sol.mass * sol.g * (3 - 2 * Math.cos(th0));
  const fMaxPx = tiny ? 46 : narrow ? 62 : 96 * vecGrow(S);
  const mgRoom = (fMaxPx * sol.mass * sol.g) / Tmax;
  const padB = 60 + mgRoom + (tiny ? 4 : vecSize(S) + 8);
  // A different-length previous run is drawn to the same scale, so "twice as long" looks twice as long.
  const ghost = prev?.type === "pendulum" && Math.abs(prev.length - sol.length) > 1e-6 && prev.length / sol.length < 8 && sol.length / prev.length < 8 ? prev : null;
  const ga = ghost ? (ghost.amplitude * Math.PI) / 180 : 0;
  const ref = Math.max(sol.length, ghost?.length ?? 0);
  const halfW = W * (narrow ? 0.44 : 0.4) - 24;
  const widest = Math.max(Math.sin(th0) * sol.length, ghost ? Math.sin(ga) * ghost.length : 0) / ref;
  const maxPx = Math.min(H - py - padB - d / 2, halfW / Math.max(widest, 0.25));
  const Lpx = Math.max(40, (maxPx * sol.length) / ref);
  const px = W * 0.5;

  // ceiling + pivot
  S.line(px - 110, py, px + 110, py, { seed: 41, strokeWidth: 2.2 });
  for (let i = 0; i < 9; i++) S.ink([[px - 100 + i * 25, py], [px - 112 + i * 25, py - 12]], { color: COLORS.pencil, width: 1.3 });

  // swing arc (dotted) + vertical reference
  S.ctx.save();
  S.ctx.setLineDash([3, 7]); S.ctx.strokeStyle = COLORS.faint; S.ctx.lineWidth = 1.6;
  S.ctx.beginPath(); S.ctx.arc(px, py, Lpx, Math.PI / 2 - th0, Math.PI / 2 + th0); S.ctx.stroke();
  S.ctx.beginPath(); S.ctx.moveTo(px, py); S.ctx.lineTo(px, py + Lpx + 18); S.ctx.stroke();
  S.ctx.restore();

  // ghost: previous pendulum at its release position
  if (ghost) {
    const gL = (maxPx * ghost.length) / ref;
    const [gx, gy] = [px + Math.sin(ga) * gL, py + Math.cos(ga) * gL];
    S.ink([[px, py], [gx, gy]], { color: COLORS.pencil, width: 1.6, dash: [6, 6], alpha: 0.7 });
    S.ctx.save();
    S.ctx.globalAlpha = 0.7; S.ctx.setLineDash([4, 5]); S.ctx.strokeStyle = COLORS.pencil; S.ctx.lineWidth = 1.6;
    S.ctx.beginPath(); S.ctx.arc(gx, gy, d / 2, 0, Math.PI * 2); S.ctx.stroke();
    S.ctx.restore();
    label(S, `before: ${sig(ghost.length)} m`, gx + d / 2 + 8, gy + 6, { size: 20, color: COLORS.pencil });
  }

  // length scale bar beside the swing, the same length as the string; number written level
  {
    // well clear of the swing, so the force labels on the bob never run into it
    const bx = Math.max(narrow ? 14 : 22, px - Math.max(Lpx * Math.sin(th0), d) - d / 2 - (narrow ? 64 : 120));
    S.ink([[bx, py], [bx, py + Lpx]], { color: COLORS.pencil, width: 1.4 });
    for (const yy of [py, py + Lpx]) S.ink([[bx - 6, yy], [bx + 6, yy]], { color: COLORS.pencil, width: 1.4 });
    const txt = `L = ${sig(sol.length)} m`;
    const tw = labelWidth(S, txt, { size: 18, weight: 700, hand: false });
    const leftSide = bx - 10 - tw >= 8;
    label(S, txt, leftSide ? bx - 10 : bx + 10, leftSide ? py + Lpx / 2 + 6 : py + 26, { size: 18, color: COLORS.ink, align: leftSide ? "right" : "left", weight: 700, hand: false });
  }

  // release-angle label, between the vertical and the release line
  // (a short string has no room for it beside the tension label; the caption already says it)
  const ra = Math.min(76, Lpx * 0.45);
  if (Lpx >= 110) label(S, `${sig(sol.amplitude)}°`, px + Math.sin(th0 / 2) * ra + 6, py + Math.cos(th0 / 2) * ra + 6, { size: 21, color: COLORS.pencil, weight: 700 });

  // rod + bob
  const bx = px + Math.sin(th) * Lpx, by = py + Math.cos(th) * Lpx;
  S.ink([[px, py], [bx, by]], { color: COLORS.ink, width: 2 });
  S.circle(px, py, 8, { seed: 42, fill: COLORS.ink, fillStyle: "solid" });
  S.circle(bx, by, d, { seed: 43, fill: COLORS.red, fillStyle: "solid", stroke: COLORS.ink, strokeWidth: 1.6 });

  forceDiagram(S, sol, th, w, { bx, by, d, Lpx, kF: Math.min(fMaxPx / Tmax, ((Lpx - d / 2) * 0.8) / Tmax), tiny, narrow });
}

/**
 * Live free-body diagram on the bob: weight mg straight down (ink), string tension toward the pivot (blue,
 * T = mg cos θ + m v²/L, exact for the current state), the part of gravity along the swing, mg sin θ (dashed),
 * and the velocity tangent to the arc (leaf). Arrows start at the bob's edge so the bob stays readable.
 */
function forceDiagram(S, sol, th, w, { bx, by, d, Lpx, kF, tiny, narrow }) {
  const m = sol.mass, g = sol.g;
  const v = Math.abs(w) * sol.length;
  const T = m * (g * Math.cos(th) + w * w * sol.length);
  const mg = m * g;
  const gt = mg * Math.sin(th); // signed: positive pushes toward smaller θ
  const size = vecSize(S);
  const r = d / 2;
  const rx = Math.sin(th), ry = Math.cos(th); // unit pivot -> bob
  const tx = Math.cos(th), ty = -Math.sin(th); // unit tangent, direction of increasing θ
  const out = th >= 0 ? 1 : -1; // which side of the vertical the bob is on
  const fw = tiny ? 2.2 : 2.6;

  // weight, straight down
  const G = mg * kF;
  vector(S, bx, by + r, bx, by + r + G, { color: VEC.weight, width: fw });
  // tension, along the string toward the pivot
  const TL = Math.max(0, T) * kF;
  const [t0x, t0y] = [bx - rx * r, by - ry * r];
  const [t1x, t1y] = [t0x - rx * TL, t0y - ry * TL];
  vector(S, t0x, t0y, t1x, t1y, { color: VEC.normal, width: fw + 0.4 });
  // gravity along the swing (restoring), from the lower side of the bob; velocity from the upper side,
  // so the two never sit on top of each other when they point the same way
  const off = r * 0.42, edge = Math.sqrt(r * r - off * off);
  const GT = Math.abs(gt) * kF;
  const gd = -Math.sign(gt);
  let gtTip = null;
  if (GT > 8) {
    const sx = bx + rx * off + tx * gd * edge, sy = by + ry * off + ty * gd * edge;
    gtTip = [sx + tx * gd * GT, sy + ty * gd * GT, gd];
    vector(S, sx, sy, gtTip[0], gtTip[1], { color: VEC.weight, width: 2, dash: [6, 5], head: 9 });
  }
  let vTip = null;
  if (sol.maxSpeed > 1e-6 && v > sol.maxSpeed * 0.04) {
    const vd = Math.sign(w);
    const len = (tiny ? 14 : 18) + (tiny ? 40 : narrow ? 52 : 70 * vecGrow(S)) * (v / sol.maxSpeed);
    const sx = bx - rx * off + tx * vd * edge, sy = by - ry * off + ty * vd * edge;
    vTip = [sx + tx * vd * len, sy + ty * vd * len, vd];
    vector(S, sx, sy, vTip[0], vTip[1], { color: VEC.velocity, width: 2.6 });
  }

  // labels: weight under its tip; T beside its tip, on the side the bob isn't moving toward (clear of v)
  const L = (str, x, y, o) => mathLabel(S, str, x, y, { size, ...o });
  if (tiny) L("mg", bx + 6, by + r + G - 2, { color: VEC.weight });
  else L(`mg = ${sig(mg)} N`, bx, by + r + G + size * 0.95, { color: VEC.weight, align: "center" });
  const side = vTip ? -vTip[2] : out;
  const sx = tx * side; // horizontal sense of that side
  L(`T = ${sig(T)} N`, t1x + tx * side * 10, t1y + ty * side * 10 + size * 0.45, { color: VEC.normal, align: sx >= 0 ? "left" : "right" });
  if (tiny) return;
  // along-the-swing labels sit past each tip: gravity's below its arrow, velocity's above
  if (gtTip && GT > size * 1.2) {
    const [x, y, dir] = gtTip;
    const dx = tx * dir;
    L(`mg sin θ = ${sig(Math.abs(gt))} N`, x + dx * 6, y + size * 0.95, { color: VEC.weight, size: size - 2, align: dx > 0.3 ? "left" : dx < -0.3 ? "right" : "center", weight: 600 });
  }
  if (vTip && !narrow) {
    const [x, y, dir] = vTip;
    tipLabel(S, `v = ${sig(v)} m/s`, x - tx * dir * 10, y - ty * dir * 10, x, y, { color: VEC.velocity, size: size - 2 });
  }
}
