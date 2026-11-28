// Free-play Sandbox: a live Matter.js world (qualitative, unlike the closed-form labs) drawn with the sketch kit.
// Matter 0.20 is loaded by index.html as a classic script, so it lives on window.Matter.
import { COLORS, onColorsChange } from "./sketch.js";
import { sig } from "./physics.js";

const STEP = 1 / 120;          // fixed physics substep (s)
const MAX_DT = 0.05;           // cap per frame (matches app.js) so a background tab doesn't explode
const WALL = 120;              // thickness of the invisible walls / floor (px)
const WALL_TOP = -4000;        // walls reach far above the view so dropped bodies can't escape sideways
const RAMP_ANGLE = (25 * Math.PI) / 180;
const RAMP_THICK = 40;
const CAT_DYNAMIC = 0x0002;    // the mouse only grabs dynamic bodies
const ROUGH = { roughness: 0.8, bowing: 0.8, stroke: COLORS.ink, strokeWidth: 1.6 };
const BASE_SEED = 0x5eed;

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function planetLabel(spec) {
  const p = spec.planet || "custom gravity";
  return `${p === "custom gravity" ? "Custom gravity" : p} · g = ${sig(spec.gravity)} m/s²`;
}

function createStub(S) {
  return {
    apply() {},
    rebuild() {},
    frame() {
      if (!S.W || !S.H) return;
      S.ctx.save();
      S.hand("The sandbox engine didn't load", S.W / 2, S.H / 2, { size: 28, color: COLORS.pencil, align: "center", baseline: "middle" });
      S.ctx.restore();
    },
    resize() {},
    setActive() {},
    counts() { return { balls: 0, boxes: 0 }; },
  };
}

let lastInstance = null;
/** Read-only snapshot of the most recently created sandbox (for tests and the console). */
export function debugSandbox() { return lastInstance ? lastInstance.debugBodies() : null; }

export function createSandbox(S, canvas) {
  const M = typeof window !== "undefined" ? window.Matter : undefined;
  if (!M || !M.Engine || !M.Bodies || !M.Composite) return createStub(S);

  const { Engine, Bodies, Body, Composite, Mouse, MouseConstraint, Sleeping } = M;
  const engine = Engine.create({ enableSleeping: true });
  const world = engine.world;

  const gen = S.rc && S.rc.generator; // cache Rough drawables per body (generated once in the body's local frame)
  let rng = mulberry32(BASE_SEED);
  let seedCounter = 1;

  let spec = { balls: 0, boxes: 0, ramp: false, bounciness: 0.6, gravity: 9.81, planet: "Earth" };
  let pending = null;          // spec waiting for the first real layout
  let built = false;
  let W = 0, H = 0, groundY = 0;
  let statics = [];
  let rampBody = null;
  let ramp = null;             // { run, rise } of the ramp's top surface, starting at x = 0
  const balls = [];
  const boxes = [];
  let acc = 0;
  const perf = { frames: 0, physMs: 0, drawMs: 0, maxMs: 0, simSeconds: 0, dtSeconds: 0 }; // cumulative, read via debugBodies()

  // ---------- geometry ----------

  function extent(b) {
    return b.plugin.kind === "ball" ? b.circleRadius : Math.hypot(b.plugin.w, b.plugin.h) / 2;
  }

  function rampSurfaceY(x) {
    return groundY - ramp.rise * (1 - Math.min(Math.max(x, 0), ramp.run) / ramp.run);
  }

  function layoutRamp() {
    let run = W / 3;
    let rise = run * Math.tan(RAMP_ANGLE);
    const maxRise = groundY - 120;
    if (rise > maxRise) { rise = Math.max(0, maxRise); run = rise / Math.tan(RAMP_ANGLE); }
    return run >= 60 ? { run, rise } : null;
  }

  function makeRampBody() {
    ramp = layoutRamp();
    if (!ramp) return null;
    const ext = 40; // poke the high end into the left wall so nothing slips behind it
    const x0 = -ext * Math.cos(RAMP_ANGLE), y0 = groundY - ramp.rise - ext * Math.sin(RAMP_ANGLE);
    const x1 = ramp.run, y1 = groundY;
    const len = Math.hypot(x1 - x0, y1 - y0);
    const nx = -Math.sin(RAMP_ANGLE), ny = Math.cos(RAMP_ANGLE); // downward normal of the top surface
    const cx = (x0 + x1) / 2 + nx * RAMP_THICK / 2, cy = (y0 + y1) / 2 + ny * RAMP_THICK / 2;
    return Bodies.rectangle(cx, cy, len, RAMP_THICK, {
      isStatic: true, angle: RAMP_ANGLE, friction: 0.1, restitution: spec.bounciness, label: "ramp",
    });
  }

  function buildStatics() {
    if (statics.length) Composite.remove(world, statics);
    if (rampBody) Composite.remove(world, rampBody);
    statics = [];
    rampBody = null;
    ramp = null;
    const tall = H - WALL_TOP + WALL;
    const midY = (WALL_TOP + H + WALL) / 2;
    const opts = { isStatic: true, friction: 0.3, restitution: spec.bounciness };
    statics.push(
      Bodies.rectangle(W / 2, groundY + WALL / 2, W + WALL * 4, WALL, { ...opts, label: "floor" }),
      Bodies.rectangle(-WALL / 2, midY, WALL, tall, { ...opts, label: "wall-left" }),
      Bodies.rectangle(W + WALL / 2, midY, WALL, tall, { ...opts, label: "wall-right" }),
    );
    Composite.add(world, statics);
    if (spec.ramp) setRamp(true);
  }

  function setRamp(on) {
    if (on && !rampBody) {
      rampBody = makeRampBody();
      if (rampBody) {
        Composite.add(world, rampBody);
        for (const b of balls) pushInside(b);
        for (const b of boxes) pushInside(b);
      }
    } else if (!on && rampBody) {
      Composite.remove(world, rampBody);
      rampBody = null;
      ramp = null;
    }
  }

  /** Move a body back into the playable area if its center ended up outside it (after resize / ramp added). */
  function pushInside(b) {
    const e = extent(b);
    let { x, y } = b.position;
    let moved = false;
    if (x < e + 2 || x > W - e - 2) { x = Math.min(Math.max(x, e + 2), Math.max(e + 2, W - e - 2)); moved = true; }
    if (y > groundY - e * 0.5) { y = groundY - e - 2; moved = true; }
    if (ramp && x < ramp.run && y > rampSurfaceY(x) - e * 0.3) { y = rampSurfaceY(x) - e * 1.4 - 2; moved = true; }
    if (moved) {
      Body.setPosition(b, { x, y });
      Body.setVelocity(b, { x: 0, y: 0 });
      Body.setAngularVelocity(b, 0);
      Sleeping.set(b, false);
    }
  }

  // ---------- dynamic bodies ----------

  function spawnPoint(e, i) {
    const lo = e + 6, hi = Math.max(lo, W - e - 6);
    return { x: lo + rng() * (hi - lo), y: -40 - i * 34 - rng() * 40 };
  }

  function makeDrawable(b) {
    if (!gen) return null;
    const p = b.plugin;
    if (p.kind === "ball") {
      return gen.circle(0, 0, b.circleRadius * 2, { ...ROUGH, seed: p.seed, fill: COLORS[p.color], fillStyle: "solid", strokeWidth: 1.4 });
    }
    const w = p.w / 2, h = p.h / 2;
    return gen.polygon([[-w, -h], [w, -h], [w, h], [-w, h]], {
      ...ROUGH, seed: p.seed, fill: COLORS[p.color], fillStyle: "hachure", hachureGap: 6, fillWeight: 1.2,
    });
  }

  // A theme switch changes the ink and fill colours, so rebuild the cached hand-drawn shapes.
  onColorsChange(() => {
    ROUGH.stroke = COLORS.ink;
    for (const b of [...balls, ...boxes]) if (b.plugin) b.plugin.drawable = makeDrawable(b);
  });

  function addBall(i) {
    const r = 10 + Math.round(rng() * 12);
    const { x, y } = spawnPoint(r, i);
    const color = rng() < 0.75 ? "red" : "blue";
    const b = Bodies.circle(x, y, r, {
      restitution: spec.bounciness, friction: 0.05, frictionAir: 0.006, density: 0.001,
      collisionFilter: { category: CAT_DYNAMIC, mask: 0xffffffff, group: 0 },
      plugin: { kind: "ball", seed: seedCounter++ * 7919 + 13, color },
    });
    b.plugin.drawable = makeDrawable(b);
    balls.push(b);
    return b;
  }

  function addBox(i) {
    const w = 28 + Math.round(rng() * 20);
    const h = 28 + Math.round(rng() * 20);
    const { x, y } = spawnPoint(Math.hypot(w, h) / 2, i);
    const color = rng() < 0.7 ? "blue" : "red";
    const b = Bodies.rectangle(x, y, w, h, {
      angle: (rng() - 0.5) * 0.8,
      restitution: spec.bounciness, friction: 0.3, frictionAir: 0.006, density: 0.0012,
      collisionFilter: { category: CAT_DYNAMIC, mask: 0xffffffff, group: 0 },
      plugin: { kind: "box", seed: seedCounter++ * 7919 + 29, color, w, h },
    });
    b.plugin.drawable = makeDrawable(b);
    boxes.push(b);
    return b;
  }

  function syncCount(list, target, make) {
    if (list.length > target) {
      const gone = list.splice(target);
      releaseIf(gone);
      Composite.remove(world, gone);
    } else if (list.length < target) {
      const fresh = [];
      for (let i = 0; list.length < target; i++) fresh.push(make(i));
      Composite.add(world, fresh);
    }
  }

  function clearDynamic() {
    const all = balls.concat(boxes);
    releaseIf(all);
    if (all.length) Composite.remove(world, all);
    balls.length = 0;
    boxes.length = 0;
  }

  function wakeAll() {
    for (const b of balls) Sleeping.set(b, false);
    for (const b of boxes) Sleeping.set(b, false);
  }

  function setPhysics() {
    engine.gravity.x = 0;
    engine.gravity.y = spec.gravity / 9.81;
    const e = spec.bounciness;
    for (const b of balls) b.restitution = e;
    for (const b of boxes) b.restitution = e;
    for (const b of statics) b.restitution = e;
    if (rampBody) rampBody.restitution = e;
  }

  function normalize(s) {
    const n = (v, d) => (Number.isFinite(+v) ? +v : d);
    return {
      balls: Math.max(0, Math.min(60, Math.round(n(s?.balls, spec.balls)))),
      boxes: Math.max(0, Math.min(30, Math.round(n(s?.boxes, spec.boxes)))),
      ramp: typeof s?.ramp === "boolean" ? s.ramp : spec.ramp,
      bounciness: Math.max(0, Math.min(1, n(s?.bounciness, spec.bounciness))),
      gravity: Math.max(0.5, Math.min(30, n(s?.gravity, spec.gravity))),
      planet: typeof s?.planet === "string" ? s.planet : spec.planet,
    };
  }

  function measure() {
    W = S.W || 0;
    H = S.H || 0;
    groundY = H - Math.min(60, H * 0.2);
    return W > 0 && H > 0;
  }

  function ensureBuilt() {
    if (built) return true;
    if (!measure()) return false;
    built = true;
    buildStatics();
    if (pending) { const p = pending; pending = null; applyNow(p, true); }
    return true;
  }

  function applyNow(next, fresh) {
    const prev = spec;
    spec = next;
    if (fresh) {
      clearDynamic();
      rng = mulberry32(BASE_SEED);
    }
    if (spec.ramp !== Boolean(rampBody)) setRamp(spec.ramp);
    syncCount(balls, spec.balls, addBall);
    syncCount(boxes, spec.boxes, addBox);
    setPhysics();
    if (fresh || prev.gravity !== spec.gravity || prev.bounciness !== spec.bounciness || prev.ramp !== spec.ramp
      || prev.balls !== spec.balls || prev.boxes !== spec.boxes) wakeAll();
  }

  // ---------- mouse ----------

  const mouse = Mouse.create(canvas);
  // Mouse.create attaches its own listeners (including a non-passive wheel handler that blocks page scroll);
  // strip them all and manage our own set so we can detach when the sandbox isn't showing.
  const matterListeners = [
    ["mousemove", mouse.mousemove], ["mousedown", mouse.mousedown], ["mouseup", mouse.mouseup],
    ["touchmove", mouse.mousemove], ["touchstart", mouse.mousedown], ["touchend", mouse.mouseup],
  ];
  for (const [ev, fn] of matterListeners) canvas.removeEventListener(ev, fn);
  for (const ev of ["wheel", "mousewheel", "DOMMouseScroll"]) canvas.removeEventListener(ev, mouse.mousewheel);
  mouse.mousewheel = () => {};

  const mc = MouseConstraint.create(engine, {
    mouse,
    collisionFilter: { category: 0x0001, mask: CAT_DYNAMIC, group: 0 },
    constraint: { stiffness: 0.2, damping: 0.05, render: { visible: false } },
  });
  Composite.add(world, mc);

  const onWindowUp = (e) => { if (mouse.button !== -1) mouse.mouseup(e); };
  const onTouchCancel = (e) => mouse.mouseup(e);
  let wantActive = true;   // listeners attach lazily on the first frame() so nothing hooks the canvas before it's shown
  let attached = false;

  function syncPixelRatio() {
    // Matter divides by (clientWidth / width * pixelRatio); with pixelRatio = backing/CSS it yields CSS pixels.
    const cw = canvas.clientWidth;
    mouse.pixelRatio = cw > 0 && canvas.width > 0 ? canvas.width / cw : 1;
    Mouse.setScale(mouse, { x: 1, y: 1 });
    Mouse.setOffset(mouse, { x: 0, y: 0 });
  }

  function attach() {
    if (attached) return;
    attached = true;
    const passive = { passive: true }, active = { passive: false };
    // mousemove on the window so a drag keeps following the pointer over the caption/buttons or outside the canvas
    window.addEventListener("mousemove", mouse.mousemove, passive);
    canvas.addEventListener("mousedown", mouse.mousedown, passive);
    canvas.addEventListener("mouseup", mouse.mouseup, passive);
    canvas.addEventListener("touchmove", mouse.mousemove, active);
    canvas.addEventListener("touchstart", mouse.mousedown, active);
    canvas.addEventListener("touchend", mouse.mouseup, active);
    canvas.addEventListener("touchcancel", onTouchCancel, active);
    window.addEventListener("mouseup", onWindowUp, passive);
  }

  function release() {
    mouse.button = -1;
    mc.body = null;
    mc.constraint.bodyB = null;
    mc.constraint.pointB = { x: 0, y: 0 };
  }

  function releaseIf(list) {
    if (mc.body && list.includes(mc.body)) release();
  }

  function detach() {
    if (!attached) return;
    attached = false;
    window.removeEventListener("mousemove", mouse.mousemove);
    canvas.removeEventListener("mousedown", mouse.mousedown);
    canvas.removeEventListener("mouseup", mouse.mouseup);
    canvas.removeEventListener("touchmove", mouse.mousemove);
    canvas.removeEventListener("touchstart", mouse.mousedown);
    canvas.removeEventListener("touchend", mouse.mouseup);
    canvas.removeEventListener("touchcancel", onTouchCancel);
    window.removeEventListener("mouseup", onWindowUp);
    release();
    setCursor("");
  }

  let cursor = "";
  function setCursor(c) {
    if (c !== cursor) { cursor = c; canvas.style.cursor = c; }
  }

  /** Keep the drag target inside the box so a body can't be hauled through the floor or walls. */
  function clampMouse() {
    const p = mouse.position;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) { p.x = W / 2; p.y = groundY / 2; }
    p.x = Math.min(Math.max(p.x, 4), Math.max(4, W - 4));
    p.y = Math.min(Math.max(p.y, WALL_TOP + 400), groundY - 4);
  }

  function hoverCursor() {
    if (mc.body) return "grabbing";
    const p = mouse.position;
    if (mouse.button !== -1 || p.x < 0 || p.y < 0 || p.x > W || p.y > H) return "";
    for (const list of [balls, boxes]) {
      for (const b of list) {
        if (M.Bounds.contains(b.bounds, p) && M.Vertices.contains(b.vertices, p)) return "grab";
      }
    }
    return "";
  }

  // ---------- drawing ----------

  function drawBody(b) {
    const d = b.plugin.drawable;
    if (d) {
      const ctx = S.ctx;
      ctx.save();
      ctx.translate(b.position.x, b.position.y);
      ctx.rotate(b.angle);
      S.rc.draw(d);
      ctx.restore();
    } else if (b.plugin.kind === "ball") {
      S.circle(b.position.x, b.position.y, b.circleRadius * 2, {
        ...ROUGH, seed: b.plugin.seed, fill: COLORS[b.plugin.color], fillStyle: "solid", strokeWidth: 1.4,
      });
    } else {
      S.poly(b.vertices.map((v) => [v.x, v.y]), {
        ...ROUGH, seed: b.plugin.seed, fill: COLORS[b.plugin.color], fillStyle: "hachure", hachureGap: 6, fillWeight: 1.2,
      });
    }
  }

  function recoverEscaped() {
    for (const list of [balls, boxes]) {
      for (const b of list) {
        const { x, y } = b.position;
        if (y > H + 300 || y < WALL_TOP + 200 || x < -300 || x > W + 300 || !Number.isFinite(x) || !Number.isFinite(y)) {
          if (mc.body === b) release();
          const p = spawnPoint(extent(b), 0);
          Body.setPosition(b, p);
          Body.setVelocity(b, { x: 0, y: 0 });
          Body.setAngularVelocity(b, 0);
          Sleeping.set(b, false);
        }
      }
    }
  }

  function draw() {
    const ctx = S.ctx;
    ctx.save(); // leave the shared canvas state (fill, font, align, dash...) exactly as the other labs expect
    try { drawScene(ctx); } finally { ctx.restore(); }
  }

  function drawScene(ctx) {

    // ramp: a hand-drawn wedge under the physical plank's top surface
    if (ramp) {
      S.poly([[0, groundY - ramp.rise], [ramp.run, groundY], [0, groundY]], {
        seed: 21, roughness: 0.8, fill: COLORS.faint, fillStyle: "hachure", hachureGap: 8, fillWeight: 1, stroke: COLORS.pencil,
      });
    }

    // ground
    S.line(0, groundY, W, groundY, { seed: 11, strokeWidth: 2.2, roughness: 0.9 });

    // bodies (only those at least partly in view)
    for (const list of [boxes, balls]) {
      for (const b of list) {
        const bb = b.bounds;
        if (bb.max.y < 0 || bb.min.y > H || bb.max.x < 0 || bb.min.x > W) continue;
        drawBody(b);
      }
    }

    // drag tether
    if (mc.body && mc.constraint.bodyB) {
      const pb = mc.constraint.pointB, bp = mc.body.position;
      S.ink([[bp.x + pb.x, bp.y + pb.y], [mouse.position.x, mouse.position.y]], { color: COLORS.pencil, width: 1.6, dash: [4, 5] });
      ctx.beginPath();
      ctx.fillStyle = COLORS.ink;
      ctx.arc(mouse.position.x, mouse.position.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // overlay
    const nb = balls.length, nx = boxes.length;
    S.text("Drag anything with the mouse", 24, 30, { size: 15, color: COLORS.ink });
    S.text(`${nb} ball${nb === 1 ? "" : "s"} · ${nx} box${nx === 1 ? "" : "es"}${ramp ? " · ramp" : ""} · bounciness ${sig(spec.bounciness, 2)}`,
      24, 52, { size: 15, color: COLORS.pencil });
    S.text(planetLabel(spec), W - 24, 30, { size: 15, color: COLORS.ink, align: "right" });
  }

  function resize() {
    if (!measure()) return;
    if (!built) { ensureBuilt(); return; }
    buildStatics();
    for (const b of balls) pushInside(b);
    for (const b of boxes) pushInside(b);
    wakeAll();
  }

  // ---------- public API ----------

  const api = {
    apply(s) {
      const next = normalize(s);
      if (!ensureBuilt()) { pending = next; spec = { ...spec, ramp: next.ramp, bounciness: next.bounciness, gravity: next.gravity, planet: next.planet }; return; }
      applyNow(next, false);
    },

    rebuild(s) {
      const next = normalize(s ?? spec);
      if (!ensureBuilt()) { pending = next; return; }
      acc = 0;
      applyNow(next, true);
    },

    frame(dtSeconds) {
      if (!ensureBuilt()) return;
      if (S.W !== W || S.H !== H) resize();
      if (wantActive && !attached) attach();
      syncPixelRatio();

      const dt = Number.isFinite(dtSeconds) ? Math.max(0, Math.min(dtSeconds, MAX_DT)) : STEP;
      const t0 = performance.now();
      acc += dt;
      let steps = 0;
      if (mouse.button === 0) clampMouse();
      while (acc >= STEP && steps < 8) {
        Engine.update(engine, STEP * 1000);
        acc -= STEP;
        steps++;
      }
      if (acc > STEP) acc = 0;
      recoverEscaped();
      const t1 = performance.now();

      if (attached) setCursor(hoverCursor());
      draw();
      const t2 = performance.now();
      perf.frames++; perf.physMs += t1 - t0; perf.drawMs += t2 - t1; perf.maxMs = Math.max(perf.maxMs, t2 - t0);
      perf.simSeconds += steps * STEP; perf.dtSeconds += Number.isFinite(dtSeconds) ? dtSeconds : 0;
    },

    resize,

    setActive(on) {
      wantActive = Boolean(on);
      if (wantActive) attach();
      else detach();
    },

    counts() {
      return { balls: balls.length, boxes: boxes.length };
    },

    /** Read-only snapshot of the world, in CSS pixels. */
    debugBodies() {
      const r = (v) => Math.round(v * 100) / 100;
      return {
        W, H, groundY, ramp: ramp ? { ...ramp } : null, gravity: engine.gravity.y, spec: { ...spec },
        perf: { ...perf }, attached, dragging: mc.body ? mc.body.id : null, pixelRatio: mouse.pixelRatio,
        mouse: { x: r(mouse.position.x), y: r(mouse.position.y) },
        worldBodies: Composite.allBodies(world).length,
        bodies: balls.concat(boxes).map((b) => ({
          id: b.id, kind: b.plugin.kind, x: r(b.position.x), y: r(b.position.y), angle: r(b.angle),
          speed: r(b.speed), sleeping: b.isSleeping, extent: r(extent(b)),
        })),
      };
    },
  };
  lastInstance = api;
  return api;
}
