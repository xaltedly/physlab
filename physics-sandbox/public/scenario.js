// Structured scenarios: VoiceOS's agent fills typed arguments (build_scenario), we validate them and solve them with
// the exact formulas. No LLM anywhere on this path. Shared by server.mjs (validation + numbers) and the tests.
import { RANGES, DEFAULTS, PLANETS, TOPIC_NAMES, sanitizeScene, solve } from "./physics.js";
import { ASKED, answerFor, summarize, validAsked } from "./answers.js";

export const SCENARIO_TYPES = ["projectile", "incline", "collision", "pendulum"];
export const COLLISION_TYPES = { elastic: 1, sticky: 0 };
export const EARTH_G = PLANETS.Earth;

/**
 * Tool argument -> scene field, per lab. `required` args must be given; others fall back to `fallback`
 * (a number, or null = the lab's classroom default from DEFAULTS).
 */
export const FIELDS = {
  projectile: [
    { arg: "speed", key: "speed", label: "Launch speed", unit: "m/s", required: true },
    { arg: "angle", key: "angle", label: "Launch angle", unit: "degrees", required: true },
    { arg: "height", key: "height", label: "Launch height", unit: "m", fallback: 0 },
  ],
  incline: [
    { arg: "rampAngle", key: "angle", label: "Ramp angle", unit: "degrees", required: true },
    { arg: "mass", key: "mass", label: "Mass", unit: "kg", fallback: null },
    { arg: "friction", key: "friction", label: "Friction coefficient", unit: "", fallback: 0 },
    { arg: "length", key: "length", label: "Ramp length", unit: "m", fallback: null },
    { arg: "initialSpeed", key: "v0", label: "Initial speed", unit: "m/s", fallback: 0 },
  ],
  collision: [
    { arg: "mass1", key: "m1", label: "First cart mass", unit: "kg", required: true },
    { arg: "velocity1", key: "v1", label: "First cart velocity", unit: "m/s", required: true },
    { arg: "mass2", key: "m2", label: "Second cart mass", unit: "kg", required: true },
    { arg: "velocity2", key: "v2", label: "Second cart velocity", unit: "m/s", fallback: 0 },
  ],
  pendulum: [
    { arg: "length", key: "length", label: "Length", unit: "m", required: true },
    { arg: "amplitude", key: "amplitude", label: "Release angle", unit: "degrees", fallback: 8 },
    { arg: "mass", key: "mass", label: "Bob mass", unit: "kg", fallback: null },
  ],
};

/** Every numeric argument build_scenario accepts (used by the tests and verify script). */
export const NUMERIC_ARGS = [...new Set(Object.values(FIELDS).flat().map((f) => f.arg)), "gravity"];

/** Number from a number or a numeric string (confirmation-card edits may arrive as text). Else NaN/undefined. */
export function toNumber(v) {
  if (v === undefined || v === null) return undefined;
  if (typeof v === "string") {
    const t = v.trim();
    if (!t) return undefined;
    return Number(t);
  }
  return typeof v === "number" ? v : NaN;
}

const plain = (n) => String(Number(n.toFixed(3)));
const unitText = (u) => (u ? ` ${u}` : "");

/**
 * Validate build_scenario arguments and turn them into a full scene (other labs at defaults).
 * Returns { ok: true, type, scene, values, asked, problemText } or { ok: false, error } (spoken-friendly).
 * Never clamps: an out-of-range value is an error naming the field and the allowed range.
 */
export function buildScenario(args = {}) {
  const type = typeof args.type === "string" ? args.type.trim().toLowerCase() : "";
  if (!SCENARIO_TYPES.includes(type)) {
    return { ok: false, error: "Tell me which experiment: projectile, incline, collision or pendulum." };
  }
  const lab = { ...DEFAULTS[type] };
  const values = {};

  for (const f of FIELDS[type]) {
    const n = toNumber(args[f.arg]);
    if (n === undefined) {
      if (f.required) return { ok: false, error: `I need the ${f.label.toLowerCase()} for the ${TOPIC_NAMES[type].toLowerCase()} lab.` };
      lab[f.key] = f.fallback ?? DEFAULTS[type][f.key];
    } else {
      if (!Number.isFinite(n)) return { ok: false, error: `The ${f.label.toLowerCase()} has to be a number.` };
      const [lo, hi] = RANGES[type][f.key];
      if (n < lo || n > hi) {
        return { ok: false, error: `The ${f.label.toLowerCase()} must be between ${plain(lo)} and ${plain(hi)}${unitText(f.unit)}. You gave ${plain(n)}.` };
      }
      lab[f.key] = n;
    }
    values[f.arg] = lab[f.key];
  }

  if (type === "collision") {
    const ct = typeof args.collisionType === "string" ? args.collisionType.trim().toLowerCase() : "";
    if (ct && !(ct in COLLISION_TYPES)) return { ok: false, error: "The collision type must be elastic or sticky." };
    lab.restitution = COLLISION_TYPES[ct || "elastic"];
    values.collisionType = ct || "elastic";
  }
  if (type === "projectile" && lab.speed === 0 && lab.height === 0) {
    return { ok: false, error: "With zero speed and zero height nothing moves. Give a launch speed or a height." };
  }

  if ("gravity" in RANGES[type]) {
    const g = toNumber(args.gravity);
    if (g === undefined) lab.gravity = EARTH_G;
    else {
      if (!Number.isFinite(g)) return { ok: false, error: "Gravity has to be a number." };
      const [lo, hi] = RANGES[type].gravity;
      if (g < lo || g > hi) return { ok: false, error: `Gravity must be between ${plain(lo)} and ${plain(hi)} meters per second squared. You gave ${plain(g)}.` };
      lab.gravity = g;
    }
    values.gravity = lab.gravity;
  }

  const scene = sanitizeScene({ type, [type]: lab });
  const asked = typeof args.asked === "string" && ASKED[type]?.[args.asked] ? args.asked : null;
  const problemText = typeof args.problemText === "string" ? args.problemText.replace(/\s+/g, " ").trim().slice(0, 4000) : "";
  return { ok: true, type, scene, values, asked, problemText };
}

/** Key results for a solved scene: the compact summary plus projectile velocity components. */
export function keyResults(scene) {
  const r = solve(scene);
  const out = summarize(r);
  if (r.type === "projectile") {
    out.vx = Number(r.vx.toFixed(3));
    out.vy = Number(r.vy.toFixed(3));
  }
  return { raw: r, summary: out };
}

/** The asked quantity's answer ({label, value, unit, text, spoken}) or null. */
export function scenarioAnswer(raw, type, asked) {
  if (!asked) return null;
  const a = answerFor(raw, validAsked(type, asked));
  return a ? { key: validAsked(type, asked), label: a.label, value: a.value, unit: a.unit, text: a.text, spoken: a.spoken } : null;
}

/** "speed 20 m/s, angle 45 degrees" style rows for cards: [[label, value], ...] (max 5). */
export function valueRows(type, values) {
  const rows = FIELDS[type].map((f) => [f.label, `${plain(values[f.arg])}${unitText(f.unit)}`]);
  if (type === "collision") rows.push(["Collision", values.collisionType]);
  if ("gravity" in values) rows.push(["Gravity", `${plain(values.gravity)} m/s²`]);
  return rows.slice(0, 5);
}
