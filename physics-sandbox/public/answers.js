// What a textbook problem can ask for, the answer (from the exact solver) and the worked solution.
import { sig } from "./physics.js";

/** Closed list of answerable quantities per topic. The first key is the default. */
export const ASKED = {
  projectile: {
    range: { label: "Horizontal distance", unit: "m" },
    flightTime: { label: "Time in the air", unit: "s" },
    maxHeight: { label: "Maximum height", unit: "m" },
    impactSpeed: { label: "Speed when it lands", unit: "m/s" },
  },
  incline: {
    finalSpeed: { label: "Speed at the bottom", unit: "m/s" },
    acceleration: { label: "Acceleration down the ramp", unit: "m/s²" },
    time: { label: "Time to reach the bottom", unit: "s" },
    frictionForce: { label: "Friction force", unit: "N" },
    normal: { label: "Normal force", unit: "N" },
    heat: { label: "Heat from friction", unit: "J" },
  },
  collision: {
    v1f: { label: "Red cart's final velocity", unit: "m/s" },
    v2f: { label: "Blue cart's final velocity", unit: "m/s" },
    keLost: { label: "Kinetic energy lost", unit: "J" },
    pf: { label: "Total momentum after", unit: "kg·m/s" },
  },
  pendulum: {
    period: { label: "Period", unit: "s" },
    maxSpeed: { label: "Speed at the bottom", unit: "m/s" },
    frequency: { label: "Frequency", unit: "Hz" },
  },
  sandbox: {},
};

export const ALL_ASKED_KEYS = [...new Set(Object.values(ASKED).flatMap((o) => Object.keys(o)))];

export function defaultAsked(type) {
  return Object.keys(ASKED[type] ?? {})[0] ?? null;
}

export function validAsked(type, key) {
  return key && ASKED[type]?.[key] ? key : defaultAsked(type);
}

const UNIT_WORDS = {
  m: "meters", s: "seconds", "m/s": "meters per second", "m/s²": "meters per second squared",
  N: "newtons", J: "joules", Hz: "hertz", "kg·m/s": "kilogram meters per second",
};

/**
 * The answer to `key` for solved results `r`.
 * Returns { label, value, unit, text, spoken, note } or null.
 */
export function answerFor(r, key) {
  const meta = ASKED[r?.type]?.[key];
  if (!meta) return null;
  let value = r[key];
  let note = "";

  if (r.type === "incline") {
    // A held block still has a normal force and a (static) friction force equal to mg sin θ.
    if (r.holds && key !== "normal" && key !== "frictionForce") {
      const text = "It doesn't move";
      if (r.gravityAlong < 1e-9) {
        return { ...meta, value: 0, text, spoken: "It doesn't move: on a flat surface nothing pulls it along.", note: "On a flat surface nothing pulls it along." };
      }
      return { ...meta, value: 0, text, spoken: "It doesn't move, because friction holds it in place.", note: "Friction holds it in place." };
    }
    if (!r.reachesBottom && (key === "finalSpeed" || key === "time")) {
      const text = `Stops after ${sig(r.distance)} m`;
      return { ...meta, value: r.distance, text, spoken: `It stops after ${sig(r.distance)} meters, before reaching the bottom.`, note: "It never reaches the bottom." };
    }
  }
  if (r.type === "collision" && !r.collides && (key === "v1f" || key === "v2f" || key === "keLost")) {
    return { ...meta, value: NaN, text: "They never meet", spoken: "The carts never meet, so nothing changes.", note: "Cart B is moving away at least as fast as cart A." };
  }
  let label = meta.label;
  if (r.type === "collision" && r.e === 0 && (key === "v1f" || key === "v2f")) {
    note = "They stick and move together.";
    label = "Velocity together after the collision";
  }
  if (!Number.isFinite(value)) return null;
  const num = sig(value);
  const words = UNIT_WORDS[meta.unit] ?? meta.unit;
  return {
    ...meta,
    label,
    value,
    text: `${num} ${meta.unit}`,
    spoken: `${label} is ${num.replace("-", "minus ")} ${words}.`,
    note,
  };
}

const n = (v) => sig(v);
const deg = (v) => `${sig(v)}°`;

/**
 * Step-by-step worked solution with the problem's numbers substituted.
 * Returns [{ text, key }] where `key` marks the line that produces that quantity.
 */
export function workingFor(r) {
  if (!r) return [];
  if (r.type === "projectile") {
    const lines = [
      { text: `vₓ = v cos θ = ${n(r.speed)} × cos ${deg(r.angle)} = ${n(r.vx)} m/s` },
      { text: `vᵧ = v sin θ = ${n(r.speed)} × sin ${deg(r.angle)} = ${n(r.vy)} m/s` },
      {
        key: "flightTime",
        text: r.height > 0
          ? `t = (vᵧ + √(vᵧ² + 2gh)) / g = (${n(r.vy)} + √(${n(r.vy)}² + 2 × ${n(r.g)} × ${n(r.height)})) / ${n(r.g)} = ${n(r.flightTime)} s`
          : `t = 2vᵧ / g = 2 × ${n(r.vy)} / ${n(r.g)} = ${n(r.flightTime)} s`,
      },
      { key: "range", text: `x = vₓ t = ${n(r.vx)} × ${n(r.flightTime)} = ${n(r.range)} m` },
      { key: "maxHeight", text: `h_max = h + vᵧ² / 2g = ${n(r.height)} + ${n(r.vy)}² / (2 × ${n(r.g)}) = ${n(r.maxHeight)} m` },
      { key: "impactSpeed", text: `v_land = √(vₓ² + (vᵧ − gt)²) = ${n(r.impactSpeed)} m/s` },
    ];
    return lines;
  }
  if (r.type === "incline") {
    const lines = [
      { key: "normal", text: `N = mg cos θ = ${n(r.mass)} × ${n(r.g)} × cos ${deg(r.angle)} = ${n(r.normal)} N` },
      { text: `mg sin θ = ${n(r.mass)} × ${n(r.g)} × sin ${deg(r.angle)} = ${n(r.gravityAlong)} N (pull down the ramp)` },
    ];
    if (r.holds) {
      lines.push({ key: "frictionForce", text: `Friction can supply up to μN = ${n(r.mu)} × ${n(r.normal)} = ${n(r.mu * r.normal)} N ≥ ${n(r.gravityAlong)} N, so it stays put` });
      return lines;
    }
    lines.push(
      { key: "frictionForce", text: `f = μN = ${n(r.mu)} × ${n(r.normal)} = ${n(r.frictionForce)} N` },
      { key: "acceleration", text: `a = g(sin θ − μ cos θ) = ${n(r.g)} × (sin ${deg(r.angle)} − ${n(r.mu)} cos ${deg(r.angle)}) = ${n(r.acceleration)} m/s²` },
    );
    if (r.reachesBottom) {
      lines.push(
        { key: "finalSpeed", text: `v = √(v₀² + 2aL) = √(${n(r.v0)}² + 2 × ${n(r.acceleration)} × ${n(r.length)}) = ${n(r.finalSpeed)} m/s` },
        { key: "time", text: `t = (v − v₀) / a = (${n(r.finalSpeed)} − ${n(r.v0)}) / ${n(r.acceleration)} = ${n(r.time)} s` },
      );
    } else {
      lines.push({ key: "finalSpeed", text: `It stops after d = v₀² / 2|a| = ${n(r.distance)} m, before the bottom` });
    }
    lines.push({ key: "heat", text: `Heat = f × d = ${n(r.frictionForce)} × ${n(r.distance)} = ${n(r.heat)} J` });
    return lines;
  }
  if (r.type === "collision") {
    const lines = [
      { text: `p = m₁v₁ + m₂v₂ = ${n(r.m1)} × ${n(r.v1)} + ${n(r.m2)} × ${n(r.v2)} = ${n(r.p)} kg·m/s` },
    ];
    if (!r.collides) {
      lines.push({ text: "v₁ ≤ v₂, so the red cart never catches the blue cart" });
      return lines;
    }
    if (r.e === 0) {
      lines.push(
        { key: "v1f", text: `They stick: v = p / (m₁ + m₂) = ${n(r.p)} / ${n(r.m1 + r.m2)} = ${n(r.v1f)} m/s` },
      );
    } else {
      lines.push(
        { key: "v1f", text: `v₁' = (p + m₂e(v₂ − v₁)) / (m₁ + m₂) = ${n(r.v1f)} m/s` },
        { key: "v2f", text: `v₂' = (p + m₁e(v₁ − v₂)) / (m₁ + m₂) = ${n(r.v2f)} m/s` },
      );
    }
    lines.push(
      { key: "pf", text: `p' = ${n(r.m1)} × ${n(r.v1f)} + ${n(r.m2)} × ${n(r.v2f)} = ${n(r.pf)} kg·m/s (conserved)` },
      { key: "keLost", text: `KE lost = ${n(r.ke)} − ${n(r.kef)} = ${n(r.keLost)} J (${sig(r.keLostPct, 2)}%)` },
    );
    return lines;
  }
  if (r.type === "pendulum") {
    return [
      { text: `Small-angle estimate: T₀ = 2π√(L/g) = 2π√(${n(r.length)} / ${n(r.g)}) = ${n(r.smallAnglePeriod)} s` },
      { key: "period", text: `Exact at ${deg(r.amplitude)}: T = 4√(L/g)·K(sin(θ₀/2)) = ${n(r.period)} s` },
      { key: "frequency", text: `f = 1 / T = ${n(r.frequency)} Hz` },
      { key: "maxSpeed", text: `v_max = √(2gL(1 − cos θ₀)) = √(2 × ${n(r.g)} × ${n(r.length)} × (1 − cos ${deg(r.amplitude)})) = ${n(r.maxSpeed)} m/s` },
    ];
  }
  return [];
}

/** Compact, JSON-safe numbers for Claude and VoiceOS (never the pendulum sample arrays). */
export function summarize(r) {
  if (!r) return null;
  const round = (o) => Object.fromEntries(
    Object.entries(o).map(([k, v]) => [k, typeof v === "number" ? (Number.isFinite(v) ? +v.toFixed(3) : null) : v]),
  );
  switch (r.type) {
    case "projectile": {
      const { type, speed, angle, height, g, planet, flightTime, range, maxHeight, impactSpeed } = r;
      return round({ type, speed, angle, height, gravity: g, planet, flightTime, range, maxHeight, impactSpeed });
    }
    case "incline": {
      const { type, mass, angle, mu, length, v0, g, planet, holds, reachesBottom, acceleration, finalSpeed, time, distance, normal, frictionForce, netForce, heat } = r;
      return round({ type, mass, angle, friction: mu, length, v0, gravity: g, planet, holds, reachesBottom, acceleration, finalSpeed, time, distance, normal, frictionForce, netForce, heat });
    }
    case "collision": {
      const { type, m1, m2, e, v1, v2, v1f, v2f, p, pf, ke, kef, keLost, keLostPct, collides } = r;
      return round({ type, m1, m2, restitution: e, v1_before: v1, v2_before: v2, v1_after: v1f, v2_after: v2f,
        momentum_before: p, momentum_after: pf, ke_before: ke, ke_after: kef, ke_lost: keLost, ke_lost_percent: keLostPct, collides });
    }
    case "pendulum": {
      const { type, length, amplitude, mass, g, planet, period, smallAnglePeriod, frequency, maxSpeed } = r;
      return round({ type, length, amplitude, mass, gravity: g, planet, period, smallAnglePeriod, frequency, maxSpeed });
    }
    default: {
      const { type, balls, boxes, ramp, bounciness, gravity, planet } = r;
      return round({ type, balls, boxes, ramp, bounciness, gravity, planet });
    }
  }
}
