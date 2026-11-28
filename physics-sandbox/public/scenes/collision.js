import { TRACK, collisionPositions, collisionVelocities, sig } from "../physics.js";
import { COLORS, niceStep } from "../sketch.js";
import { VEC, bar, hud, isNarrow, isTiny, label, labelWidth, mathLabel, mathLabelWidth, vecGrow, vecSize, vector } from "./hud.js";

function viewFor(sol) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i <= 60; i++) {
    const [a, b] = collisionPositions(sol, (sol.duration * i) / 60);
    lo = Math.min(lo, a, b); hi = Math.max(hi, a, b);
  }
  lo -= 1.2; hi += 1.2;
  const mid = (lo + hi) / 2;
  const span = Math.min(Math.max(hi - lo, 9), 40);
  return { xmin: mid - span / 2, xmax: mid + span / 2 };
}

export function drawCollision(S, sol, t) {
  const { W, H } = S;
  const narrow = isNarrow(S);
  const view = (sol._view ??= viewFor(sol));
  const after = sol.collides && t > sol.tc;

  // readouts: momentum is conserved, energy may not be
  const kind = sol.e === 0 ? "they stick (e = 0)" : sol.e >= 1 ? "perfectly bouncy (e = 1)" : `partly bouncy (e = ${sig(sol.e)})`;
  const top = hud(
    S,
    [
      { text: `t = ${sig(t)} s`, weight: 700 },
      { text: `momentum  ${sig(after ? sol.pf : sol.p)} kg·m/s`, color: COLORS.leaf, weight: 700 },
      `kinetic energy  ${sig(after ? sol.kef : sol.ke)} J`,
    ],
    [{ text: kind, hand: true, color: COLORS.pencil }],
  );
  let hudBottom = Math.max(top.left, top.right);
  if (after) {
    // momentum before vs after: the two bars always match
    const maxP = Math.max(Math.abs(sol.p), Math.abs(sol.pf), 1e-6);
    const bx = top.pad, lw = narrow ? 56 : 72, bw = narrow ? 90 : 130, fs = narrow ? 13 : 16;
    const y0 = top.left + 4;
    [["before", sol.p], ["after", sol.pf]].forEach(([name, p], i) => {
      label(S, name, bx, y0 + i * 24 + 14, { size: fs, color: COLORS.pencil, weight: 400, hand: false, halo: false });
      bar(S, bx + lw, y0 + i * 24 + 3, bw, 12, Math.abs(p) / maxP, COLORS.leaf);
    });
    hudBottom = Math.max(hudBottom, y0 + 48);
  }

  const pad = narrow ? 16 : 36;
  const scale = (W - 2 * pad) / (view.xmax - view.xmin);
  const sx = (x) => pad + (x - view.xmin) * scale;
  // the track sits low (the bottom 56 px belong to the buttons) so the carts and their labels get the height
  const trackY = Math.round(H - Math.max(narrow ? 84 : 112, H * 0.18));

  // track + ticks
  S.line(0, trackY, W, trackY, { seed: 31, strokeWidth: 2.2, roughness: 0.9 });
  const step = niceStep(view.xmax - view.xmin, narrow ? 5 : 10);
  for (let x = Math.ceil(view.xmin / step) * step; x <= view.xmax; x += step) {
    const px = sx(x);
    S.ink([[px, trackY + 4], [px, trackY + 12]], { color: COLORS.faint, width: 1.4 });
    label(S, `${sig(x)} m`, px, trackY + 32, { size: narrow ? 13 : 15, color: COLORS.pencil, align: "center", weight: 400, hand: false, halo: false });
  }

  const [xa, xb] = collisionPositions(sol, t);
  const [va, vb] = collisionVelocities(sol, t);
  const cartW = TRACK.cartWidth * scale;
  // taller stages get taller carts; height still says which cart is heavier
  const k = Math.min(1.5, Math.max(narrow ? 0.8 : 1, (trackY - hudBottom) / 300));
  const cartH = (m) => k * Math.max(34, Math.min(110, 26 + 15 * Math.log2(1 + m)));

  // Both label stacks share one row just above the taller cart; if they would overlap, B's moves up a row.
  const nameSize = narrow ? 19 : 23, vSize = narrow ? 13 : 15;
  const arrowLen = (v) => Math.sign(v) * Math.min(narrow ? 90 : 150, 22 + Math.abs(v) * 22);
  const extent = (x, m, v, name) => {
    const half = labelWidth(S, `${name} · ${sig(m)} kg`, { size: nameSize, weight: 700 }) / 2;
    const len = Math.abs(v) > 1e-3 ? arrowLen(v) : 0;
    return [Math.min(sx(x) - half, sx(x) + Math.min(0, len) - 8), Math.max(sx(x) + half, sx(x) + Math.max(0, len) + 8)];
  };
  const row = trackY - 14 - Math.max(cartH(sol.m1), cartH(sol.m2)) - 12;
  const [ea, eb] = [extent(xa, sol.m1, va, "A"), extent(xb, sol.m2, vb, "B")];
  const clash = ea[0] < eb[1] + 14 && eb[0] < ea[1] + 14;
  const rowB = clash ? row - (nameSize + vSize + 30) : row;

  const drawCart = (x, m, v, color, name, seed, labelRow) => {
    const h = cartH(m);
    const left = sx(x) - cartW / 2;
    const bodyTop = trackY - 14 - h;
    S.rect(left, bodyTop, cartW, h, { seed, fill: color, fillStyle: "hachure", hachureGap: 5, fillWeight: 1.6, stroke: COLORS.ink, strokeWidth: 1.8 });
    for (const [i, wx] of [left + cartW * 0.27, left + cartW * 0.73].entries()) {
      S.circle(wx, trackY - 7, 14, { seed: seed + 10 + i, fill: COLORS.paper, fillStyle: "solid", stroke: COLORS.ink, strokeWidth: 1.6 });
    }
    // a light leader from a raised label down to its cart
    if (labelRow < bodyTop - 70) S.ink([[sx(x), labelRow + 6], [sx(x), bodyTop - 6]], { color, width: 1.2, dash: [2, 5], alpha: 0.7 });
    const ay = labelRow;
    if (Math.abs(v) > 1e-3) {
      const len = arrowLen(v);
      S.arrow(sx(x), ay, sx(x) + len, ay, { color, width: 2.6 });
      label(S, `${sig(v)} m/s`, sx(x) + len / 2, ay - 9, { size: vSize, color: COLORS.ink, align: "center", weight: 700, hand: false });
    } else {
      S.circle(sx(x), ay, 9, { seed: seed + 20, fill: color, fillStyle: "solid", stroke: color });
      label(S, "at rest", sx(x), ay - 11, { size: vSize, color: COLORS.ink, align: "center", weight: 400, hand: false });
    }
    label(S, `${name} · ${sig(m)} kg`, sx(x), ay - vSize - 18, { size: nameSize, color, align: "center", weight: 700 });
  };
  drawCart(xb, sol.m2, vb, COLORS.blue, "B", 34, rowB);
  drawCart(xa, sol.m1, va, COLORS.red, "A", 33, row);

  // impact burst (an orange "heat" key in COLORS is used if the palette has one, else the highlighter)
  if (sol.collides && Math.abs(t - sol.tc) < 0.3) {
    const kk = 1 - Math.abs(t - sol.tc) / 0.3;
    const cx = sx(TRACK.x1 + sol.v1 * sol.tc + TRACK.cartWidth / 2);
    const cy = trackY - 14 - Math.min(cartH(sol.m1), cartH(sol.m2)) / 2;
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.3;
      S.ink([[cx + Math.cos(a) * 14, cy + Math.sin(a) * 14], [cx + Math.cos(a) * (14 + 26 * kk), cy + Math.sin(a) * (14 + 26 * kk)]], { color: COLORS.heat ?? COLORS.marker, width: 2.6, alpha: kk });
    }
  }

  // Newton's third law: during contact each cart pushes the other equally hard, in opposite directions.
  // The impulse J = m1|v1f - v1| (= m2|v2f - v2|) is the same on both; the arrows stay up briefly, then fade.
  if (sol.collides) {
    const dt = t - sol.tc;
    const alpha = dt < -0.03 ? 0 : dt <= 0.45 ? 1 : Math.max(0, 1 - (dt - 0.45) / 0.5);
    if (alpha > 0.02) {
      const tiny = isTiny(S);
      const J = sol.m1 * Math.abs(sol.v1f - sol.v1);
      // longest when the bounce is perfect: J can be at most 2·μ·Δv (μ = reduced mass)
      const Jmax = (2 * sol.m1 * sol.m2 * Math.abs(sol.v1 - sol.v2)) / (sol.m1 + sol.m2);
      const frac = Math.min(1, J / Math.max(Jmax, 1e-9));
      const grow = vecGrow(S);
      const len = (tiny ? 26 : narrow ? 34 : 44 * grow) + (tiny ? 26 : narrow ? 36 : 56 * grow) * frac;
      const size = vecSize(S);
      // one line of action for the pair, at the middle of the shorter cart (where they touch)
      const cy = trackY - 14 - Math.min(cartH(sol.m1), cartH(sol.m2)) / 2;
      // A sits on the left and is pushed back (left); B on the right is pushed forward (right)
      [[xa, -1, "A"], [xb, 1, "B"]].forEach(([x, dir, name]) => {
        const cx = sx(x);
        const tip = cx + dir * (cartW / 2 + len);
        vector(S, cx, cy, tip, cy, { color: VEC.friction, width: tiny ? 3 : 3.6, head: 13, alpha, halo: true });
        S.ctx.save();
        S.ctx.globalAlpha = alpha;
        const name1 = tiny ? "F" : `F on ${name}`, name2 = `J = ${sig(J)} N·s`;
        const big = size + 2, small = size - 3;
        const need = Math.max(mathLabelWidth(S, name1, { size: big }), tiny ? 0 : mathLabelWidth(S, name2, { size: small, weight: 600 })) + 12;
        if (dir < 0 ? tip - need >= 8 : tip + need <= W - 8) {
          // beyond the tip
          const align = dir < 0 ? "right" : "left";
          mathLabel(S, name1, tip + dir * 8, cy + big * 0.32, { size: big, color: VEC.friction, align });
          if (!tiny) mathLabel(S, name2, tip + dir * 8, cy + big * 0.32 + small * 1.1, { size: small, color: VEC.friction, align, weight: 600 });
        } else {
          // no room past the tip (stage edge): above and below the arrow's outer half instead
          const align = dir < 0 ? "left" : "right";
          mathLabel(S, name1, tip, cy - 9, { size: big, color: VEC.friction, align });
          if (!tiny) mathLabel(S, name2, tip, cy + small + 6, { size: small, color: VEC.friction, align, weight: 600 });
        }
        S.ctx.restore();
      });
    }
  }

  if (!sol.collides) {
    const y = Math.max(hudBottom + 30, Math.min(row, rowB) - nameSize - vSize - 44);
    label(S, narrow ? "They never meet" : "They never meet: B is moving away at least as fast as A", W / 2, y, { size: narrow ? 19 : 25, color: COLORS.red, align: "center", weight: 700 });
  }
}
