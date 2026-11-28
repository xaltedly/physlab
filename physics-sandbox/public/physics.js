// Exact, closed-form physics for the four labs. No engine: every number on screen comes from these formulas.
// (The free-play Sandbox uses Matter.js and is deliberately qualitative.)

export const PLANETS = { Earth: 9.81, Moon: 1.62, Mars: 3.71, Jupiter: 24.79 };
export const TYPES = ["projectile", "incline", "collision", "pendulum", "sandbox"];
export const TOPIC_NAMES = {
  projectile: "Projectile", incline: "Ramp", collision: "Collision", pendulum: "Pendulum", sandbox: "Sandbox",
};

export const DEFAULTS = Object.freeze({
  projectile: Object.freeze({ speed: 20, angle: 45, height: 0, gravity: 9.81, planet: "Earth" }),
  incline: Object.freeze({ mass: 5, angle: 30, friction: 0.2, length: 4, v0: 0, gravity: 9.81, planet: "Earth" }),
  collision: Object.freeze({ m1: 2, v1: 3, m2: 1, v2: 0, restitution: 1 }),
  pendulum: Object.freeze({ length: 2, amplitude: 20, mass: 1, gravity: 9.81, planet: "Earth" }),
  sandbox: Object.freeze({ balls: 8, boxes: 3, ramp: true, bounciness: 0.6, gravity: 9.81, planet: "Earth" }),
});

export const DEFAULT_SCENE = Object.freeze({ type: "projectile", ...DEFAULTS });

/** Allowed range for every parameter: [min, max]. */
export const RANGES = {
  projectile: { speed: [0, 100], angle: [0, 90], height: [0, 200], gravity: [0.5, 30] },
  incline: { mass: [0.01, 1000], angle: [0, 80], friction: [0, 1.5], length: [0.1, 50], v0: [0, 30], gravity: [0.5, 30] },
  collision: { m1: [0.01, 5000], v1: [-50, 50], m2: [0.01, 5000], v2: [-50, 50], restitution: [0, 1] },
  pendulum: { length: [0.1, 50], amplitude: [1, 90], mass: [0.01, 100], gravity: [0.5, 30] },
  sandbox: { balls: [0, 60], boxes: [0, 30], bounciness: [0, 1], gravity: [0.5, 30] },
};

export const TRACK = { x1: 3, x2: 8, cartWidth: 0.8 }; // collision: starting centers (m) and cart width (m)

const clamp = (x, lo, hi, fallback) => {
  const n = typeof x === "string" && x.trim() === "" ? NaN : Number(x);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
};

export function planetFromGravity(g) {
  for (const [name, val] of Object.entries(PLANETS)) if (Math.abs(val - g) < 0.05) return name;
  return null;
}

export function cloneScene(s) {
  const out = { type: s.type };
  for (const t of TYPES) out[t] = { ...(s[t] ?? DEFAULTS[t]) };
  return out;
}

/** Validate + clamp any scene (from Claude or the offline parser). Missing or bad values fall back to `base`. */
export function sanitizeScene(s, base = DEFAULT_SCENE) {
  const out = { type: TYPES.includes(s?.type) ? s.type : TYPES.includes(base?.type) ? base.type : "projectile" };
  for (const t of TYPES) {
    const src = s?.[t] ?? {};
    const fb = { ...DEFAULTS[t], ...(base?.[t] ?? {}) };
    const o = {};
    for (const [k, [lo, hi]] of Object.entries(RANGES[t])) o[k] = clamp(src[k], lo, hi, clamp(fb[k], lo, hi, DEFAULTS[t][k]));
    if (t === "sandbox") {
      o.balls = Math.round(o.balls);
      o.boxes = Math.round(o.boxes);
      o.ramp = typeof src.ramp === "boolean" ? src.ramp : Boolean(fb.ramp);
    }
    if ("gravity" in o) o.planet = planetFromGravity(o.gravity) ?? "custom gravity";
    out[t] = o;
  }
  return out;
}

const RAD = Math.PI / 180;

/** Playback is compressed so no run takes longer than this many real seconds at 1x. */
export const MAX_PLAY_SECONDS = 8;

// ---------- Projectile ----------

export function solveProjectile({ speed, angle, height, gravity, planet }) {
  const th = angle * RAD;
  const vx = speed * Math.cos(th);
  const vy = speed * Math.sin(th);
  const g = gravity;
  const T = (vy + Math.sqrt(vy * vy + 2 * g * height)) / g;
  const vyEnd = vy - g * T;
  return {
    type: "projectile",
    speed, angle, height, g, planet,
    vx, vy,
    flightTime: T,
    range: vx * T,
    maxHeight: height + (vy * vy) / (2 * g),
    tApex: vy / g,
    impactSpeed: Math.sqrt(vx * vx + vyEnd * vyEnd),
    eventTime: T,
    duration: Math.max(T, 0.3) + 0.4,
  };
}

export function projectilePosition(sol, t) {
  const tt = Math.min(Math.max(t, 0), sol.flightTime);
  return [sol.vx * tt, Math.max(0, sol.height + sol.vy * tt - 0.5 * sol.g * tt * tt)];
}

// ---------- Ramp (block sliding down an incline) ----------

export function solveIncline({ mass: m, angle, friction: mu, length: L, v0, gravity: g, planet }) {
  const th = angle * RAD;
  const sin = Math.sin(th), cos = Math.cos(th);
  const normal = m * g * cos;
  const gravityAlong = m * g * sin;
  const kinetic = mu * normal;
  const aMoving = g * (sin - mu * cos);
  const base = { type: "incline", mass: m, angle, mu, length: L, v0, g, planet, normal, gravityAlong, rampHeight: L * sin };

  // Released from rest and friction can hold it: it never moves.
  if (v0 <= 1e-9 && aMoving <= 1e-9) {
    return {
      ...base, holds: true, moving: false, reachesBottom: false,
      acceleration: 0, frictionForce: gravityAlong, netForce: 0,
      time: Infinity, distance: 0, finalSpeed: 0,
      heat: 0, deltaPE: 0, ke0: 0, keFinal: 0,
      eventTime: Infinity, duration: 2.5,
    };
  }

  let time, distance, finalSpeed, reachesBottom;
  const disc = v0 * v0 + 2 * aMoving * L;
  if (aMoving >= -1e-9 || disc >= 0) {
    reachesBottom = true;
    distance = L;
    finalSpeed = Math.sqrt(Math.max(0, disc));
    time = Math.abs(aMoving) < 1e-9 ? L / v0 : (finalSpeed - v0) / aMoving;
  } else {
    reachesBottom = false;
    distance = (v0 * v0) / (2 * -aMoving);
    finalSpeed = 0;
    time = v0 / -aMoving;
  }
  const heat = kinetic * distance;
  const deltaPE = m * g * distance * sin;
  return {
    ...base, holds: false, moving: true, reachesBottom,
    acceleration: aMoving, frictionForce: kinetic, netForce: m * aMoving,
    time, distance, finalSpeed,
    heat, deltaPE, ke0: 0.5 * m * v0 * v0, keFinal: 0.5 * m * finalSpeed * finalSpeed,
    eventTime: time, duration: time + 1.2,
  };
}

/** Distance travelled down the ramp (m) and speed (m/s) at time t. */
export function inclineState(sol, t) {
  if (!sol.moving) return [0, 0];
  const tt = Math.min(Math.max(t, 0), sol.time);
  return [sol.v0 * tt + 0.5 * sol.acceleration * tt * tt, Math.max(0, sol.v0 + sol.acceleration * tt)];
}

// ---------- Collision (1D, coefficient of restitution) ----------

export function solveCollision({ m1, v1, m2, v2, restitution: e }) {
  const M = m1 + m2;
  const p = m1 * v1 + m2 * v2;
  const v1f = (p + m2 * e * (v2 - v1)) / M;
  const v2f = (p + m1 * e * (v1 - v2)) / M;
  const ke = 0.5 * m1 * v1 * v1 + 0.5 * m2 * v2 * v2;
  const kef = 0.5 * m1 * v1f * v1f + 0.5 * m2 * v2f * v2f;
  const gap = TRACK.x2 - TRACK.x1 - TRACK.cartWidth;
  const collides = v1 - v2 > 1e-9;
  const tc = collides ? gap / (v1 - v2) : Infinity;
  const post = Math.min(3, Math.max(1.2, 6 / Math.max(Math.abs(v1f), Math.abs(v2f), 1)));
  return {
    type: "collision",
    m1, m2, e,
    v1, v2, v1f, v2f,
    p, pf: m1 * v1f + m2 * v2f,
    ke, kef,
    keLost: ke - kef,
    keLostPct: ke > 1e-9 ? ((ke - kef) / ke) * 100 : 0,
    collides, tc,
    eventTime: tc,
    duration: collides ? tc + post : 4,
  };
}

/** Cart center positions (m) at time t. */
export function collisionPositions(sol, t) {
  if (!sol.collides || t <= sol.tc) return [TRACK.x1 + sol.v1 * t, TRACK.x2 + sol.v2 * t];
  const xa = TRACK.x1 + sol.v1 * sol.tc;
  const xb = TRACK.x2 + sol.v2 * sol.tc;
  const dt = t - sol.tc;
  return [xa + sol.v1f * dt, xb + sol.v2f * dt];
}

export function collisionVelocities(sol, t) {
  return !sol.collides || t <= sol.tc ? [sol.v1, sol.v2] : [sol.v1f, sol.v2f];
}

// ---------- Pendulum (exact period at any amplitude) ----------

function agm(a, b) {
  for (let i = 0; i < 40 && Math.abs(a - b) > 1e-15 * a; i++) [a, b] = [(a + b) / 2, Math.sqrt(a * b)];
  return (a + b) / 2;
}

/** Complete elliptic integral of the first kind, K(k), with modulus k. */
export function ellipticK(k) {
  return Math.PI / (2 * agm(1, Math.sqrt(1 - k * k)));
}

export function solvePendulum({ length: L, amplitude, mass, gravity: g, planet }) {
  const th0 = amplitude * RAD;
  const T0 = 2 * Math.PI * Math.sqrt(L / g);
  const T = 4 * Math.sqrt(L / g) * ellipticK(Math.sin(th0 / 2));
  const duration = 3 * T;
  // RK4 on theta'' = -(g/L) sin(theta), sampled once per run for the animation.
  const n = 3000;
  const dt = duration / n;
  const theta = new Float64Array(n + 1);
  const omega = new Float64Array(n + 1);
  let th = th0, w = 0;
  const k = g / L;
  theta[0] = th; omega[0] = w;
  for (let i = 1; i <= n; i++) {
    const a1 = -k * Math.sin(th), v1 = w;
    const a2 = -k * Math.sin(th + 0.5 * dt * v1), v2 = w + 0.5 * dt * a1;
    const a3 = -k * Math.sin(th + 0.5 * dt * v2), v3 = w + 0.5 * dt * a2;
    const a4 = -k * Math.sin(th + dt * v3), v4 = w + dt * a3;
    th += (dt / 6) * (v1 + 2 * v2 + 2 * v3 + v4);
    w += (dt / 6) * (a1 + 2 * a2 + 2 * a3 + a4);
    theta[i] = th; omega[i] = w;
  }
  const releaseHeight = L * (1 - Math.cos(th0));
  return {
    type: "pendulum",
    length: L, amplitude, mass, g, planet,
    period: T,
    smallAnglePeriod: T0,
    frequency: 1 / T,
    maxSpeed: Math.sqrt(2 * g * releaseHeight),
    releaseHeight,
    energy: mass * g * releaseHeight,
    samples: { theta, omega, dt, n },
    eventTime: T,
    duration,
  };
}

/** [angle (rad), angular velocity (rad/s)] at time t. */
export function pendulumState(sol, t) {
  const { theta, omega, dt, n } = sol.samples;
  const x = Math.min(Math.max(t, 0), sol.duration) / dt;
  const i = Math.min(n - 1, Math.floor(x));
  const f = Math.min(1, x - i);
  return [theta[i] + (theta[i + 1] - theta[i]) * f, omega[i] + (omega[i + 1] - omega[i]) * f];
}

// ---------- Sandbox (qualitative; Matter.js runs it live) ----------

export function solveSandbox(s) {
  return { type: "sandbox", ...s, g: s.gravity, eventTime: Infinity, duration: Infinity };
}

export function solve(scene) {
  switch (scene.type) {
    case "projectile": return solveProjectile(scene.projectile);
    case "incline": return solveIncline(scene.incline);
    case "collision": return solveCollision(scene.collision);
    case "pendulum": return solvePendulum(scene.pendulum);
    default: return solveSandbox(scene.sandbox);
  }
}

/** Real-time playback multiplier at 1x so long runs (e.g. a Moon throw) still finish in a few seconds. */
export function baseRate(sol) {
  return Number.isFinite(sol.duration) && sol.duration > MAX_PLAY_SECONDS ? sol.duration / MAX_PLAY_SECONDS : 1;
}

// ---------- Formatting ----------

export function fmt(n, digits = 2) {
  if (!Number.isFinite(n)) return "∞";
  const r = Number(n.toFixed(digits));
  return Object.is(r, -0) ? "0" : String(r);
}

/** Round to 3 significant figures for display/speech ("43.3", "0.327", "1250"). */
export function sig(n, s = 3) {
  if (!Number.isFinite(n)) return "∞";
  if (n === 0) return "0";
  const d = Math.max(0, s - 1 - Math.floor(Math.log10(Math.abs(n))));
  return fmt(n, Math.min(d, 6));
}
