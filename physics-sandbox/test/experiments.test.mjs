// Unit tests: Counterexample Engine (claim detection, experiment design, exact-solver results, verdicts, speech).
// Run with `node test/experiments.test.mjs`.
import assert from "node:assert/strict";
import { sanitizeScene, solve, RANGES, PLANETS } from "../public/physics.js";
import {
  CLAIM_VARIABLES, CLAIM_OUTCOMES, BELIEFS, detectClaim, designExperiment, runExperiment, testClaim,
} from "../public/experiments.js";

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (err) { console.error(`✗ ${name}\n  ${err.message}`); process.exitCode = 1; }
}
const close = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b} (±${eps})`);
const scene = (type, over = {}) => sanitizeScene({ type, [type]: over });
const words = (s) => s.trim().split(/\s+/).length;

/** Every report must satisfy the contract no matter which claim produced it. */
function checkReport(r, label) {
  assert.ok(r, `${label}: no report`);
  assert.ok(CLAIM_VARIABLES[r.topic].includes(r.variable), `${label}: variable ${r.variable}`);
  assert.ok(CLAIM_OUTCOMES[r.topic].includes(r.outcome), `${label}: outcome ${r.outcome}`);
  assert.ok(BELIEFS.includes(r.claim.belief), `${label}: belief ${r.claim.belief}`);
  assert.ok(["increase", "decrease"].includes(r.claim.change), `${label}: change`);
  assert.ok(r.trials.length >= 2 && r.trials.length <= 3, `${label}: ${r.trials.length} trials`);
  assert.deepEqual(r.trials.map((t) => t.id), ["A", "B", "C"].slice(0, r.trials.length));
  assert.ok(!r.held.some((h) => h.param === r.variable), `${label}: held includes the variable`);
  for (const t of r.trials) {
    assert.equal(t.scene.type, r.topic, `${label}: trial scene type`);
    // Every other parameter is held fixed across trials.
    for (const h of r.held) assert.equal(t.scene[r.topic][h.param], h.value, `${label}: ${h.param} not held in trial ${t.id}`);
    // The trial scene is already clean: sanitizing it again changes nothing in this topic.
    const again = sanitizeScene(t.scene);
    for (const k of Object.keys(RANGES[r.topic])) assert.equal(again[r.topic][k], t.scene[r.topic][k], `${label}: ${k} out of range`);
  }
  r.results.forEach((res, i) => {
    const sol = solve(r.trials[i].scene);
    const v = r.topic === "collision" && !sol.collides ? null : sol[r.outcome];
    if (v !== null) assert.equal(res.outcomeValue, v, `${label}: result ${res.id} not from the solver`);
    assert.ok(res.outcomeText && !/NaN|undefined/.test(res.outcomeText), `${label}: outcomeText`);
  });
  assert.ok(["increase", "decrease", "no_change", "mixed"].includes(r.actual), `${label}: actual`);
  assert.ok(["supported", "refuted", "partly"].includes(r.verdict), `${label}: verdict`);
  assert.ok(r.sensitivity && typeof r.sensitivity.text === "string" && r.sensitivity.text.length > 0, `${label}: sensitivity`);
  assert.ok(r.sensitivity.elasticity === null || Number.isFinite(r.sensitivity.elasticity), `${label}: elasticity`);
  assert.ok(words(r.headline) <= 8, `${label}: headline too long: ${r.headline}`);
  assert.ok(words(r.say) <= 35, `${label}: say too long (${words(r.say)}): ${r.say}`);
  assert.ok(!/[°²×→√θμ=%∞/]|NaN|undefined|Infinity/.test(r.say), `${label}: say has symbols: ${r.say}`);
  assert.ok(!/\d\.\d{3,}/.test(r.say), `${label}: say has more than 3 sig figs: ${r.say}`);
  assert.ok(r.why && !/NaN|undefined/.test(r.why), `${label}: why`);
  return r;
}

// ---------- the nine headline claims ----------

test("heavier ball goes farther → refuted, mass is display-only", () => {
  const r = checkReport(testClaim("what if the ball is heavier, it'll go farther right?", scene("projectile")), "heavier ball");
  assert.equal(r.topic, "projectile"); assert.equal(r.variable, "mass"); assert.equal(r.outcome, "range");
  assert.equal(r.claim.belief, "increase");
  assert.deepEqual(r.results.map((x) => x.value), [0.1, 1, 10]);
  assert.equal(r.actual, "no_change"); assert.equal(r.verdict, "refuted");
  close(r.results[0].outcomeValue, 40.77);
  assert.equal(r.sensitivity.elasticity, 0);
  assert.equal(r.sensitivity.text, "Changing the mass changed nothing.");
  assert.equal(r.trials[2].scene.projectile.mass, 10);
});

test("heavier block slides down faster → refuted (a independent of mass)", () => {
  const r = checkReport(testClaim("I think a heavier block slides down faster", scene("incline")), "heavier block");
  assert.equal(r.topic, "incline"); assert.equal(r.variable, "mass"); assert.equal(r.outcome, "acceleration");
  assert.deepEqual(r.results.map((x) => x.value), [2.5, 5, 10]);
  for (const x of r.results) close(x.outcomeValue, 3.206);
  assert.equal(r.verdict, "refuted");
  assert.match(r.say, /meters per second squared/);
});

test("bigger swing takes longer → partly (small elliptic effect)", () => {
  const r = checkReport(testClaim("a bigger swing takes longer", scene("pendulum")), "bigger swing");
  assert.equal(r.variable, "amplitude"); assert.equal(r.outcome, "period");
  assert.equal(r.actual, "increase"); assert.equal(r.verdict, "partly");
  const [a, , c] = r.results.map((x) => x.outcomeValue);
  assert.ok(c / a > 1.03 && c / a < 1.1, `ratio ${c / a}`);
  assert.ok(r.sensitivity.elasticity > 0 && r.sensitivity.elasticity < 0.1);
  assert.match(r.say, /percent/);
});

test("heavier things fall faster → refuted (same time in the air)", () => {
  const r = checkReport(testClaim("heavier things fall faster", scene("projectile")), "fall faster");
  assert.equal(r.variable, "mass"); assert.equal(r.outcome, "flightTime"); assert.equal(r.claim.belief, "decrease");
  assert.equal(r.actual, "no_change"); assert.equal(r.verdict, "refuted");
});

test("sticking together loses momentum → refuted; KE lost is mentioned", () => {
  const r = checkReport(testClaim("if they stick together momentum is lost", scene("collision")), "sticky momentum");
  assert.equal(r.variable, "restitution"); assert.equal(r.outcome, "pf");
  assert.equal(r.claim.change, "decrease"); assert.equal(r.claim.belief, "decrease");
  assert.deepEqual(r.results.map((x) => x.value), [0, 0.5, 1]);
  for (const x of r.results) close(x.outcomeValue, 6, 1e-9);
  assert.equal(r.actual, "no_change"); assert.equal(r.verdict, "refuted");
  close(r.results[0].sol.keLost, 3, 1e-9);
  assert.match(r.say, /momentum/i); assert.match(r.say, /kinetic energy/i); assert.match(r.say, /3 joules/);
});

test("45° always goes farthest → refuted from a cliff, optimum found by scanning", () => {
  const r = checkReport(testClaim("45 degrees always goes farthest", scene("projectile")), "45 always");
  assert.equal(r.variable, "angle"); assert.equal(r.claim.kind, "optimal_angle");
  const h = r.trials[0].scene.projectile.height;
  assert.ok(h >= 20, `height ${h}`);
  assert.ok(r.optimum.angle < 40 && r.optimum.angle > 30, `optimum ${r.optimum.angle}`);
  // Closed form for the optimum from height h: tan θ = v / √(v² + 2gh)
  const v = 20, g = 9.81;
  close(r.optimum.angle, Math.atan(v / Math.sqrt(v * v + 2 * g * h)) * 180 / Math.PI, 0.1);
  const at45 = r.results.find((x) => x.value === 45);
  const best = r.results.reduce((a, b) => (b.outcomeValue > a.outcomeValue ? b : a));
  assert.ok(best.value < 45 && best.outcomeValue > at45.outcomeValue);
  assert.equal(r.verdict, "refuted");
  assert.match(r.say, /cliff/);
});

test("45° on level ground → supported", () => {
  const r = checkReport(testClaim("45 degrees goes farthest on level ground", scene("projectile")), "45 level");
  assert.equal(r.trials[0].scene.projectile.height, 0);
  close(r.optimum.angle, 45, 0.11);
  assert.equal(r.verdict, "supported");
});

test("doubling the speed doubles the range → refuted, ×4", () => {
  const r = checkReport(testClaim("doubling the speed doubles the range", scene("projectile")), "double speed");
  assert.equal(r.claim.kind, "factor"); assert.equal(r.claim.factor, 2); assert.equal(r.claim.expectedFactor, 2);
  assert.deepEqual(r.results.map((x) => x.value), [20, 40]);
  close(r.results[1].outcomeValue / r.results[0].outcomeValue, 4, 1e-9);
  close(r.sensitivity.elasticity, 2, 1e-6);
  assert.equal(r.verdict, "refuted");
  assert.match(r.say, /4 times/);
  assert.equal(r.sensitivity.text, "Doubling the speed multiplied the range by 4.");
});

test("doubling the speed quadruples the range → supported", () => {
  const r = checkReport(testClaim("if you double the speed the range quadruples", scene("projectile")), "quadruple");
  assert.equal(r.claim.expectedFactor, 4); assert.equal(r.verdict, "supported");
});

test("the heavier cart always keeps going forward → it depends", () => {
  const r = checkReport(testClaim("the heavier cart always keeps going forward", scene("collision")), "heavier cart");
  assert.equal(r.claim.kind, "heavier_cart"); assert.equal(r.variable, "m2"); assert.equal(r.outcome, "v1f");
  assert.deepEqual(r.results.map((x) => x.value), [1, 2, 4]);
  close(r.results[0].outcomeValue, 1, 1e-9); close(r.results[1].outcomeValue, 0, 1e-9); close(r.results[2].outcomeValue, -1, 1e-9);
  assert.equal(r.verdict, "partly");
  assert.match(r.say, /bounces back/);
});

test("on the Moon the pendulum swings faster → refuted, 2.46× slower", () => {
  const r = checkReport(testClaim("On the Moon the pendulum swings faster", scene("pendulum")), "moon pendulum");
  assert.equal(r.variable, "gravity"); assert.equal(r.outcome, "period");
  assert.equal(r.claim.change, "decrease"); assert.equal(r.claim.belief, "decrease");
  assert.deepEqual(r.trials.map((t) => t.label), ["Moon", "Earth", "Jupiter"]);
  assert.deepEqual(r.results.map((x) => x.value), [PLANETS.Moon, PLANETS.Earth, PLANETS.Jupiter]);
  const moon = r.results[0].outcomeValue, earth = r.results[1].outcomeValue;
  close(moon / earth, Math.sqrt(9.81 / 1.62), 1e-9);
  close(r.sensitivity.elasticity, -0.5, 1e-6);
  assert.equal(r.verdict, "refuted");
  assert.match(r.sensitivity.text, /2\.46/);
  assert.match(r.say, /Moon/);
});

// ---------- more claims across the four labs ----------

test("bare question 'what if it's heavier?' → inferred intuition", () => {
  const r = checkReport(testClaim("what if it's heavier?", scene("projectile")), "bare heavier");
  assert.equal(r.claim.inferred, true); assert.equal(r.claim.belief, "increase");
  assert.match(r.say, /^Many people expect/);
  assert.equal(r.verdict, "refuted");
});

test("longer string swings slower → supported, period ∝ √L", () => {
  const r = checkReport(testClaim("a longer string makes it swing slower", scene("pendulum")), "longer string");
  assert.equal(r.variable, "length"); assert.equal(r.verdict, "supported");
  close(r.sensitivity.elasticity, 0.5, 0.01);
});

test("doubling the length doubles the period → refuted, ×1.41", () => {
  const r = checkReport(testClaim("doubling the length doubles the period", scene("pendulum")), "double length");
  close(r.results[1].outcomeValue / r.results[0].outcomeValue, Math.SQRT2, 1e-6);
  assert.equal(r.verdict, "refuted"); assert.match(r.say, /1\.41 times/);
});

test("icy ramp makes the block slower → refuted (less friction, more acceleration)", () => {
  const r = checkReport(testClaim("the ramp is icy so the block slides slower", scene("incline")), "icy");
  assert.equal(r.variable, "friction"); assert.equal(r.claim.change, "decrease");
  assert.equal(r.actual, "decrease"); assert.equal(r.verdict, "refuted");
});

test("steeper ramp slides faster → supported", () => {
  const r = checkReport(testClaim("I bet a steeper ramp makes it slide faster", scene("incline")), "steeper ramp");
  assert.equal(r.variable, "angle"); assert.equal(r.verdict, "supported");
});

test("heavier block makes more heat → supported", () => {
  const r = checkReport(testClaim("surely a heavier block makes more heat", scene("incline")), "heat");
  assert.equal(r.outcome, "heat"); assert.equal(r.verdict, "supported");
  close(r.sensitivity.elasticity, 1, 1e-6);
});

test("steeper always goes farther (projectile) → partly, peaks at 45", () => {
  const r = checkReport(testClaim("a steeper angle always goes farther", scene("projectile")), "steeper projectile");
  assert.equal(r.actual, "mixed"); assert.equal(r.verdict, "partly");
});

test("on the Moon the ball goes farther → supported", () => {
  const r = checkReport(testClaim("I think on the moon the ball will go farther", scene("projectile")), "moon ball");
  assert.equal(r.variable, "gravity"); assert.equal(r.verdict, "supported");
});

test("higher cliff lands farther → supported", () => {
  const r = checkReport(testClaim("if you throw it off a higher cliff it lands farther", scene("projectile")), "cliff");
  assert.equal(r.variable, "height"); assert.deepEqual(r.results.map((x) => x.value), [0, 10, 20]);
  assert.equal(r.verdict, "supported");
});

test("pendulum mass doesn't matter → supported", () => {
  const r = checkReport(testClaim("mass doesn't matter for a pendulum", scene("pendulum")), "pendulum mass");
  assert.equal(r.claim.belief, "no_change"); assert.equal(r.verdict, "supported");
});

test("heavier bob swings faster → refuted", () => {
  const r = checkReport(testClaim("a heavier bob swings faster", scene("pendulum")), "heavier bob");
  assert.equal(r.variable, "mass"); assert.equal(r.verdict, "refuted");
});

test("blue cart heavier → red bounces back → supported", () => {
  const r = checkReport(testClaim("if the blue cart is heavier red bounces back", scene("collision")), "blue heavier");
  assert.equal(r.variable, "m2"); assert.equal(r.outcome, "v1f"); assert.equal(r.verdict, "supported");
});

test("heavier red cart pushes blue faster → supported", () => {
  const r = checkReport(testClaim("a heavier red cart will push the blue one faster", scene("collision")), "red heavier");
  assert.equal(r.variable, "m1"); assert.equal(r.outcome, "v2f"); assert.equal(r.verdict, "supported");
});

test("bouncier carts lose less energy → supported", () => {
  const r = checkReport(testClaim("bouncier carts lose less energy", scene("collision")), "bouncier");
  assert.equal(r.variable, "restitution"); assert.equal(r.outcome, "keLost"); assert.equal(r.verdict, "supported");
});

test("specific numbers become trial values", () => {
  const c = detectClaim("a 60 kg block slides faster than a 5 kg block", scene("incline"));
  assert.equal(c.variable, "mass"); assert.equal(c.change, "increase");
  const e = designExperiment(c, scene("incline"));
  const vals = e.trials.map((t) => t.value);
  assert.ok(vals.includes(60) && vals.includes(5), `values ${vals}`);
  checkReport(runExperiment(e), "numbers");
});

test("non-colliding scene still gives a meaningful collision test", () => {
  const r = checkReport(testClaim("if they stick together momentum is lost", scene("collision", { v1: 0, v2: 2 })), "no collide");
  assert.ok(r.results.every((x) => x.sol.collides));
});

test("topic comes from the words, not the current lab", () => {
  assert.equal(detectClaim("heavier things fall faster", scene("pendulum")).topic, "projectile");
  assert.equal(detectClaim("a bigger swing takes longer", scene("projectile")).topic, "pendulum");
  assert.equal(detectClaim("what if it's heavier?", scene("incline")).topic, "incline");
  assert.equal(detectClaim("the heavier one hits the ground first", scene("projectile")).outcome, "flightTime");
  assert.equal(detectClaim("what if it's heavier?", scene("sandbox")).topic, "projectile");
});

test("results never exceed RANGES and scenes stay sanitized", () => {
  const r = checkReport(testClaim("doubling the speed doubles the range", scene("projectile", { speed: 90 })), "fast double");
  assert.ok(r.trials.every((t) => t.value <= 100));
  close(r.results[1].value / r.results[0].value, 2, 1e-9);
});

// ---------- not claims ----------

test("plain commands and questions return null", () => {
  for (const [u, t] of [
    ["make it heavier", "projectile"], ["launch at 20 m/s", "projectile"], ["double the speed", "projectile"],
    ["set the angle to 30 degrees", "projectile"], ["go to the moon", "pendulum"], ["show me the pendulum", "projectile"],
    ["how far does it go", "projectile"], ["what's the period?", "pendulum"], ["make the string longer", "pendulum"],
    ["what if I launch it at 30 degrees", "projectile"], ["reset", "incline"], ["", "projectile"],
    ["make the ramp steeper", "incline"], ["throw it from a higher cliff", "projectile"],
  ]) {
    assert.equal(detectClaim(u, scene(t)), null, `"${u}" should not be a claim`);
    assert.equal(testClaim(u, scene(t)), null);
  }
});

test("detectClaim tolerates missing scenes and odd input", () => {
  assert.equal(detectClaim(undefined), null);
  const c = detectClaim("heavier things fall faster");
  assert.equal(c.topic, "projectile");
  checkReport(testClaim("heavier things fall faster"), "no scene");
});

console.log(process.exitCode ? `\nSome tests failed (${passed} passed).` : `All ${passed} tests passed.`);
