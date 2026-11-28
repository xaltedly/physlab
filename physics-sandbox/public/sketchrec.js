// Sketch to Reality: turns whiteboard strokes into a physics setup the existing labs can run.
// Pure module (no DOM): stroke recognition, sketch interpretation, spoken-detail parsing, scene building.
// Nothing is invented: the angle and lengths come from the drawing (on a fixed graph-paper scale), the
// physical properties come from what the user says, and anything missing is asked for.
import { normalize } from "./parser.js";
import { DEFAULTS, PLANETS, sanitizeScene, cloneScene, sig } from "./physics.js";

/** Whiteboard scale: one 24 px grid square is a quarter of a meter. */
export const GRID_PX = 24;
export const METERS_PER_PX = 0.25 / GRID_PX;

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const DEG = 180 / Math.PI;

function pathLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
  return s;
}

function pointSegDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L2 = dx * dx + dy * dy || 1e-9;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Ramer-Douglas-Peucker polyline simplification. */
export function simplify(pts, eps) {
  if (pts.length < 3) return pts.slice();
  let maxD = 0, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointSegDist(pts[i], pts[0], pts[pts.length - 1]);
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD <= eps) return [pts[0], pts[pts.length - 1]];
  const left = simplify(pts.slice(0, idx + 1), eps);
  const right = simplify(pts.slice(idx), eps);
  return left.slice(0, -1).concat(right);
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

function centroid(pts) {
  const n = pts.length;
  return { x: pts.reduce((s, p) => s + p.x, 0) / n, y: pts.reduce((s, p) => s + p.y, 0) / n };
}

/** Angle of a segment above the horizontal, 0..90 degrees (direction-free). */
function slopeDeg(a, b) {
  return Math.atan2(Math.abs(b.y - a.y), Math.abs(b.x - a.x)) * DEG;
}

function lineShape(a, b, source) {
  const ang = slopeDeg(a, b);
  const len = dist(a, b);
  if (len < 18) return null;
  if (ang < 8) return { type: "ground", a, b, len, source };
  if (ang > 82) return { type: "side", a, b, len, source };
  return { type: "ramp", a, b, len, angle: ang, source };
}

/**
 * Classify one stroke into shapes. Structured tools are taken as drawn; pen strokes are recognized:
 * a closed round stroke is a ball, a closed 4-6 corner stroke a block, a closed 3-corner stroke a ramp
 * (its slanted edge) with its base as ground, and open strokes are split into straight segments.
 */
export function classifyStroke(stroke, index = 0) {
  const pts = stroke.points ?? [];
  if (pts.length < 2) return [];
  const src = index;
  if (stroke.tool && stroke.tool !== "pen") {
    const [a, b] = [pts[0], pts[pts.length - 1]];
    if (stroke.tool === "ramp") { const s = lineShape(a, b, src); return s && s.type === "ramp" ? [s] : s ? [s] : []; }
    if (stroke.tool === "ground") return [{ type: "ground", a, b, len: dist(a, b), source: src }];
    if (stroke.tool === "arrow") return dist(a, b) > 18 ? [{ type: "arrow", a, b, len: dist(a, b), source: src }] : [];
    if (stroke.tool === "block") {
      const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
      if (w < 10 || h < 10) return [];
      return [{ type: "block", c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, size: Math.sqrt(w * h), source: src }];
    }
    if (stroke.tool === "ball") {
      const r = dist(a, b);
      if (r < 6) return [];
      return [{ type: "ball", c: a, r, size: 2 * r, source: src }];
    }
    return [];
  }

  // Freehand pen stroke
  const len = pathLength(pts);
  if (len < 20) return [];
  const closed = dist(pts[0], pts[pts.length - 1]) < Math.max(24, 0.2 * len);
  const eps = Math.max(5, 0.035 * len);
  if (closed && len > 50) {
    const area = polygonArea(pts);
    const circ = (4 * Math.PI * area) / (len * len);
    const c = centroid(pts);
    let simp = simplify(pts, eps);
    if (simp.length > 2 && dist(simp[0], simp[simp.length - 1]) < Math.max(24, 0.2 * len)) simp = simp.slice(0, -1);
    if (circ > 0.86) return [{ type: "ball", c, r: Math.sqrt(area / Math.PI), size: 2 * Math.sqrt(area / Math.PI), source: src }];
    if (simp.length === 3) {
      return [0, 1, 2].map((i) => lineShape(simp[i], simp[(i + 1) % 3], src)).filter(Boolean);
    }
    if (simp.length >= 4 && simp.length <= 7 && circ > 0.55) return [{ type: "block", c, size: Math.sqrt(area), source: src }];
    if (circ > 0.72) return [{ type: "ball", c, r: Math.sqrt(area / Math.PI), size: 2 * Math.sqrt(area / Math.PI), source: src }];
    return [{ type: "unknown", c, source: src }];
  }
  const simp = simplify(pts, eps);
  const out = [];
  for (let i = 1; i < simp.length; i++) {
    const s = lineShape(simp[i - 1], simp[i], src);
    if (s) out.push(s);
  }
  return out;
}

const objectsOf = (shapes) => shapes.filter((s) => s.type === "block" || s.type === "ball");

/**
 * Read the whole sketch. Returns { ok: true, kind: "incline" | "projectile", ... } with the measured geometry,
 * or { ok: false, message } explaining what's missing or ambiguous.
 */
export function interpretSketch(strokes) {
  let shapes = strokes.flatMap((s, i) => classifyStroke(s, i));
  const objects = objectsOf(shapes);

  // A straight line that starts inside an object is a push arrow, not a ramp or ground. (A ramp's end is at
  // least half a block away from a block resting on it, and the only slanted line is always the ramp.)
  const slanted = shapes.filter((s) => s.type === "ramp");
  const soleRamp = slanted.length === 1 ? slanted[0] : null;
  const startsIn = (s, o) => dist(s.a, o.c) < o.size * 0.5 || dist(s.b, o.c) < o.size * 0.5;
  shapes = shapes.map((s) => {
    if ((s.type === "ramp" || s.type === "ground") && s !== soleRamp && objects.some((o) => startsIn(s, o))) {
      const o = objects.find((ob) => startsIn(s, ob));
      // the arrow points away from the object
      const [a, b] = dist(s.a, o.c) <= dist(s.b, o.c) ? [s.a, s.b] : [s.b, s.a];
      return { ...s, type: "arrow", a, b };
    }
    return s;
  });
  const ramps = shapes.filter((s) => s.type === "ramp").sort((p, q) => q.len - p.len);
  const grounds = shapes.filter((s) => s.type === "ground").sort((p, q) => q.len - p.len);
  const arrows = shapes.filter((s) => s.type === "arrow");
  // short marks near an arrow's tip are its arrowhead
  const realArrows = arrows.filter((a) => !arrows.some((b) => b !== a && b.len > a.len * 2 && (dist(a.a, b.b) < 30 || dist(a.b, b.b) < 30)));
  const blocks = objects.filter((o) => o.type === "block").sort((p, q) => q.size - p.size);
  const balls = objects.filter((o) => o.type === "ball").sort((p, q) => q.size - p.size);

  if (!ramps.length && !objects.length) {
    return { ok: false, shapes, message: "I can't find a ramp or an object yet. Draw a slanted line for the ramp and a square for the block, or press Example." };
  }

  if (ramps.length) {
    const ramp = ramps[0];
    const [top, bottom] = ramp.a.y <= ramp.b.y ? [ramp.a, ramp.b] : [ramp.b, ramp.a];
    const obj = blocks[0] ?? balls[0];
    if (!obj) return { ok: false, shapes, message: "I see the ramp. Now draw the block on it (a square)." };
    if (obj.type === "ball" && !blocks.length) {
      return { ok: false, shapes, message: "The ramp lab simulates a sliding block. Draw the object as a square, not a circle." };
    }
    const dx = bottom.x - top.x, dy = bottom.y - top.y;
    const L = Math.hypot(dx, dy);
    const t = ((obj.c.x - top.x) * dx + (obj.c.y - top.y) * dy) / (L * L);
    const along = { x: top.x + t * dx, y: top.y + t * dy };
    const off = dist(obj.c, along);
    const lineYAtX = top.y + ((obj.c.x - top.x) / (dx || 1e-9)) * dy;
    const above = obj.c.y <= lineYAtX + obj.size * 0.25;
    if (t < -0.15 || t > 1.05 || off > obj.size * 1.2 + 24 || !above) {
      return { ok: false, shapes, message: "The block isn't on the ramp. Draw it resting on the slanted line." };
    }
    const angle = ramp.angle;
    if (angle < 5 || angle > 75) {
      return { ok: false, shapes, message: `That ramp is ${Math.round(angle)} degrees. Draw it between 5 and 75 degrees.` };
    }
    const tc = Math.max(0, Math.min(1, t));
    const length = Math.max(0.1, (1 - tc) * L * METERS_PER_PX);
    const downhill = { x: dx / L, y: dy / L };
    const push = realArrows.find((a) => dist(a.a, obj.c) < obj.size * 1.2);
    let pushDir = null;
    if (push) {
      const ux = (push.b.x - push.a.x) / push.len, uy = (push.b.y - push.a.y) / push.len;
      const dot = ux * downhill.x + uy * downhill.y;
      if (dot < -0.4) return { ok: false, shapes, message: "The arrow points up the ramp. This lab can push the block down the slope only." };
      pushDir = dot > 0.4 ? "down" : null;
    }
    return {
      ok: true, kind: "incline", shapes,
      angle, length, rampLengthPx: L, top, bottom, highLeft: top.x < bottom.x,
      object: { type: "block", c: obj.c, size: obj.size, t: tc },
      ground: grounds[0] ?? null, push: Boolean(pushDir),
      summary: `a ${sig(angle)} degree ramp, ${sig(length)} meters from the block to the bottom${pushDir ? ", with a push down the slope" : ""}`,
      needs: pushDir ? ["mass", "friction", "speed"] : ["mass", "friction"],
    };
  }

  // No ramp: an object with an arrow is a launch (projectile lab).
  const obj = balls[0] ?? blocks[0];
  const launch = realArrows.find((a) => dist(a.a, obj.c) < obj.size * 1.2);
  if (!launch) {
    return { ok: false, shapes, message: "I see an object but no ramp. Draw a slanted line under it for a ramp, or an arrow from it to launch it." };
  }
  const angle = Math.atan2(launch.a.y - launch.b.y, Math.abs(launch.b.x - launch.a.x)) * DEG;
  if (angle < 0 || angle > 90) return { ok: false, shapes, message: "The launch arrow points down. Draw it pointing up or sideways." };
  const g = grounds[0];
  let height = 0;
  if (g) {
    const gy = g.a.y + ((obj.c.x - g.a.x) / ((g.b.x - g.a.x) || 1e-9)) * (g.b.y - g.a.y);
    height = Math.max(0, (gy - (obj.c.y + obj.size / 2)) * METERS_PER_PX);
  }
  return {
    ok: true, kind: "projectile", shapes,
    angle, height, object: { type: obj.type, c: obj.c, size: obj.size }, arrow: launch, ground: g ?? null,
    summary: `a launch at ${sig(angle)} degrees${height > 0.05 ? ` from ${sig(height)} meters up` : " from the ground"}`,
    needs: ["speed"],
  };
}

const NUM = "(-?\\d+(?:\\.\\d+)?)";
const first = (t, ...res) => {
  for (const re of res) { const m = t.match(re); if (m) return +m[1]; }
  return null;
};

/** Pull the physical details out of what the user said about the sketch. */
export function parseSketchDetails(text) {
  const t = normalize(text);
  const out = {};
  const mass = first(t, new RegExp(`${NUM}\\s*kg`));
  if (mass !== null) out.mass = mass;
  if (/\b(frictionless|no friction|without friction|zero friction|ignore friction)\b/.test(t)) out.friction = 0;
  else {
    const mu = first(t,
      new RegExp(`coefficient of (?:kinetic |static )?friction[^\\d]{0,30}?${NUM}`),
      new RegExp(`\\bmu\\s*(?:=|is|of)?\\s*${NUM}`),
      new RegExp(`friction (?:coefficient )?(?:of |is |= |to )?\\s*${NUM}`));
    if (mu !== null) out.friction = mu;
  }
  const speed = first(t, new RegExp(`${NUM}\\s*mps\\b`));
  if (speed !== null) out.speed = Math.abs(speed);
  const length = first(t, new RegExp(`${NUM}\\s*meters?\\s*(?:long|ramp)`), new RegExp(`ramp (?:is |of )${NUM}\\s*meters`));
  if (length !== null) out.length = length;
  for (const [name, g] of Object.entries(PLANETS)) if (new RegExp(`\\b${name.toLowerCase()}\\b`).test(t)) out.gravity = g;
  out.go = /\b(bring (?:it|this) to life|bring to life|bring it alive|make it real|go|run it|start|simulate|animate|let's see|lets see|do it|play)\b/.test(t);
  out.cancel = /\b(cancel|never mind|nevermind|close the (?:board|whiteboard)|stop sketch\w*)\b/.test(t);
  return out;
}

const NEED_WORDS = { mass: "the block's mass", friction: "the friction (say frictionless if there's none)", speed: "how fast it starts" };

/** What's still missing, as a spoken list ("the block's mass and the friction"). */
export function missingDetails(geom, values) {
  const miss = geom.needs.filter((k) => values[k] === undefined);
  return { keys: miss, words: miss.map((k) => NEED_WORDS[k]).join(" and ") };
}

/** Build the existing lab's scene from the measured geometry plus the spoken values. */
export function sketchToScene(geom, values, baseScene) {
  const scene = cloneScene(baseScene);
  if (geom.kind === "incline") {
    scene.type = "incline";
    scene.incline = {
      ...DEFAULTS.incline,
      mass: values.mass,
      angle: geom.angle,
      friction: values.friction,
      length: values.length ?? geom.length,
      v0: geom.push ? values.speed ?? 0 : 0,
      gravity: values.gravity ?? 9.81,
    };
  } else {
    scene.type = "projectile";
    scene.projectile = { ...DEFAULTS.projectile, speed: values.speed, angle: geom.angle, height: geom.height, gravity: values.gravity ?? 9.81 };
  }
  return sanitizeScene(scene, baseScene);
}

/**
 * The built-in example: a hand-drawn ramp (one freehand triangle) with a block near the top,
 * generated as wobbly pen strokes so the recognizer genuinely reads them. Sized to the board.
 */
export function makeExampleStrokes(W, H) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280 - 0.5);
  const line = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n + rnd() * 3, y: a.y + ((b.y - a.y) * i) / n + rnd() * 3 }));
  const top = { x: W * 0.14, y: H * 0.26 };
  const bottom = { x: W * 0.74, y: H * 0.78 };
  const corner = { x: top.x, y: bottom.y };
  const tri = [...line(top, bottom, 40), ...line(bottom, corner, 30).slice(1), ...line(corner, { x: top.x + 2, y: top.y + 4 }, 24).slice(1)];
  const ground = line({ x: W * 0.05, y: bottom.y + 2 }, { x: W * 0.95, y: bottom.y + 1 }, 40);
  // block resting on the slope, about a fifth of the way down
  const L = Math.hypot(bottom.x - top.x, bottom.y - top.y);
  const d = { x: (bottom.x - top.x) / L, y: (bottom.y - top.y) / L };
  const n = { x: d.y, y: -d.x };
  const s = Math.max(36, Math.min(64, W * 0.06));
  const base = { x: top.x + d.x * L * 0.18, y: top.y + d.y * L * 0.18 };
  const c = { x: base.x + n.x * (s / 2 + 2), y: base.y + n.y * (s / 2 + 2) };
  const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([u, v]) => ({ x: c.x + (u * s) / 2 * d.x + (v * s) / 2 * -n.x, y: c.y + (u * s) / 2 * d.y + (v * s) / 2 * -n.y }));
  const block = [...line(corners[0], corners[1], 8), ...line(corners[1], corners[2], 8).slice(1), ...line(corners[2], corners[3], 8).slice(1), ...line(corners[3], { x: corners[0].x + 2, y: corners[0].y }, 8).slice(1)];
  return [{ tool: "pen", points: tri }, { tool: "pen", points: ground }, { tool: "pen", points: block }];
}
