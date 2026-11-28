import { projectilePosition, sig } from "../physics.js";
import { COLORS, niceStep } from "../sketch.js";
import { hud, isNarrow, label, labelWidth } from "./hud.js";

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

  // ball
  const [bx, by] = P([cx, cy]);
  S.circle(bx, by - 1, 20, { seed: 13, fill: COLORS.red, fillStyle: "solid", stroke: COLORS.ink, strokeWidth: 1.4 });
}
