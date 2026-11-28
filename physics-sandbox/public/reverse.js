// Reverse Physics: the student describes an outcome ("make it land 50 meters away") and a bounded optimizer
// finds the parameters that produce it, changing as little as possible. Every outcome value comes from the
// exact solvers in physics.js. Pure ES module (Node + browser), no DOM.
import { solve, sanitizeScene, cloneScene, RANGES, sig } from "./physics.js";
import { normalize } from "./parser.js";

export const GOAL_OUTCOMES = {
  projectile: ["range", "flightTime", "maxHeight", "impactSpeed"],
  incline: ["acceleration", "finalSpeed", "time", "heat"],
  collision: ["v1f", "v2f", "keLost", "keLostPct"],
  pendulum: ["period", "frequency", "maxSpeed"],
};

/** Parameters the optimizer may change (a subset of RANGES keys). */
export const ADJUSTABLE = {
  projectile: ["speed", "angle", "height", "gravity"],
  incline: ["angle", "friction", "length", "v0", "gravity"],
  collision: ["m1", "m2", "v1", "v2", "restitution"],
  pendulum: ["length", "amplitude", "gravity"],
};

export const COMPARATORS = ["eq", "ge", "le", "max", "min"];

const TOPICS = Object.keys(GOAL_OUTCOMES);

// ---------- Labels, units, spoken forms ----------

export const OUTCOME_META = {
  projectile: {
    range: { label: "range", unit: "m" },
    flightTime: { label: "time in the air", unit: "s" },
    maxHeight: { label: "peak height", unit: "m" },
    impactSpeed: { label: "landing speed", unit: "m/s" },
  },
  incline: {
    acceleration: { label: "acceleration", unit: "m/s²" },
    finalSpeed: { label: "speed at the bottom", unit: "m/s" },
    time: { label: "time to the bottom", unit: "s" },
    heat: { label: "heat from friction", unit: "J" },
  },
  collision: {
    v1f: { label: "red cart's final velocity", unit: "m/s", signed: true },
    v2f: { label: "blue cart's final velocity", unit: "m/s", signed: true },
    keLost: { label: "kinetic energy lost", unit: "J" },
    keLostPct: { label: "kinetic energy lost", unit: "%" },
  },
  pendulum: {
    period: { label: "period", unit: "s" },
    frequency: { label: "frequency", unit: "Hz" },
    maxSpeed: { label: "speed at the bottom", unit: "m/s" },
  },
};

const lenStep = (x) => (x < 2 ? 0.1 : 1);
const lenStepSay = (what) => (x) => (x < 2 ? `10 centimeters of ${what}` : `meter of ${what}`);
const GRAVITY = {
  label: "Gravity", unit: "m/s²", act: (V) => `set gravity to ${V}`,
  step: () => 1, stepText: () => "m/s² of gravity", stepSay: () => "unit of gravity",
};

export const PARAM_META = {
  projectile: {
    speed: { label: "Launch speed", unit: "m/s", act: (V) => `launch at ${V}`, step: () => 1, stepText: () => "meter per second of launch speed", stepSay: () => "meter per second" },
    angle: { label: "Launch angle", unit: "°", act: (V) => `aim at ${V}`, step: () => 1, stepText: () => "degree of launch angle", stepSay: () => "degree" },
    height: { label: "Launch height", unit: "m", act: (V) => `launch from ${V} up`, step: () => 1, stepText: () => "meter of launch height", stepSay: () => "meter of height" },
    gravity: GRAVITY,
  },
  incline: {
    angle: { label: "Ramp angle", unit: "°", act: (V) => `tilt the ramp to ${V}`, step: () => 1, stepText: () => "degree of tilt", stepSay: () => "degree of tilt" },
    friction: { label: "Friction coefficient", unit: "", act: (V) => `set friction to ${V}`, step: () => 0.1, stepText: () => "0.1 of friction", stepSay: () => "tenth of friction" },
    length: { label: "Ramp length", unit: "m", act: (V) => `make the ramp ${V} long`, step: lenStep, stepText: (x) => (x < 2 ? "10 cm of ramp" : "meter of ramp"), stepSay: lenStepSay("ramp") },
    v0: { label: "Starting speed", unit: "m/s", act: (V) => `push it off at ${V}`, step: () => 1, stepText: () => "m/s of starting speed", stepSay: () => "meter per second of push" },
    gravity: GRAVITY,
  },
  collision: {
    m1: { label: "Red cart mass", unit: "kg", act: (V) => `make the red cart ${V}`, step: () => 1, stepText: () => "kilogram on the red cart", stepSay: () => "kilogram on the red cart" },
    m2: { label: "Blue cart mass", unit: "kg", act: (V) => `make the blue cart ${V}`, step: () => 1, stepText: () => "kilogram on the blue cart", stepSay: () => "kilogram on the blue cart" },
    v1: { label: "Red cart velocity", unit: "m/s", act: (V) => `send the red cart in at ${V}`, step: () => 1, stepText: () => "m/s on the red cart", stepSay: () => "meter per second on the red cart" },
    v2: { label: "Blue cart velocity", unit: "m/s", act: (V) => `move the blue cart at ${V}`, step: () => 1, stepText: () => "m/s on the blue cart", stepSay: () => "meter per second on the blue cart" },
    restitution: { label: "Restitution", unit: "", act: (V) => `set the restitution to ${V}`, step: () => 0.1, stepText: () => "0.1 of restitution", stepSay: () => "tenth of restitution" },
  },
  pendulum: {
    length: { label: "String length", unit: "m", act: (V) => `make the string ${V} long`, step: lenStep, stepText: (x) => (x < 2 ? "10 cm of string" : "meter of string"), stepSay: lenStepSay("string") },
    amplitude: { label: "Release angle", unit: "°", act: (V) => `release it from ${V}`, step: () => 1, stepText: () => "degree of release angle", stepSay: () => "degree of release" },
    gravity: GRAVITY,
  },
};

const WORDS = {
  m: ["meter", "meters"], s: ["second", "seconds"], "m/s": ["meter per second", "meters per second"],
  "m/s²": ["meter per second squared", "meters per second squared"], J: ["joule", "joules"], Hz: ["hertz", "hertz"],
  "%": ["percent", "percent"], "°": ["degree", "degrees"], kg: ["kilogram", "kilograms"],
};
/** At most 3 significant figures: "22.1", "0.578", "1190". */
export function sig3(v) {
  if (!Number.isFinite(v)) return sig(v);
  if (Math.abs(v) < 5e-5) return "0";
  const r = Number(v.toPrecision(3));
  return Object.is(r, -0) ? "0" : String(r);
}
const num = (v) => sig3(v).replace(/^-/, "minus ");
/** "22.1 meters per second" (spoken, no symbols). */
function spoken(v, unit) {
  const n = sig3(v);
  const w = WORDS[unit];
  if (!w) return num(v);
  return `${num(v)} ${n === "1" || n === "-1" ? w[0] : w[1]}`;
}
/** "22.1 m/s", "45°", "50%" (display). */
function shown(v, unit) {
  const n = sig3(v);
  if (!unit) return n;
  return unit === "°" || unit === "%" ? `${n}${unit}` : `${n} ${unit}`;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const wordCount = (s) => s.split(/\s+/).filter(Boolean).length;

// ---------- Outcome evaluation (exact solvers) ----------

/** The goal-relevant outcome of solved results `r` (with the same edge cases as the answer cards). */
function outcomeOf(topic, outcome, r) {
  if (topic === "incline") {
    if (outcome === "time") return r.reachesBottom ? r.time : Infinity;
    if (outcome === "finalSpeed") return r.reachesBottom ? r.finalSpeed : 0;
  }
  // After-collision goals need a real collision: "stop the red cart dead" by never moving it doesn't count.
  if (topic === "collision" && (!r.collides || r.v1 - r.v2 < MIN_CLOSING)) return NaN;
  return r[outcome];
}
const MIN_CLOSING = 0.01; // m/s

/** The value of `outcome` for a full scene (null if not a goal outcome). */
export function outcomeValue(scene, topic = scene?.type, outcome) {
  if (!GOAL_OUTCOMES[topic]?.includes(outcome)) return null;
  const s = sanitizeScene({ ...scene, type: topic }, scene);
  return outcomeOf(topic, outcome, solve(s));
}

// ---------- Coordinates: every parameter is mapped to u in [0, 1] (log scale for wide positive ranges) ----------

const clamp01 = (u) => Math.min(1, Math.max(0, u));
function coord(topic, p) {
  const [lo, hi] = RANGES[topic][p];
  if (lo > 0 && hi / lo >= 100) {
    const a = Math.log(lo), b = Math.log(hi);
    return {
      lo, hi, log: true,
      toU: (x) => (Math.log(Math.min(hi, Math.max(lo, x))) - a) / (b - a),
      fromU: (u) => Math.min(hi, Math.max(lo, Math.exp(a + (b - a) * clamp01(u)))),
    };
  }
  return { lo, hi, log: false, toU: (x) => (x - lo) / (hi - lo), fromU: (u) => Math.min(hi, Math.max(lo, lo + (hi - lo) * clamp01(u))) };
}

const sgn = (v) => (Number.isNaN(v) ? NaN : v > 0 ? 1 : v < 0 ? -1 : 0);
const tolFor = (T) => 1e-3 * Math.max(Math.abs(T), 0.01); // "hit" = within 0.1% (absolute floor near zero)

function satisfied(goal, v) {
  if (Number.isNaN(v)) return false;
  const T = goal.target;
  if (goal.comparator === "eq") return Math.abs(v - T) <= tolFor(T);
  if (goal.comparator === "ge") return v >= T;
  if (goal.comparator === "le") return v <= T;
  return true;
}

function missOf(goal, v) {
  if (goal.comparator === "max" || goal.comparator === "min") return 0;
  if (Number.isNaN(v)) return Infinity;
  const T = goal.target;
  if (goal.comparator === "ge") return Math.max(0, T - v);
  if (goal.comparator === "le") return Math.max(0, v - T);
  return Math.abs(v - T);
}

/** Golden-section minimum of phi on [a, b] (u-space); the endpoints are checked too. */
function golden(phi, a, b, tol = 1e-10) {
  const a0 = a, b0 = b;
  const r = (Math.sqrt(5) - 1) / 2;
  let c = b - r * (b - a), d = a + r * (b - a), fc = phi(c), fd = phi(d), iters = 0;
  while (b - a > tol && iters < 200) {
    iters++;
    if (fc < fd) { b = d; d = c; fd = fc; c = b - r * (b - a); fc = phi(c); }
    else { a = c; c = d; fc = fd; d = a + r * (b - a); fd = phi(d); }
  }
  let x = (a + b) / 2, fx = phi(x);
  for (const e of [a0, b0]) { const fe = phi(e); if (fe < fx) { x = e; fx = fe; } }
  return { x, fx, iters };
}

// ---------- 1-D bounded search ----------

/**
 * Search one parameter p over its whole range (others fixed at ctx.params + `over`).
 * eq: scan 200 points for sign changes (and tangential touches), refine each by bisection, keep the root closest
 * to the current value. ge/le: bisect the nearest satisfied/unsatisfied boundary. max/min: scan + golden-section.
 */
function oneD(ctx, p, over = {}, x0 = (over[p] ?? ctx.params[p])) {
  const { goal, topic } = ctx;
  const c = coord(topic, p);
  const f = (u) => ctx.value({ ...over, [p]: c.fromU(u) });
  const u0 = c.toU(x0);
  const N = 200;
  const us = [];
  for (let i = 0; i <= N; i++) us.push(i / N);
  if (!us.some((u) => Math.abs(u - u0) < 1e-12)) { us.push(u0); us.sort((a, b) => a - b); }
  const fs = us.map(f);
  const T = goal.target, cmp = goal.comparator;
  let iters = 0;
  const done = (u, feasible, method, alts = []) => {
    const x = c.fromU(u);
    return { p, x, value: ctx.value({ ...over, [p]: x }), feasible, method: `${method} on ${p}`, iters, alts: alts.map(c.fromU), over };
  };
  const byDistance = (list) => [...list].sort((a, b) => (Math.abs(a - u0) - Math.abs(b - u0)) || a - b);

  if (cmp === "eq") {
    const g = fs.map((v) => v - T);
    const roots = [];
    let usedGolden = false;
    for (let i = 0; i < us.length; i++) {
      if (g[i] === 0) roots.push(us[i]);
      if (i + 1 < us.length && sgn(g[i]) * sgn(g[i + 1]) < 0) {
        let a = us[i], b = us[i + 1], ga = g[i];
        for (let k = 0; k < 90 && b - a > 1e-13; k++) {
          const m = (a + b) / 2, gm = f(m) - T;
          iters++;
          if (Number.isNaN(gm)) break;
          if (gm === 0) { a = b = m; break; }
          if (sgn(gm) === sgn(ga)) { a = m; ga = gm; } else b = m;
        }
        const ea = Math.abs(f(a) - T), eb = Math.abs(f(b) - T);
        if (Math.min(ea, eb) <= tolFor(T)) roots.push(ea <= eb ? a : b); // a jump (discontinuity) is not a root
      }
    }
    for (let i = 1; i < us.length - 1; i++) {
      const ai = Math.abs(g[i]);
      const localMin = ai <= Math.abs(g[i - 1]) && ai <= Math.abs(g[i + 1]) && (ai < Math.abs(g[i - 1]) || ai < Math.abs(g[i + 1]));
      if (localMin && sgn(g[i - 1]) === sgn(g[i]) && sgn(g[i]) === sgn(g[i + 1]) && sgn(g[i]) !== 0) {
        const r = golden((u) => Math.abs(f(u) - T), us[i - 1], us[i + 1]);
        iters += r.iters;
        if (r.fx <= tolFor(T)) { roots.push(r.x); usedGolden = true; }
      }
    }
    const uniq = [];
    for (const r of roots.sort((a, b) => a - b)) if (!uniq.length || r - uniq[uniq.length - 1] > 1e-7) uniq.push(r);
    if (uniq.length) {
      const [best, ...rest] = byDistance(uniq);
      const alts = rest.filter((r) => Math.abs(r - best) > 0.01);
      return done(best, true, usedGolden && uniq.length === 1 ? "golden-section" : "bisection", alts);
    }
    // Infeasible along p: the closest it can get.
    let bi = -1;
    for (let i = 0; i < us.length; i++) if (!Number.isNaN(g[i]) && (bi < 0 || Math.abs(g[i]) < Math.abs(g[bi]))) bi = i;
    if (bi < 0) return done(u0, false, "scan");
    const r = golden((u) => { const v = Math.abs(f(u) - T); return Number.isNaN(v) ? Infinity : v; }, us[Math.max(0, bi - 1)], us[Math.min(us.length - 1, bi + 1)]);
    iters += r.iters;
    return done(r.fx <= Math.abs(g[bi]) ? r.x : us[bi], false, "golden-section");
  }

  if (cmp === "ge" || cmp === "le") {
    const sat = (v) => satisfied(goal, v);
    if (sat(f(u0))) return done(u0, true, "check");
    const bounds = [];
    for (let i = 0; i + 1 < us.length; i++) {
      const si = sat(fs[i]), sj = sat(fs[i + 1]);
      if (si === sj) continue;
      let s = si ? us[i] : us[i + 1], n = si ? us[i + 1] : us[i];
      for (let k = 0; k < 90 && Math.abs(s - n) > 1e-13; k++) {
        const m = (s + n) / 2;
        iters++;
        if (sat(f(m))) s = m; else n = m;
      }
      bounds.push(s);
    }
    if (bounds.length) return done(byDistance(bounds)[0], true, "bisection");
    const phi = (u) => { const v = f(u); return Number.isNaN(v) ? Infinity : cmp === "ge" ? -v : v; };
    let bi = 0;
    for (let i = 1; i < us.length; i++) if (phi(us[i]) < phi(us[bi])) bi = i;
    const r = golden(phi, us[Math.max(0, bi - 1)], us[Math.min(us.length - 1, bi + 1)]);
    iters += r.iters;
    return done(r.fx <= phi(us[bi]) ? r.x : us[bi], false, "golden-section");
  }

  // max / min
  const phi = (u) => { const v = f(u); return Number.isNaN(v) ? Infinity : cmp === "max" ? -v : v; };
  const ph = fs.map((v) => (Number.isNaN(v) ? Infinity : cmp === "max" ? -v : v));
  let bi = 0;
  for (let i = 1; i < us.length; i++) {
    const better = ph[i] < ph[bi] - 1e-12 * Math.max(1, Math.abs(ph[bi]));
    const tie = Math.abs(ph[i] - ph[bi]) <= 1e-12 * Math.max(1, Math.abs(ph[bi]));
    if (better || (tie && Math.abs(us[i] - u0) < Math.abs(us[bi] - u0))) bi = i;
  }
  const r = golden(phi, us[Math.max(0, bi - 1)], us[Math.min(us.length - 1, bi + 1)]);
  iters += r.iters;
  return done(r.fx < ph[bi] - 1e-12 * Math.max(1, Math.abs(ph[bi])) ? r.x : us[bi], true, "golden-section");
}

// ---------- 2-D bounded Nelder–Mead with a minimal-change penalty ----------

function nelderMead(fn, start, step = 0.08, maxIt = 400) {
  const cl = (x) => x.map(clamp01);
  const s0 = cl(start);
  const vert = (dx, dy) => {
    let v = cl([s0[0] + dx, s0[1] + dy]);
    if (Math.abs(v[0] - s0[0]) + Math.abs(v[1] - s0[1]) < 1e-9) v = cl([s0[0] - dx, s0[1] - dy]);
    return v;
  };
  let S = [s0, vert(step, 0), vert(0, step)];
  let F = S.map(fn);
  let it = 0;
  for (; it < maxIt; it++) {
    const order = [0, 1, 2].sort((a, b) => F[a] - F[b]);
    S = order.map((i) => S[i]); F = order.map((i) => F[i]);
    const size = Math.max(Math.hypot(S[1][0] - S[0][0], S[1][1] - S[0][1]), Math.hypot(S[2][0] - S[0][0], S[2][1] - S[0][1]));
    if (size < 1e-10) break;
    const c = [(S[0][0] + S[1][0]) / 2, (S[0][1] + S[1][1]) / 2];
    const at = (t) => cl([c[0] + t * (S[2][0] - c[0]), c[1] + t * (S[2][1] - c[1])]);
    const xr = at(-1), fr = fn(xr);
    if (fr < F[0]) {
      const xe = at(-2), fe = fn(xe);
      if (fe < fr) { S[2] = xe; F[2] = fe; } else { S[2] = xr; F[2] = fr; }
    } else if (fr < F[1]) {
      S[2] = xr; F[2] = fr;
    } else {
      const xc = fr < F[2] ? at(-0.5) : at(0.5), fcv = fn(xc);
      if (fcv < Math.min(fr, F[2])) { S[2] = xc; F[2] = fcv; }
      else {
        for (const i of [1, 2]) { S[i] = cl([(S[i][0] + S[0][0]) / 2, (S[i][1] + S[0][1]) / 2]); F[i] = fn(S[i]); }
      }
    }
  }
  const b = F.indexOf(Math.min(...F));
  return { x: S[b], fx: F[b], iters: it };
}

function twoD(ctx, [p, q]) {
  const { goal, topic, params } = ctx;
  const cp = coord(topic, p), cq = coord(topic, q);
  const u0 = [cp.toU(params[p]), cq.toU(params[q])];
  const S = Math.max(Math.abs(goal.target), 0.01);
  const at = (u) => ({ [p]: cp.fromU(u[0]), [q]: cq.fromU(u[1]) });
  const objective = (lambda) => (u) => {
    const m = Math.min(missOf(goal, ctx.value(at(u))) / S, 1e3);
    return m * m + lambda * ((u[0] - u0[0]) ** 2 + (u[1] - u0[1]) ** 2);
  };
  let best = null, iters = 0;
  for (const s of [u0, [0.5, 0.5], [0.15, 0.15], [0.85, 0.85], [0.15, 0.85], [0.85, 0.15]]) {
    const r = nelderMead(objective(1e-4), s);
    iters += r.iters;
    if (!best || r.fx < best.fx) best = r;
  }
  // Polish: hold one parameter at the Nelder–Mead value and hit the target exactly with the other.
  const nm = at(best.x);
  const dist = (o) => Math.hypot(cp.toU(o[p]) - u0[0], cq.toU(o[q]) - u0[1]);
  let pick = null;
  for (const [a, b] of [[p, q], [q, p]]) {
    const r = oneD(ctx, a, { [b]: nm[b] }, nm[a]);
    iters += r.iters;
    if (!r.feasible) continue;
    const vals = { [b]: nm[b], [a]: r.x };
    if (!pick || dist(vals) < dist(pick.vals)) pick = { vals, value: r.value };
  }
  const method = "Nelder–Mead (2 params)";
  if (pick) return { feasible: true, vals: pick.vals, value: pick.value, method, iters, params: [p, q] };
  const raw = nelderMead(objective(1e-9), best.x);
  iters += raw.iters;
  const vals = at(raw.fx <= best.fx ? raw.x : best.x);
  return { feasible: false, vals, value: ctx.value(vals), method, iters, params: [p, q] };
}

// ---------- Default parameter choices per outcome ----------

function defaultOrder(ctx) {
  const { goal, topic, params } = ctx;
  const { outcome: o, comparator: c } = goal;
  const extreme = c === "max" || c === "min";
  if (topic === "projectile") {
    if (extreme) return ["angle"];
    if (o === "range") {
      // Angle can only reach up to the max range at the current speed; near the optimum angle, change speed.
      const best = oneDMax(ctx, "angle");
      if (goal.target > best.value) return ["speed", "height", "angle"];
      if (Math.abs(params.angle - best.x) <= 5) return ["speed", "angle", "height"];
      return ["angle", "speed", "height"];
    }
    if (o === "impactSpeed") return ["speed", "height", "angle"];
    return ["speed", "angle", "height"];
  }
  if (topic === "incline") {
    if (o === "finalSpeed" && (c === "le" || c === "eq") && goal.target <= 0) return ["friction", "angle"];
    if (extreme) return ["angle"];
    if (o === "finalSpeed") return ["angle", "friction", "v0", "length"];
    if (o === "time") return ["angle", "friction", "length", "v0"];
    if (o === "acceleration") return ["angle", "friction"];
    return ["friction", "length", "angle"];
  }
  if (topic === "collision") {
    if (o === "v1f") return extreme ? ["m2"] : ["m2", "restitution", "v1", "m1", "v2"];
    if (o === "v2f") return extreme ? ["m1"] : ["v1", "m1", "m2", "restitution", "v2"];
    if (o === "keLostPct") return ["restitution", "m2", "m1"];
    return ["restitution", "v1", "m2", "m1"];
  }
  if (o === "maxSpeed") return ["amplitude", "length"];
  return extreme ? ["length"] : ["length", "amplitude"];
}

function oneDMax(ctx, p) {
  const saved = ctx.goal;
  ctx.goal = { ...saved, comparator: "max", target: null };
  try { return oneD(ctx, p); } finally { ctx.goal = saved; }
}

// ---------- Rounding the answer to friendly numbers ----------

function roundSig(x, k, mode = "round") {
  if (x === 0 || !Number.isFinite(x)) return x;
  const d = k - 1 - Math.floor(Math.log10(Math.abs(x)));
  const f = 10 ** d;
  const r = Math[mode](x * f) / f;
  return Number(r.toPrecision(15));
}

/** Snap each changed value to the fewest significant figures (3..6) that still meet the goal. */
function snapValues(ctx, vals, exactValue, feasible) {
  const { goal, topic } = ctx;
  const out = { ...vals };
  const ok = (v) => {
    if (!feasible || goal.comparator === "max" || goal.comparator === "min") {
      return Math.abs(v - exactValue) <= 1e-3 * Math.max(Math.abs(exactValue), 0.01);
    }
    // A hit must also read as the target ("1 Hz", not "0.999 Hz").
    return satisfied(goal, v) && (goal.comparator !== "eq" || sig3(v) === sig3(goal.target));
  };
  for (const p of Object.keys(vals)) {
    const [lo, hi] = RANGES[topic][p];
    const x = vals[p];
    let snapped = null;
    for (let k = 3; k <= 6 && snapped === null; k++) {
      const modes = goal.comparator === "ge" || goal.comparator === "le" ? ["floor", "ceil"] : ["round"];
      const cands = modes.map((m) => Math.min(hi, Math.max(lo, roundSig(x, k, m))))
        .sort((a, b) => Math.abs(a - x) - Math.abs(b - x));
      for (const cnd of cands) if (ok(ctx.value({ ...out, [p]: cnd }))) { snapped = cnd; break; }
    }
    if (snapped !== null) out[p] = snapped;
  }
  return out;
}

// ---------- Sensitivity (central finite differences at the solution) ----------

function sensitivityAt(ctx, vals) {
  const { topic, goal } = ctx;
  const om = OUTCOME_META[topic][goal.outcome];
  const list = [];
  for (const p of ADJUSTABLE[topic]) {
    const meta = PARAM_META[topic][p];
    const c = coord(topic, p);
    const x = vals[p] ?? ctx.params[p];
    const h = 1e-4 * (c.log ? x : c.hi - c.lo);
    const xm = Math.max(c.lo, x - h), xp = Math.min(c.hi, x + h);
    if (xp <= xm) continue;
    const fm = ctx.value({ ...vals, [p]: xm }), fp = ctx.value({ ...vals, [p]: xp });
    const d = (fp - fm) / (xp - xm);
    if (!Number.isFinite(d)) continue;
    const step = meta.step(x);
    const delta = d * step;
    const amount = Math.abs(delta);
    const scale = Math.max(Math.abs(ctx.value(vals)), 1e-6);
    let text, say;
    if (amount < 1e-6 * scale || sig3(amount) === "0") {
      text = `The ${meta.label.toLowerCase()} has almost no effect on the ${om.label} here.`;
      say = "";
    } else {
      const verb = om.signed ? (delta > 0 ? "raises" : "lowers") : (delta > 0 ? "adds" : "removes");
      text = om.signed
        ? `Each extra ${meta.stepText(x)} ${verb} the ${om.label} by ${shown(amount, om.unit)}.`
        : `Each extra ${meta.stepText(x)} ${verb} ${shown(amount, om.unit)} of ${om.label}.`;
      say = `Each extra ${meta.stepSay(x)} ${om.signed ? (delta > 0 ? "adds" : "subtracts") : verb} about ${spoken(amount, om.unit)}.`;
    }
    list.push({ param: p, label: meta.label, perUnit: d, unit: `${om.unit || "units"} per ${meta.unit || "unit"}`, step, text, say });
  }
  return list;
}

// ---------- Spoken goal phrases ----------

const EXTREME = {
  projectile: {
    range: ["get the longest range", "get the shortest range"],
    flightTime: ["stay in the air as long as possible", "spend the least time in the air"],
    maxHeight: ["go as high as possible", "keep it as low as possible"],
    impactSpeed: ["land as fast as possible", "land as gently as possible"],
  },
  incline: {
    acceleration: ["get the biggest acceleration", "get the smallest acceleration"],
    finalSpeed: ["reach the bottom as fast as possible", "reach the bottom as slowly as possible"],
    time: ["take as long as possible", "reach the bottom as quickly as possible"],
    heat: ["make as much heat as possible", "make as little heat as possible"],
  },
  collision: {
    v1f: ["send the red cart off as fast as possible", "get the lowest red cart velocity"],
    v2f: ["send the blue cart off as fast as possible", "get the slowest blue cart"],
    keLost: ["lose as much energy as possible", "lose as little energy as possible"],
    keLostPct: ["lose as much energy as possible", "lose as little energy as possible"],
  },
  pendulum: {
    period: ["get the longest period", "get the shortest period"],
    frequency: ["swing as often as possible", "swing as rarely as possible"],
    maxSpeed: ["swing as fast as possible", "swing as slowly as possible"],
  },
};

function goalPhrase(goal) {
  const { topic, outcome: o, comparator: c, target: T } = goal;
  if (c === "max" || c === "min") return EXTREME[topic][o][c === "max" ? 0 : 1];
  const u = OUTCOME_META[topic][o].unit;
  const pre = c === "ge" ? "at least " : c === "le" ? "at most " : "";
  const V = spoken(T, u);
  switch (`${topic}.${o}`) {
    case "projectile.range": return c === "le" ? `land within ${V}` : `land ${pre}${V} away`;
    case "projectile.flightTime": return `stay in the air for ${pre}${V}`;
    case "projectile.maxHeight": return `reach ${pre}${V} high`;
    case "projectile.impactSpeed": return `land at ${pre}${V}`;
    case "incline.acceleration": return `accelerate at ${pre}${V}`;
    case "incline.finalSpeed": return T <= 0 && c !== "ge" ? "stop the block on the ramp" : `reach the bottom at ${pre}${V}`;
    case "incline.time": return `reach the bottom in ${pre}${V}`;
    case "incline.heat": return `make ${pre}${V} of heat`;
    case "collision.v1f":
    case "collision.v2f": {
      const cart = o === "v1f" ? "red" : "blue";
      if (T === 0 && c === "eq") return `stop the ${cart} cart dead`;
      return T < 0 ? `bounce the ${cart} cart back at ${pre}${spoken(-T, u)}` : `send the ${cart} cart off at ${pre}${V}`;
    }
    case "collision.keLost": return `lose ${pre}${V}`;
    case "collision.keLostPct": return T === 50 && c === "eq" ? "lose half the kinetic energy" : `lose ${pre}${num(T)} percent of the kinetic energy`;
    case "pendulum.period": return `get a period of ${pre}${V}`;
    case "pendulum.frequency":
      if (c === "eq" && T === 1) return "swing once per second";
      if (c === "eq" && T === 2) return "swing twice per second";
      return `swing ${pre}${num(T)} times per second`;
    case "pendulum.maxSpeed": return `reach ${pre}${V} at the bottom`;
    default: return `get a ${OUTCOME_META[topic][o].label} of ${pre}${V}`;
  }
}

function goalText(goal) {
  const om = OUTCOME_META[goal.topic][goal.outcome];
  if (goal.comparator === "max") return `maximize ${om.label}`;
  if (goal.comparator === "min") return `minimize ${om.label}`;
  const op = { eq: "=", ge: "≥", le: "≤" }[goal.comparator];
  return `${om.label} ${op} ${shown(goal.target, om.unit)}`;
}

const paramSay = (topic, p, x) => spoken(x, PARAM_META[topic][p].unit);

// ---------- Goal detection ----------

const VERBS = "land|lands|reach|reaches|hit|hits|stop|stops|take|takes|last|lasts|go|goes|fly|flies|travel|travels|stay|stays|swing|swings|leave|leaves|bounce|bounces|come|comes|lose|loses|be|end up|arrive|arrives|tick|ticks|oscillate|spend|hang|accelerate|accelerates|slide|slides|roll|rolls|bounce back|rebound";
const TRIGGERS = {
  make: new RegExp(`\\b(?:make|get) (?:it|them|sure (?:it|the \\w+)|the \\w+(?: \\w+)?) (?:to )?(?:\\w+ ){0,3}?(?:${VERBS})\\b`),
  want: new RegExp(`\\b(?:i want|i need|i'd like|i would like|we want|we need|let's get|lets get|i wanna) (?:it|them|the \\w+(?: \\w+)?)? ?(?:\\w+ ){0,4}?(?:to )?(?:${VERBS}|in the air)\\b`),
  needTo: new RegExp(`\\b(?:need|needs|have|has|got) to (?:${VERBS})\\b`),
  what: new RegExp(`\\b(?:what|which) (?:\\w+ ){0,2}?(?:angle|speed|velocity|length|friction|mass|height|gravity|restitution|amplitude|planet|push|coefficient|string|weight|tilt|bounciness) (?:\\w+ ){0,3}?(?:gets?|gives?|makes?|lands?|hits?|reach\\w*|stops?|holds?|keeps?|lets?|works?|would|will|should|do (?:i|we|you) need|does it need|is needed|needed|produces?|results? in|goes)\\b`),
  how: /\bhow (?:fast|hard|steep|high|tall|long|heavy|massive|much|rough|slippery|bouncy|big|far back|strong|light) (?:\w+ ){0,3}?(?:do|does|should|would|must|will|has|have|need|needs)\b/,
  so: /\bso (?:that|it|the)\b|\bin order to\b/,
  exactly: /\bexactly\b/,
  rate: /\b(?:once|twice|thrice|\d+(?:\.\d+)? times) (?:per|a|each|every) second\b|\bonce every\b/,
  dead: /\bstops? dead\b|\bdead stop\b|\bstop completely\b|\bstops? (?:it|the \w+(?: \w+)?) (?:on|from)\b/,
  rel: /\b(?:twice|half|three times|triple|double|\d+(?:\.\d+)? times) as (?:far|high|long)\b|\b(?:double|triple|half|halve) the (?:range|distance|height|period|flight time|air time|time|frequency)\b|\b(?:in |take |takes )half the time\b/,
  extreme: /\bmaximi[sz]e\b|\bminimi[sz]e\b|\bas (?:far|high|long|fast|short|little|much|quick|quickly|slow|slowly|low|gently) (?:\w+ ){0,2}?as possible\b|\b(?:best|optimal|optimum) angle\b/,
  lose: /\blos(?:e|es|ing) (?:half|exactly|only|just|a third|a quarter|all|no|none|\d)/,
  setOutcome: /\b(?:set|change|make|put|adjust) (?:the |its )?(?:period|frequency|range|flight time|air time|hang time|time in the air|max(?:imum)? height|peak height|final speed|landing speed|impact speed|speed at the bottom|acceleration) (?:to|=|equal|of|at|be|exactly)\b/,
};

const TOPIC_HINTS = {
  projectile: [[2, /\b(lands?|landing|launch\w*|throw\w*|thrown|threw|toss\w*|kick\w*|shoot|fire|range|in the air|air ?time|hang time|flight|projectile|cannon\w*|ball|arrow|away|downrange|far|farther|further|farthest|furthest)\b/], [1, /\b(high|higher|height|peak|apex|hit|reach)\b/]],
  incline: [[2, /\b(ramps?|incline\w*|slopes?|block|bottom|slides?|sliding|slid|friction\w*|sled|crate)\b/], [1, /\b(box|hill|holds?)\b/]],
  collision: [[2, /\b(carts?|red|blue|collision|collides?|crash\w*|kinetic energy|restitution|elastic|inelastic|stops? dead|bounce back|rebound\w*)\b/], [1, /\b(energy|leave|leaves|after)\b/]],
  pendulum: [[2, /\b(pendulums?|swings?|swinging|period|frequency|oscillat\w*|string|bob|hz|hertz|per second|tick\w*)\b/]],
};

const NUMU = /(-?\d+(?:\.\d+)?)\s*(mps2|mps|meters|seconds?|secs?|s|hz|hertz|%|percent|joules?|j|degrees|kg|newtons)(?![a-z0-9])/g;
const KIND = {
  mps2: "acc", mps: "vel", meters: "len", second: "time", seconds: "time", sec: "time", secs: "time", s: "time",
  hz: "freq", hertz: "freq", "%": "pct", percent: "pct", joule: "energy", joules: "energy", j: "energy",
  degrees: "deg", kg: "mass", newtons: "force",
};
function quantities(t) {
  const out = [];
  for (const m of t.matchAll(NUMU)) out.push({ value: +m[1], kind: KIND[m[2]], index: m.index, end: m.index + m[0].length });
  return out;
}

const GE_BEFORE = /(?:at least|or more|more than|over|above|no less than|beyond|past|farther than|further than|higher than|longer than|faster than|minimum of)\s*$/;
const LE_BEFORE = /(?:at most|less than|under|below|no more than|within|no farther than|no further than|shorter than|lower than|slower than|maximum of|max of|up to|no higher than|no longer than)\s*$/;
const GE_AFTER = /^\s*(?:\w+\s+)?(?:or more|or higher|or longer|or farther|or further|or faster|or above|plus)\b/;
const LE_AFTER = /^\s*(?:\w+\s+)?(?:or less|or lower|or shorter|or closer|or slower|or under|or below|or fewer)\b/;
function comparatorAt(t, q) {
  const before = t.slice(Math.max(0, q.index - 24), q.index);
  const after = t.slice(q.end, q.end + 20);
  if (GE_BEFORE.test(before) || GE_AFTER.test(after)) return "ge";
  if (LE_BEFORE.test(before) || LE_AFTER.test(after)) return "le";
  return "eq";
}
const found = (outcome, target, comparator = "eq", extra = {}) => ({ outcome, target, comparator, ...extra });
const fromQ = (t, outcome, q, sign = 1) => found(outcome, sign * q.value, comparatorAt(t, q));

const FACTOR = "(twice|double|triple|thrice|half|halve|a third|one third|a quarter|one quarter|three times|four times|(\\d+(?:\\.\\d+)?) times)";
function factorWord(w, n) {
  if (n !== undefined) return +n;
  return { twice: 2, double: 2, triple: 3, thrice: 3, "three times": 3, "four times": 4, half: 0.5, halve: 0.5, "a third": 1 / 3, "one third": 1 / 3, "a quarter": 0.25, "one quarter": 0.25 }[w];
}
const REL_RE = new RegExp(`\\b${FACTOR}\\s+(?:as\\s+(far|high|long|fast|quick|quickly|slow|slowly|often)|the\\s+((?:flight |air |hang )?time|range|distance|height|period|frequency|speed at the bottom|landing speed|acceleration|heat|energy lost))\\b`);
const PCT_REL = /(?<!\d)(\d+(?:\.\d+)?) ?(?:%|percent) (farther|further|longer|higher|more|less|shorter|lower|faster|slower)\b/;
/** "twice as far", "half the time", "20% farther" → { factor, word }. */
function relativeOf(t) {
  const m = t.match(REL_RE);
  if (m) return { factor: factorWord(m[1], m[2]), word: m[3] ?? m[4] };
  const p = t.match(PCT_REL);
  if (p) {
    const up = /farther|further|longer|higher|more|faster/.test(p[2]);
    return { factor: 1 + (up ? 1 : -1) * (+p[1] / 100), word: { farther: "far", further: "far", higher: "high", longer: "long", shorter: "long", lower: "high", faster: "fast", slower: "slow" }[p[2]] ?? p[2] };
  }
  return null;
}

const HEIGHT_CTX = /\b(high|height|peak|apex|altitude|tall|up)\b/;
const OUTCOME_FINDERS = {
  projectile(t, qs) {
    if (/\b(as far as (?:possible|it can)|farthest|furthest|max(?:imum)? (?:range|distance)|longest (?:range|distance|throw)|maximi[sz]e (?:the |its )?(?:range|distance)|(?:best|optimal|optimum) angle|most distance)\b/.test(t)) return found("range", null, "max");
    if (/\b(shortest range|min(?:imum)? range|minimi[sz]e (?:the |its )?range)\b/.test(t)) return found("range", null, "min");
    if (/\b(as high as possible|highest|max(?:imum)? height|maximi[sz]e (?:the |its )?height)\b/.test(t)) return found("maxHeight", null, "max");
    if (/\b(as long as possible|longest (?:time|flight|hang time|air time)|max(?:imum)? (?:flight|air|hang) time|maximi[sz]e (?:the )?(?:flight|air|hang) time)\b/.test(t)) return found("flightTime", null, "max");
    const rel = relativeOf(t);
    if (rel) {
      if (/^(far|range|distance)$/.test(rel.word)) return found("range", null, "eq", { factor: rel.factor });
      if (/^(high|height)$/.test(rel.word)) return found("maxHeight", null, "eq", { factor: rel.factor });
      if (/time$/.test(rel.word) || (rel.word === "long" && /\b(air|flight|stay up|hang|time)\b/.test(t))) return found("flightTime", null, "eq", { factor: rel.factor });
      return null;
    }
    const time = qs.find((q) => q.kind === "time");
    if (time) return fromQ(t, "flightTime", time);
    const vel = qs.find((q) => q.kind === "vel");
    if (vel && /\b(lands?|landing|hits?|hitting|impact|strikes?|ground|touch(?:es)? down)\b/.test(t)) return fromQ(t, "impactSpeed", vel);
    const len = qs.filter((q) => q.kind === "len" && !isLaunchHeight(t, q));
    if (len.length) {
      const q = len[len.length - 1];
      const around = t.slice(Math.max(0, q.index - 22), q.end + 14);
      return fromQ(t, HEIGHT_CTX.test(around) && !/\baway\b/.test(around) ? "maxHeight" : "range", q);
    }
    return null;
  },
  incline(t, qs) {
    const vel = qs.find((q) => q.kind === "vel");
    if (!vel && /\b(stops?|stopped|stay put|stays put|stay still|holds? (?:it|the \w+)|keeps? (?:it|the \w+) (?:still|from)|from sliding|not (?:move|slide)|doesn't (?:move|slide)|never reach\w*|stationary|stop dead)\b/.test(t)) {
      return found("finalSpeed", 0, "le");
    }
    if (/\b(as fast as possible|fastest|max(?:imum)? speed|maximi[sz]e (?:the )?speed)\b/.test(t)) return found("finalSpeed", null, "max");
    if (/\b(as quick(?:ly)? as possible|quickest|shortest time|fastest time|min(?:imum)? time|minimi[sz]e (?:the )?time)\b/.test(t)) return found("time", null, "min");
    if (/\b(as slow(?:ly)? as possible|longest time|maximi[sz]e (?:the )?time)\b/.test(t)) return found("time", null, "max");
    if (/\b(max(?:imum)? acceleration|maximi[sz]e (?:the )?acceleration)\b/.test(t)) return found("acceleration", null, "max");
    if (/\b(as much heat as possible|max(?:imum)? heat|maximi[sz]e (?:the )?heat)\b/.test(t)) return found("heat", null, "max");
    if (/\b(as little heat as possible|min(?:imum)? heat|minimi[sz]e (?:the )?heat)\b/.test(t)) return found("heat", null, "min");
    const rel = relativeOf(t);
    if (rel) {
      if (/time$/.test(rel.word) || (rel.word === "long" && /\b(take|takes|time|get there)\b/.test(t))) return found("time", null, "eq", { factor: rel.factor });
      if (rel.word === "speed at the bottom") return found("finalSpeed", null, "eq", { factor: rel.factor });
      if (rel.word === "acceleration") return found("acceleration", null, "eq", { factor: rel.factor });
      if (rel.word === "heat") return found("heat", null, "eq", { factor: rel.factor });
      return null;
    }
    if (vel) return fromQ(t, "finalSpeed", vel);
    const acc = qs.find((q) => q.kind === "acc");
    if (acc) return fromQ(t, "acceleration", acc);
    const time = qs.find((q) => q.kind === "time");
    if (time) return fromQ(t, "time", time);
    const en = qs.find((q) => q.kind === "energy");
    if (en) return fromQ(t, "heat", en);
    return null;
  },
  collision(t, qs) {
    const pct = qs.find((q) => q.kind === "pct");
    const energyWords = /\b(los[et]|loses|losing|loss|energy|ke)\b/;
    if (/\blos\w* as much (?:kinetic )?energy as possible|\bmaximi[sz]e (?:the )?(?:kinetic )?energy (?:lost|loss)|\bmax(?:imum)? (?:kinetic )?energy (?:lost|loss)/.test(t)) return found("keLostPct", null, "max");
    if (/\blos\w* as little (?:kinetic )?energy as possible|\bminimi[sz]e (?:the )?(?:kinetic )?energy (?:lost|loss)|\bmin(?:imum)? (?:kinetic )?energy (?:lost|loss)/.test(t)) return found("keLostPct", null, "min");
    if (pct && energyWords.test(t)) return fromQ(t, "keLostPct", pct);
    const share = t.match(/\blos\w* (?:exactly |only |just )?(half|a third|one third|a quarter|one quarter|all|none|no)\b(?: (?:of )?(?:the |its |their )?(?:kinetic )?energy)?/);
    if (share && /\benergy\b/.test(t)) {
      return found("keLostPct", { half: 50, "a third": 100 / 3, "one third": 100 / 3, "a quarter": 25, "one quarter": 25, all: 100, none: 0, no: 0 }[share[1]]);
    }
    const keep = t.match(/\bkeep (?:only )?(half|a third|a quarter|all)(?: of)? (?:the |its )?(?:kinetic )?energy\b/);
    if (keep) return found("keLostPct", { half: 50, "a third": 200 / 3, "a quarter": 75, all: 0 }[keep[1]]);
    const en = qs.find((q) => q.kind === "energy");
    if (en && energyWords.test(t)) return fromQ(t, "keLost", en);
    const vel = qs.find((q) => q.kind === "vel");
    const stop = t.match(/\b(stops? dead|dead stop|stops?|stand still|stands still|at rest|freeze|halt|come to rest|comes to rest|not move|motionless|stay put|stays put)\b/);
    const anchor = vel ? vel.index : stop ? stop.index : -1;
    if (anchor < 0) return null;
    const cart = cartBefore(t, anchor);
    const outcome = cart === "blue" ? "v2f" : "v1f";
    if (vel) {
      const back = /\b(back|backwards?|reverse|rebound\w*|to the left|leftward)\b/.test(t);
      const q = { ...vel, value: back ? -Math.abs(vel.value) : vel.value };
      return fromQ(t, outcome, q);
    }
    return found(outcome, 0);
  },
  pendulum(t, qs) {
    if (/\b(longest period|max(?:imum)? period|maximi[sz]e (?:the )?period|as slow(?:ly)? as possible|slowest)\b/.test(t)) return found("period", null, "max");
    if (/\b(shortest period|min(?:imum)? period|minimi[sz]e (?:the )?period)\b/.test(t)) return found("period", null, "min");
    if (/\b(as fast as possible|fastest|max(?:imum)? speed|maximi[sz]e (?:the )?speed)\b/.test(t)) return found("maxSpeed", null, "max");
    const rate = t.match(/\b(once|twice|thrice|(\d+(?:\.\d+)?) times) (?:per|a|each|every) second\b/);
    if (rate) return found("frequency", rate[2] !== undefined ? +rate[2] : { once: 1, twice: 2, thrice: 3 }[rate[1]]);
    const every = t.match(/\bevery (\d+(?:\.\d+)?) ?(?:seconds?|secs?|s)\b/);
    if (every) return found("period", +every[1]);
    const rel = relativeOf(t);
    if (rel) {
      if (rel.word === "period" || ((rel.word === "long" || /^slow/.test(rel.word)) && /\b(period|swing\w*|take|takes|time|oscillat\w*|tick\w*)\b/.test(t))) return found("period", null, "eq", { factor: rel.factor });
      if (rel.word === "frequency" || ((/^(fast|quick|quickly|often)$/.test(rel.word)) && /\b(swing\w*|oscillat\w*|tick\w*)\b/.test(t))) return found("frequency", null, "eq", { factor: rel.factor });
      return null;
    }
    const fq = qs.find((q) => q.kind === "freq");
    if (fq) return fromQ(t, "frequency", fq);
    const vel = qs.find((q) => q.kind === "vel");
    if (vel) return fromQ(t, "maxSpeed", vel);
    const time = qs.find((q) => q.kind === "time");
    if (time) return fromQ(t, "period", time);
    const bare = t.match(/\b(period|frequency) (?:of |to |= |exactly |be |is |at |equal to )*(\d+(?:\.\d+)?)\b/);
    if (bare) return found(bare[1], +bare[2]);
    return null;
  },
};

function isLaunchHeight(t, q) {
  const before = t.slice(Math.max(0, q.index - 14), q.index);
  const after = t.slice(q.end, q.end + 34);
  return /\bfrom (?:a |an |the )?$|\boff (?:a |an |the )?$/.test(before)
    || /^\s*(?:\w+\s+)?(?:cliff|building|tower|platform|table|bridge|roof|ledge|balcony|wall)\b|^\s*(?:tall|high) (?:\w+\s+)?(?:cliff|building|tower|platform|table|bridge|roof|ledge|balcony|wall)\b|^\s*up\b/.test(after);
}

function cartBefore(t, index) {
  const re = /\b(red|blue|first|second|other|target)\b/g;
  let last = null, firstAfter = null;
  for (const m of t.matchAll(re)) {
    const c = /red|first/.test(m[1]) ? "red" : "blue";
    if (m.index < index) last = c; else if (!firstAfter) firstAfter = c;
  }
  return last ?? firstAfter ?? "red";
}

function goalTopic(t, current, qs) {
  const scores = {};
  const hits = (re) => new Set(t.match(new RegExp(re.source, "g")) ?? []).size; // distinct words matched
  for (const topic of TOPICS) scores[topic] = TOPIC_HINTS[topic].reduce((s, [w, re]) => s + w * hits(re), 0);
  if (qs.some((q) => q.kind === "freq")) scores.pendulum += 2;
  if (qs.some((q) => q.kind === "pct")) scores.collision += 1;
  if (qs.some((q) => q.kind === "acc")) scores.incline += 1;
  if (current) scores[current] += 1;
  const best = Math.max(...Object.values(scores));
  if (best <= 0) return current;
  if (current && scores[current] === best) return current;
  return TOPICS.find((k) => scores[k] === best);
}

// Phrases that name the parameter to change, and per-topic words for each parameter.
const CONTROL = [
  /\b(?:by|through|via|only|just)\s+(?:changing|adjusting|varying|tweaking|altering|raising|lowering|increasing|decreasing|moving|using)\s+((?:\w+\s+){0,3}\w+)/g,
  /\b(?:change|changing|adjust|adjusting|vary|varying|tweak|tweaking|alter|altering|use|using|pick|choose|set|setting)\s+(?:only\s+|just\s+)?(?:the\s+|its\s+|a\s+)?((?:\w+\s+){0,2}\w+)/g,
  /\b(?:what|which)\s+((?:\w+\s+){0,2}?(?:angle|speed|velocity|length|friction|mass|height|gravity|restitution|amplitude|push|planet|weight|coefficient|string|tilt|bounciness)(?:\s+\w+){0,4})/g,
  /\bhow\s+((?:fast|hard|steep|high|tall|long|heavy|massive|much \w+|rough|slippery|bouncy|big|far back|strong|light)(?:\s+\w+){0,5})/g,
];
const FIXED = [
  /\b(?:keep(?:ing)?|without changing|don't change|dont change|do not change|not changing|hold(?:ing)?)\s+(?:the\s+|its\s+)?((?:\w+\s+){0,2}\w+)/g,
  /\bleave\s+(?:the\s+|its\s+)((?:\w+\s+){0,2}?\w+)\s+(?:alone|as is|the same)\b/g,
];

const PARAM_WORDS = {
  projectile: {
    speed: /\b(speed|fast|hard|velocity|harder|faster)\b/,
    angle: /\b(angle|steep|aim|tilt|elevation)\b/,
    height: /\b(height|high|tall|cliff|platform)\b/,
    gravity: /\b(gravity|planet|g)\b/,
  },
  incline: {
    angle: /\b(angle|steep|steeper|tilt|slope|incline)\b/,
    friction: /\b(friction|mu|rough|slippery|grip|coefficient)\b/,
    length: /\b(length|long)\b/,
    v0: /\b(push|starting speed|initial speed|start speed|v0|fast|hard|shove|speed)\b/,
    gravity: /\b(gravity|planet|g)\b/,
  },
  pendulum: {
    length: /\b(length|long|string|rope|cord)\b/,
    amplitude: /\b(amplitude|angle|release|pull\w*|far back|degrees|high)\b/,
    gravity: /\b(gravity|planet|g)\b/,
  },
};

function paramsIn(topic, text, outcome) {
  if (!text) return [];
  if (topic === "collision") {
    const out = [];
    const red = /\b(red|first|cart a)\b/.test(text), blue = /\b(blue|second|other|target|cart b)\b/.test(text);
    const massDefault = outcome === "v2f" ? ["m1", "m2"] : ["m2", "m1"];
    if (/\b(mass|heavy|heavier|massive|weight|weigh|light|lighter|kg)\b/.test(text)) {
      out.push(...(red && !blue ? ["m1"] : blue && !red ? ["m2"] : massDefault));
    }
    if (/\b(speed|fast|velocity|hard|quick|quickly)\b/.test(text)) out.push(blue && !red ? "v2" : "v1");
    if (/\b(restitution|bounc\w*|elastic\w*|sticky|stick)\b/.test(text)) out.push("restitution");
    return [...new Set(out)];
  }
  return Object.entries(PARAM_WORDS[topic]).filter(([, re]) => re.test(text)).map(([p]) => p);
}

function captures(t, regexes) {
  const out = [];
  for (const re of regexes) for (const m of t.matchAll(re)) out.push(m[1]);
  return out.join(" | ");
}

/** Detect a desired-outcome request. null if the utterance isn't a goal. */
export function detectGoal(utterance, scene) {
  if (typeof utterance !== "string" || !utterance.trim()) return null;
  const t = normalize(utterance);
  const fired = Object.entries(TRIGGERS).filter(([, re]) => re.test(t)).map(([k]) => k);
  if (!fired.length) return null;
  const current = TOPICS.includes(scene?.type) ? scene.type : null;
  const qs = quantities(t);
  const topic = goalTopic(t, current, qs);
  if (!topic) return null;
  const f = OUTCOME_FINDERS[topic](t, qs);
  if (!f) return null;
  if ((f.comparator === "eq" || f.comparator === "ge" || f.comparator === "le") && f.factor === undefined && !Number.isFinite(f.target)) return null;

  const fixedText = captures(t, FIXED);
  const fixed = paramsIn(topic, fixedText, f.outcome).filter((p) => ADJUSTABLE[topic].includes(p));
  const controlText = captures(t, CONTROL);
  let adjust = paramsIn(topic, controlText, f.outcome).filter((p) => ADJUSTABLE[topic].includes(p) && !fixed.includes(p));
  // A bare "how long does it take ..." is a question, not a goal: the "how ..." form must name a parameter.
  if (fired.every((k) => k === "how") && !adjust.length) return null;

  // Values the student states alongside the goal ("at 30 degrees, what speed lands it 50 m away").
  const preset = {};
  const deg = qs.find((q) => q.kind === "deg");
  const angleParam = topic === "pendulum" ? "amplitude" : topic === "collision" ? null : "angle";
  if (deg && angleParam && !adjust.includes(angleParam)) preset[angleParam] = deg.value;
  if (topic === "projectile" && f.outcome !== "impactSpeed" && !adjust.includes("speed")) {
    const v = qs.find((q) => q.kind === "vel");
    if (v) preset.speed = v.value;
  }
  if (topic === "projectile" && !adjust.includes("height")) {
    const h = qs.find((q) => q.kind === "len" && isLaunchHeight(t, q));
    if (h) preset.height = h.value;
  }
  for (const [p, v] of Object.entries(preset)) {
    const [lo, hi] = RANGES[topic][p];
    preset[p] = Math.min(hi, Math.max(lo, v));
    if (!fixed.includes(p)) fixed.push(p);
  }
  adjust = adjust.filter((p) => !fixed.includes(p));

  let target = f.target;
  if (f.factor !== undefined) {
    const base = baseScene(scene, topic, preset);
    const now = outcomeOf(topic, f.outcome, solve(base));
    if (!Number.isFinite(now)) return null;
    target = f.factor * now;
  }
  const goal = {
    topic, outcome: f.outcome, comparator: f.comparator,
    target: f.comparator === "max" || f.comparator === "min" ? null : target,
    adjust, text: "", utterance: utterance.trim(), fixed, preset,
  };
  if (f.factor !== undefined) goal.factor = f.factor;
  goal.text = goalText(goal);
  return goal;
}

// ---------- Solving ----------

function baseScene(scene, topic, preset = {}) {
  const s = scene && typeof scene === "object" ? cloneScene({ type: topic, ...scene }) : { type: topic };
  s.type = topic;
  const clean = sanitizeScene(s, s);
  clean[topic] = { ...clean[topic], ...preset };
  return sanitizeScene(clean, clean);
}

function validGoal(goal) {
  if (!goal || !GOAL_OUTCOMES[goal.topic]?.includes(goal.outcome)) return "That isn't a goal I can solve for.";
  if (!COMPARATORS.includes(goal.comparator ?? "eq")) return "Unknown comparison.";
  const c = goal.comparator ?? "eq";
  if (c !== "max" && c !== "min" && !Number.isFinite(goal.target)) return "The goal needs a target number.";
  return null;
}

/** Constrained optimization: find params within RANGES that meet the goal, changing as little as possible. */
export function solveGoal(goal, scene, _opts = {}) {
  const bad = validGoal(goal);
  const topic = GOAL_OUTCOMES[goal?.topic] ? goal.topic : TOPICS.includes(scene?.type) ? scene.type : "projectile";
  const startScene = baseScene(scene, topic);
  if (bad) {
    return {
      ok: false, goal, topic, scene: startScene, changed: [], achieved: NaN, achievedText: "", error: NaN,
      method: "none", iterations: 0, sensitivity: [], say: "Sorry, I couldn't turn that into a goal.", reason: bad,
    };
  }
  goal = {
    ...goal, comparator: goal.comparator ?? "eq",
    adjust: (goal.adjust ?? []).filter((p) => ADJUSTABLE[topic].includes(p)),
    fixed: (goal.fixed ?? []).filter((p) => ADJUSTABLE[topic].includes(p)),
    preset: goal.preset ?? {},
  };
  const base = baseScene(scene, topic, goal.preset);
  const params = base[topic];
  let evals = 0;
  const ctx = {
    goal, topic, params,
    value: (over) => { evals++; return outcomeOf(topic, goal.outcome, solve({ type: topic, [topic]: { ...params, ...over } })); },
  };
  const om = OUTCOME_META[topic][goal.outcome];
  const cmp = goal.comparator;
  const extreme = cmp === "max" || cmp === "min";
  const presetChanges = Object.keys(goal.preset).filter((p) => startScene[topic][p] !== params[p]);

  const build = (vals, info) => {
    const exact = ctx.value(vals);
    const snapped = Object.keys(vals).length ? snapValues(ctx, vals, exact, info.feasible) : {};
    const final = { ...params, ...snapped };
    const outScene = sanitizeScene({ ...cloneScene(base), type: topic, [topic]: final }, base);
    const achieved = outcomeOf(topic, goal.outcome, solve(outScene));
    const error = missOf(goal, achieved);
    const ok = info.feasible && (extreme || satisfied(goal, achieved));
    const changed = [];
    for (const p of [...presetChanges, ...Object.keys(snapped)]) {
      const from = startScene[topic][p], to = outScene[topic][p];
      if (changed.some((c) => c.param === p) || Math.abs(to - from) <= 1e-12 * Math.max(1, Math.abs(from))) continue;
      changed.push({ param: p, label: PARAM_META[topic][p].label, unit: PARAM_META[topic][p].unit, from, to });
    }
    const sens = sensitivityAt(ctx, Object.fromEntries(Object.keys(snapped).map((p) => [p, snapped[p]])));
    const chosen = Object.keys(snapped).filter((p) => changed.some((c) => c.param === p));
    sens.sort((a, b) => (chosen.includes(b.param) ? 1 : 0) - (chosen.includes(a.param) ? 1 : 0));
    const sol = {
      ok, goal, topic, scene: outScene, changed,
      achieved, achievedText: Number.isFinite(achieved) ? shown(achieved, om.unit) : topic === "collision" ? "They never meet" : "Not reached",
      error: extreme ? 0 : error,
      method: info.method, iterations: info.iters, evaluations: evals,
      sensitivity: sens.map(({ say, ...rest }) => rest),
      say: "",
    };
    if (info.alts?.length) sol.alternatives = info.alts.map((x) => ({ param: chosen[0], value: roundSig(x, 3) }));
    const moved = chosen.map((p) => ({ p, x: outScene[topic][p], from: startScene[topic][p] }));
    if (!ok) {
      // Name the searched parameters even when their best value is the current one ("the best angle is 45°").
      const searched = moved.length ? moved : (info.searched ?? []).map((p) => ({ p, x: outScene[topic][p], from: startScene[topic][p] }));
      sol.reason = reasonFor(ctx, searched, achieved);
    }
    sol.say = sayFor(ctx, sol, moved, info, sens);
    return sol;
  };

  // Already there?
  const now = ctx.value({});
  if (!extreme && satisfied(goal, now)) {
    return build({}, { feasible: true, method: "none (already satisfied)", iters: 0, already: true });
  }

  const named = goal.adjust.filter((p) => !goal.fixed.includes(p));
  const defaults = defaultOrder(ctx).filter((p) => !goal.fixed.includes(p));
  const primary = named.length ? named : extreme ? defaults.slice(0, 1) : defaults.slice(0, 2);
  if (!primary.length) {
    return build({}, { feasible: false, method: "none (every parameter is fixed)", iters: 0 });
  }
  const tried = new Map();
  const attempt = (p) => { if (!tried.has(p)) tried.set(p, oneD(ctx, p)); return tried.get(p); };

  if (extreme) {
    let best = null;
    for (const p of primary) {
      const r = attempt(p);
      if (!best || (cmp === "max" ? r.value > best.value : r.value < best.value)) best = r;
    }
    return build({ [best.p]: best.x }, { feasible: true, method: best.method, iters: best.iters });
  }

  for (const p of primary) {
    const r = attempt(p);
    if (r.feasible) return build({ [p]: r.x }, { feasible: true, method: r.method, iters: r.iters, alts: r.alts, single: p });
  }

  // 2-D: the two parameters that got closest on their own.
  const pool = named.length >= 2 ? named : named.length === 1 ? [] : defaults;
  let bestTwo = null;
  if (pool.length >= 2) {
    const ranked = pool.map((p, i) => ({ p, i, miss: missOf(goal, attempt(p).value) }))
      .sort((a, b) => (a.miss - b.miss) || a.i - b.i);
    const pair = ranked.slice(0, 2).map((r) => r.p).sort((a, b) => pool.indexOf(a) - pool.indexOf(b));
    bestTwo = twoD(ctx, pair);
    if (bestTwo.feasible) return build(bestTwo.vals, { feasible: true, method: bestTwo.method, iters: bestTwo.iters });
  }

  // Infeasible: report the closest achievable.
  let best = null;
  for (const r of tried.values()) if (!best || missOf(goal, r.value) < missOf(goal, best.value)) best = r;
  let sol;
  if (bestTwo && missOf(goal, bestTwo.value) < missOf(goal, best.value) - 1e-9 * Math.max(1, Math.abs(goal.target))) {
    sol = build(bestTwo.vals, { feasible: false, method: bestTwo.method, iters: bestTwo.iters, searched: bestTwo.params });
  } else {
    sol = build({ [best.p]: best.x }, { feasible: false, method: best.method, iters: best.iters, searched: [best.p] });
  }
  // The student named a parameter that can't do it: would another one work?
  if (named.length && !_opts.noAlternative) {
    const alt = solveGoal({ ...goal, adjust: [], fixed: goal.fixed }, scene, { noAlternative: true });
    if (alt.ok && alt.changed.length) {
      const c = alt.changed.filter((x) => !named.includes(x.param) || alt.changed.length > 1)[0] ?? alt.changed[0];
      const hint = ` Changing the ${c.label.toLowerCase()} to ${spoken(c.to, c.unit)} would work.`;
      sol.reason += hint;
      sol.alternative = alt;
      if (wordCount(sol.say + hint) <= 35) sol.say += hint;
    }
  }
  return sol;
}

function reasonFor(ctx, moved, achieved) {
  const { goal, topic } = ctx;
  const om = OUTCOME_META[topic][goal.outcome];
  if (!Number.isFinite(achieved)) {
    return topic === "collision" ? "No allowed setting makes the carts collide and do that." : "No allowed setting gets there.";
  }
  const A = spoken(achieved, om.unit);
  const high = goal.comparator === "le" || (goal.comparator === "eq" && achieved > goal.target);
  const tail = high ? `the ${om.label} can't get below ${A}` : `the ${om.label} only reaches ${A}`;
  if (!moved.length) return `Nothing within the allowed ranges changes it: ${tail}.`;
  if (moved.length === 1) {
    const { p, x } = moved[0];
    const meta = PARAM_META[topic][p];
    const [lo, hi] = RANGES[topic][p];
    const V = paramSay(topic, p, x);
    if (Math.abs(x - hi) <= 1e-6 * (hi - lo)) return `Even at the top ${meta.label.toLowerCase()} of ${V}, ${tail}.`;
    if (Math.abs(x - lo) <= 1e-6 * (hi - lo)) return `Even at the lowest ${meta.label.toLowerCase()} of ${V}, ${tail}.`;
    return `The best ${meta.label.toLowerCase()} is ${V}, and even then ${tail}.`;
  }
  const parts = moved.map(({ p, x }) => `${PARAM_META[topic][p].label.toLowerCase()} ${paramSay(topic, p, x)}`);
  return `Even with ${parts.join(" and ")}, ${tail}.`;
}

function sayFor(ctx, sol, moved, info, sens) {
  const { goal, topic } = ctx;
  const om = OUTCOME_META[topic][goal.outcome];
  const A = spoken(sol.achieved, om.unit);
  const fit = (...parts) => {
    let out = parts[0];
    for (const p of parts.slice(1)) if (p && wordCount(`${out} ${p}`) <= 35) out = `${out} ${p}`;
    return out;
  };
  if (!sol.ok) return fit("That's out of reach.", sol.reason);
  if (info.already) return `Nothing to change: the ${om.label} is already ${A}.`;
  const g = goalPhrase(goal);
  if (!moved.length) {
    return goal.comparator === "max" || goal.comparator === "min"
      ? `It's already the best you can do here: the ${om.label} is ${A}.`
      : `Nothing to change: the ${om.label} is already ${A}.`;
  }
  const acts = moved.map(({ p, x, from }) => {
    const meta = PARAM_META[topic][p];
    const V = paramSay(topic, p, x);
    if (goal.comparator === "ge" || goal.comparator === "le") {
      return `use a ${meta.label.toLowerCase()} of ${x > from ? "at least" : "at most"} ${V}`;
    }
    return meta.act(V);
  });
  let core = `To ${g}, ${acts.join(" and ")}`;
  if (moved.length === 1 && info.alts?.length && goal.comparator === "eq") {
    const alt = info.alts[0];
    const altPhrase = `, or ${paramSay(topic, moved[0].p, alt)}`;
    if (wordCount(core + altPhrase) <= 26) core += altPhrase;
  }
  core += ".";
  if (goal.comparator === "max" || goal.comparator === "min") return fit(core, `The ${om.label} is then ${A}.`);
  const s = sens.find((x) => x.param === moved[0].p);
  return fit(core, goal.comparator === "eq" && s?.say ? s.say : "");
}

/** detectGoal + solveGoal; null if the utterance isn't a goal. */
export function reverseSolve(utterance, scene) {
  const goal = detectGoal(utterance, scene);
  return goal ? solveGoal(goal, scene) : null;
}
