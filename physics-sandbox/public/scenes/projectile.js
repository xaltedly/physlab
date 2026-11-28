import { projectilePosition, sig } from "../physics.js";
import { COLORS, niceStep } from "../sketch.js";
import { VEC, hud, isNarrow, isTiny, label, labelWidth, mathLabel, vecGrow, vecSize, vector } from "./hud.js";

function pathPoints(sol, tEnd, n = 120) {
  const pts = [];
  const end = Math.min(tEnd, sol.flightTime);
  for (let i = 0; i <= n; i++) pts.push(projectilePosition(sol, (end * i) / n));
  return pts;
}

export function drawProjectile(S, sol, t, { prev }) {
  const ghost = prev?.type === "projectile" ? prev : null;
  const { W, H } = S;
  const narrow = isNarrow(S);
  const cliff = sol.height > 0;
  const tickSize = narrow ? 13 : 15;

  // readouts first: the plot starts below them
  const [cx, cy] = projectilePosition(sol, t);
  const top = hud(
    S,
    [{ text: `t = ${sig(Math.min(t, sol.flightTime))} s`, weight: 700 }, `x = ${sig(cx)} m`, `y = ${sig(cy)} m`],
    [`${sol.planet === "custom gravity" ? "Custom gravity" : sol.planet} · g = ${sig(sol.g)} m/s²`],
  );

  // The bottom 56 px belong to the speed badge and the replay buttons, so the ground and its labels sit above them.
  const padL = cliff ? (narrow ? 86 : 118) : narrow ? 40 : 64;
  const padR = narrow ? 16 : 40;
  const padT = Math.max(top.left, top.right) + (narrow ? 30 : 24);
  const padB = narrow ? 76 : 92;
  const xmax = Math.max(sol.range, ghost?.range ?? 0, 5) * 1.08;
  const ymax = Math.max(sol.maxHeight, sol.height, ghost?.maxHeight ?? 0, 3) * 1.12;
  const s = Math.max(1e-6, Math.min((W - padL - padR) / xmax, (H - padT - padB) / ymax));
  const ox = padL, oy = H - padB;
  const P = ([x, y]) => [ox + x * s, oy - y * s];

  // ground
  S.line(0, oy, W, oy, { seed: 11, strokeWidth: 2.2, roughness: 0.9 });

  // the landing dimension needs the strip under the ground: tick labels give way to it
  const landed = t >= sol.flightTime - 1e-9 && sol.range > 0.01;
  const rangeText = `${sig(sol.range)} m`;
  const [landX] = P([sol.range, 0]);
  const rangeW = labelWidth(S, rangeText, { size: 24, weight: 700 });
  const rangeMid = Math.max(ox + rangeW / 2, (ox + landX) / 2);
  const blocked = (px, w) => landed && Math.abs(px - rangeMid) < (w + rangeW) / 2 + 10;

  // x ticks (meters); the last one carries the unit
  const step = niceStep(Math.max((W - padL - padR) / s, (oy - padT) / s), narrow ? 5 : 8);
  const xs = [];
  for (let x = step; ox + x * s <= W - padR + 1; x += step) xs.push(x);
  xs.forEach((x, i) => {
    const [px] = P([x, 0]);
    S.ink([[px, oy + 2], [px, oy + 9]], { color: COLORS.faint, width: 1.4 });
    const txt = i === xs.length - 1 ? `${sig(x)} m` : sig(x);
    if (!blocked(px, labelWidth(S, txt, { size: tickSize, weight: 400, hand: false }))) {
      label(S, txt, px, oy + 26, { size: tickSize, color: COLORS.pencil, align: "center", weight: 400, hand: false, halo: false });
    }
  });

  if (cliff) {
    // a textbook cliff: hatched block, height dimension, number written level so it reads at a glance
    const [, py] = P([0, sol.height]);
    const cw = narrow ? 34 : 48;
    S.rect(ox - cw, py, cw, oy - py, { seed: 12, fill: COLORS.faint, fillStyle: "hachure", hachureGap: 7, fillWeight: 1, stroke: COLORS.pencil });
    const dx = ox - cw - 12;
    S.ink([[dx, py], [dx, oy]], { color: COLORS.pencil, width: 1.4 });
    for (const yy of [py, oy]) S.ink([[dx - 6, yy], [dx + 6, yy]], { color: COLORS.pencil, width: 1.4 });
    label(S, `${sig(sol.height)} m`, dx - 8, (py + oy) / 2 + 7, { size: narrow ? 18 : 22, color: COLORS.ink, align: "right", weight: 700 });
  } else {
    // y ticks share the x scale, so the arc's shape is true
    const ys = [];
    for (let y = step; oy - y * s >= padT - 4; y += step) ys.push(y);
    ys.forEach((y, i) => {
      const [, py] = P([0, y]);
      S.ink([[ox - 9, py], [ox - 2, py]], { color: COLORS.faint, width: 1.4 });
      label(S, i === ys.length - 1 && !narrow ? `${sig(y)} m` : sig(y), ox - 13, py + 5, { size: tickSize, color: COLORS.pencil, align: "right", weight: 400, hand: false, halo: false });
    });
  }

  // ghost of the previous run
  if (ghost) {
    S.ink(pathPoints(ghost, ghost.flightTime).map(P), { color: COLORS.pencil, width: 2, dash: [7, 7], alpha: 0.6 });
    const [lx, ly] = P([ghost.range, 0]);
    const txt = `before: ${sig(ghost.range)} m${ghost.planet !== sol.planet ? ` (${ghost.planet})` : ""}`;
    label(S, txt, lx, ly - 14, { size: 20, color: COLORS.pencil, align: lx > W * 0.6 ? "right" : lx < W * 0.25 ? "left" : "center" });
  }

  // trail so far
  S.ink(pathPoints(sol, t).map(P), { color: COLORS.red, width: 3 });

  // launch arrow while it starts
  if (t < 0.18 * sol.flightTime + 0.05 && sol.speed > 0) {
    const [x0, y0] = P([0, sol.height]);
    const len = 46 + Math.min(sol.speed, 60) * 1.6;
    const th = (sol.angle * Math.PI) / 180;
    const [tx, ty] = [x0 + Math.cos(th) * len, y0 - Math.sin(th) * len];
    S.arrow(x0, y0, tx, ty, { color: COLORS.blue });
    label(S, `${sig(sol.speed)} m/s at ${sig(sol.angle)}°`, tx + 10, ty - (sol.angle > 60 ? 8 : 12) + (sol.angle < 15 ? -6 : 0), { color: COLORS.blue, size: 22, weight: 700 });
  }

  // peak marker
  if (t >= sol.tApex && sol.vy > 0.01) {
    const [ax, ay] = P([sol.vx * sol.tApex, sol.maxHeight]);
    S.ink([[ax, ay + 12], [ax, oy]], { color: COLORS.leaf, width: 1.4, dash: [3, 6] });
    label(S, `peak ${sig(sol.maxHeight)} m`, ax, ay - 16, { color: COLORS.leaf, size: 21, align: "center", weight: 700 });
  }

  // landing: dimension line along the ground
  if (landed) {
    const y = oy + 13;
    S.ink([[ox, y], [landX, y]], { color: COLORS.red, width: 1.6 });
    for (const px of [ox, landX]) S.ink([[px, y - 6], [px, y + 6]], { color: COLORS.red, width: 1.6 });
    label(S, rangeText, rangeMid, y + 24, { size: 24, color: COLORS.red, align: "center", weight: 700 });
  }

  // ball, with its live diagram underneath (the ball sits on the arrows' tails)
  const [bx, by] = P([cx, cy]);
  const launching = t < 0.18 * sol.flightTime + 0.05 && sol.speed > 0;
  const labels = !landed && t > 0 ? liveDiagram(S, sol, t, bx, by, { launching, floor: oy - 4, ceil: padT - 10 }) : null;
  S.circle(bx, by - 1, 20, { seed: 13, fill: COLORS.red, fillStyle: "solid", stroke: COLORS.ink, strokeWidth: 1.4 });
  labels?.();
}

// Mass assumed for the weight arrow when the run has none (mass never changes the path).
const BALL_KG = 1;

/**
 * Live free-body + velocity diagram on the flying ball: weight mg straight down (ink), and the velocity v
 * (solid leaf) as the diagonal of its components v_x (constant, dashed) and v_y (shrinks to 0 at the peak,
 * then flips). Draws the arrows now and returns a function that draws the labels (after the ball).
 */
function liveDiagram(S, sol, t, bx, by, { launching, floor, ceil }) {
  const tiny = isTiny(S), narrow = isNarrow(S);
  const size = vecSize(S);
  const tt = Math.min(Math.max(t, 0), sol.flightTime);
  const vx = sol.vx, vy = sol.vy - sol.g * tt;
  const v = Math.hypot(vx, vy);
  const kg = Number.isFinite(sol.mass) && sol.mass > 0 ? sol.mass : BALL_KG;
  const mg = kg * sol.g;

  // scales: the fastest the ball ever goes is the longest velocity arrow; Earth's 9.81 N is ~55 px of weight
  const vMaxPx = tiny ? 52 : narrow ? 66 : 105 * vecGrow(S);
  const kv = vMaxPx / Math.max(sol.speed, sol.impactSpeed, 1e-6);
  const gPx = (tiny ? 34 : narrow ? 42 : 55 * vecGrow(S)) * Math.min(2.2, Math.max(0.45, mg / 9.81));
  let VX = vx * kv, VY = -vy * kv; // screen y grows downward
  // Near the ground (or the top) the whole diagram shrinks together so it never runs into the buttons or the readouts.
  const down = Math.max(gPx + 4, VY > 0 ? VY + size + 4 : 0);
  const up = VY < 0 ? -VY + size + 6 : 0;
  const right = VX + (narrow ? 70 : 110);
  const f = Math.min(1, Math.max(0, (floor - by) / down), up ? Math.max(0, (by - ceil) / up) : 1, Math.max(0.4, (S.W - 8 - bx) / right));
  if (f < 0.3) return null;
  const alpha = Math.min(1, (f - 0.3) / 0.25);
  VX *= f; VY *= f;
  const G = gPx * f;
  const w = tiny ? 2 : 2.4;

  // weight
  vector(S, bx, by, bx, by + G, { color: VEC.weight, width: w + 0.2, alpha });
  // velocity (skipped while the launch arrow says the same thing)
  const showV = !launching && v > 1e-6;
  const ox = Math.abs(VX) < 8 ? bx + 14 : bx; // straight-up throw: keep v off the weight arrow
  const hasX = showV && Math.abs(VX) >= 8;
  const hasY = showV && Math.abs(VY) >= 8;
  if (showV) {
    // head to tail: v_x from the ball, v_y from the end of v_x, v closes the triangle (v = v_x + v_y)
    if (hasX && hasY) vector(S, ox, by, ox + VX, by, { color: VEC.velocity, width: 2, dash: [6, 5], alpha, head: 9 });
    if (hasX && hasY) vector(S, ox + VX, by, ox + VX, by + VY, { color: VEC.velocity, width: 2, dash: [6, 5], alpha, head: 9 });
    vector(S, ox, by, ox + VX, by + VY, { color: VEC.velocity, width: 2.8, alpha });
  }

  return () => {
    const L = (str, x, y, o) => mathLabel(S, str, x, y, { size, alpha, ...o });
    // weight: left of its tip, so it never meets v_x (which points right)
    L(tiny ? "mg" : `mg = ${sig(mg)} N`, bx - 8, by + G - 2, { color: VEC.weight, align: "right" });
    if (!narrow && G > size * 2.2) L(`(${sig(kg)} kg ball)`, bx - 8, by + G - 4 - size, { color: COLORS.pencil, align: "right", size: Math.max(14, size - 4), weight: 600 });
    if (!showV) return;
    const rising = VY < 0;
    // v: past its tip, on the side away from the components
    const tip = [ox + VX, by + VY];
    const vText = !tiny && hasX && !hasY ? `v = ${sig(v)} m/s  (v_y ≈ 0)` : `v = ${sig(v)} m/s`;
    if (hasX || hasY) L(vText, tip[0] + 9, tip[1] + (rising ? -6 : size * 0.9), { color: VEC.velocity });
    if (tiny) return;
    // v_x: along its arrow, on the side v isn't (below while rising, above while falling)
    if (hasX) L(`v_x = ${sig(vx)}`, ox + 14, rising ? by + size + 2 : by - 8, { color: VEC.velocity, size: size - 2 });
    // v_y: right of its arrow, half-way along (only when it's long enough to keep clear of v's label)
    if (hasY && Math.abs(VY) > size * 1.7) L(`v_y = ${sig(vy)}`, ox + VX + 8, by + VY / 2 + size * 0.35, { color: VEC.velocity, size: size - 2 });
  };
}
