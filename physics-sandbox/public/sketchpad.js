// Sketch to Reality whiteboard: an overlay on the stage where students draw a setup with a pen (recognized)
// or with structured tools (ramp, block, ball, ground, arrow). It shows what it recognized as you draw,
// and when the details arrive it morphs the rough strokes into clean shapes before the real simulation runs.
import { GRID_PX, interpretSketch, makeExampleStrokes } from "./sketchrec.js";
import { COLORS, canvasFont } from "./sketch.js";

const TOOLS = [
  ["pen", "Pen"], ["ramp", "Ramp"], ["block", "Block"], ["ball", "Ball"], ["ground", "Ground"], ["arrow", "Arrow"],
];

export function createSketchpad({ stage, onDone, onClose }) {
  const root = document.createElement("div");
  root.className = "sketchpad";
  root.hidden = true;
  root.innerHTML = `
    <div class="sk-bar" role="toolbar" aria-label="Sketch tools">
      <span class="sk-title">Sketch to Reality</span>
      <div class="sk-tools"></div>
      <div class="sk-actions">
        <button type="button" class="btn btn-quiet sk-undo">Undo</button>
        <button type="button" class="btn btn-quiet sk-clear">Clear</button>
        <button type="button" class="btn btn-quiet sk-example">Example</button>
        <button type="button" class="btn sk-done">Done</button>
        <button type="button" class="btn btn-quiet sk-close" aria-label="Close the whiteboard">Close</button>
      </div>
    </div>
    <canvas class="sk-canvas" aria-label="Whiteboard: draw a ramp and a block"></canvas>
    <div class="sk-status" aria-live="polite"></div>
    <div class="sk-scale">1 square = 0.25 m</div>`;
  stage.append(root);
  const canvas = root.querySelector(".sk-canvas");
  const ctx = canvas.getContext("2d");
  const status = root.querySelector(".sk-status");
  const toolsEl = root.querySelector(".sk-tools");

  let tool = "pen";
  let strokes = [];
  let drawing = null;
  let geom = null;
  let listening = null; // { needs: [...], have: {...} } while waiting for spoken details
  let morph = null; // { start, values, resolve }
  let W = 0, H = 0;

  for (const [key, label] of TOOLS) {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "chip sk-tool", textContent: label });
    b.dataset.tool = key;
    b.setAttribute("aria-pressed", String(key === tool));
    b.addEventListener("click", () => { tool = key; for (const x of toolsEl.children) x.setAttribute("aria-pressed", String(x.dataset.tool === tool)); });
    toolsEl.append(b);
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }
  new ResizeObserver(resize).observe(canvas);

  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.addEventListener("pointerdown", (e) => {
    if (listening || morph) return;
    canvas.setPointerCapture(e.pointerId);
    drawing = { tool, points: [pos(e)] };
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    const p = pos(e);
    if (drawing.tool === "pen") drawing.points.push(p);
    else drawing.points[1] = p;
    draw();
  });
  const finish = () => {
    if (!drawing) return;
    if (drawing.points.length >= 2) strokes.push(drawing);
    drawing = null;
    recognize();
  };
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", finish);

  root.querySelector(".sk-undo").addEventListener("click", () => { if (!listening) { strokes.pop(); recognize(); } });
  root.querySelector(".sk-clear").addEventListener("click", () => { if (!listening) { strokes = []; recognize(); } });
  root.querySelector(".sk-example").addEventListener("click", () => { if (!listening) loadExample(); });
  root.querySelector(".sk-done").addEventListener("click", () => onDone(strokes.slice()));
  root.querySelector(".sk-close").addEventListener("click", () => onClose());

  function recognize() {
    geom = strokes.length ? interpretSketch(strokes) : null;
    if (!listening) {
      if (!strokes.length) setStatus("Draw a ramp and a block with the pen, or use the tools. Press Example to load one.");
      else if (geom.ok) setStatus(`I see ${geom.summary}. Press Done, then tell me the details.`);
      else setStatus(geom.message, "warn");
    }
    draw();
  }

  function setStatus(text, kind = "") {
    status.textContent = text;
    status.className = `sk-status ${kind}`;
  }

  function loadExample() {
    if (!W) resize();
    strokes = makeExampleStrokes(W, H);
    recognize();
  }

  // ---------- drawing ----------
  function grid() {
    ctx.strokeStyle = COLORS.grid; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= W; x += GRID_PX) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); }
    for (let y = 0; y <= H; y += GRID_PX) { ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); }
    ctx.stroke();
  }

  function strokePath(points, { color = COLORS.ink, width = 3, alpha = 1 } = {}) {
    if (points.length < 2) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
    ctx.restore();
  }

  function drawStroke(s) {
    const [a, b] = [s.points[0], s.points[s.points.length - 1]];
    if (s.tool === "pen") return strokePath(s.points);
    if (s.tool === "ramp" || s.tool === "ground") return strokePath([a, b]);
    if (s.tool === "arrow") return arrow(a, b, COLORS.blue);
    if (s.tool === "block") return strokePath([a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a]);
    if (s.tool === "ball") {
      const r = Math.hypot(b.x - a.x, b.y - a.y);
      ctx.save(); ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(a.x, a.y, r, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
  }

  function arrow(a, b, color, width = 3) {
    strokePath([a, b], { color, width });
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    strokePath([{ x: b.x - 14 * Math.cos(ang - 0.45), y: b.y - 14 * Math.sin(ang - 0.45) }, b, { x: b.x - 14 * Math.cos(ang + 0.45), y: b.y - 14 * Math.sin(ang + 0.45) }], { color, width });
  }

  function label(text, x, y, { color = COLORS.ink, size = 17, weight = 700, align = "left", bg = true } = {}) {
    ctx.font = canvasFont(weight, size);
    ctx.textAlign = align; ctx.textBaseline = "middle";
    if (bg) {
      const w = ctx.measureText(text).width;
      const x0 = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
      ctx.fillStyle = COLORS.marker;
      ctx.fillRect(x0 - 5, y - size * 0.7, w + 10, size * 1.4);
    }
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  /** Clean shapes for the recognized geometry (used for recognition hints and the morph target). */
  function cleanShapes(g) {
    if (!g?.ok) return null;
    if (g.kind === "incline") {
      const { top, bottom } = g;
      const corner = { x: top.x, y: bottom.y };
      const d = { x: (bottom.x - top.x) / g.rampLengthPx, y: (bottom.y - top.y) / g.rampLengthPx };
      const n = d.x > 0 ? { x: d.y, y: -d.x } : { x: -d.y, y: d.x };
      const s = g.object.size;
      const base = { x: top.x + d.x * g.object.t * g.rampLengthPx, y: top.y + d.y * g.object.t * g.rampLengthPx };
      const c = { x: base.x + n.x * s / 2, y: base.y + n.y * s / 2 };
      const block = [[-1, 1], [1, 1], [1, -1], [-1, -1], [-1, 1]].map(([u, v]) => ({ x: c.x + u * s / 2 * d.x - v * s / 2 * n.x, y: c.y + u * s / 2 * d.y - v * s / 2 * n.y }));
      return { kind: "incline", ramp: [top, bottom, corner, top], block, c, d, n, s, ground: [{ x: 0, y: bottom.y }, { x: W, y: bottom.y }] };
    }
    const c = g.object.c, r = g.object.size / 2;
    return { kind: "projectile", c, r, arrow: [g.arrow.a, g.arrow.b], ground: g.ground ? [{ x: 0, y: g.ground.a.y }, { x: W, y: g.ground.b.y }] : null };
  }

  function nearestOn(points, p) {
    let best = p, bd = Infinity;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1e-9;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
      const q = { x: a.x + t * dx, y: a.y + t * dy };
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bd) { bd = d; best = q; }
    }
    return { q: best, d: bd };
  }

  function draw() {
    if (!W) return;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, W, H);
    grid();
    const clean = cleanShapes(geom);
    const k = morph ? Math.min(1, (performance.now() - morph.start) / 900) : 0;
    const ease = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    if (morph && clean) {
      // rough strokes straighten onto their recognized shapes
      const targets = clean.kind === "incline" ? [clean.ramp, clean.block, clean.ground] : [clean.arrow, clean.ground].filter(Boolean);
      for (const s of strokes) {
        const pts = s.tool === "pen" ? s.points : s.points;
        const moved = pts.map((p) => {
          let best = { q: p, d: Infinity };
          for (const tpts of targets) { const r = nearestOn(tpts, p); if (r.d < best.d) best = r; }
          return { x: p.x + (best.q.x - p.x) * ease, y: p.y + (best.q.y - p.y) * ease };
        });
        if (s.tool === "pen") strokePath(moved, { alpha: 1 - ease * 0.6 });
        else drawStroke(s);
      }
      // clean objects fade in
      ctx.save(); ctx.globalAlpha = ease;
      if (clean.kind === "incline") {
        ctx.fillStyle = COLORS.sky; ctx.beginPath(); clean.ramp.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.fill();
        strokePath(clean.ramp, { width: 3 });
        strokePath(clean.ground, { color: COLORS.ink, width: 2 });
        ctx.fillStyle = COLORS.red; ctx.beginPath(); clean.block.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.fill();
        strokePath(clean.block, { width: 2.5 });
        // force vectors appear
        if (k > 0.55) {
          const f = (k - 0.55) / 0.45, len = 70 * f;
          arrow(clean.c, { x: clean.c.x, y: clean.c.y + len }, COLORS.ink);
          arrow(clean.c, { x: clean.c.x + clean.n.x * len * 0.85, y: clean.c.y + clean.n.y * len * 0.85 }, COLORS.blue);
          if (morph.values.friction > 0) arrow(clean.c, { x: clean.c.x - clean.d.x * len * 0.6, y: clean.c.y - clean.d.y * len * 0.6 }, COLORS.red);
        }
        label(`${Math.round(geom.angle * 10) / 10}°`, clean.ramp[1].x - 70, clean.ramp[1].y - 18);
        label(`${morph.values.mass} kg`, clean.c.x + clean.s * 0.7, clean.c.y - clean.s * 0.7);
        label(`μ = ${morph.values.friction}`, (clean.ramp[0].x + clean.ramp[1].x) / 2 + 20, (clean.ramp[0].y + clean.ramp[1].y) / 2 + 40);
      } else {
        if (clean.ground) strokePath(clean.ground, { width: 2 });
        ctx.fillStyle = COLORS.red; ctx.beginPath(); ctx.arc(clean.c.x, clean.c.y, clean.r, 0, Math.PI * 2); ctx.fill();
        arrow(clean.arrow[0], clean.arrow[1], COLORS.blue);
        label(`${Math.round(geom.angle * 10) / 10}°`, clean.arrow[1].x + 8, clean.arrow[1].y);
        label(`${morph.values.speed} m/s`, clean.c.x + clean.r + 8, clean.c.y + clean.r + 14);
      }
      ctx.restore();
      return;
    }
    for (const s of strokes) drawStroke(s);
    if (drawing) drawStroke(drawing);
    // recognition hints: what the board understood so far
    if (geom?.ok && clean) {
      if (clean.kind === "incline") {
        strokePath([clean.ramp[0], clean.ramp[1]], { color: COLORS.marker, width: 9, alpha: 0.45 });
        label(`ramp ${Math.round(geom.angle * 10) / 10}°`, clean.ramp[1].x - 10, clean.ramp[1].y - 22, { align: "right" });
        label("block", clean.c.x + clean.s * 0.7, clean.c.y - clean.s * 0.7);
      } else {
        label(`launch ${Math.round(geom.angle * 10) / 10}°`, clean.arrow[1].x + 8, clean.arrow[1].y);
      }
    }
  }

  function tick() {
    if (morph) {
      draw();
      if (performance.now() - morph.start >= 1300) { const r = morph.resolve; morph = null; r(); return; }
      requestAnimationFrame(tick);
    }
  }

  return {
    get isOpen() { return !root.hidden; },
    get strokes() { return strokes.slice(); },
    open() {
      root.hidden = false;
      root.classList.remove("fading");
      listening = null;
      resize();
      recognize();
    },
    close() {
      root.hidden = true;
      root.classList.remove("fading", "listening");
      listening = null;
      morph = null;
    },
    loadExample,
    /** Board submitted: show the "listening for details" state with what's still needed. */
    listen(g, values, missingWords) {
      geom = g;
      listening = { values };
      root.classList.add("listening");
      setStatus(missingWords ? `Listening. Tell me ${missingWords}, then say “bring it to life”.` : "Listening. Say “bring it to life” to run it.", "listen");
      draw();
    },
    error(message) { setStatus(message, "warn"); },
    /** The transformation: rough lines straighten, objects and force vectors appear, then the board fades out. */
    morph(g, values) {
      geom = g;
      root.classList.remove("listening");
      setStatus("Bringing it to life…", "listen");
      return new Promise((resolve) => {
        morph = { start: performance.now(), values, resolve };
        requestAnimationFrame(tick);
      });
    },
    fadeOut() {
      root.classList.add("fading");
      return new Promise((r) => setTimeout(() => { this.close(); r(); }, 450));
    },
  };
}
