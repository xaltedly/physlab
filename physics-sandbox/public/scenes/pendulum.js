import { pendulumState, sig } from "../physics.js";
import { COLORS } from "../sketch.js";
import { hud, isNarrow, label, labelWidth } from "./hud.js";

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
  const padB = narrow ? 40 : 58;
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
    const bx = Math.max(narrow ? 14 : 22, px - Math.max(Lpx * Math.sin(th0), d) - 40);
    S.ink([[bx, py], [bx, py + Lpx]], { color: COLORS.pencil, width: 1.4 });
    for (const yy of [py, py + Lpx]) S.ink([[bx - 6, yy], [bx + 6, yy]], { color: COLORS.pencil, width: 1.4 });
    const txt = `L = ${sig(sol.length)} m`;
    const tw = labelWidth(S, txt, { size: 18, weight: 700, hand: false });
    const leftSide = bx - 10 - tw >= 8;
    label(S, txt, leftSide ? bx - 10 : bx + 10, py + Lpx / 2 + 6, { size: 18, color: COLORS.ink, align: leftSide ? "right" : "left", weight: 700, hand: false });
  }

  // release-angle label, between the vertical and the release line
  const ra = Math.min(76, Lpx * 0.45);
  label(S, `${sig(sol.amplitude)}°`, px + Math.sin(th0 / 2) * ra + 6, py + Math.cos(th0 / 2) * ra + 6, { size: 21, color: COLORS.pencil, weight: 700 });

  // rod + bob
  const bx = px + Math.sin(th) * Lpx, by = py + Math.cos(th) * Lpx;
  S.ink([[px, py], [bx, by]], { color: COLORS.ink, width: 2 });
  S.circle(px, py, 8, { seed: 42, fill: COLORS.ink, fillStyle: "solid" });
  S.circle(bx, by, d, { seed: 43, fill: COLORS.red, fillStyle: "solid", stroke: COLORS.ink, strokeWidth: 1.6 });

  // velocity arrow, tangent to the swing
  if (sol.maxSpeed > 1e-6 && speed > sol.maxSpeed * 0.04) {
    const len = 16 + 70 * (speed / sol.maxSpeed);
    const dir = Math.sign(w);
    const tx = Math.cos(th) * dir, ty = -Math.sin(th) * dir;
    S.arrow(bx + tx * (d / 2 + 4), by + ty * (d / 2 + 4), bx + tx * (d / 2 + 4 + len), by + ty * (d / 2 + 4 + len), { color: COLORS.blue });
  }
}
