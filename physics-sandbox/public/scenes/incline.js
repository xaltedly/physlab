import { inclineState, sig } from "../physics.js";
import { COLORS } from "../sketch.js";
import { bar, hud, isNarrow, label } from "./hud.js";

// A ramp sloping down to the right, the block sliding down it, a live free-body diagram, and energy bars.
export function drawIncline(S, sol, t) {
  const { W, H } = S;
  const narrow = isNarrow(S);
  const th = (sol.angle * Math.PI) / 180;
  const cos = Math.cos(th), sin = Math.sin(th);
  const [d, v] = inclineState(sol, t);

  // readouts: what changes on the left, the setup on the right, energy bars under it
  const top = hud(
    S,
    [{ text: `t = ${Number.isFinite(sol.time) ? sig(Math.min(t, sol.time)) : sig(t)} s`, weight: 700 }, `distance ${sig(d)} m`, `speed ${sig(v)} m/s`],
    [`${sol.planet === "custom gravity" ? "Custom gravity" : sol.planet} · g = ${sig(sol.g)} m/s²`, `μ = ${sig(sol.mu)} · a = ${sig(sol.acceleration)} m/s²`],
  );
  const bw = narrow ? 120 : 170, rowH = narrow ? 34 : 40;
  const bx = top.rightAlign === "right" ? top.rightX - bw : top.rightX;
  const by = top.right + 6;
  const panelBottom = by + rowH * 3;

  // energy bars: height energy -> motion energy + heat (always adds up)
  const pe = sol.mass * sol.g * (sol.length - d) * sin;
  const ke = 0.5 * sol.mass * v * v;
  const heat = sol.moving ? sol.frictionForce * d : 0;
  const total = Math.max(sol.mass * sol.g * sol.length * sin + sol.ke0, 1e-9);
  [["Height energy", pe, COLORS.blue], ["Motion energy", ke, COLORS.red], ["Heat", heat, COLORS.heat]].forEach(([name, val, color], i) => {
    const y = by + i * rowH;
    label(S, `${name}  ${sig(val)} J`, bx, y + 14, { size: narrow ? 13 : 15, color: COLORS.ink, weight: 400, hand: false, halo: false });
    bar(S, bx, y + 20, bw, narrow ? 10 : 12, val / total, color);
  });

  // Ramp layout. The top needs room above for the normal-force arrow; the bottom 56 px belong to the buttons.
  const padL = narrow ? 40 : 96, padB = narrow ? 110 : 72;
  const padT = Math.max(top.left + 110, narrow ? panelBottom + 100 : 0, 150);
  const run = sol.length * cos, rise = Math.max(sol.length * sin, sol.length * 0.02);
  // on a big screen the ramp stops growing well before it fills the stage, so the block stays the star
  const maxSlope = Math.max(480, Math.min(W, H * 1.6) * 0.72);
  const fit = (padR) => Math.max(1e-6, Math.min((W - padL - padR) / run, (H - padT - padB) / rise, maxSlope / sol.length));
  // Shallow ramps may slide in under the energy bars; steep ones keep clear of them and sit centered in what's left.
  const groundY = H - padB;
  let s = fit(narrow ? 56 : 70);
  const heightAt = (x, sc) => groundY - Math.max(0, padL + run * sc - x) * Math.tan(th);
  if (!narrow && heightAt(bx - 10, s) - 150 < panelBottom) s = fit(W - bx + 30);
  const room = (narrow ? W - 56 : bx - 30) - padL - run * s;
  const x0 = padL + Math.max(0, room * 0.4);
  const top0 = [x0, groundY - sol.length * sin * s];
  const bottom = [x0 + run * s, groundY];
  const corner = [x0, groundY];

  // ground + ramp
  S.line(0, groundY, W, groundY, { seed: 21, strokeWidth: 2.2, roughness: 0.9 });
  S.poly([top0, bottom, corner], { seed: 22, fill: COLORS.faint, fillStyle: "hachure", hachureGap: 9, fillWeight: 1, stroke: COLORS.ink });

  // block: bigger for heavier blocks, never more than a third of the slope
  const grow = Math.min(1.35, Math.max(1, H / 600));
  const size = Math.max(narrow ? 40 : 52 * grow, Math.min(80 * grow, (40 + 14 * Math.log10(sol.mass + 1)) * grow, sol.length * s * 0.32));
  const ux = cos, uy = sin; // unit vector down the slope (screen y grows downward)
  const nx = sin, ny = -cos; // outward normal

  // angle arc + label at the bottom corner
  if (sol.angle >= 1) {
    const r = 46;
    S.ctx.save();
    S.ctx.strokeStyle = COLORS.pencil; S.ctx.lineWidth = 1.5;
    S.ctx.beginPath(); S.ctx.arc(bottom[0], bottom[1], r, Math.PI, Math.PI + th, false); S.ctx.stroke();
    S.ctx.restore();
    label(S, `${sig(sol.angle)}°`, bottom[0] - r - 10, bottom[1] - 8 - Math.min(sin * r * 0.5, 16), { size: 22, color: COLORS.ink, align: "right", weight: 700 });
  }

  // length along the slope, drawn above the block's path so the block never covers it
  {
    const off = size + 18;
    const [ax, ay] = [top0[0] + nx * off, top0[1] + ny * off];
    const [bx2, by2] = [bottom[0] + nx * off, bottom[1] + ny * off];
    S.ink([[ax, ay], [bx2, by2]], { color: COLORS.faint, width: 1.4 });
    for (const [px, py] of [[ax, ay], [bx2, by2]]) S.ink([[px - nx * 6, py - ny * 6], [px + nx * 6, py + ny * 6]], { color: COLORS.faint, width: 1.4 });
    // the number goes on whichever end of the line the block (and its normal-force arrow) isn't near
    const f = d / sol.length < 0.5 ? 0.78 : 0.22;
    const [mx, my] = [ax + (bx2 - ax) * f + nx * 12, ay + (by2 - ay) * f + ny * 12];
    if (sol.angle < 50) {
      S.ctx.save();
      S.ctx.translate(mx, my);
      S.ctx.rotate(th);
      label(S, `${sig(sol.length)} m`, 0, 0, { size: 21, color: COLORS.pencil, align: "center", weight: 700, clamp: false });
      S.ctx.restore();
    } else {
      label(S, `${sig(sol.length)} m`, mx + 4, my + 7, { size: 21, color: COLORS.pencil, weight: 700 });
    }
  }

  // block position along the slope (distance d from the top)
  // The block's back face starts at the top and its front face ends at the bottom.
  const along = size / 2 + (d / sol.length) * Math.max(0, sol.length * s - size);
  const cx = top0[0] + ux * along + nx * (size / 2);
  const cy = top0[1] + uy * along + ny * (size / 2);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [
    cx + (a * size) / 2 * ux + (b * size) / 2 * -nx,
    cy + (a * size) / 2 * uy + (b * size) / 2 * -ny,
  ]);
  S.poly(corners, { seed: 23, fill: COLORS.red, fillStyle: "hachure", hachureGap: 6, fillWeight: 1.4, stroke: COLORS.ink, strokeWidth: 1.8 });
  label(S, `${sig(sol.mass)} kg`, cx, cy + 5, { size: Math.max(13, Math.min(18, size * 0.3)), color: COLORS.ink, align: "center", weight: 700, hand: false });

  // free-body diagram: arrows start at the block's faces so the mass stays readable
  const maxF = Math.max(sol.mass * sol.g, 1e-9);
  const L = (f) => 22 + 70 * Math.min(1, f / maxF);
  const edge = (dx, dy) => (size / 2) / Math.max(Math.abs(dx * ux + dy * uy), Math.abs(dx * nx + dy * ny), 1e-6);
  const force = (dx, dy, f, color) => {
    const e = edge(dx, dy), len = L(f);
    S.arrow(cx + dx * e, cy + dy * e, cx + dx * (e + len), cy + dy * (e + len), { color, width: 2.4 });
    return [cx + dx * (e + len), cy + dy * (e + len)];
  };
  const fs = 20;
  const [gx, gy] = force(0, 1, sol.mass * sol.g, COLORS.ink);
  label(S, `mg = ${sig(sol.mass * sol.g)} N`, gx + 8, gy + 4, { size: fs, color: COLORS.ink, weight: 700 });
  const [qx, qy] = force(nx, ny, sol.normal, COLORS.blue);
  label(S, `N = ${sig(sol.normal)} N`, qx + 8, qy - 4, { size: fs, color: COLORS.blue, weight: 700 });
  if (sol.frictionForce > 1e-9) {
    const [fx, fy] = force(-ux, -uy, sol.frictionForce, COLORS.red);
    // beside the tip, on the side away from the ramp
    label(S, `f = ${sig(sol.frictionForce)} N`, fx + nx * 16 - 4, fy + ny * 16 + 2, { size: fs, color: COLORS.red, align: "right", weight: 700 });
  }

  const note = sol.holds ? (sol.gravityAlong < 1e-9 ? "Flat surface: nothing pulls it along" : "Friction holds it in place") : !sol.reachesBottom && t >= sol.time ? `Stopped after ${sig(sol.distance)} m` : "";
  if (note) label(S, note, top.rightAlign === "right" ? top.rightX : W / 2, narrow ? panelBottom + 28 : panelBottom + 36, { size: narrow ? 22 : 27, color: COLORS.red, align: top.rightAlign === "right" ? "right" : "center", weight: 700 });
}
