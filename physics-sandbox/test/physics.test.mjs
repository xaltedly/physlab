// Unit tests: exact solvers, offline brain, textbook problems, answers. Run with `npm test`.
import assert from "node:assert/strict";
import {
  DEFAULT_SCENE, cloneScene, sanitizeScene, solve, solveCollision, solveProjectile, solveIncline, solvePendulum,
  collisionPositions, inclineState, pendulumState, ellipticK, baseRate, MAX_PLAY_SECONDS,
} from "../public/physics.js";
import { parseOffline, parseProblem, explainOffline, normalize, looksLikeProblem } from "../public/parser.js";
import { answerFor, workingFor, summarize, ASKED } from "../public/answers.js";
import { SAMPLE_PROBLEMS } from "../public/problems.js";
import { buildScenario, keyResults, scenarioAnswer, valueRows } from "../public/scenario.js";

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (err) { console.error(`✗ ${name}\n  ${err.message}`); process.exitCode = 1; }
}
const close = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b} (±${eps})`);

// ---------- solvers ----------
test("projectile 20 m/s @ 45° on level ground", () => {
  const p = solveProjectile({ speed: 20, angle: 45, height: 0, gravity: 9.81, planet: "Earth" });
  close(p.range, 40.77); close(p.maxHeight, 10.19); close(p.flightTime, 2.883); close(p.impactSpeed, 20);
});
test("projectile off a 12 m cliff", () => {
  const p = solveProjectile({ speed: 18, angle: 35, height: 12, gravity: 9.81, planet: "Earth" });
  close(p.flightTime, 2.938); close(p.range, 43.31);
});
test("ramp 30°, μ 0.2, 4 m", () => {
  const r = solveIncline({ mass: 5, angle: 30, friction: 0.2, length: 4, v0: 0, gravity: 9.81, planet: "Earth" });
  close(r.acceleration, 3.206); close(r.finalSpeed, 5.064); close(r.normal, 42.48); close(r.frictionForce, 8.496);
  // energy check: PE lost = KE gained + heat
  close(r.deltaPE, r.keFinal - r.ke0 + r.heat, 1e-9);
  const [s] = inclineState(r, r.time); close(s, 4, 1e-9);
});
test("frictionless ramp", () => {
  const r = solveIncline({ mass: 5, angle: 30, friction: 0, length: 4, v0: 0, gravity: 9.81, planet: "Earth" });
  close(r.acceleration, 4.905); close(r.heat, 0);
});
test("friction holds the block", () => {
  const r = solveIncline({ mass: 5, angle: 20, friction: 0.5, length: 4, v0: 0, gravity: 9.81, planet: "Earth" });
  assert.equal(r.holds, true); assert.equal(r.moving, false);
  assert.equal(answerFor(r, "finalSpeed").text, "It doesn't move");
});
test("pushed block that stops before the bottom", () => {
  const r = solveIncline({ mass: 2, angle: 10, friction: 0.5, length: 10, v0: 2, gravity: 9.81, planet: "Earth" });
  assert.equal(r.reachesBottom, false); assert.ok(r.distance < 10);
  const [s, v] = inclineState(r, r.time + 5); close(s, r.distance, 1e-9); close(v, 0, 1e-9);
});
test("collisions", () => {
  const r = solveCollision({ m1: 2, v1: 3, m2: 1, v2: 0, restitution: 1 });
  close(r.v1f, 1, 1e-9); close(r.v2f, 4, 1e-9); close(r.p, r.pf, 1e-9); close(r.keLostPct, 0, 1e-9);
  const s = solveCollision({ m1: 2, v1: 3, m2: 1, v2: 0, restitution: 0 });
  close(s.v1f, 2, 1e-9); close(s.v2f, 2, 1e-9); close(s.keLostPct, 100 / 3, 1e-9);
  const [a, b] = collisionPositions(r, r.tc); close(b - a, 0.8, 1e-9);
  assert.equal(solveCollision({ m1: 1, v1: 1, m2: 1, v2: 2, restitution: 1 }).collides, false);
});
test("pendulum period, exact and small-angle", () => {
  close(ellipticK(0), Math.PI / 2, 1e-12);
  close(ellipticK(Math.sin(Math.PI / 4)), 1.854075, 1e-6); // 90° amplitude
  const p = solvePendulum({ length: 2, amplitude: 20, mass: 1, gravity: 9.81, planet: "Earth" });
  close(p.smallAnglePeriod, 2.837); close(p.period, 2.859); close(p.maxSpeed, 1.540);
  // RK4 animation returns to the release angle after one exact period
  const [th] = pendulumState(p, p.period); close(th, (20 * Math.PI) / 180, 1e-3);
  const moon = solvePendulum({ length: 2, amplitude: 20, mass: 1, gravity: 1.62, planet: "Moon" });
  close(moon.period, 7.035);
});
test("clamping and planets", () => {
  const c = sanitizeScene({ type: "collision", collision: { m1: 1e6, v1: "x" } });
  assert.equal(c.collision.m1, 5000); assert.equal(c.collision.v1, DEFAULT_SCENE.collision.v1);
  const s = sanitizeScene({ type: "nope", projectile: { gravity: 1.62, planet: "Earth" } });
  assert.equal(s.type, "projectile"); assert.equal(s.projectile.planet, "Moon");
  const sb = sanitizeScene({ type: "sandbox", sandbox: { balls: 3.6, boxes: -2, ramp: "yes" } });
  assert.equal(sb.sandbox.balls, 4); assert.equal(sb.sandbox.boxes, 0); assert.equal(sb.sandbox.ramp, true);
});
test("long runs are compressed for playback", () => {
  const moon = solve(sanitizeScene({ type: "projectile", projectile: { speed: 100, angle: 45, gravity: 1.62 } }));
  assert.ok(moon.duration / baseRate(moon) <= MAX_PLAY_SECONDS + 1e-9);
  assert.equal(baseRate(solveProjectile({ speed: 5, angle: 45, height: 0, gravity: 9.81 })), 1);
});

// ---------- offline brain: the demo script ----------
let scene = cloneScene(DEFAULT_SCENE);
let results = solve(scene), prev = null;
function say(utterance) {
  const out = parseOffline(utterance, scene);
  if (out.action === "run") {
    prev = results;
    scene = sanitizeScene(out.scene, scene);
    results = solve(scene);
  }
  return out;
}

test("projectile commands", () => {
  let o = say("Launch a ball at 20 meters per second at 45 degrees");
  assert.equal(o.action, "run"); assert.equal(scene.type, "projectile");
  assert.equal(scene.projectile.speed, 20); assert.equal(scene.projectile.angle, 45);
  o = say("Now do it on the Moon");
  assert.equal(scene.projectile.planet, "Moon");
  assert.match(explainOffline(results, prev, "why did it go so much farther?"), /times as far/);
  assert.equal(say("How far did it go?").action, "explain");
  assert.match(explainOffline(results, prev, "How far did it go?"), /Horizontal distance is 247 meters/);
  say("now launch it at 30 m/s");
  assert.equal(scene.projectile.planet, "Moon", "a follow-up keeps the Moon");
  assert.equal(scene.projectile.speed, 30);
  say("throw a rock off a 30 meter cliff at 10 m/s");
  assert.equal(scene.projectile.height, 30); assert.equal(scene.projectile.planet, "Earth", "a new throw starts on Earth");
  say("throw it harder"); assert.equal(scene.projectile.speed, 15);
});

test("ramp commands", () => {
  let o = say("Put a 5 kilogram block on a 30 degree ramp with friction 0.2");
  assert.equal(o.action, "run"); assert.equal(scene.type, "incline");
  assert.deepEqual([scene.incline.mass, scene.incline.angle, scene.incline.friction], [5, 30, 0.2]);
  o = say("What if the ramp is frictionless?");
  assert.equal(o.action, "run"); assert.equal(scene.incline.friction, 0);
  assert.equal(say("Why is it faster?").action, "explain");
  assert.match(explainOffline(results, prev, "Why is it faster?"), /Less friction/);
  say("make it steeper"); assert.equal(scene.incline.angle, 40);
  say("make the block twice as heavy"); assert.equal(scene.incline.mass, 10);
  assert.match(explainOffline(results, prev, "why"), /Mass cancels out/);
  say("give it a push"); assert.equal(scene.incline.v0, 2); assert.equal(scene.type, "incline");
});

test("collision commands", () => {
  let o = say("A 2 kilogram cart at 3 meters per second hits a 1 kilogram cart at rest");
  assert.equal(o.action, "run");
  assert.deepEqual([scene.collision.m1, scene.collision.v1, scene.collision.m2, scene.collision.v2], [2, 3, 1, 0]);
  say("Make the blue cart way heavier");
  assert.equal(scene.collision.m2, 5); assert.ok(results.v1f < 0, "red cart should bounce back");
  assert.equal(say("Why did the red cart bounce back?").action, "explain");
  assert.match(explainOffline(results, prev, "Why did the red cart bounce back?"), /heavier/);
  say("What if they stick together?"); assert.equal(scene.collision.restitution, 0);
  assert.equal(say("slow motion please").action, "slowmo");
  say("A 3 kg cart moving at 2 m/s and a 1 kg cart moving at 4 m/s toward each other");
  assert.deepEqual([scene.collision.m1, scene.collision.v1, scene.collision.m2, scene.collision.v2], [3, 2, 1, -4]);
  say("two kilogram cart at three meters per second hits a one kilogram cart");
  assert.deepEqual([scene.collision.m1, scene.collision.v1, scene.collision.m2], [2, 3, 1]);
});

test("pendulum + sandbox + misc commands", () => {
  say("Swing a 2 meter pendulum from 20 degrees");
  assert.equal(scene.type, "pendulum"); assert.equal(scene.pendulum.length, 2); assert.equal(scene.pendulum.amplitude, 20);
  say("Now on the Moon"); assert.equal(scene.pendulum.planet, "Moon");
  assert.match(explainOffline(results, prev, "why is it slower"), /times as long/);
  say("make the bob heavier"); assert.equal(scene.pendulum.mass, 2);
  say("open the sandbox"); assert.equal(scene.type, "sandbox");
  const before = scene.sandbox.balls;
  say("drop 10 balls"); assert.equal(scene.sandbox.balls, before + 10);
  say("remove the ramp"); assert.equal(scene.sandbox.ramp, false);
  say("add a ramp"); assert.equal(scene.sandbox.ramp, true); assert.equal(scene.type, "sandbox");
  say("make everything super bouncy"); assert.equal(scene.sandbox.bounciness, 0.95);
  say("clear everything"); assert.equal(scene.sandbox.balls, 0);
  say("show me the ramp"); assert.equal(scene.type, "incline");
  assert.equal(say("replay").action, "replay");
  assert.equal(say("what's the weather today").action, "unsupported");
  assert.equal(say("simulate the problem on my screen").action, "solve_problem");
  assert.equal(normalize("25° at 18 m/s and 9.8 m/s²").trim(), "25 degrees at 18 mps and 9.8 mps2");
});

// ---------- textbook problems ----------
const EXPECTED = {
  "3.4": ["projectile", "range", 43.315],
  "4.7": ["incline", "finalSpeed", 4.11],
  "6.2": ["collision", "v1f", 8.57],
  "9.1": ["pendulum", "period", 6.05],
};
for (const p of SAMPLE_PROBLEMS) {
  test(`sample problem ${p.id} (${p.topic})`, () => {
    assert.ok(looksLikeProblem(p.text), "should read as a problem");
    const out = parseProblem(p.text);
    assert.ok(!out.error, out.error);
    const [type, asked, value] = EXPECTED[p.id];
    assert.equal(out.scene.type, type); assert.equal(out.asked, asked);
    const r = solve(sanitizeScene(out.scene));
    const a = answerFor(r, out.asked);
    close(a.value, value, 0.01);
    const working = workingFor(r);
    assert.ok(working.some((l) => l.key === asked), "working shows the asked line");
    assert.equal(parseOffline(p.text, DEFAULT_SCENE).action, "solve_problem");
  });
}
test("more textbook phrasings", () => {
  const cases = [
    ["A stone is thrown horizontally at 15 m/s from a 20 m high building. How long does it take to hit the ground?", "projectile", "flightTime", 2.019],
    ["A ball is launched at 25 m/s at an angle of 60 degrees. What maximum height does it reach?", "projectile", "maxHeight", 23.89],
    ["A 2 kg block slides down a frictionless incline of 40°. What is its acceleration?", "incline", "acceleration", 6.306],
    ["A 4 kg cart moving at 6 m/s collides elastically with a 2 kg cart at rest. Find the velocity of the second cart after the collision.", "collision", "v2f", 8],
    ["A 0.5 kg ball moving at 4 m/s hits a 1.5 kg ball at rest and they stick together. How much kinetic energy is lost?", "collision", "keLost", 3],
    ["A pendulum with a length of 0.8 m is pulled back 30 degrees and released. What is its maximum speed?", "pendulum", "maxSpeed", 1.450],
  ];
  for (const [text, type, asked, value] of cases) {
    const out = parseProblem(text);
    assert.equal(out.scene?.type, type, text); assert.equal(out.asked, asked, text);
    close(answerFor(solve(sanitizeScene(out.scene)), asked).value, value, 0.01);
  }
  assert.ok(parseProblem("What is the meaning of life?").error);
  assert.ok(parseProblem("   ").error);
});
// ---------- offline brain: how people actually talk (speech-to-text, filler, what-ifs) ----------
// [starting lab (or {type, <lab>: overrides}), utterance, action, lab?, expected params?]
const SPOKEN = [
  ["projectile", "um can you launch a ball at three point five meters per second", "run", "projectile", { speed: 3.5 }],
  ["projectile", "hey physicsvoice throw a ball at thirty meters per second at sixty degrees", "run", "projectile", { speed: 30, angle: 60 }],
  ["incline", "set the friction to zero point two five", "run", "incline", { friction: 0.25 }],
  ["projectile", "throw it at a hundred meters per second", "run", "projectile", { speed: 100 }],
  ["projectile", "launch a ball at 54 km/h", "run", "projectile", { speed: 15 }],
  ["projectile", "throw it horizontally off a twenty meter cliff", "run", "projectile", { angle: 0, height: 20 }],
  [{ type: "projectile", projectile: { height: 10 } }, "make the cliff higher", "run", "projectile", { height: 20 }],
  ["projectile", "let go of it from ten meters", "run", "projectile", { speed: 0, height: 10 }],
  ["projectile", "what if gravity was half as strong", "run", "projectile", { gravity: 4.905 }],
  ["projectile", "double the gravity", "run", "projectile", { gravity: 19.62 }],
  ["projectile", "lower the angle", "run", "projectile", { angle: 30 }],
  ["incline", "set the angle to forty five degrees", "run", "incline", { angle: 45 }],
  ["incline", "what if mu was zero point five", "run", "incline", { friction: 0.5 }],
  ["incline", "what if the block weighed five hundred grams", "run", "incline", { mass: 0.5 }],
  ["incline", "make the ramp fifty centimeters long", "run", "incline", { length: 0.5 }],
  ["incline", "turn off friction", "run", "incline", { friction: 0 }],
  ["incline", "make the angle sixty degrees and the friction zero point one", "run", "incline", { angle: 60, friction: 0.1 }],
  ["incline", "projectiles", "run", "projectile"],
  ["collision", "make the blue cart move toward the red one at two meters per second", "run", "collision", { v1: 3, v2: -2 }],
  ["collision", "make the blue cart ten kilograms", "run", "collision", { m1: 2, m2: 10 }],
  ["collision", "what if they were the same mass", "run", "collision", { m2: 2 }],
  ["collision", "a two point five kilogram cart at one point five meters per second hits a parked one kilogram cart", "run", "collision", { m1: 2.5, v1: 1.5, m2: 1, v2: 0 }],
  ["pendulum", "pull it back to thirty degrees", "run", "pendulum", { amplitude: 30 }],
  ["pendulum", "set the length to zero point five meters", "run", "pendulum", { length: 0.5 }],
  ["pendulum", "make it a ninety centimeter pendulum", "run", "pendulum", { length: 0.9 }],
  ["sandbox", "add a few boxes", "run", "sandbox", { boxes: 8 }],
  ["sandbox", "turn off gravity", "run", "sandbox", { gravity: 0.5 }],
  ["sandbox", "get rid of the ramp", "run", "sandbox", { ramp: false }],
  ["collision", "slow it down", "slowmo"],
  ["projectile", "go", "replay"],
  ["projectile", "can you help me with this physics problem", "solve_problem"],
  ["projectile", "solve question three", "solve_problem"],
  ["projectile", "go to sleep", "unsupported"],
  ["projectile", "how much does a tesla cost", "unsupported"],
  ["incline", "turn on the traffic light", "unsupported"],
];
test("spoken commands, what-ifs and nonsense", () => {
  for (const [start, u, action, type, params] of SPOKEN) {
    const base = cloneScene(DEFAULT_SCENE);
    if (typeof start === "string") base.type = start;
    else for (const [k, v] of Object.entries(start)) if (k === "type") base.type = v; else Object.assign(base[k], v);
    const s0 = sanitizeScene(base);
    const out = parseOffline(u, s0);
    assert.equal(out.action, action, u);
    if (!type) continue;
    const s = sanitizeScene(out.scene, s0);
    assert.equal(s.type, type, u);
    for (const [k, v] of Object.entries(params ?? {})) {
      if (typeof v === "boolean") assert.equal(s[type][k], v, `${u}: ${k}`);
      else close(s[type][k], v, 1e-6);
    }
  }
});
test("questions pick the right quantity", () => {
  const cases = [
    ["projectile", "how fast was it going when it landed", /Speed when it lands/],
    ["collision", "how fast is the blue cart going after", /Blue cart/],
    ["incline", "how much heat was made", /Heat from friction/],
    ["pendulum", "how long does one swing take", /Period is/],
  ];
  for (const [type, u, re] of cases) {
    const s0 = sanitizeScene({ type });
    assert.equal(parseOffline(u, s0).action, "explain", u);
    assert.match(explainOffline(solve(s0), null, u), re);
  }
});
test("unit conversions in normalize", () => {
  assert.equal(normalize("72 km/h").trim(), "20 mps");
  assert.equal(normalize("40 cm ramp").trim(), "0.4 meters ramp");
  assert.equal(normalize("a 500 g block").trim(), "a 0.5 kg block");
  assert.equal(normalize("where g = 1.62").trim(), "where g = 1.62");
  assert.equal(normalize("zero point two five").trim(), "0.25");
});
test("textbook problems: conversions, drops, horizontal throws, carts named by mass", () => {
  const T0 = (L, g = 9.81) => 2 * Math.PI * Math.sqrt(L / g);
  const cases = [
    ["A stone is dropped from a bridge 30 m above the water. How long does it take to reach the water below the bridge?", "projectile", "flightTime", Math.sqrt(60 / 9.81)],
    ["A ball rolls off a 1.2 m high table at 3 m/s. How far from the edge of the table does the ball land?", "projectile", "range", 3 * Math.sqrt(2.4 / 9.81)],
    ["A package is dropped from a plane flying horizontally at 60 m/s at an altitude of 80 m. How far ahead does it land?", "projectile", "range", 60 * Math.sqrt(160 / 9.81)],
    ["A golfer hits a ball at 40 m/s at 45 degrees to the horizontal. How long is the ball in the air?", "projectile", "flightTime", 5.766],
    ["A water balloon is dropped from a 20 m balcony. How fast is it moving just before it hits the ground?", "projectile", "impactSpeed", Math.sqrt(2 * 9.81 * 20)],
    ["A ball is kicked at 72 km/h at 30° above the horizontal. How far does it travel before landing on the field?", "projectile", "range", 35.31],
    ["A sled slides down a 20 m long hill inclined at 15 degrees. Ignore friction. How long does it take to reach the bottom?", "incline", "time", 3.969],
    ["A 500 g block slides down a 2 m long incline at 45° with μk = 0.3. What is the friction force on the block?", "incline", "frictionForce", 1.0405],
    ["A 3 kg cart moving at 4 m/s collides elastically with a 1 kg cart moving at 2 m/s in the same direction. Find the velocity of the 1 kg cart after the collision.", "collision", "v2f", 5],
    ["A 600 g ball at 10 m/s strikes a 400 g ball at rest in a perfectly elastic collision. What is the speed of the second ball afterward?", "collision", "v2f", 12],
    ["A simple pendulum of length 2.5 m swings back and forth on Earth. What is its period?", "pendulum", "period", T0(2.5)],
    ["A 200 g mass hangs from a 50 cm string and swings as a pendulum. What is the frequency of its oscillation?", "pendulum", "frequency", 1 / T0(0.5)],
  ];
  for (const [text, type, asked, value] of cases) {
    const out = parseProblem(text);
    assert.equal(out.scene?.type, type, text); assert.equal(out.asked, asked, text);
    close(answerFor(solve(sanitizeScene(out.scene)), asked).value, value, 0.01 * Math.max(1, value));
    assert.equal(parseOffline(text, DEFAULT_SCENE).action, "solve_problem", text);
  }
});
test("held block still reports normal and friction force", () => {
  const out = parseProblem("A 10 kg box rests on a ramp at 15°, μs 0.5. What is the normal force?");
  assert.equal(out.asked, "normal");
  const r = solve(sanitizeScene(out.scene));
  assert.equal(r.holds, true);
  close(answerFor(r, "normal").value, 94.76); close(answerFor(r, "frictionForce").value, 25.39);
  assert.equal(answerFor(r, "finalSpeed").text, "It doesn't move");
  assert.equal(answerFor(r, "acceleration").text, "It doesn't move");
  assert.match(explainOffline(r, null, "what's the normal force"), /Normal force is 94.8 newtons/);
});
test("explanations never claim false causes or speak infinity", () => {
  // Lighter blue cart coming in fast knocks the red cart back: not "the blue cart is heavier".
  const c = solve(sanitizeScene({ type: "collision", collision: { m1: 2, v1: 3, m2: 1, v2: -3, restitution: 1 } }));
  assert.ok(c.v1f < 0);
  const why = explainOffline(c, null, "why");
  assert.doesNotMatch(why, /heavier/); assert.match(why, /coming in at 3 meters per second/);
  // Dropped straight down, then the Moon: no range ratio (was "∞ times as far").
  let sc = cloneScene(DEFAULT_SCENE), r0 = solve(sc), r1;
  for (const u of ["drop it from 10 meters", "now on the moon"]) {
    sc = sanitizeScene(parseOffline(u, sc).scene, sc); [r0, r1] = [r1 ?? r0, solve(sc)];
  }
  const fall = explainOffline(r1, r0, "why?");
  assert.doesNotMatch(fall, /∞|NaN|Infinity/); assert.match(fall, /longer to fall/);
});
test("mass what-ifs: teach where mass can't matter, change it where it can", () => {
  const at = (type) => { const s = cloneScene(DEFAULT_SCENE); s.type = type; return sanitizeScene(s); };
  for (const u of ["make it heavier", "use a heavier ball", "what if the ball was lighter"]) {
    const s0 = at("projectile"), out = parseOffline(u, s0);
    assert.equal(out.action, "explain", u); // the app replays and speaks the explanation
    assert.deepEqual(out.scene.projectile, s0.projectile, `${u}: scene unchanged`);
    assert.match(out.say, /Mass doesn't change a projectile's path/);
    assert.match(explainOffline(solve(s0), null, u), /heavy ball and a light ball fly the same way/);
  }
  assert.equal(parseOffline("throw a heavier ball at 30 m/s", at("projectile")).scene.projectile.speed, 30);
  const sb = parseOffline("make the balls heavier", at("sandbox"));
  assert.equal(sb.action, "explain"); assert.equal(sb.scene.sandbox.balls, at("sandbox").sandbox.balls, "no ball added");
  const pe = parseOffline("make the bob heavier", at("pendulum"));
  assert.equal(pe.action, "run"); assert.equal(pe.scene.pendulum.mass, 2);
});
test("collisions: 'both at', 'each moving at', 'same speed'", () => {
  const at = (type) => { const s = cloneScene(DEFAULT_SCENE); s.type = type; return sanitizeScene(s); };
  const v = (u, from = "collision") => { const c = sanitizeScene(parseOffline(u, at(from)).scene).collision; return [c.v1, c.v2]; };
  assert.deepEqual(v("head on, both at 3 m/s"), [3, -3]);
  assert.deepEqual(v("two carts each moving at 3 m/s toward each other", "projectile"), [3, -3]);
  assert.deepEqual(v("same speed toward each other"), [3, -3]);
  assert.deepEqual(v("give them the same speed"), [3, 3]);
  const c = sanitizeScene(parseOffline("what if the blue cart was 4 kg and they had the same speed toward each other", at("collision")).scene).collision;
  assert.deepEqual([c.m1, c.v1, c.m2, c.v2], [2, 3, 4, -3]);
});
test("sliding or rolling off an edge is a horizontal launch, not the ramp", () => {
  const cases = [
    ["A box slides off a 1.2 m high table at 2 m/s. How far from the table does it land?", "range", 2 * Math.sqrt(2.4 / 9.81)],
    ["A ball rolls off the edge of a roof that is 8 m high with a speed of 4 m/s. How far from the building does it land?", "range", 4 * Math.sqrt(16 / 9.81)],
  ];
  for (const [text, asked, value] of cases) {
    const out = parseProblem(text);
    assert.equal(out.scene.type, "projectile", text); assert.equal(out.asked, asked); assert.equal(out.scene.projectile.angle, 0);
    close(answerFor(solve(sanitizeScene(out.scene)), asked).value, value);
  }
  const s0 = cloneScene(DEFAULT_SCENE); s0.type = "incline";
  const o = sanitizeScene(parseOffline("slide a box off a 2 meter table at 3 m/s", sanitizeScene(s0)).scene);
  assert.equal(o.type, "projectile"); assert.deepEqual([o.projectile.speed, o.projectile.angle, o.projectile.height], [3, 0, 2]);
  assert.equal(parseProblem("A block slides down a 3 m ramp at 30 degrees and then slides off the end of the ramp. What is its speed at the bottom?").scene.type, "incline");
});
test("small masses and short ramps", () => {
  let out = parseProblem("A 60 g ball moving at 4 m/s collides head-on with a 100 g ball at rest. The collision is elastic. What is the velocity of the 60 g ball afterward?");
  assert.equal(out.asked, "v1f"); close(answerFor(solve(sanitizeScene(out.scene)), "v1f").value, -1);
  out = parseProblem("A block is released from rest at the top of a 40 cm long frictionless ramp tilted at 30 degrees. How fast is it moving at the bottom?");
  const s = sanitizeScene(out.scene); assert.equal(s.incline.length, 0.4);
  close(answerFor(solve(s), "finalSpeed").value, Math.sqrt(2 * 9.81 * 0.4 * 0.5));
});
test("answers and summaries are speech/JSON safe", () => {
  for (const type of ["projectile", "incline", "collision", "pendulum", "sandbox"]) {
    const r = solve(sanitizeScene({ type }));
    const json = JSON.stringify(summarize(r));
    assert.ok(json.length < 800, `${type} summary too large`);
    for (const key of Object.keys(ASKED[type])) {
      const a = answerFor(r, key);
      assert.ok(a && a.text && a.spoken && !/NaN|undefined/.test(a.text + a.spoken), `${type}.${key}`);
    }
  }
});

// ---------- structured scenarios (build_scenario, no LLM) ----------
test("build_scenario: projectile off a cliff matches the soccer problem", () => {
  const b = buildScenario({ type: "projectile", speed: 18, angle: 35, height: 12, asked: "range", problemText: " A ball… " });
  assert.equal(b.ok, true);
  assert.equal(b.problemText, "A ball…");
  const { raw, summary } = keyResults(b.scene);
  close(summary.range, 43.31); close(summary.vx, 18 * Math.cos(35 * Math.PI / 180)); close(summary.vy, 18 * Math.sin(35 * Math.PI / 180));
  assert.equal(scenarioAnswer(raw, b.type, b.asked).key, "range");
  assert.equal(b.scene.projectile.gravity, 9.81);
});
test("build_scenario: maps incline/collision/pendulum argument names", () => {
  const inc = buildScenario({ type: "incline", rampAngle: 25, mass: 5, friction: 0.15, length: 3, initialSpeed: 1 });
  assert.deepEqual({ ...inc.scene.incline, planet: undefined }, { mass: 5, angle: 25, friction: 0.15, length: 3, v0: 1, gravity: 9.81, planet: undefined });
  const col = buildScenario({ type: "collision", mass1: 1200, velocity1: 15, mass2: 900, collisionType: "sticky" });
  assert.equal(col.scene.collision.restitution, 0); assert.equal(col.scene.collision.v2, 0);
  close(keyResults(col.scene).summary.v1_after, 8.571);
  assert.equal(buildScenario({ type: "collision", mass1: 2, velocity1: 3, mass2: 1 }).scene.collision.restitution, 1);
  const pen = buildScenario({ type: "pendulum", length: "1.5", gravity: "1.62" }); // card edits arrive as text
  assert.equal(pen.ok, true); assert.equal(pen.scene.pendulum.length, 1.5); assert.equal(pen.scene.pendulum.amplitude, 8);
  assert.equal(pen.scene.pendulum.planet, "Moon");
});
test("build_scenario: rejects bad input with a reason, never clamps", () => {
  const bad = [
    [{ type: "rocket" }, /projectile, incline, collision or pendulum/],
    [{ type: "projectile", speed: 20, angle: 120 }, /between 0 and 90 degrees\. You gave 120/],
    [{ type: "projectile", speed: 20 }, /launch angle/],
    [{ type: "projectile", speed: 0, angle: 30 }, /nothing moves/],
    [{ type: "incline", rampAngle: 30, mass: -2 }, /mass must be between/],
    [{ type: "incline", rampAngle: "steep" }, /has to be a number/],
    [{ type: "collision", mass1: 2, velocity1: 3, mass2: 1, collisionType: "bouncy" }, /elastic or sticky/],
    [{ type: "pendulum", length: 2, gravity: 100 }, /Gravity must be between/],
  ];
  for (const [args, re] of bad) {
    const b = buildScenario(args);
    assert.equal(b.ok, false, JSON.stringify(args));
    assert.match(b.error, re);
  }
});
test("build_scenario: card rows stay within glance limits", () => {
  for (const args of [
    { type: "projectile", speed: 18, angle: 35, height: 12 },
    { type: "incline", rampAngle: 25, mass: 5, friction: 0.15, length: 3 },
    { type: "collision", mass1: 1200, velocity1: 15, mass2: 900, collisionType: "sticky" },
    { type: "pendulum", length: 1.5 },
  ]) {
    const b = buildScenario(args);
    const rows = valueRows(b.type, b.values);
    assert.ok(rows.length >= 1 && rows.length <= 5);
    for (const [k, v] of rows) assert.ok(k.length <= 32 && v.length <= 64 && !/NaN|undefined/.test(v), `${k}: ${v}`);
  }
});

console.log(process.exitCode ? `\nSome tests failed (${passed} passed).` : `All ${passed} tests passed.`);
