// Reverse Physics tests: goal detection, bounded optimization, sensitivity, spoken summaries.
// Run with `node test/reverse.test.mjs`. Every solution is re-checked with the exact solver.
import assert from "node:assert/strict";
import { DEFAULT_SCENE, RANGES, cloneScene, solve } from "../public/physics.js";
import {
  detectGoal, solveGoal, reverseSolve, GOAL_OUTCOMES, ADJUSTABLE, COMPARATORS,
} from "../public/reverse.js";

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (err) { console.error(`✗ ${name}\n  ${err.stack}`); process.exitCode = 1; }
}

const scene = (type, over = {}) => {
  const s = cloneScene(DEFAULT_SCENE);
  s.type = type;
  if (type !== "sandbox") s[type] = { ...s[type], ...over };
  return s;
};

/** The outcome as the plain solver reports it. */
const outcomeOf = (sol) => solve(sol.scene)[sol.goal.outcome];

function assertBounds(sol) {
  for (const [topic, ranges] of Object.entries(RANGES)) {
    for (const [k, [lo, hi]] of Object.entries(ranges)) {
      const v = sol.scene[topic][k];
      assert.ok(v >= lo && v <= hi, `${topic}.${k} = ${v} outside [${lo}, ${hi}]`);
    }
  }
  for (const c of sol.changed) {
    const [lo, hi] = RANGES[sol.topic][c.param];
    assert.ok(c.to >= lo && c.to <= hi, `${c.param} → ${c.to} outside [${lo}, ${hi}]`);
    assert.ok(ADJUSTABLE[sol.topic].includes(c.param), `${c.param} is not adjustable`);
  }
}

function assertSay(sol) {
  const s = sol.say;
  assert.ok(typeof s === "string" && s.length > 0, "say is empty");
  const words = s.split(/\s+/).filter(Boolean).length;
  assert.ok(words <= 35, `say has ${words} words: ${s}`);
  assert.ok(!/m\/s|°|²|→|%|NaN|Infinity|∞|undefined|μ/.test(s), `say has a symbol: ${s}`);
  for (const n of s.match(/\d+(?:\.\d+)?/g) ?? []) {
    const digits = n.replace(".", "").replace(/^0+/, "").replace(/0+$/, "");
    assert.ok(digits.length <= 3, `"${n}" has more than 3 significant figures in: ${s}`);
  }
}

/** Solve, then re-verify with solve(): within 0.5% of the target (or the comparator holds). */
function check(sol, { ok = true } = {}) {
  assert.ok(sol, "no solution");
  assert.equal(sol.ok, ok, `ok should be ${ok}: ${sol.say} ${sol.reason ?? ""}`);
  assert.equal(sol.scene.type, sol.topic);
  assertBounds(sol);
  assertSay(sol);
  assert.ok(Array.isArray(sol.sensitivity));
  for (const s of sol.sensitivity) {
    assert.ok(Number.isFinite(s.perUnit), `sensitivity ${s.param} not finite`);
    assert.ok(s.text && !/NaN|undefined|Infinity/.test(s.text), s.text);
  }
  if (!ok) {
    assert.ok(sol.reason && sol.reason.length > 10, "missing reason");
    return sol;
  }
  const v = outcomeOf(sol);
  const { comparator: c, target: T } = sol.goal;
  if (c === "eq") assert.ok(Math.abs(v - T) <= 0.005 * Math.max(Math.abs(T), 0.01), `re-solved ${v} vs target ${T}`);
  if (c === "ge") assert.ok(v >= T, `re-solved ${v} < ${T}`);
  if (c === "le") assert.ok(v <= T, `re-solved ${v} > ${T}`);
  assert.ok(Math.abs(v - sol.achieved) <= 1e-9 * Math.max(1, Math.abs(v)), "achieved doesn't match the scene");
  return sol;
}

const changedParams = (sol) => sol.changed.map((c) => c.param).sort();

// ---------- API surface ----------
test("exports match the agreed API", () => {
  assert.deepEqual(Object.keys(GOAL_OUTCOMES), ["projectile", "incline", "collision", "pendulum"]);
  assert.deepEqual(COMPARATORS, ["eq", "ge", "le", "max", "min"]);
  for (const [t, ps] of Object.entries(ADJUSTABLE)) for (const p of ps) assert.ok(RANGES[t][p], `${t}.${p}`);
});

// ---------- The spec's examples ----------
test("make it land 50 meters away → speed", () => {
  const sol = check(reverseSolve("make it land 50 meters away", scene("projectile")));
  assert.equal(sol.goal.outcome, "range"); assert.equal(sol.goal.target, 50);
  assert.deepEqual(changedParams(sol), ["speed"]);
  assert.match(sol.say, /^To land 50 meters away, launch at 22\.1 meters per second\./);
  assert.match(sol.method, /bisection/);
});

test("what angle do I need to hit 30 meters → angle, mentions the other root", () => {
  const sol = check(reverseSolve("what angle do I need to hit 30 meters", scene("projectile")));
  assert.deepEqual(sol.goal.adjust, ["angle"]);
  assert.deepEqual(changedParams(sol), ["angle"]);
  assert.match(sol.say, /or 66\.3 degrees/);
});

test("non-monotonic range(angle): picks the root closer to the current angle", () => {
  const sol = check(reverseSolve("what angle do I need to hit 30 meters", scene("projectile", { angle: 60 })));
  const a = sol.scene.projectile.angle;
  assert.ok(Math.abs(a - 66.3) < 0.1, `angle ${a}`);
  assert.ok(sol.alternatives?.some((x) => Math.abs(x.value - 23.7) < 0.1), "other root missing");
  const low = check(reverseSolve("what angle do I need to hit 30 meters", scene("projectile", { angle: 15 })));
  assert.ok(Math.abs(low.scene.projectile.angle - 23.7) < 0.1);
});

test("how fast do I have to throw it to reach 20 meters high → speed", () => {
  const sol = check(reverseSolve("how fast do I have to throw it to reach 20 meters high", scene("projectile")));
  assert.equal(sol.goal.outcome, "maxHeight");
  assert.deepEqual(sol.goal.adjust, ["speed"]);
  assert.deepEqual(changedParams(sol), ["speed"]);
});

test("I want it in the air for exactly 4 seconds", () => {
  const sol = check(reverseSolve("I want it in the air for exactly 4 seconds", scene("projectile")));
  assert.equal(sol.goal.outcome, "flightTime"); assert.equal(sol.goal.target, 4);
});

test("make the block reach the bottom at 5 meters per second (switches to the ramp)", () => {
  const sol = check(reverseSolve("make the block reach the bottom at 5 meters per second", scene("projectile")));
  assert.equal(sol.topic, "incline"); assert.equal(sol.goal.outcome, "finalSpeed");
  assert.deepEqual(changedParams(sol), ["angle"]);
});

test("what friction stops the block on the ramp", () => {
  const sol = check(reverseSolve("what friction stops the block on the ramp", scene("incline")));
  assert.deepEqual(changedParams(sol), ["friction"]);
  const r = solve(sol.scene);
  assert.equal(r.holds, true);
  assert.ok(sol.scene.incline.friction >= Math.tan(Math.PI / 6) && sol.scene.incline.friction < 0.6);
  assert.match(sol.say, /at least 0\.578/);
});

test("make the red cart stop dead after the collision → m2 = m1 (elastic)", () => {
  const sol = check(reverseSolve("make the red cart stop dead after the collision", scene("collision")));
  assert.equal(sol.goal.outcome, "v1f"); assert.equal(sol.goal.target, 0);
  assert.equal(sol.scene.collision.m2, sol.scene.collision.m1);
  assert.ok(Math.abs(solve(sol.scene).v1f) < 1e-9);
});

test("I want the blue cart to leave at 3 meters per second → v1", () => {
  const sol = check(reverseSolve("I want the blue cart to leave at 3 meters per second", scene("collision")));
  assert.equal(sol.goal.outcome, "v2f");
  assert.deepEqual(changedParams(sol), ["v1"]);
  assert.ok(Math.abs(sol.scene.collision.v1 - 2.25) < 1e-6);
});

test("make the pendulum period exactly 2 seconds → length", () => {
  const sol = check(reverseSolve("make the pendulum period exactly 2 seconds", scene("pendulum")));
  assert.equal(sol.goal.outcome, "period");
  assert.deepEqual(changedParams(sol), ["length"]);
});

test("make it swing once per second → frequency 1 Hz", () => {
  const sol = check(reverseSolve("make it swing once per second", scene("pendulum")));
  assert.equal(sol.goal.outcome, "frequency"); assert.equal(sol.goal.target, 1);
  assert.equal(sol.achievedText, "1 Hz");
});

test("lose half the kinetic energy → 2-D Nelder–Mead", () => {
  const sol = check(reverseSolve("lose half the kinetic energy", scene("collision")));
  assert.equal(sol.goal.outcome, "keLostPct"); assert.equal(sol.goal.target, 50);
  assert.match(sol.method, /Nelder–Mead/);
  assert.equal(sol.changed.length, 2);
});

// ---------- Comparators, relative goals, units ----------
test("at least / within (ge / le) give the minimal change on the right side", () => {
  const ge = check(reverseSolve("make it land at least 50 meters away", scene("projectile")));
  assert.equal(ge.goal.comparator, "ge");
  assert.ok(ge.achieved >= 50 && ge.achieved < 50.5);
  const le = check(reverseSolve("make it land within 30 meters", scene("projectile")));
  assert.equal(le.goal.comparator, "le");
  assert.ok(le.achieved <= 30 && le.achieved > 29.5);
});

test("already satisfied: nothing changes", () => {
  const sol = check(reverseSolve("make it land at least 10 meters away", scene("projectile")));
  assert.equal(sol.changed.length, 0);
  assert.match(sol.say, /already/);
});

test("twice as far as now → target is 2 × current range", () => {
  const s = scene("projectile");
  const sol = check(reverseSolve("make it go twice as far as now", s));
  assert.ok(Math.abs(sol.goal.target - 2 * solve(s).range) < 1e-9);
  const half = check(reverseSolve("make the period twice as long", scene("pendulum")));
  assert.ok(Math.abs(half.goal.target - 2 * solve(scene("pendulum")).period) < 1e-9);
});

test("units go through normalize: cm, km, km/h", () => {
  const a = check(reverseSolve("how fast do I need to throw it to reach 500 cm high", scene("projectile")));
  assert.equal(a.goal.target, 5);
  const b = check(reverseSolve("make it land 0.05 km away", scene("projectile")));
  assert.equal(b.goal.target, 50);
  const c = check(reverseSolve("make the block reach the bottom at 18 km/h", scene("incline")));
  assert.ok(Math.abs(c.goal.target - 5) < 1e-3);
});

test("maximize: what angle gives the maximum range → 45° on flat ground", () => {
  const sol = check(reverseSolve("what angle gives the maximum range", scene("projectile", { angle: 30 })));
  assert.equal(sol.goal.comparator, "max");
  assert.ok(Math.abs(sol.scene.projectile.angle - 45) < 0.05, `${sol.scene.projectile.angle}`);
  assert.equal(sol.error, 0);
  const cliff = check(reverseSolve("what angle gives the maximum range", scene("projectile", { height: 30 })));
  assert.ok(cliff.scene.projectile.angle < 45, "from a height the best angle is below 45°");
});

// ---------- Named / fixed / preset parameters ----------
test("by changing the angle: only the angle moves", () => {
  const sol = check(reverseSolve("make it land 60 meters away by changing the angle", scene("projectile", { speed: 30 })));
  assert.deepEqual(sol.goal.adjust, ["angle"]);
  assert.deepEqual(changedParams(sol), ["angle"]);
});

test("keep the speed the same: speed is never changed", () => {
  const sol = check(reverseSolve("keep the speed the same and make it land 30 meters away", scene("projectile")));
  assert.ok(sol.goal.fixed.includes("speed"));
  assert.equal(sol.scene.projectile.speed, 20);
  assert.deepEqual(changedParams(sol), ["angle"]);
});

test("stated values are applied: at 30 degrees, what speed lands it 50 m away", () => {
  const sol = check(reverseSolve("at 30 degrees what speed do I need to land 50 meters away", scene("projectile")));
  assert.equal(sol.scene.projectile.angle, 30);
  assert.ok(changedParams(sol).includes("speed"));
});

test("gravity only changes when named", () => {
  const sol = check(reverseSolve("what gravity gives a period of 3 seconds", scene("pendulum")));
  assert.deepEqual(changedParams(sol), ["gravity"]);
  assert.equal(typeof sol.scene.pendulum.planet, "string");
});

// ---------- More outcomes ----------
test("incline time, pendulum max speed, bounce back, KE percent", () => {
  const t = check(reverseSolve("I want the block to take exactly 2 seconds to reach the bottom", scene("incline")));
  assert.equal(t.goal.outcome, "time");
  const v = check(reverseSolve("make the pendulum reach 3 m/s at the bottom", scene("pendulum")));
  assert.equal(v.goal.outcome, "maxSpeed"); assert.deepEqual(changedParams(v), ["amplitude"]);
  const b = check(reverseSolve("I want the red cart to bounce back at 1 m/s", scene("collision")));
  assert.equal(b.goal.target, -1);
  const k = check(reverseSolve("lose 20 percent of the kinetic energy", scene("collision")));
  assert.deepEqual(changedParams(k), ["restitution"]);
  assert.ok(Math.abs(k.scene.collision.restitution - Math.sqrt(0.4)) < 0.002);
});

test("hand-built goal object (as other modules call it)", () => {
  const goal = { topic: "incline", outcome: "finalSpeed", comparator: "eq", target: 3, adjust: ["friction"], text: "" };
  const sol = check(solveGoal(goal, scene("incline")));
  assert.deepEqual(changedParams(sol), ["friction"]);
  const acc = check(solveGoal({ topic: "incline", outcome: "acceleration", comparator: "eq", target: 2, adjust: [] }, scene("projectile")));
  assert.equal(acc.topic, "incline");
});

test("stop dead with sticky carts still finds a real collision", () => {
  const sol = check(reverseSolve("make the red cart stop dead", scene("collision", { restitution: 0 })));
  const r = solve(sol.scene);
  assert.ok(r.collides && r.v1 - r.v2 > 0.005);
  assert.ok(Math.abs(r.v1f) < 0.001);
});

// ---------- Infeasible ----------
test("infeasible: 5 km is out of reach → best achievable + reason", () => {
  const sol = check(reverseSolve("make it land 5 km away", scene("projectile")), { ok: false });
  assert.ok(sol.achieved < 5000 && sol.achieved > 1000);
  assert.ok(sol.error > 3000);
  assert.match(sol.reason, /only reaches/);
  assert.equal(sol.scene.projectile.speed, 100);
});

test("infeasible with the named parameter → suggests another that works", () => {
  const sol = check(reverseSolve("what angle do I need to hit 100 meters", scene("projectile")), { ok: false });
  assert.ok(Math.abs(sol.scene.projectile.angle - 45) < 0.05, "best angle is 45°");
  assert.match(sol.reason, /launch speed/i);
  assert.ok(sol.alternative?.ok);
});

test("infeasible ramp speed and pendulum period", () => {
  check(reverseSolve("make the block reach the bottom at 200 m/s", scene("incline")), { ok: false });
  const p = check(reverseSolve("make the pendulum period exactly 60 seconds", scene("pendulum")), { ok: false });
  assert.ok(p.achieved < 60);
});

// ---------- Sensitivity ----------
test("sensitivity matches a finite difference of the exact solver", () => {
  const sol = check(reverseSolve("make it land 50 meters away", scene("projectile")));
  const s = sol.sensitivity.find((x) => x.param === "speed");
  assert.equal(sol.sensitivity[0].param, "speed", "changed param listed first");
  const p = sol.scene.projectile;
  const fd = (solve({ ...sol.scene, projectile: { ...p, speed: p.speed + 0.01 } }).range
    - solve({ ...sol.scene, projectile: { ...p, speed: p.speed - 0.01 } }).range) / 0.02;
  assert.ok(Math.abs(s.perUnit - fd) < 1e-3 * Math.abs(fd), `${s.perUnit} vs ${fd}`);
  assert.match(s.text, /^Each extra .* adds [\d.]+ m of range\.$/);
  const angle = sol.sensitivity.find((x) => x.param === "angle");
  assert.ok(Math.abs(angle.perUnit) < 0.01, "range is flat in angle at 45°");
});

// ---------- Not goals ----------
test("normal commands are not goals", () => {
  for (const u of [
    "launch at 20 m/s", "make it heavier", "set the angle to 30 degrees", "make the ramp steeper",
    "make it twice as fast", "make the string twice as long", "throw it at 30 degrees", "show me the pendulum",
    "make it go faster", "launch it at exactly 20 m/s", "make the blue cart 3 kg", "make them stick together",
    "I want to launch a ball at 20 meters per second", "replay", "go to the moon", "make the ramp 30 degrees",
    "make it bounce more", "i want a heavier ball",
  ]) assert.equal(detectGoal(u, scene("projectile")), null, u);
});

test("questions are not goals", () => {
  for (const [u, type] of [
    ["how far did it go?", "projectile"], ["what's the range?", "projectile"], ["how high does it go?", "projectile"],
    ["what speed did it land at?", "projectile"], ["how long does it take to fall 20 meters?", "projectile"],
    ["what is the maximum height?", "projectile"], ["why did the block stop?", "incline"],
    ["what's the period?", "pendulum"], ["how fast was the red cart going?", "collision"],
    ["how far does it go at 30 degrees", "projectile"],
  ]) assert.equal(detectGoal(u, scene(type)), null, u);
  assert.equal(reverseSolve("how far did it go?", scene("projectile")), null);
});

test("every say across many goals is short and symbol-free", () => {
  const cases = [
    ["make it land 120 meters away", "projectile"], ["make it reach 50 meters high", "projectile"],
    ["I want it to land at 30 m/s", "projectile"], ["I want the block to accelerate at 2 m/s^2", "incline"],
    ["make the block take 3 seconds to reach the bottom", "incline"], ["make the red cart leave at 1 m/s", "collision"],
    ["make it swing twice per second", "pendulum"], ["make it land 1500 meters away", "projectile"],
    ["lose as much energy as possible", "collision"], ["make the period exactly 0.5 seconds", "pendulum"],
  ];
  for (const [u, type] of cases) {
    const sol = reverseSolve(u, scene(type));
    assert.ok(sol, `no goal: ${u}`);
    assertSay(sol); assertBounds(sol);
    if (sol.ok && sol.goal.comparator === "eq") {
      const v = outcomeOf(sol);
      assert.ok(Math.abs(v - sol.goal.target) <= 0.005 * Math.max(Math.abs(sol.goal.target), 0.01), `${u}: ${v}`);
    }
  }
});

console.log(process.exitCode ? `\nSome tests failed (${passed} passed).` : `All ${passed} tests passed.`);
