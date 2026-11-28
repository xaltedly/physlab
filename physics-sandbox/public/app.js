import {
  DEFAULT_SCENE, TRACK, cloneScene, sanitizeScene, solve,
  collisionPositions, collisionVelocities, projectilePosition, fmt,
} from "./physics.js";
import { parseOffline, explainOffline } from "./parser.js";

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const canvas = $("canvas");
const ctx = canvas.getContext("2d");
const ui = {
  brain: $("brain"), replayBtn: $("replayBtn"), slowBtn: $("slowBtn"), muteBtn: $("muteBtn"),
  banner: $("banner"), speedBadge: $("speedBadge"), panelTitle: $("panelTitle"),
  statsBody: $("statsBody"), prevHead: $("prevHead"), reply: $("reply"), history: $("history"),
  micBtn: $("micBtn"), transcript: $("transcript"), textForm: $("textForm"), textInput: $("textInput"),
  chips: $("chips"), voiceosPill: $("voiceosPill"), caption: $("caption"),
  tour: $("tour"), tourBtn: $("tourBtn"), tourStep: $("tourStep"), tourSay: $("tourSay"), tourHint: $("tourHint"),
  tourRun: $("tourRun"), tourBack: $("tourBack"), tourNext: $("tourNext"), tourClose: $("tourClose"),
  hotkey: $("hotkey"), capCtrl: $("capCtrl"), capAlt: $("capAlt"), voiceosStatus: $("voiceosStatus"),
  replyLabel: $("replyLabel"),
};

const COLORS = {
  red: "#ff5b5b", blue: "#4da3ff", text: "#e8edf7", muted: "#8b97b0", grid: "#263049",
  accent: "#7c9cff", accent2: "#ff5fa2", good: "#3ddc97", ground: "#3a4560",
};

// ---------- State ----------
const state = {
  scene: cloneScene(DEFAULT_SCENE),
  results: null,
  prevScene: null,
  prevResults: null,
  t: 0,
  playing: false,
  playSpeed: 1,
  slow: false,
  muted: false,
  claude: false,
  busy: false,
  history: [],
};
state.results = solve(state.scene);

// ---------- Brain: Claude with offline fallback ----------
function summarize(r) {
  if (!r) return null;
  const round = (o) => Object.fromEntries(
    Object.entries(o).map(([k, v]) => [k, typeof v === "number" ? (Number.isFinite(v) ? +v.toFixed(3) : null) : v]),
  );
  if (r.type === "projectile") {
    const { type, speed, angle, height, g, planet, flightTime, range, maxHeight } = r;
    return round({ type, speed, angle, height, gravity: g, planet, flightTime, range, maxHeight });
  }
  const { type, m1, m2, e, v1, v2, v1f, v2f, p, pf, ke, kef, keLostPct, collides } = r;
  return round({ type, m1, m2, restitution: e, v1_before: v1, v2_before: v2, v1_after: v1f, v2_after: v2f,
    momentum_before: p, momentum_after: pf, ke_before: ke, ke_after: kef, ke_lost_percent: keLostPct, collides });
}

async function askClaude(utterance) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch("/api/command", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: ctrl.signal,
      body: JSON.stringify({
        utterance,
        currentScene: state.scene,
        lastResults: summarize(state.results),
        previousResults: summarize(state.prevResults),
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const out = await res.json();
    if (!out || typeof out.action !== "string" || !out.scene) throw new Error("bad shape");
    return out;
  } finally {
    clearTimeout(timer);
  }
}

async function interpret(utterance) {
  if (state.claude) {
    try {
      return { ...(await askClaude(utterance)), brain: "Claude" };
    } catch (err) {
      console.warn("Claude unavailable, using offline parser:", err.message);
    }
  }
  return { ...parseOffline(utterance, state.scene), brain: "Offline" };
}

// ---------- Command handling ----------
async function handleCommand(text, source = "typed") {
  text = text.trim();
  if (!text || state.busy) return;
  state.busy = true;
  showCaption(text, source);
  if (source === "voiceos") { clearTimeout(thinkingTimer); markVoiceOSLive(); }
  ui.transcript.textContent = source === "voiceos" ? `🗣 VoiceOS: “${text}”` : `“${text}”`;
  ui.transcript.classList.add("live");
  ui.reply.parentElement.classList.add("thinking");
  ui.reply.textContent = "Thinking…";

  let out;
  try {
    out = await interpret(text);
  } finally {
    state.busy = false;
    ui.reply.parentElement.classList.remove("thinking");
  }

  let say = out.say || "";
  switch (out.action) {
    case "run": {
      const next = sanitizeScene(out.scene, state.scene);
      state.prevScene = state.scene;
      state.prevResults = state.results;
      state.scene = next;
      state.results = solve(next);
      play(state.slow ? 0.25 : 1);
      break;
    }
    case "replay":
      play(state.slow ? 0.25 : 1);
      break;
    case "slowmo":
      play(0.25);
      break;
    case "explain":
      if (!say || out.brain === "Offline") say = explainOffline(state.results, state.prevResults);
      play(0.25);
      break;
    default:
      break;
  }

  if (!say) say = "Done.";
  ui.reply.textContent = say;
  ui.replyLabel.textContent = source === "voiceos" ? "🗣 VoiceOS says" : "PhysicsVoice says";
  if (source !== "voiceos") speak(say); // VoiceOS speaks the reply itself
  pushHistory(text, out.brain, source);
  updateBrainPill(out.brain);
  renderStats();
  reportState();
  if (state.tour >= 0 && out.action !== "unsupported") advanceTour(text);
  return { action: out.action, say, brain: out.brain, ...snapshot() };
}

// ---------- Caption overlay + VoiceOS pill ----------
let captionTimer;
function showCaption(text, source) {
  const label = { voiceos: "🗣 VoiceOS heard", voice: "🎙 You said", typed: "⌨ Command" }[source] ?? "Command";
  ui.caption.className = `caption ${source}`;
  ui.caption.innerHTML = "";
  const src = document.createElement("span");
  src.className = "src"; src.textContent = label;
  ui.caption.append(src, `“${text}”`);
  ui.caption.hidden = false;
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => ui.caption.classList.add("fade"), 5000);
}

function markVoiceOSLive() {
  ui.voiceosPill.textContent = "VoiceOS: live";
  ui.voiceosPill.classList.add("live");
  ui.voiceosPill.classList.remove("flash");
  void ui.voiceosPill.offsetWidth; // restart the flash animation
  ui.voiceosPill.classList.add("flash");
}

// ---------- Guided demo ----------
const TOUR = [
  { say: "A 2 kilogram cart at 3 meters per second hits a 1 kilogram cart at rest", hint: "Watch total momentum stay at 6 before and after the hit." },
  { say: "Make the blue cart way heavier", hint: "A what-if follow-up: the red cart should now bounce backward." },
  { say: "Why did the red cart bounce back?", hint: "The answer uses the simulation's real numbers, replayed in slow motion." },
  { say: "What if they stick together?", hint: "Momentum is still conserved, but most of the kinetic energy is lost." },
  { say: "Launch a ball at 20 meters per second at 45 degrees", hint: "Switches to projectile motion on Earth." },
  { say: "Now do it on the Moon", hint: "The Earth throw stays as a dashed ghost for comparison." },
  { say: "How far did it go?", hint: "Ask about the result: a 6× longer flight with 1/6 the gravity." },
];
state.tour = -1;

function renderTour() {
  ui.tour.hidden = state.tour < 0;
  if (state.tour < 0) return;
  const step = TOUR[state.tour];
  ui.tourStep.textContent = `Guided demo · step ${state.tour + 1} of ${TOUR.length}`;
  ui.tourSay.textContent = `“${step.say}”`;
  ui.tourHint.textContent = step.hint;
  ui.tourBack.disabled = state.tour === 0;
  ui.tourNext.textContent = state.tour === TOUR.length - 1 ? "Finish ✓" : "Next →";
}
function startTour() { state.tour = 0; renderTour(); }
function stopTour() { state.tour = -1; renderTour(); }
function advanceTour() {
  if (state.tour < 0) return;
  if (state.tour >= TOUR.length - 1) { stopTour(); return; }
  state.tour += 1;
  renderTour();
}
ui.tourBtn.addEventListener("click", () => (state.tour < 0 ? startTour() : stopTour()));
ui.tourClose.addEventListener("click", stopTour);
ui.tourNext.addEventListener("click", advanceTour);
ui.tourBack.addEventListener("click", () => { if (state.tour > 0) { state.tour -= 1; renderTour(); } });
ui.tourRun.addEventListener("click", () => handleCommand(TOUR[state.tour].say, "typed"));

// ---------- Sound effects (impact / landing), respects mute ----------
let audioCtx = null;
function thump(strength = 1) {
  if (state.muted) return;
  try {
    audioCtx ??= new AudioContext();
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(180, t0);
    osc.frequency.exponentialRampToValueAtTime(55, t0 + 0.18);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.min(0.5, 0.15 + 0.1 * strength), t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.3);
  } catch { /* audio unavailable: stay silent */ }
}

function snapshot() {
  return { scene: state.scene, results: summarize(state.results), previousResults: summarize(state.prevResults) };
}

// Keep the server's copy of the current experiment fresh (VoiceOS's get_experiment reads it).
function reportState() {
  fetch("/api/state", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(snapshot()) })
    .catch(() => {});
}

// ---------- VoiceOS bridge: commands arrive from the integration via the server ----------
function connectVoiceOS() {
  if (!("EventSource" in window)) return;
  const es = new EventSource("/api/events");
  es.onopen = reportState;
  es.onmessage = async (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.type === "voiceos") { setVoiceOSStatus(msg.connected); return; }
    if (msg.type !== "command") return;
    let result;
    try {
      result = (await handleCommand(msg.command, "voiceos")) ?? { error: "PhysicsVoice is busy with another command — try again." };
    } catch (err) {
      result = { error: `PhysicsVoice failed: ${err.message}` };
    }
    fetch("/api/voiceos/result", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: msg.id, ...result }),
    }).catch(() => {});
  };
}

function pushHistory(text, brain, source) {
  state.history.unshift({ text, brain, source });
  state.history = state.history.slice(0, 6);
  ui.history.innerHTML = "";
  for (const h of state.history) {
    const li = document.createElement("li");
    li.textContent = h.text;
    const tag = document.createElement("span");
    tag.textContent = h.source === "voiceos" ? `🗣 VoiceOS · ${h.brain}` : `${h.source === "voice" ? "🎙" : "⌨"} ${h.brain}`;
    li.append(tag);
    ui.history.append(li);
  }
}

// ---------- Playback ----------
function play(speed) {
  state.t = 0;
  state.playSpeed = speed;
  state.playing = true;
  ui.speedBadge.hidden = speed === 1;
  ui.speedBadge.textContent = `${speed}×`;
}

let lastTs = performance.now();
function frame(ts) {
  const dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;
  if (state.playing) {
    const before = state.t;
    state.t += dt * state.playSpeed;
    const r = state.results;
    const eventT = r.type === "collision" ? (r.collides ? r.tc : Infinity) : r.flightTime;
    if (before < eventT && state.t >= eventT) thump(r.type === "collision" ? Math.abs(r.v1 - r.v2) / 3 : 1);
    if (state.t >= state.results.duration) {
      state.t = state.results.duration;
      state.playing = false;
      ui.speedBadge.hidden = true;
    }
  }
  draw();
  requestAnimationFrame(frame);
}

// ---------- Rendering ----------
let W = 0, H = 0;
function resize() {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  W = rect.width; H = rect.height;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
new ResizeObserver(resize).observe(canvas);

function draw() {
  ctx.clearRect(0, 0, W, H);
  if (!W || !H) return;
  if (state.results.type === "projectile") drawProjectile();
  else drawCollision();
}

function text(str, x, y, { color = COLORS.text, size = 14, align = "left", weight = 600, mono = false } = {}) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${mono ? '"JetBrains Mono", monospace' : "Inter, sans-serif"}`;
  ctx.textAlign = align;
  ctx.fillText(str, x, y);
}

function arrow(x1, y1, x2, y2, color, width = 3) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - 11 * Math.cos(ang - 0.45), y2 - 11 * Math.sin(ang - 0.45));
  ctx.lineTo(x2 - 11 * Math.cos(ang + 0.45), y2 - 11 * Math.sin(ang + 0.45));
  ctx.closePath(); ctx.fill();
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function niceStep(span, target = 8) {
  const raw = span / target;
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) if (m * pow >= raw) return m * pow;
  return 10 * pow;
}

// --- collisions ---
function collisionView(sol) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i <= 60; i++) {
    const [a, b] = collisionPositions(sol, (sol.duration * i) / 60);
    lo = Math.min(lo, a, b); hi = Math.max(hi, a, b);
  }
  lo -= 1.2; hi += 1.2;
  const mid = (lo + hi) / 2;
  const span = Math.min(Math.max(hi - lo, 11), 26);
  return { xmin: mid - span / 2, xmax: mid + span / 2 };
}

function drawCollision() {
  const sol = state.results;
  const view = (sol._view ??= collisionView(sol));
  const pad = 30;
  const sx = (x) => pad + ((x - view.xmin) / (view.xmax - view.xmin)) * (W - 2 * pad);
  const scale = (W - 2 * pad) / (view.xmax - view.xmin);
  const trackY = H * 0.66;
  const t = state.t;

  // track + ticks
  ctx.strokeStyle = COLORS.ground; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(0, trackY); ctx.lineTo(W, trackY); ctx.stroke();
  const step = niceStep(view.xmax - view.xmin, 10);
  for (let x = Math.ceil(view.xmin / step) * step; x <= view.xmax; x += step) {
    const px = sx(x);
    ctx.strokeStyle = COLORS.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(px, trackY + 4); ctx.lineTo(px, trackY + 12); ctx.stroke();
    text(`${fmt(x, 1)} m`, px, trackY + 28, { color: COLORS.muted, size: 11, align: "center", weight: 400, mono: true });
  }

  const [xa, xb] = collisionPositions(sol, t);
  const [va, vb] = collisionVelocities(sol, t);
  const cartW = TRACK.cartWidth * scale;
  const cartH = (m) => Math.max(30, Math.min(96, 24 + 16 * Math.sqrt(m)));

  // When the carts are close, lift B's labels so the two sets don't overlap.
  const lift = Math.abs(sx(xb) - sx(xa)) < 110 ? 44 : 0;
  const drawCart = (x, m, v, color, label, raise = 0) => {
    const h = cartH(m);
    const left = sx(x) - cartW / 2;
    const top = trackY - 10 - h - raise;
    const bodyTop = trackY - 10 - h;
    roundRect(left, bodyTop, cartW, h, 8);
    ctx.fillStyle = color; ctx.fill();
    ctx.fillStyle = "#0b0f17";
    for (const wx of [left + cartW * 0.25, left + cartW * 0.75]) {
      ctx.beginPath(); ctx.arc(wx, trackY - 6, 7, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
    }
    text(`${fmt(m, 1)} kg`, sx(x), bodyTop + h / 2 + 5, { color: "#0b0f17", size: cartW > 70 ? 15 : 11, align: "center", weight: 800 });
    text(label, sx(x), top - 46, { color, size: 12, align: "center" });
    // velocity arrow
    const ay = top - 22;
    if (Math.abs(v) > 1e-3) {
      const len = Math.sign(v) * Math.min(170, 18 + Math.abs(v) * 26);
      arrow(sx(x), ay, sx(x) + len, ay, color);
    } else {
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(sx(x), ay, 4, 0, Math.PI * 2); ctx.fill();
    }
    text(`${fmt(v, 2)} m/s`, sx(x), ay - 10, { color: COLORS.text, size: 12, align: "center", mono: true });
  };

  drawCart(xb, sol.m2, vb, COLORS.blue, "B", lift);
  drawCart(xa, sol.m1, va, COLORS.red, "A");

  // impact flash
  if (sol.collides && Math.abs(t - sol.tc) < 0.3) {
    const k = 1 - Math.abs(t - sol.tc) / 0.3;
    const cx = sx(TRACK.x1 + sol.v1 * sol.tc + TRACK.cartWidth / 2);
    ctx.strokeStyle = `rgba(255, 200, 87, ${k})`; ctx.lineWidth = 3;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 14, trackY - 40 + Math.sin(a) * 14);
      ctx.lineTo(cx + Math.cos(a) * (14 + 26 * k), trackY - 40 + Math.sin(a) * (14 + 26 * k));
      ctx.stroke();
    }
  }

  // HUD
  const after = sol.collides && t > sol.tc;
  const pNow = after ? sol.pf : sol.p;
  const keNow = after ? sol.kef : sol.ke;
  text(`t = ${fmt(t, 2)} s`, 20, 30, { color: COLORS.muted, size: 13, mono: true });
  text(`total momentum  ${fmt(pNow, 2)} kg·m/s`, 20, 54, { color: COLORS.good, size: 15, mono: true });
  text(`kinetic energy  ${fmt(keNow, 2)} J`, 20, 76, { color: COLORS.text, size: 15, mono: true });
  const kind = sol.e === 0 ? "sticky (e = 0)" : sol.e >= 1 ? "elastic (e = 1)" : `partly bouncy (e = ${fmt(sol.e, 2)})`;
  text(kind, W - 20, H - 18, { color: COLORS.muted, size: 12, align: "right" });

  // momentum bars before vs after
  if (after) {
    const maxP = Math.max(Math.abs(sol.p), 1e-6);
    const barMax = 140;
    const bx = 20, by = 96;
    text("momentum before / after", bx, by + 4, { color: COLORS.muted, size: 11, weight: 400 });
    const bar = (y, val, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(bx, y, (Math.abs(val) / maxP) * barMax, 8);
    };
    bar(by + 12, sol.p, COLORS.good);
    bar(by + 24, sol.pf, COLORS.accent);
  }

  setBanner(!sol.collides ? "They never meet — cart B is moving away at least as fast as cart A." : "");
}

// --- projectiles ---
function pathPoints(sol, tEnd, n = 90) {
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(projectilePosition(sol, (Math.min(tEnd, sol.flightTime) * i) / n));
  return pts;
}

function drawProjectile() {
  const sol = state.results;
  const ghost = state.prevResults?.type === "projectile" ? state.prevResults : null;
  const padL = 64, padR = 30, padT = 40, padB = 46;
  const xmax = Math.max(sol.range, ghost?.range ?? 0, 5) * 1.08;
  const ymax = Math.max(sol.maxHeight, ghost?.maxHeight ?? 0, 3) * 1.2;
  const s = Math.min((W - padL - padR) / xmax, (H - padT - padB) / ymax);
  const ox = padL, oy = H - padB;
  const P = ([x, y]) => [ox + x * s, oy - y * s];

  // grid
  const step = niceStep(Math.max(xmax, ymax), 8);
  ctx.lineWidth = 1;
  for (let x = 0; x <= (W - padL) / s; x += step) {
    const [px] = P([x, 0]);
    ctx.strokeStyle = COLORS.grid; ctx.beginPath(); ctx.moveTo(px, oy); ctx.lineTo(px, padT - 20); ctx.stroke();
    text(`${fmt(x, 0)}`, px, oy + 18, { color: COLORS.muted, size: 11, align: "center", weight: 400, mono: true });
  }
  for (let y = step; y <= (oy - 10) / s; y += step) {
    const [, py] = P([0, y]);
    ctx.strokeStyle = COLORS.grid; ctx.beginPath(); ctx.moveTo(ox, py); ctx.lineTo(W, py); ctx.stroke();
    text(`${fmt(y, 0)}`, ox - 8, py + 4, { color: COLORS.muted, size: 11, align: "right", weight: 400, mono: true });
  }
  text("meters", W - padR, oy + 36, { color: COLORS.muted, size: 11, align: "right", weight: 400 });

  // ground
  ctx.strokeStyle = COLORS.ground; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(0, oy); ctx.lineTo(W, oy); ctx.stroke();

  // launch platform
  if (sol.height > 0) {
    const [, py] = P([0, sol.height]);
    ctx.fillStyle = "#2a3350"; ctx.fillRect(ox - 26, py, 26, oy - py);
  }

  // ghost (previous run)
  if (ghost) {
    const gp = pathPoints(ghost, ghost.flightTime);
    ctx.setLineDash([6, 6]); ctx.strokeStyle = "rgba(139, 151, 176, 0.55)"; ctx.lineWidth = 2;
    ctx.beginPath(); gp.forEach((pt, i) => { const [x, y] = P(pt); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke();
    ctx.setLineDash([]);
    const [lx, ly] = P([ghost.range, 0]);
    text(`previous: ${fmt(ghost.range, 1)} m (${ghost.planet})`, lx, ly - 10, { color: COLORS.muted, size: 12, align: lx > W - 140 ? "right" : "center" });
  }

  // current trail
  const pts = pathPoints(sol, state.t);
  ctx.strokeStyle = COLORS.accent2; ctx.lineWidth = 3;
  ctx.beginPath(); pts.forEach((pt, i) => { const [x, y] = P(pt); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke();

  // launch arrow at start
  if (state.t < 0.15 * sol.flightTime || !state.playing && state.t === 0) {
    const [x0, y0] = P([0, sol.height]);
    const len = 40 + sol.speed * 2;
    const th = (sol.angle * Math.PI) / 180;
    arrow(x0, y0, x0 + Math.cos(th) * len, y0 - Math.sin(th) * len, COLORS.accent);
    text(`${fmt(sol.speed, 1)} m/s @ ${fmt(sol.angle, 0)}°`, x0 + 12, y0 - 12 - Math.sin(th) * len, { color: COLORS.accent, size: 13, mono: true });
  }

  // apex + landing markers
  if (state.t >= sol.tApex && sol.vy > 0) {
    const [ax, ay] = P([sol.vx * sol.tApex, sol.maxHeight]);
    ctx.setLineDash([3, 4]); ctx.strokeStyle = COLORS.good; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax, oy); ctx.stroke(); ctx.setLineDash([]);
    text(`peak ${fmt(sol.maxHeight, 1)} m`, ax, ay - 12, { color: COLORS.good, size: 12, align: "center", mono: true });
  }
  if (state.t >= sol.flightTime - 1e-6) {
    const [lx, ly] = P([sol.range, 0]);
    text(`${fmt(sol.range, 1)} m`, lx, ly - 30, { color: COLORS.accent2, size: 15, align: lx > W - 80 ? "right" : "center", weight: 800, mono: true });
  }

  // ball
  const [bx, by] = P(projectilePosition(sol, state.t));
  ctx.fillStyle = COLORS.accent2; ctx.beginPath(); ctx.arc(bx, by, 9, 0, Math.PI * 2); ctx.fill();

  // HUD
  const [cx, cy] = projectilePosition(sol, state.t);
  text(`t = ${fmt(state.t, 2)} s`, padL + 8, 28, { color: COLORS.muted, size: 13, mono: true });
  text(`x = ${fmt(cx, 1)} m   y = ${fmt(cy, 1)} m`, padL + 8, 50, { color: COLORS.text, size: 14, mono: true });
  text(`${sol.planet} · g = ${fmt(sol.g, 2)} m/s²`, W - padR, 28, { color: COLORS.muted, size: 13, align: "right" });
  setBanner("");
}

function setBanner(msg) {
  if (ui.banner.textContent !== msg) ui.banner.textContent = msg;
  ui.banner.hidden = !msg;
}

// ---------- Stats panel ----------
function statRows(r) {
  if (!r) return {};
  if (r.type === "projectile") {
    return {
      "Launch speed": `${fmt(r.speed, 1)} m/s`,
      "Angle": `${fmt(r.angle, 0)}°`,
      "Launch height": `${fmt(r.height, 1)} m`,
      "Gravity": `${fmt(r.g, 2)} (${r.planet})`,
      "Flight time": `${fmt(r.flightTime, 2)} s`,
      "Max height": `${fmt(r.maxHeight, 1)} m`,
      "Range": `${fmt(r.range, 1)} m`,
    };
  }
  return {
    '<span class="swatch" style="background:#ff5b5b"></span>Red mass': `${fmt(r.m1, 1)} kg`,
    '<span class="swatch" style="background:#4da3ff"></span>Blue mass': `${fmt(r.m2, 1)} kg`,
    "Bounciness": r.e === 0 ? "sticky" : r.e >= 1 ? "elastic" : fmt(r.e, 2),
    "Red velocity": `${fmt(r.v1, 1)} → ${r.collides ? fmt(r.v1f, 2) : "–"}`,
    "Blue velocity": `${fmt(r.v2, 1)} → ${r.collides ? fmt(r.v2f, 2) : "–"}`,
    "Momentum": `${fmt(r.p, 2)} → ${fmt(r.collides ? r.pf : r.p, 2)}`,
    "KE lost": r.collides ? `${fmt(r.keLostPct, 0)}%` : "–",
  };
}

function renderStats() {
  const cur = statRows(state.results);
  const prevSame = state.prevResults?.type === state.results.type;
  const prev = prevSame ? statRows(state.prevResults) : {};
  ui.panelTitle.textContent = state.results.type === "projectile" ? "Projectile launch" : "Cart collision";
  ui.prevHead.textContent = prevSame ? "Previous" : "";
  ui.statsBody.innerHTML = "";
  for (const [label, val] of Object.entries(cur)) {
    const tr = document.createElement("tr");
    const changed = prevSame && prev[label] !== val;
    tr.innerHTML = `<td>${label}</td><td class="${changed ? "changed" : ""}"></td><td class="prev"></td>`;
    tr.children[1].textContent = val;
    tr.children[2].textContent = prevSame ? prev[label] ?? "" : "";
    ui.statsBody.append(tr);
  }
}

// ---------- Speech out ----------
let voice = null;
function pickVoice() {
  const voices = speechSynthesis.getVoices();
  voice = voices.find((v) => /Google US English|Samantha|Aria|Jenny/i.test(v.name))
    ?? voices.find((v) => v.lang?.startsWith("en")) ?? null;
}
if ("speechSynthesis" in window) {
  pickVoice();
  speechSynthesis.onvoiceschanged = pickVoice;
}
function speak(msg) {
  if (state.muted || !("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(msg);
  if (voice) u.voice = voice;
  u.rate = 1.03;
  speechSynthesis.speak(u);
}

// ---------- Speech in (push-to-talk) ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
let listening = false;
let heard = "";

function startListening() {
  if (!SR || listening || state.busy) return;
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  heard = "";
  rec = new SR();
  rec.lang = "en-US";
  rec.interimResults = true;
  rec.continuous = true;
  rec.onresult = (e) => {
    let s = "";
    for (let i = 0; i < e.results.length; i++) s += e.results[i][0].transcript;
    heard = s;
    ui.transcript.textContent = s || "Listening…";
  };
  rec.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") {
      ui.transcript.textContent = "Microphone blocked — allow mic access in the address bar, or type below.";
    } else if (e.error !== "no-speech" && e.error !== "aborted") {
      ui.transcript.textContent = `Voice error (${e.error}) — type below instead.`;
    }
  };
  rec.onend = () => {
    listening = false;
    ui.micBtn.classList.remove("listening");
    ui.micBtn.querySelector(".mic-text").textContent = "Browser mic";
    const said = heard.trim();
    heard = "";
    if (said) handleCommand(said, "voice");
  };
  try {
    rec.start();
    listening = true;
    ui.micBtn.classList.add("listening");
    ui.micBtn.querySelector(".mic-text").textContent = "Listening…";
    ui.transcript.textContent = "Listening…";
    ui.transcript.classList.add("live");
  } catch (err) {
    console.warn(err);
  }
}
function stopListening() {
  if (rec && listening) rec.stop();
}

if (!SR) {
  ui.micBtn.disabled = true;
  ui.micBtn.disabled = true;
  ui.micBtn.title = "The backup browser mic needs Chrome or Edge. VoiceOS (Ctrl + Alt) works in any browser.";
}

ui.micBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); startListening(); });
for (const ev of ["pointerup", "pointerleave", "pointercancel"]) ui.micBtn.addEventListener(ev, stopListening);

const typing = () => document.activeElement === ui.textInput;
window.addEventListener("keydown", (e) => {
  trackHotkey(e, true);
  if (typing() || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.code === "Space") { e.preventDefault(); if (!e.repeat) startListening(); }
  else if (e.key === "r" || e.key === "R") replay();
  else if (e.key === "s" || e.key === "S") toggleSlow();
  else if (e.key === "m" || e.key === "M") toggleMute();
});
window.addEventListener("keyup", (e) => {
  trackHotkey(e, false);
  if (e.code === "Space" && !typing()) { e.preventDefault(); stopListening(); }
});
window.addEventListener("blur", () => { held.ctrl = held.alt = false; renderHotkey(); });

// ---------- VoiceOS hotkey feedback (Ctrl + Alt is VoiceOS's Agent shortcut) ----------
// VoiceOS does the listening; the page only mirrors the key state so the audience sees what's happening.
const held = { ctrl: false, alt: false };
let hotkeyActive = false;
let thinkingTimer;
function trackHotkey(e, down) {
  if (e.key === "Control") held.ctrl = down;
  else if (e.key === "Alt") { held.alt = down; if (held.ctrl) e.preventDefault(); }
  else return;
  renderHotkey();
}
function renderHotkey() {
  ui.capCtrl.classList.toggle("down", held.ctrl);
  ui.capAlt.classList.toggle("down", held.alt);
  const both = held.ctrl && held.alt;
  if (both && !hotkeyActive) {
    hotkeyActive = true;
    clearTimeout(thinkingTimer);
    ui.hotkey.classList.add("listening");
    showStatusCaption("🗣 VoiceOS is listening…", "Ask about carts, collisions, or launching a ball", "listening");
  } else if (!both && hotkeyActive) {
    hotkeyActive = false;
    ui.hotkey.classList.remove("listening");
    showStatusCaption("VoiceOS is thinking…", "Your experiment will appear here", "listening");
    thinkingTimer = setTimeout(() => {
      showStatusCaption("VoiceOS didn't send that to PhysicsVoice", "Try starting with “In PhysicsVoice, …”", "typed");
    }, 15000);
  }
}
function showStatusCaption(title, sub, cls) {
  ui.caption.className = `caption ${cls}`;
  ui.caption.innerHTML = "";
  const src = document.createElement("span");
  src.className = "src"; src.textContent = title;
  ui.caption.append(src, sub);
  ui.caption.hidden = false;
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => ui.caption.classList.add("fade"), 16000);
}

function setVoiceOSStatus(connected) {
  state.voiceosConnected = connected;
  ui.hotkey.classList.toggle("connected", connected);
  ui.voiceosStatus.textContent = connected
    ? "Connected · answers out loud"
    : "VoiceOS isn't connected — open the VoiceOS app";
  if (!ui.voiceosPill.classList.contains("flash") || !connected) {
    ui.voiceosPill.textContent = connected ? "VoiceOS: connected" : "VoiceOS: offline";
  }
  ui.voiceosPill.classList.toggle("live", connected);
  ui.voiceosPill.classList.toggle("offline", !connected);
}

// ---------- Controls ----------
function replay() { play(state.slow ? 0.25 : 1); }
function toggleSlow() {
  state.slow = !state.slow;
  ui.slowBtn.setAttribute("aria-pressed", String(state.slow));
  replay();
}
function toggleMute() {
  state.muted = !state.muted;
  if (state.muted && "speechSynthesis" in window) speechSynthesis.cancel();
  ui.muteBtn.setAttribute("aria-pressed", String(state.muted));
  ui.muteBtn.textContent = state.muted ? "🔇 Sound off" : "🔊 Sound on";
}
ui.replayBtn.addEventListener("click", replay);
ui.slowBtn.addEventListener("click", toggleSlow);
ui.muteBtn.addEventListener("click", toggleMute);

ui.textForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const v = ui.textInput.value;
  ui.textInput.value = "";
  ui.textInput.blur();
  handleCommand(v, "typed");
});

const EXAMPLES = [
  "A 2 kg cart at 3 m/s hits a 1 kg cart at rest",
  "Make the blue cart way heavier",
  "Why did the red cart bounce back?",
  "What if they stick together?",
  "Launch a ball at 20 m/s at 45 degrees",
  "Now do it on the Moon",
];
for (const ex of EXAMPLES) {
  const b = document.createElement("button");
  b.className = "chip"; b.type = "button"; b.textContent = ex;
  b.addEventListener("click", () => handleCommand(ex, "typed"));
  ui.chips.append(b);
}

function updateBrainPill(last) {
  ui.brain.className = `pill ${state.claude ? "claude" : "offline"}`;
  const base = state.claude ? "Brain: Claude" : "Brain: Offline parser";
  ui.brain.textContent = last && state.claude && last === "Offline" ? `${base} (fell back)` : base;
}

// ---------- Boot ----------
(async () => {
  try {
    const res = await fetch("/api/status");
    const status = res.ok ? await res.json() : {};
    state.claude = status.claude === true;
    setVoiceOSStatus(status.voiceosConnected === true);
  } catch {
    state.claude = false;
  }
  updateBrainPill();
  const params = new URLSearchParams(location.search);
  // Screenshot links (?seek=…) don't join the VoiceOS bridge, so they never steal commands from the real tab.
  if (!params.has("seek")) connectVoiceOS();
  if (params.has("tour")) { state.tour = Math.min(TOUR.length, Math.max(1, Number(params.get("tour")) || 1)) - 1; renderTour(); }
  // Deep links for rehearsals / backup recordings: ?cmd=...&cmd=... runs commands in order.
  for (const c of params.getAll("cmd")) await handleCommand(c, "typed");
  // ?seek=0.6 freezes the run at 60% of its duration (handy for slide screenshots).
  if (params.has("seek")) {
    state.playing = false;
    state.t = state.results.duration * Math.min(1, Math.max(0, Number(params.get("seek")) || 0));
    ui.speedBadge.hidden = true;
  }
})();
renderStats();
resize();
requestAnimationFrame(frame);
