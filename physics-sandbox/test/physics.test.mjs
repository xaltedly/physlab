// Runs the demo script through the offline brain + physics. `npm test`
import assert from "node:assert/strict";
import { DEFAULT_SCENE, cloneScene, sanitizeScene, solve, solveCollision, solveProjectile, collisionPositions } from "../public/physics.js";
import { parseOffline, explainOffline } from "../public/parser.js";

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// --- physics ---
{
  const r = solveCollision({ m1: 2, v1: 3, m2: 1, v2: 0, restitution: 1 });
  close(r.v1f, 1); close(r.v2f, 4); close(r.p, r.pf); close(r.keLostPct, 0);
  const s = solveCollision({ m1: 2, v1: 3, m2: 1, v2: 0, restitution: 0 });
  close(s.v1f, 2); close(s.v2f, 2); close(s.keLostPct, 100 / 3);
  // carts touch exactly at tc
  const [a, b] = collisionPositions(r, r.tc);
  close(b - a, 0.8);
  assert.equal(solveCollision({ m1: 1, v1: 1, m2: 1, v2: 2, restitution: 1 }).collides, false);
  const p = solveProjectile({ speed: 20, angle: 45, height: 0, gravity: 9.81, planet: "Earth" });
  close(p.range, 400 / 9.81, 1e-9); close(p.maxHeight, 200 / (2 * 9.81), 1e-9);
  const clamped = sanitizeScene({ type: "collision", collision: { m1: 1e6, v1: "x" } });
  assert.equal(clamped.collision.m1, 100); assert.equal(clamped.collision.v1, DEFAULT_SCENE.collision.v1);
}

// --- demo script through the offline parser ---
let scene = cloneScene(DEFAULT_SCENE);
let results = solve(scene), prev = null;
function say(utterance) {
  const out = parseOffline(utterance, scene);
  if (out.action === "run") {
    prev = results;
    scene = sanitizeScene(out.scene, scene);
    results = solve(scene);
  }
  const line = out.action === "explain" ? explainOffline(results, prev) : out.say;
  console.log(`> ${utterance}\n  [${out.action}] ${line}`);
  return out;
}

let o = say("Show me a two kilogram cart at 3 meters per second hitting a 1 kilogram cart at rest.");
assert.equal(o.action, "run");
assert.deepEqual([scene.collision.m1, scene.collision.v1, scene.collision.m2, scene.collision.v2], [2, 3, 1, 0]);

o = say("Make the blue cart way heavier");
assert.equal(scene.collision.m2, 5);
assert.ok(results.v1f < 0, "red cart should bounce back");

o = say("Why did the red cart bounce backward?");
assert.equal(o.action, "explain");

o = say("What if they stick together?");
assert.equal(scene.collision.restitution, 0);

o = say("slow motion please");
assert.equal(o.action, "slowmo");

o = say("Launch a ball at 20 meters per second at 45 degrees");
assert.equal(scene.type, "projectile");
assert.equal(scene.projectile.speed, 20); assert.equal(scene.projectile.angle, 45);

o = say("Now do it on the Moon");
assert.equal(scene.projectile.planet, "Moon");
o = say("why did it go so much farther?");
assert.match(explainOffline(results, prev), /times as far/);

o = say("throw it off a 30 meter cliff");
assert.equal(scene.projectile.height, 30);

o = say("A 3 kg cart moving at 2 m/s and a 1 kg cart moving at 4 m/s toward each other");
assert.deepEqual([scene.collision.m1, scene.collision.v1, scene.collision.m2, scene.collision.v2], [3, 2, 1, -4]);

o = say("what's the weather today");
assert.equal(o.action, "unsupported");

console.log("\nAll tests passed.");
// questions about results -> explain
assert.equal(parseOffline("How far did it go?", scene).action, "explain");
assert.equal(parseOffline("what's the range right now", scene).action, "explain");
console.log("Question tests passed.");
