// Exact, closed-form physics. No engine: every number on screen comes from these formulas.

export const PLANETS = { Earth: 9.81, Moon: 1.62, Mars: 3.71, Jupiter: 24.79 };

export const DEFAULT_SCENE = Object.freeze({
  type: "collision",
  collision: { m1: 2, v1: 3, m2: 1, v2: 0, restitution: 1 },
  projectile: { speed: 20, angle: 45, height: 0, gravity: 9.81, planet: "Earth" },
});

export const TRACK = { x1: 3, x2: 8, cartWidth: 0.8 }; // starting centers (m) and cart width (m)

const clamp = (x, lo, hi, fallback) => {
  const n = Number(x);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
};

export function cloneScene(s) {
  return { type: s.type, collision: { ...s.collision }, projectile: { ...s.projectile } };
}

/** Validate + clamp any scene (from Claude or the offline parser). Missing values fall back to `base`. */
export function sanitizeScene(s, base = DEFAULT_SCENE) {
  const c = s?.collision ?? {};
  const p = s?.projectile ?? {};
  const bc = base.collision;
  const bp = base.projectile;
  const planet = typeof p.planet === "string" && p.planet.trim() ? p.planet.trim() : bp.planet;
  return {
    type: s?.type === "projectile" ? "projectile" : s?.type === "collision" ? "collision" : base.type,
    collision: {
      m1: clamp(c.m1, 0.1, 100, bc.m1),
      v1: clamp(c.v1, -30, 30, bc.v1),
      m2: clamp(c.m2, 0.1, 100, bc.m2),
      v2: clamp(c.v2, -30, 30, bc.v2),
      restitution: clamp(c.restitution, 0, 1, bc.restitution),
    },
    projectile: {
      speed: clamp(p.speed, 0, 60, bp.speed),
      angle: clamp(p.angle, 0, 90, bp.angle),
      height: clamp(p.height, 0, 50, bp.height),
      gravity: clamp(p.gravity, 0.5, 30, bp.gravity),
      planet,
    },
  };
}

// ---------- Collisions ----------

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
  const duration = collides ? Math.min(tc + 3, 14) : 4;
  return {
    type: "collision",
    m1, m2, e,
    v1, v2, v1f, v2f,
    p, pf: m1 * v1f + m2 * v2f,
    ke, kef,
    keLostPct: ke > 1e-9 ? ((ke - kef) / ke) * 100 : 0,
    collides, tc, duration,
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

// ---------- Projectiles ----------

export function solveProjectile({ speed, angle, height, gravity, planet }) {
  const th = (angle * Math.PI) / 180;
  const vx = speed * Math.cos(th);
  const vy = speed * Math.sin(th);
  const g = gravity;
  const T = (vy + Math.sqrt(vy * vy + 2 * g * height)) / g;
  return {
    type: "projectile",
    speed, angle, height, g, planet,
    vx, vy,
    flightTime: T,
    range: vx * T,
    maxHeight: height + (vy * vy) / (2 * g),
    tApex: vy / g,
    duration: Math.max(T, 0.3),
  };
}

export function projectilePosition(sol, t) {
  const tt = Math.min(Math.max(t, 0), sol.flightTime);
  return [sol.vx * tt, Math.max(0, sol.height + sol.vy * tt - 0.5 * sol.g * tt * tt)];
}

export function solve(scene) {
  return scene.type === "projectile" ? solveProjectile(scene.projectile) : solveCollision(scene.collision);
}

// ---------- Formatting for speech + UI ----------

export function fmt(n, digits = 2) {
  if (!Number.isFinite(n)) return "∞";
  const r = Number(n.toFixed(digits));
  return Object.is(r, -0) ? "0" : String(r);
}

export function planetFromGravity(g) {
  for (const [name, val] of Object.entries(PLANETS)) if (Math.abs(val - g) < 0.05) return name;
  return null;
}
