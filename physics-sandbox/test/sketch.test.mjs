// Sketch to Reality: recognition, interpretation, spoken details and scene building. Run: node test/sketch.test.mjs
import assert from "node:assert/strict";
import {
  interpretSketch, classifyStroke, parseSketchDetails, missingDetails, sketchToScene, makeExampleStrokes, METERS_PER_PX,
} from "../public/sketchrec.js";
import { DEFAULT_SCENE, sanitizeScene, solve } from "../public/physics.js";

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (err) { console.error(`✗ ${name}\n  ${err.message}`); process.exitCode = 1; }
}
const close = (a, b, eps) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b} (±${eps})`);
const P = (x, y) => ({ x, y });
const seg = (a, b) => ({ tool: "ramp", points: [a, b] });

test("example sketch is read as a ramp + block, angle measured from the drawing", () => {
  const W = 940, H = 580;
  const g = interpretSketch(makeExampleStrokes(W, H));
  assert.equal(g.ok, true, g.message);
  assert.equal(g.kind, "incline");
  const drawn = Math.atan((0.52 * H) / (0.6 * W)) * 180 / Math.PI; // the example's true slope
  close(g.angle, drawn, 1.0);
  assert.deepEqual(g.needs, ["mass", "friction"]);
  assert.ok(g.length > 2 && g.length < 8, `length ${g.length}`);
});

test("freehand strokes: triangle, square and circle are recognized", () => {
  const tri = [P(100, 100), P(400, 300), P(100, 300), P(102, 104)];
  const dense = (pts) => pts.flatMap((p, i) => (i ? Array.from({ length: 20 }, (_, k) => P(pts[i - 1].x + ((p.x - pts[i - 1].x) * (k + 1)) / 20, pts[i - 1].y + ((p.y - pts[i - 1].y) * (k + 1)) / 20)) : [p]));
  const kinds = classifyStroke({ tool: "pen", points: dense(tri) }).map((s) => s.type).sort();
  assert.deepEqual(kinds, ["ground", "ramp", "side"]);
  const sq = dense([P(0, 0), P(50, 0), P(50, 50), P(0, 50), P(1, 2)]);
  assert.equal(classifyStroke({ tool: "pen", points: sq })[0].type, "block");
  const circle = Array.from({ length: 64 }, (_, i) => P(200 + 30 * Math.cos((i / 63) * 2 * Math.PI), 200 + 30 * Math.sin((i / 63) * 2 * Math.PI)));
  assert.equal(classifyStroke({ tool: "pen", points: circle })[0].type, "ball");
});

test("structured tools: exact angle and the block's distance to the bottom", () => {
  // ramp from (100,100) down to (500,331): 30 degrees, 461.9 px long; block centred above the 25% point
  const top = P(100, 100), bottom = P(100 + 400, 100 + 400 * Math.tan(Math.PI / 6));
  const t = 0.25, L = Math.hypot(bottom.x - top.x, bottom.y - top.y);
  const d = P((bottom.x - top.x) / L, (bottom.y - top.y) / L), n = P(d.y, -d.x);
  const c = P(top.x + d.x * L * t + n.x * 22, top.y + d.y * L * t + n.y * 22);
  const g = interpretSketch([seg(top, bottom), { tool: "block", points: [P(c.x - 22, c.y - 22), P(c.x + 22, c.y + 22)] }]);
  assert.equal(g.ok, true, g.message);
  close(g.angle, 30, 0.01);
  close(g.length, (1 - t) * L * METERS_PER_PX, 0.01);
});

test("invalid or ambiguous sketches are rejected with a reason", () => {
  assert.equal(interpretSketch([]).ok, false);
  const ramp = seg(P(100, 100), P(500, 330));
  assert.match(interpretSketch([ramp]).message, /draw the block/i);
  assert.match(interpretSketch([ramp, { tool: "ball", points: [P(200, 130), P(220, 130)] }]).message, /square/);
  assert.match(interpretSketch([ramp, { tool: "block", points: [P(600, 500), P(650, 550)] }]).message, /isn't on the ramp/);
  assert.match(interpretSketch([seg(P(100, 100), P(130, 500)), { tool: "block", points: [P(100, 100), P(140, 140)] }]).message, /no ramp|isn't on|degrees/); // a near-vertical line is a wall, not a ramp
});

test("a block drawn at the very top still sits on the ramp (the ramp isn't mistaken for an arrow)", () => {
  const top = P(100, 100), bottom = P(500, 330);
  const g = interpretSketch([seg(top, bottom), { tool: "block", points: [P(95, 60), P(135, 100)] }]);
  assert.equal(g.ok, true, g.message);
  assert.equal(g.kind, "incline");
});

test("push arrow down the slope asks for a speed; up the slope is refused", () => {
  const top = P(100, 100), bottom = P(500, 330);
  const block = { tool: "block", points: [P(160, 110), P(200, 150)] };
  const down = interpretSketch([seg(top, bottom), block, { tool: "arrow", points: [P(180, 130), P(260, 176)] }]);
  assert.equal(down.ok, true, down.message);
  assert.deepEqual(down.needs, ["mass", "friction", "speed"]);
  const up = interpretSketch([seg(top, bottom), block, { tool: "arrow", points: [P(180, 130), P(110, 90)] }]);
  assert.equal(up.ok, false);
});

test("ball + launch arrow + ground becomes a projectile launch", () => {
  const g = interpretSketch([
    { tool: "ground", points: [P(0, 400), P(900, 400)] },
    { tool: "ball", points: [P(120, 300), P(140, 300)] },
    { tool: "arrow", points: [P(120, 300), P(120 + 100 * Math.cos(0.7), 300 - 100 * Math.sin(0.7))] },
  ]);
  assert.equal(g.ok, true, g.message);
  assert.equal(g.kind, "projectile");
  close(g.angle, 0.7 * 180 / Math.PI, 0.01);
  close(g.height, (400 - 320) * METERS_PER_PX, 0.01);
  assert.deepEqual(g.needs, ["speed"]);
});

test("spoken details: the demo sentence and follow-ups", () => {
  const v = parseSketchDetails("Make this a two-kilogram block with a friction coefficient of 0.2 and bring it to life");
  assert.deepEqual([v.mass, v.friction, v.go], [2, 0.2, true]);
  assert.equal(parseSketchDetails("it's frictionless").friction, 0);
  assert.equal(parseSketchDetails("make it 5 kg").mass, 5);
  assert.equal(parseSketchDetails("on the moon please").gravity, 1.62);
  assert.equal(parseSketchDetails("mu is 0.35").friction, 0.35);
  assert.equal(parseSketchDetails("never mind").cancel, true);
  const g = interpretSketch(makeExampleStrokes(940, 580));
  assert.deepEqual(missingDetails(g, { mass: 2 }).keys, ["friction"]);
  assert.deepEqual(missingDetails(g, { mass: 2, friction: 0 }).keys, []);
});

test("sketch + details -> a valid incline scene the existing solver runs", () => {
  const g = interpretSketch(makeExampleStrokes(940, 580));
  const scene = sketchToScene(g, { mass: 2, friction: 0.2 }, sanitizeScene(DEFAULT_SCENE));
  assert.equal(scene.type, "incline");
  assert.deepEqual([scene.incline.mass, scene.incline.friction], [2, 0.2]);
  close(scene.incline.angle, g.angle, 1e-9);
  close(scene.incline.length, g.length, 1e-9);
  const r = solve(scene);
  assert.ok(r.reachesBottom && r.finalSpeed > 0, "the block slides to the bottom");
  const moon = sketchToScene(g, { mass: 2, friction: 0.2, gravity: 1.62 }, scene);
  assert.equal(moon.incline.planet, "Moon");
});

console.log(process.exitCode ? `\nSome sketch tests failed (${passed} passed).` : `All ${passed} sketch tests passed.`);
