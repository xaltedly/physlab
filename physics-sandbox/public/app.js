// PhysLab app: one command pipeline for every input (VoiceOS, typing, chips, tabs, guided demo,
// pasted/dropped/snapped textbook problems). Claude interprets when the server has a key; the offline brain
// takes over on any failure. All numbers come from physics.js.
import { DEFAULT_SCENE, TOPIC_NAMES, cloneScene, sanitizeScene, solve, baseRate, sig } from "./physics.js";
import { parseOffline, parseProblem, explainOffline, describeScene, looksLikeProblem } from "./parser.js";
import { answerFor, workingFor, summarize, validAsked } from "./answers.js";
import { SAMPLE_PROBLEMS } from "./problems.js";
import { interpretSketch, parseSketchDetails, missingDetails, sketchToScene } from "./sketchrec.js";
import { createSketch, COLORS, refreshColors } from "./sketch.js";
import { drawProjectile } from "./scenes/projectile.js";
import { drawIncline } from "./scenes/incline.js";
import { drawCollision } from "./scenes/collision.js";
import { drawPendulum } from "./scenes/pendulum.js";

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const canvas = $("canvas");
const ui = {
  stage: $("stage"), voiceosPill: $("voiceosPill"), tourBtn: $("tourBtn"),
  replayBtn: $("replayBtn"), slowBtn: $("slowBtn"), muteBtn: $("muteBtn"), muteIcon: $("muteIcon"),
  speedBadge: $("speedBadge"), caption: $("caption"), dropHint: $("dropHint"),
  tour: $("tour"), tourStep: $("tourStep"), tourSay: $("tourSay"), tourHint: $("tourHint"),
  tourRun: $("tourRun"), tourBack: $("tourBack"), tourNext: $("tourNext"), tourClose: $("tourClose"),
  problemClear: $("problemClear"), problemEmpty: $("problemEmpty"), problemBody: $("problemBody"),
  problemText: $("problemText"), problemAsked: $("problemAsked"), problemAnswer: $("problemAnswer"),
  problemNote: $("problemNote"), workingBtn: $("workingBtn"), working: $("working"),
  problemPasteBtn: $("problemPasteBtn"), problemSnapBtn: $("problemSnapBtn"),
  problemDialog: $("problemDialog"), problemInput: $("problemInput"),
  experimentSection: $("experimentSection"), experimentCard: $("experimentCard"), experimentClear: $("experimentClear"),
  reply: $("reply"), replyLabel: $("replyLabel"), panelTitle: $("panelTitle"), statsBody: $("statsBody"),
  prevHead: $("prevHead"), history: $("history"),
  hotkey: $("hotkey"), capCtrl: $("capCtrl"), capAlt: $("capAlt"), voiceosStatus: $("voiceosStatus"),
  transcript: $("transcript"), textForm: $("textForm"), textInput: $("textInput"), chips: $("chips"),
};
const tabs = [...document.querySelectorAll(".tab")];

// ---------- State ----------
/** Same id across reloads of this tab, so the server keeps routing VoiceOS to it after a refresh. */
function stableTabId() {
  const fresh = () => crypto.randomUUID?.() ?? String(Math.random()).slice(2);
  try {
    let id = sessionStorage.getItem("physicsvoice-tab");
    if (!id) { id = fresh(); sessionStorage.setItem("physicsvoice-tab", id); }
    return id;
  } catch {
    return fresh();
  }
}

const state = {
  scene: sanitizeScene(DEFAULT_SCENE),
  results: null,
  prev: null, // previous run of the same lab (for the "Before" column and ghosts)
  byType: {}, // type -> { scene, results, prev } so switching labs keeps each lab's history
  runId: 0,
  t: 0,
  playing: false,
  rate: 1,
  slow: false,
  muted: false,
  claude: false,
  usedFallback: false,
  history: [],
  problem: null, // { text, asked, type, scene, runId, revealed, answer }
  tour: -1,
  voiceosConnected: false,
  tabId: stableTabId(),
  pendingSpeech: null,
  dirty: true,
};
state.results = solve(state.scene);
state.byType[state.scene.type] = { scene: cloneScene(state.scene), results: state.results, prev: null };

const S = createSketch(canvas);

// ---------- theme ----------
// The animated Vanta waves only run in the Waves theme (and stop when another theme is picked).
let waves = null, wavesStarting = false;
function syncWaves(theme) {
  if (theme === "waves") {
    if (waves || wavesStarting) return;
    wavesStarting = true;
    import("./backdrop.js").then((m) => m.startWaves(document.getElementById("backdrop")))
      .then((effect) => { waves = effect; wavesStarting = false; if (document.documentElement.dataset.theme !== "waves") syncWaves("off"); })
      .catch(() => { wavesStarting = false; });
  } else if (waves) {
    try { waves.destroy(); } catch {}
    waves = null;
    document.getElementById("backdrop")?.classList.remove("vanta-live");
  }
}
const THEMES = ["waves", "chalkboard", "blueprint", "projector", "graph", "notebook"];
const themeSelect = document.getElementById("themeSelect");
function setTheme(name, save = true) {
  const theme = THEMES.includes(name) ? name : "waves";
  document.documentElement.dataset.theme = theme;
  if (themeSelect) themeSelect.value = theme;
  if (save) { try { localStorage.setItem("physlab-theme", theme); } catch {} }
  refreshColors();
  state.dirty = true;
  syncWaves(theme);
}
setTheme(document.documentElement.dataset.theme, false);
themeSelect?.addEventListener("change", () => setTheme(themeSelect.value));
let sandbox = null;
import("./sandbox.js")
  .then((m) => {
    sandbox = m.createSandbox(S, canvas);
    if (S.W) sandbox.resize();
    if (state.scene.type === "sandbox") { sandbox.setActive(true); sandbox.apply(state.scene.sandbox); }
  })
  .catch((err) => console.warn("Sandbox unavailable:", err.message));

// ---------- Brain: Claude first, offline fallback ----------
async function postJson(url, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

const ACTIONS = new Set(["run", "replay", "slowmo", "explain", "solve_problem", "test_claim", "reverse_goal", "unsupported"]);

// PhysLab engines (Counterexample Engine, Reverse Physics, side-by-side comparisons). Loaded lazily so the core
// lab keeps working even if one of them fails to load.
const lab = { experiments: null, reverse: null, compare: null };
const labReady = Promise.allSettled(
  [["experiments", "./experiments.js"], ["reverse", "./reverse.js"], ["compare", "./compare.js"]].map(([key, file]) =>
    import(file).then((m) => { lab[key] = m; }).catch((err) => console.warn(`${file} unavailable:`, err.message))),
);
let commandSeq = 0; // bumps on every command, so a late Claude correction never overrides something newer

// Circuit breaker: after Claude times out or the network fails, skip it for a minute so a flaky venue Wi-Fi
// doesn't make every command wait for the full timeout before the offline brain answers.
let claudePausedUntil = 0;
let claudeTimeouts = 0;
const claudeReady = () => state.claude && Date.now() >= claudePausedUntil;
function claudeFailed(err) {
  console.warn("Claude unavailable, using the offline brain:", err.message);
  state.usedFallback = true;
  // One slow call is normal; a dead network (fetch TypeError) or two timeouts in a row is not.
  if (err.name === "TypeError") claudePausedUntil = Date.now() + 30_000;
  else if (err.name === "AbortError" && ++claudeTimeouts >= 2) { claudePausedUntil = Date.now() + 30_000; claudeTimeouts = 0; }
  updateBrainPill();
}
function claudeOk() { claudePausedUntil = 0; claudeTimeouts = 0; }

// VoiceOS waits for the tab, so its jobs get shorter Claude timeouts than the relay's limit.
const TIMEOUTS = {
  command: { voiceos: 8000, other: 9000 },
  problemText: { voiceos: 14000, other: 20000 },
  problemImage: { voiceos: 20000, other: 40000 },
};
const timeoutFor = (kind, source) => TIMEOUTS[kind][source === "voiceos" ? "voiceos" : "other"];

/** Ask Claude about an utterance relative to `base` (the state before any instant local action). */
async function askClaude(utterance, source, base) {
  if (!claudeReady()) return null;
  try {
    const out = await postJson("/api/command", {
      utterance,
      currentScene: base.scene,
      lastResults: summarize(base.results),
      previousResults: summarize(base.prev),
      problem: state.problem?.text ?? null,
    }, timeoutFor("command", source));
    if (!out || !ACTIONS.has(out.action) || !out.scene) throw new Error("bad shape");
    claudeOk();
    return { ...out, brain: "Claude" };
  } catch (err) {
    claudeFailed(err);
    return null;
  }
}

function snapshotBase() {
  return { scene: cloneScene(state.scene), results: state.results, prev: state.prev, byType: { ...state.byType } };
}

/** Undo an instant local run so a corrected scene gets the right "Before" column and ghost. */
function restoreBase(base) {
  state.scene = cloneScene(base.scene);
  state.results = base.results;
  state.prev = base.prev;
  state.byType = { ...base.byType };
}

// ---------- Command queue: one command at a time, nothing dropped ----------
let queue = Promise.resolve();
function enqueue(job) {
  const run = queue.then(job, job);
  queue = run.catch(() => {});
  return run;
}

// VoiceOS jobs the server gave up on (relay timeout) are skipped if they haven't started yet.
const cancelledJobs = new Set();
const SKIPPED = { error: "skipped: VoiceOS stopped waiting for this command" };

/** Run a spoken/typed command. Resolves with the outcome (also sent back to VoiceOS). */
function handleCommand(text, source = "typed", jobId = null) {
  text = String(text ?? "").trim();
  if (!text) return Promise.resolve({ error: "Say or type a command." });
  return enqueue(() => (jobId && cancelledJobs.has(jobId) ? SKIPPED : runCommand(text, source).catch((err) => failed(err))));
}

function failed(err) {
  console.warn(err);
  setReply("Something went wrong with that one. Try saying it another way.", "PhysLab says");
  // Spoken by VoiceOS, so a plain sentence; the details stay in the console.
  return { error: "PhysLab couldn't do that one. Try saying it another way." };
}

async function runCommand(text, source) {
  showCaption(text, source);
  ui.transcript.textContent = `“${text}”`;
  ui.transcript.classList.add("live");
  if (source === "voiceos") { clearTimeout(thinkingTimer); flashVoiceOS(); }

  // Sketch to Reality: while the whiteboard is open, everything said is about the sketch.
  if (pad?.isOpen) return handleSketch(text, source);
  if (SKETCH_OPEN.test(text.toLowerCase())) return openSketchCommand(text, source);

  // A whole word problem said or pasted as a command goes straight to the problem reader, and
  // "simulate the problem on my screen" is recognized locally so it never depends on the network.
  if (asksForHelp(text)) return helpWithProblem(source, text);
  if (looksLikeProblem(text)) return loadProblemNow({ text, source });
  await labReady; // the engines load in a few ms; never skip them because a command arrived first
  const seq = ++commandSeq;

  // Counterexample Engine and Reverse Physics: deterministic, local, instant.
  const claim = safely(() => lab.experiments?.testClaim(text, state.scene));
  if (claim) return showExperiment(claim, text, source, "Offline");
  const goal = safely(() => lab.reverse?.reverseSolve(text, state.scene));
  if (goal) return showGoal(goal, text, source, "Offline");

  const local = parseOffline(text, state.scene);
  const base = snapshotBase();
  let out;
  if (local.action === "solve_problem") {
    out = { ...local, brain: "Offline" };
  } else if (local.action !== "unsupported") {
    // Real time: act on the local understanding immediately; Claude double-checks run commands in the background.
    out = { ...local, brain: "Offline" };
    if (local.action === "run" && claudeReady()) verifyInBackground(text, source, base, local, seq);
  } else {
    // The local parser didn't understand: Claude decides (offline fallback if it's unreachable).
    setThinking(true);
    try { out = (await askClaude(text, source, base)) ?? { ...local, brain: "Offline" }; } finally { setThinking(false); }
    if (out.action === "test_claim") {
      const report = safely(() => claimFromClaude(out.claim, text, base.scene));
      if (report) return showExperiment(report, text, source, "Claude");
      out = { ...out, action: "unsupported", say: "I can't test that combination in this lab yet. Try: I think a heavier ball goes farther." };
    } else if (out.action === "reverse_goal") {
      const sol = safely(() => goalFromClaude(out.goal, text, base.scene));
      if (sol) return showGoal(sol, text, source, "Claude");
      out = { ...out, action: "unsupported", say: "I can't work backwards to that goal in this lab yet. Try: make it land 50 meters away." };
    }
  }

  let say = out.say || "";
  let action = out.action;
  if (action === "solve_problem") {
    if (out.problemText) return loadProblemNow({ text: out.problemText, source });
    if (state.problem?.scene) return runPinnedProblem(source, text);
    if (state.problem?.text) return loadProblemNow({ text: state.problem.text, source });
    say = "There's no problem loaded yet. Paste one with Ctrl+V, drop a screenshot on the lab, or press Snap from screen.";
    action = "unsupported";
  }

  // While a comparison is on screen, replay / slow motion / "why?" are about the experiment.
  const ex = state.experiment;
  if (ex && (action === "replay" || action === "slowmo" || action === "explain")) {
    replay();
    if (action !== "replay") ex.rate = (lab.compare?.comparisonRate(ex.report) ?? 1) * 0.25;
    if (action === "explain") say = `${ex.report.headline}. ${ex.report.why}`;
    else if (!say) say = action === "slowmo" ? "Here's the experiment in slow motion." : "Running the experiment again.";
    finish({ text, source, say, brain: out.brain, action });
    return outcome(action, say, out.brain);
  }

  switch (action) {
    case "run": {
      const clean = keepOtherLabs(sanitizeScene(out.scene, state.scene));
      if (clamped(out.scene, clean)) say += " Some values were outside the lab's range, so I used the closest allowed ones.";
      applyScene(clean);
      // The offline description is rebuilt from the clamped scene so labels (planet, limits) are accurate.
      if (!say || out.brain === "Offline") say = describeScene(clean) + (say.includes("closest allowed") ? " Some values were outside the lab's range, so I used the closest allowed ones." : "");
      // Then the headline result, from the exact solver (so VoiceOS and the browser voice can say it).
      const result = resultLine(state.results);
      if (result) say = `${say} ${result}`;
      break;
    }
    case "replay": replay(); if (!say) say = "Replaying."; break;
    case "slowmo": play(true); if (!say) say = "Here it is in slow motion."; break;
    case "explain":
      if (!say || out.brain === "Offline") say = explainOffline(state.results, state.prev, text);
      if (state.scene.type !== "sandbox") play(true);
      break;
    default:
      if (!say) say = "I can run projectiles, ramps, cart collisions, pendulums and the sandbox.";
  }
  finish({ text, source, say, brain: out.brain, action });
  if (state.tour >= 0 && action !== "unsupported") advanceTour();
  return outcome(action, say, out.brain);
}

// ---------- Sketch to Reality ----------
const SKETCH_OPEN = /\b(sketch to reality|whiteboard|sketch (?:it|this|a|my|the)|let me (?:draw|sketch)|open the (?:board|sketch\w*|drawing\w*)|i want to draw)\b/;
let pad = null;

function openSketch() {
  if (!pad) return false;
  state.experiment = null;
  ui.stage.classList.remove("comparing");
  state.sketchPending = null;
  pad.open();
  return true;
}

function closeSketchIfOpen() {
  if (pad?.isOpen) { pad.close(); state.sketchPending = null; }
}

function openSketchCommand(text, source) {
  const say = openSketch()
    ? "Sketch your setup: a slanted line for the ramp and a square for the block. Press Done, or tell me the details when you're ready."
    : "The whiteboard is still loading. Try again in a second.";
  finish({ text, source, say, brain: "Offline", action: "sketch" });
  return outcome("sketch", say, "Offline");
}

/** Done pressed (or details spoken while drawing): read the sketch and start listening for the details. */
function submitSketch(strokes, source = "typed") {
  const geom = interpretSketch(strokes);
  if (!geom.ok) {
    pad.error(geom.message);
    return { ok: false, say: geom.message };
  }
  state.sketchPending = { geom, values: {} };
  const miss = missingDetails(geom, {});
  pad.listen(geom, {}, miss.words);
  return { ok: true, say: `I see ${geom.summary}. Tell me ${miss.words}, then say bring it to life.` };
}

function onSketchDone(strokes) {
  return enqueue(async () => {
    const r = submitSketch(strokes);
    setReply(r.say);
    speak(r.say);
    pushHistory("Sketch submitted", "Offline", "typed", r.ok ? "sketch" : "unsupported");
    reportState();
  }).catch((err) => failed(err));
}

function onSketchClose() {
  pad.close();
  state.sketchPending = null;
  setReply("Closed the whiteboard.");
}

async function handleSketch(text, source) {
  const v = parseSketchDetails(text);
  const reply = (say, action = "sketch") => {
    finish({ text, source, say, brain: "Offline", action });
    return outcome(action, say, "Offline");
  };
  if (v.cancel) { onSketchClose(); return reply("Closed the whiteboard."); }
  if (!state.sketchPending && /\bexample\b/.test(text.toLowerCase())) {
    pad.loadExample();
    return reply("Loaded the example sketch: a ramp with a block near the top. Press Done or tell me the block's mass and the friction.");
  }
  if (!state.sketchPending) {
    // details spoken while still drawing: treat it as Done
    const r = submitSketch(pad.strokes, source);
    if (!r.ok) return reply(r.say, "unsupported");
  }
  const p = state.sketchPending;
  for (const k of ["mass", "friction", "speed", "length", "gravity"]) if (v[k] !== undefined) p.values[k] = v[k];
  const miss = missingDetails(p.geom, p.values);
  if (miss.keys.length) {
    pad.listen(p.geom, p.values, miss.words);
    const got = Object.keys(v).filter((k) => !["go", "cancel"].includes(k)).length;
    return reply(`${got ? "Got it. " : ""}I still need ${miss.words}.`);
  }
  // Everything is known: the sketch becomes the real simulation.
  state.sketchPending = null;
  const scene = keepOtherLabs(sketchToScene(p.geom, p.values, state.scene));
  await pad.morph(p.geom, { ...p.values, friction: p.values.friction ?? 0 });
  applyScene(scene);
  renderTabs();
  renderChips();
  await pad.fadeOut();
  const say = `Your sketch is now a simulation. ${describeScene(scene)} ${resultLine(state.results)}`.trim();
  finish({ text, source, say, brain: "Offline", action: "run" });
  return outcome("run", say, "Offline");
}

function safely(fn) {
  try { return fn() ?? null; } catch (err) { console.warn("PhysLab engine error:", err); return null; }
}

function keepOtherLabsFrom(baseScene, scene) {
  const next = cloneScene(baseScene);
  next.type = scene.type;
  next[scene.type] = { ...scene[scene.type] };
  return next;
}

/** True if two scenes differ enough that the local understanding was really wrong (not just ×4 vs ×5). */
function materiallyDifferent(a, b) {
  if (a.type !== b.type) return true;
  const pa = a[a.type], pb = b[b.type];
  return Object.keys(pa).some((k) => {
    if (typeof pa[k] !== "number") return pa[k] !== pb[k] && k !== "planet";
    const d = Math.abs(pa[k] - pb[k]);
    return d > 1e-6 && d / Math.max(Math.abs(pa[k]), Math.abs(pb[k]), 1e-9) > 0.2;
  });
}

/** Claude double-checks an instant local run; if it clearly disagrees (and nothing newer happened), correct it. */
function verifyInBackground(text, source, base, local, seq) {
  const localScene = keepOtherLabsFrom(base.scene, sanitizeScene(local.scene, base.scene));
  askClaude(text, source, base).then((out) => {
    if (!out) return;
    if (out.action === "test_claim" || out.action === "reverse_goal") {
      const result = safely(() => (out.action === "test_claim" ? claimFromClaude(out.claim, text, base.scene) : goalFromClaude(out.goal, text, base.scene)));
      if (!result) return;
      enqueue(async () => {
        if (seq !== commandSeq || state.experiment || !sameParams(state.scene, localScene)) return;
        restoreBase(base);
        if (out.action === "test_claim") showExperiment(result, text, source, "Claude");
        else showGoal(result, text, source, "Claude");
      }).catch((err) => failed(err));
      return;
    }
    if (out.action !== "run") return;
    const claudeScene = keepOtherLabsFrom(base.scene, sanitizeScene(out.scene, base.scene));
    if (!materiallyDifferent(localScene, claudeScene)) return;
    enqueue(async () => {
      // Only if nothing newer happened: no later command, no experiment on screen, same scene.
      if (seq !== commandSeq || state.experiment || !sameParams(state.scene, localScene)) return;
      restoreBase(base);
      applyScene(claudeScene);
      renderTabs();
      renderChips();
      const say = `Let me fix that: ${describeScene(claudeScene)} ${resultLine(state.results)}`.trim();
      setReply(say, source === "voiceos" ? "VoiceOS says" : "PhysLab says");
      if (source !== "voiceos") speak(say);
      pushHistory(`${text} (corrected)`, "Claude", source, "run");
      renderStats();
      reportState();
    });
  });
}

// ---------- Counterexample Engine + Reverse Physics ----------
function claimFromClaude(claim, text, scene) {
  const E = lab.experiments;
  if (!E || !claim || claim.topic === "none") return null;
  if (!E.CLAIM_VARIABLES[claim.topic]?.includes(claim.variable)) return null;
  if (!E.CLAIM_OUTCOMES[claim.topic]?.includes(claim.outcome)) return null;
  const belief = E.BELIEFS.includes(claim.belief) ? claim.belief : "increase";
  const change = claim.change === "decrease" ? "decrease" : "increase";
  return E.runExperiment(E.designExperiment({ topic: claim.topic, variable: claim.variable, outcome: claim.outcome, belief, change, text }, scene));
}

function goalFromClaude(goal, text, scene) {
  const R = lab.reverse;
  if (!R || !goal || goal.topic === "none" || !R.GOAL_OUTCOMES[goal.topic]?.includes(goal.outcome)) return null;
  if (!R.COMPARATORS.includes(goal.comparator)) return null;
  const target = goal.comparator === "max" || goal.comparator === "min" ? null : Number(goal.target);
  if (target !== null && !Number.isFinite(target)) return null;
  const adjust = (Array.isArray(goal.adjust) ? goal.adjust : []).filter((p) => R.ADJUSTABLE[goal.topic]?.includes(p));
  return R.solveGoal({ topic: goal.topic, outcome: goal.outcome, comparator: goal.comparator, target, adjust, text }, scene);
}

/** Run a Counterexample Engine report: side-by-side trials on the stage + the experiment card. */
function showExperiment(report, text, source, brain) {
  const C = lab.compare;
  state.experiment = C
    ? { report, t: 0, playing: true, duration: C.comparisonDuration(report), rate: C.comparisonRate(report) * (state.slow ? 0.25 : 1) }
    : null;
  // A problem still in flight gets its answer now (the comparison takes over the stage).
  revealPendingProblem();
  // The single-run clock stops; the comparison has its own.
  state.playing = false;
  renderSpeedBadge();
  if (!C) { applyScene(keepOtherLabs(sanitizeScene(report.trials[report.trials.length - 1].scene, state.scene))); renderStats(); }
  else if (state.scene.type !== report.topic) {
    // Show the experiment's lab as the current tab without starting a separate run.
    const s = cloneScene(state.scene);
    s.type = report.topic;
    state.scene = s;
    state.results = state.byType[report.topic]?.results ?? solve(s);
    state.prev = state.byType[report.topic]?.prev ?? null;
    state.byType[report.topic] ??= { scene: cloneScene(s), results: state.results, prev: null };
    sandbox?.setActive(false);
    renderTabs();
    renderChips();
    renderStats();
  }
  renderExperimentCard(report);
  ui.stage.classList.add("comparing"); // the caption moves out of the verdict's way
  state.dirty = true;
  const say = report.say || report.headline;
  setReply(say, source === "voiceos" ? "VoiceOS says" : "PhysLab says");
  if (source !== "voiceos") speak(say);
  pushHistory(text, brain, source, "test_claim");
  updateBrainPill();
  reportState();
  if (state.tour >= 0) advanceTour();
  return {
    ...outcome("test_claim", say, brain),
    results: null, // the single-run numbers would be misleading here
    experiment: { headline: report.headline, verdict: report.verdict, say },
    experimentDetail: {
      topic: report.topic, variableLabel: report.variableLabel, variableUnit: report.variableUnit,
      outcomeLabel: report.outcomeLabel, outcomeUnit: report.outcomeUnit,
      trials: (report.results ?? []).map((r) => ({ id: r.id, label: r.label, outcomeText: r.outcomeText })),
      sensitivity: report.sensitivity?.text ?? "",
    },
  };
}

/** Apply a Reverse Physics solution: new parameters, ghost of the old run, goal card. */
function showGoal(sol, text, source, brain) {
  if (!sol?.scene) return failed(new Error("goal solution without a scene"));
  applyScene(keepOtherLabs(sanitizeScene(sol.scene, state.scene)));
  sol = { changed: [], sensitivity: [], ...sol };
  ui.stage.classList.add("comparing");
  renderGoalCard(sol);
  const say = sol.say || (sol.ok ? `Done: ${sol.achievedText}.` : sol.reason || "That's the closest I can get.");
  setReply(say, source === "voiceos" ? "VoiceOS says" : "PhysLab says");
  if (source !== "voiceos") speak(say);
  pushHistory(text, brain, source, "reverse_goal");
  updateBrainPill();
  renderStats();
  reportState();
  if (state.tour >= 0) advanceTour();
  return {
    ...outcome("reverse_goal", say, brain),
    goal: { ok: sol.ok, achieved: sol.achievedText },
    goalDetail: {
      changed: sol.changed.map((c) => ({ label: c.label, unit: c.unit, from: sig(c.from), to: sig(c.to) })),
      achievedText: sol.achievedText,
      sensitivity: sol.sensitivity.slice(0, 2).map((s) => s.text),
    },
  };
}

function renderExperimentCard(report) {
  ui.experimentSection.hidden = false;
  $("experimentHead").textContent = "Experiment";
  if (lab.compare?.renderExperimentCard) { lab.compare.renderExperimentCard(ui.experimentCard, report); return; }
  ui.experimentCard.replaceChildren(
    Object.assign(document.createElement("p"), { className: "exp-headline", textContent: report.headline }),
    ...report.results.map((r) => Object.assign(document.createElement("p"), { textContent: `${r.label}: ${r.outcomeText}` })),
    Object.assign(document.createElement("p"), { textContent: report.why }),
  );
}

function renderGoalCard(sol) {
  ui.experimentSection.hidden = false;
  $("experimentHead").textContent = "Working backwards";
  if (lab.compare?.renderGoalCard) { lab.compare.renderGoalCard(ui.experimentCard, sol); return; }
  const line = (t, cls = "") => Object.assign(document.createElement("p"), { className: cls, textContent: t });
  ui.experimentCard.replaceChildren(
    line(sol.ok ? `Goal reached: ${sol.achievedText}` : "Closest possible", "exp-headline"),
    ...sol.changed.map((c) => line(`${c.label}: ${sig(c.from)} → ${sig(c.to)} ${c.unit}`)),
    ...(sol.reason ? [line(sol.reason)] : []),
    ...sol.sensitivity.slice(0, 2).map((s) => line(s.text)),
  );
}

function finish({ text, source, say, brain, action }) {
  setReply(say, source === "voiceos" ? "VoiceOS says" : "PhysLab says");
  if (source !== "voiceos" && source !== "tab") speak(say);
  if (source !== "tab") pushHistory(text, brain, source, action);
  updateBrainPill();
  renderStats();
  reportState();
}

/** "moves forward at 4 meters per second" / "bounces back at 1.29 meters per second" / "stops". */
function motion(v) {
  if (Math.abs(v) < 1e-6) return "stops";
  const speed = `${sig(Math.abs(v))} ${sig(Math.abs(v)) === "1" ? "meter" : "meters"} per second`;
  return v > 0 ? `moves forward at ${speed}` : `bounces back at ${speed}`;
}

/** One short spoken sentence with the run's key result. */
function resultLine(r) {
  const m = (v) => `${sig(Math.abs(v))} ${sig(Math.abs(v)) === "1" ? "meter" : "meters"}`;
  switch (r?.type) {
    case "projectile":
      return r.range > 0.05 ? `It lands ${m(r.range)} away after ${sig(r.flightTime)} seconds.` : `It's in the air for ${sig(r.flightTime)} seconds.`;
    case "incline":
      if (r.holds) return "Friction holds it in place.";
      return r.reachesBottom
        ? `It reaches the bottom at ${m(r.finalSpeed)} per second.`
        : `It stops after ${m(r.distance)}.`;
    case "collision":
      if (!r.collides) return "They never meet.";
      if (r.e === 0) return `Afterwards they move together at ${m(r.v1f)} per second.`;
      return `After the hit, red ${motion(r.v1f)} and blue ${motion(r.v2f)}.`;
    case "pendulum":
      return `One full swing takes ${sig(r.period)} seconds.`;
    default:
      return "";
  }
}

function outcome(action, say, brain) {
  return { action, say, brain, ...snapshot() };
}

/** True if sanitizing changed a value the brain asked for (it was out of range). */
function clamped(raw, clean) {
  const t = clean.type;
  const a = raw?.[t];
  if (!a) return false;
  return Object.entries(clean[t]).some(([k, v]) => typeof v === "number" && Number.isFinite(Number(a[k])) && Math.abs(Number(a[k]) - v) > 1e-6);
}

// ---------- Scenes & playback ----------
function sameParams(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

/** Take only the active lab from a new scene; every other lab keeps the values it had. */
function keepOtherLabs(scene) {
  const next = cloneScene(state.scene);
  next.type = scene.type;
  next[scene.type] = { ...scene[scene.type] };
  return next;
}

function applyScene(scene, { replayIfSame = true } = {}) {
  state.experiment = null; // any new run leaves the side-by-side comparison (the card stays in the notebook)
  ui.stage.classList.remove("comparing");
  const type = scene.type;
  const leaving = state.scene.type;
  // Leaving a problem run before it lands: show its answer now instead of never.
  const p = state.problem;
  if (p?.answer && !p.revealed && p.results === state.results && !sameParams(scene[type], state.scene[state.scene.type])) {
    revealPendingProblem();
  }
  const stored = state.byType[type];
  if (stored && sameParams(stored.scene[type], scene[type]) && type !== "sandbox") {
    // Same experiment as last time this lab ran (e.g. switching back): restore its history.
    state.results = stored.results;
    state.prev = stored.prev;
  } else {
    state.prev = stored?.results ?? null;
    state.results = solve(scene);
    state.runId += 1;
  }
  state.scene = cloneScene(scene);
  state.byType[type] = { scene: cloneScene(scene), results: state.results, prev: state.prev };
  if (sandbox) {
    sandbox.setActive(type === "sandbox");
    if (type === "sandbox") sandbox.apply(scene.sandbox);
  }
  if (leaving !== type) renderChips();
  renderTabs();
  if (replayIfSame || state.results !== stored?.results) play(state.slow);
}

function play(slow = state.slow) {
  state.t = 0;
  state.playing = state.scene.type !== "sandbox";
  state.rate = baseRate(state.results) * (slow ? 0.25 : 1);
  state.dirty = true;
  renderSpeedBadge();
}

function replay() {
  const ex = state.experiment;
  if (ex && lab.compare) {
    ex.t = 0;
    ex.playing = true;
    ex.rate = lab.compare.comparisonRate(ex.report) * (state.slow ? 0.25 : 1);
    return;
  }
  if (state.scene.type === "sandbox") { sandbox?.rebuild(state.scene.sandbox); return; }
  play(state.slow);
}

function renderSpeedBadge() {
  const r = state.rate;
  const slow = r < baseRate(state.results) - 1e-9;
  const show = state.playing && (slow || r > 1 + 1e-6);
  ui.speedBadge.hidden = !show;
  if (show) ui.speedBadge.textContent = slow ? "slow motion" : `sped up ${sig(r, 2)}×`;
}

let lastTs = performance.now();
const drawErrors = new Set();
function frame(ts) {
  const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
  lastTs = ts;
  try {
    const ex = state.experiment;
    if (ex && lab.compare && S.W > 0 && S.H > 0) {
      // Counterexample Engine: all trials side by side on one shared clock.
      if (ex.playing) {
        ex.t = Math.min(ex.duration, ex.t + dt * ex.rate);
        if (ex.t >= ex.duration) { ex.playing = false; ex.finishedAt = ts; }
      }
      // Redraw while playing, then ~1 s more for the verdict stamp to settle, or when something changed.
      if (ex.playing || ts - (ex.finishedAt ?? ts) < 1200 || state.dirty) {
        S.clear();
        lab.compare.drawComparison(S, ex.report, ex.t);
        state.dirty = false;
      }
    } else if (state.scene.type === "sandbox") {
      S.clear();
      if (sandbox) sandbox.frame(dt);
      else S.hand("Loading the sandbox…", S.W / 2, S.H / 2, { size: 28, align: "center", color: COLORS.pencil });
    } else {
      const r = state.results;
      if (state.playing) {
        const before = state.t;
        state.t += dt * state.rate;
        if (before < r.eventTime && state.t >= r.eventTime) thump(r.type === "collision" ? Math.abs(r.v1 - r.v2) / 3 : 1);
        if (state.t >= r.duration) {
          state.t = r.duration;
          state.playing = false;
          renderSpeedBadge();
        }
        state.dirty = true;
      }
      maybeReveal();
      if (state.dirty && S.W > 0 && S.H > 0) {
        S.clear();
        const extra = { prev: state.prev };
        if (r.type === "projectile") drawProjectile(S, r, state.t, extra);
        else if (r.type === "incline") drawIncline(S, r, state.t, extra);
        else if (r.type === "collision") drawCollision(S, r, state.t, extra);
        else if (r.type === "pendulum") drawPendulum(S, r, state.t, extra);
        state.dirty = state.playing;
      }
    }
  } catch (err) {
    // Log each distinct drawing error once instead of 60 times a second.
    if (!drawErrors.has(err?.message)) { drawErrors.add(err?.message); console.warn("draw failed:", err); }
  }
  requestAnimationFrame(frame);
}

new ResizeObserver(() => {
  S.resize();
  sandbox?.resize();
  state.dirty = true;
}).observe(canvas);
document.fonts?.ready.then(() => { state.dirty = true; });
document.fonts?.addEventListener?.("loadingdone", () => { state.dirty = true; });

// ---------- Textbook problems ----------
/** Read a problem (text and/or image) and run it. Always queued like a command. */
function loadProblem(args, jobId = null) {
  return enqueue(() => (jobId && cancelledJobs.has(jobId) ? SKIPPED : loadProblemNow(args).catch((err) => failed(err))));
}

async function loadProblemNow({ text = "", image = null, mediaType = "image/jpeg", source = "typed" }) {
  if (source === "voiceos") { clearTimeout(thinkingTimer); flashVoiceOS(); if (text) showCaption(text.length > 90 ? `${text.slice(0, 88)}…` : text, "voiceos"); }
  text = String(text).replace(/\s+/g, " ").trim();
  ui.transcript.textContent = text ? `Problem: “${text.length > 80 ? `${text.slice(0, 78)}…` : text}”` : "Reading a screenshot of the problem…";
  ui.transcript.classList.add("live");
  showProblemPending(text || "Reading the screenshot…");
  setThinking(true, image ? "Reading the screenshot…" : "Setting up the problem…");
  let out = null, brain = "Offline";
  try {
    if (image && !state.claude) {
      return problemError("Reading screenshots needs the Claude brain (an API key on the server). Paste the problem text instead with Ctrl+V.", source);
    }
    // Real time: typed or spoken problem text is read locally first (instant); Claude handles what it can't.
    if (!image) {
      const local = parseProblem(text);
      if (!local.error) out = local;
    }
    if (!out && (image ? state.claude : claudeReady())) {
      try {
        out = await postJson("/api/problem", image ? { image, mediaType } : { text }, timeoutFor(image ? "problemImage" : "problemText", source));
        if (!out?.scene || typeof out.problemText !== "string") throw new Error("bad shape");
        brain = "Claude";
        claudeOk();
        if (out.supported === false) {
          return problemError(out.say || "That doesn't look like a projectile, ramp, collision or pendulum problem.", source, out.problemText);
        }
      } catch (err) {
        claudeFailed(err);
        out = null;
        if (image) return problemError("I couldn't read that screenshot. Try a tighter crop, or paste the problem text with Ctrl+V.", source);
      }
    }
    if (!out) {
      out = parseProblem(text);
      if (out.error) return problemError(out.error, source, text);
    }
  } finally {
    setThinking(false);
  }

  const scene = keepOtherLabs(sanitizeScene(out.scene, state.scene));
  const asked = validAsked(scene.type, out.asked);
  state.problem = { text: (out.problemText || text).trim(), asked, type: scene.type, scene: cloneScene(scene), brain, fresh: true };
  // A screenshot is only read and pinned: nothing runs until the student asks VoiceOS for help with it.
  if (image) return pinForHelp(source);
  return runPinnedProblem(source, null, brain);
}

const HELP_PHRASE = "Can you help me with this question?";

/** Show the pinned problem without simulating it; the student asks VoiceOS for help when ready. */
function pinForHelp(source) {
  const p = state.problem;
  p.awaitingHelp = true;
  renderProblem();
  const say = `I've read the question. When you're ready, ask VoiceOS: “${HELP_PHRASE}”`;
  setReply(say, "PhysLab says");
  ui.transcript.textContent = "Question read and pinned. Hold Ctrl + Alt and ask VoiceOS for help.";
  ui.transcript.classList.remove("live");
  pushHistory(`Problem: ${p.text.slice(0, 60)}${p.text.length > 60 ? "…" : ""}`, p.brain, source, "solve_problem");
  reportState();
  return { action: "solve_problem", say, brain: p.brain, ...snapshot() };
}

/** "Can you help me with this question?" / "walk me through the problem" (about the pinned problem). */
function asksForHelp(text) {
  const t = text.toLowerCase();
  const help = /\b(help|walk me through|teach me|stuck|how do (?:i|you|we) (?:solve|do|work|answer))\b|\bexplain (?:this|the) (?:problem|question)\b/.test(t);
  const about = /\b(problem|question|exercise|homework|worksheet)\b/.test(t) || (state.problem?.awaitingHelp && /\b(this|it|that)\b/.test(t));
  return Boolean(state.problem?.scene) && help && about;
}

/**
 * Help with the pinned problem: run its simulation, and have Claude (server) write a short spoken walkthrough
 * from the exact numbers. VoiceOS speaks it; the browser stays silent. Falls back to the answer if Claude fails.
 */
async function helpWithProblem(source, text) {
  await labReady;
  const p = state.problem;
  p.awaitingHelp = false;
  setThinking(true, "Working through the question…");
  const running = runPinnedProblem(source, text, p.brain ?? "Offline"); // computes the answer now, animates
  const working = workingFor(state.results).map((l) => l.text);
  let help = null;
  if (claudeReady() && p.answer) {
    try {
      const out = await postJson("/api/help", {
        problem: p.text, asked: p.answer.label, answer: p.answer.text, working, results: summarize(state.results),
      }, 12_000);
      if (typeof out?.say === "string" && out.say.trim()) { help = out.say.trim(); claudeOk(); }
    } catch (err) {
      claudeFailed(err);
    }
  }
  setThinking(false);
  const result = await running;
  const say = help ?? (p.answer ? `${p.answer.spoken} Press Show working to see every step.` : describeScene(p.scene));
  setReply(say, source === "voiceos" ? "VoiceOS says" : "PhysLab says");
  state.pendingSpeech = null;
  return { ...result, say, brain: help ? "Claude" : result.brain };
}

// ---------- Structured scenarios (VoiceOS build_scenario) ----------
// VoiceOS's agent already extracted the values and the server validated them: no Claude, no parser, just physics.
function loadStructured(args, jobId = null) {
  return enqueue(() => (jobId && cancelledJobs.has(jobId) ? SKIPPED : runStructured(args).catch((err) => failed(err))));
}

async function runStructured({ scene: raw, asked = null, problemText = "" }) {
  const source = "voiceos";
  clearTimeout(thinkingTimer);
  flashVoiceOS();
  await labReady;
  const scene = keepOtherLabs(sanitizeScene(raw, state.scene));
  const text = problemText ? `Problem: ${problemText.slice(0, 60)}${problemText.length > 60 ? "…" : ""}` : describeScene(scene);
  showCaption(text.length > 90 ? `${text.slice(0, 88)}…` : text, source);
  ui.transcript.textContent = `“${text}”`;
  ui.transcript.classList.add("live");
  if (problemText) {
    state.problem = { text: problemText, asked: validAsked(scene.type, asked), type: scene.type, scene: cloneScene(scene), brain: "VoiceOS", fresh: true };
    return runPinnedProblem(source, null, "VoiceOS");
  }
  applyScene(scene);
  const result = resultLine(state.results);
  const say = `${describeScene(scene)}${result ? ` ${result}` : ""}`;
  finish({ text, source, say, brain: "VoiceOS", action: "run" });
  return outcome("run", say, "VoiceOS");
}

/** Simulate the pinned problem (again) and answer it. */
function runPinnedProblem(source, spokenText = null, brain = state.problem?.brain ?? "Offline") {
  const p = state.problem;
  applyScene(keepOtherLabs(p.scene)); // only the problem's lab changes; other labs keep their settings
  if (p.fresh) {
    // A newly loaded problem starts clean: no ghost or "Before" column from an unrelated earlier run.
    p.fresh = false;
    state.prev = null;
    state.byType[p.type].prev = null;
  }
  let a = answerFor(state.results, p.asked);
  // Collision problems about cars, trucks or balls shouldn't hear "red cart".
  if (a && p.type === "collision" && !/\bcarts?\b/i.test(p.text)) {
    const neutral = { "Red cart's": "The first object's", "Blue cart's": "The second object's" };
    const fix = (s) => s.replace(/Red cart's|Blue cart's/g, (m) => neutral[m]);
    a = { ...a, label: fix(a.label), spoken: fix(a.spoken) };
  }
  p.answer = a;
  p.results = state.results;
  p.revealed = false;
  renderProblem();
  const say = a ? `${a.spoken}${a.note && !a.spoken.includes(a.note) ? ` ${a.note}` : ""}` : describeScene(p.scene);
  setReply(say, source === "voiceos" ? "VoiceOS says" : "PhysLab says");
  // The browser voice reads the answer when the simulation lands (VoiceOS speaks the reply itself).
  state.pendingSpeech = source !== "voiceos" ? say : null;
  pushHistory(spokenText ?? `Problem: ${p.text.slice(0, 60)}${p.text.length > 60 ? "…" : ""}`, brain, source, "solve_problem");
  updateBrainPill();
  renderStats();
  reportState();
  if (state.tour >= 0) advanceTour();
  const result = outcome("solve_problem", say, brain);
  // VoiceOS speaks as soon as we answer, so hold the answer until the simulation lands (max 8 s).
  return source === "voiceos" ? untilRevealed(p, 8000).then(() => result) : result;
}

/** Resolves when the problem's answer is revealed (or at once if the tab is hidden, or after maxMs). */
function untilRevealed(p, maxMs) {
  if (p.revealed || document.visibilityState !== "visible") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, maxMs);
    (p.onReveal ??= []).push(done);
  });
}

function markRevealed(p) {
  p.revealed = true;
  p.resultsSnapshot = p.results ?? state.results;
  renderProblem();
  for (const fn of p.onReveal ?? []) fn();
  p.onReveal = [];
}

/** Reveal (silently) a problem whose simulation is being replaced before it landed. */
function revealPendingProblem() {
  const p = state.problem;
  if (p?.answer && !p.revealed) {
    state.pendingSpeech = null;
    markRevealed(p);
  }
}

function problemError(message, source, text = "") {
  // Keep a problem that was already solved; only show the failed one if nothing good is pinned.
  if (state.problem?.answer) {
    renderProblem();
  } else {
    state.problem = text ? { text, asked: null, type: null, scene: null, error: message } : null;
    renderProblem(message);
  }
  setReply(message, source === "voiceos" ? "VoiceOS says" : "PhysLab says");
  if (source !== "voiceos") speak(message);
  return { action: "unsupported", say: message, brain: state.claude ? "Claude" : "Offline", ...snapshot() };
}

function showProblemPending(text) {
  ui.problemEmpty.hidden = true;
  ui.problemBody.hidden = false;
  ui.problemClear.hidden = false;
  ui.problemText.textContent = text;
  ui.problemAsked.textContent = "";
  ui.problemAnswer.textContent = "…";
  ui.problemAnswer.className = "problem-answer pending";
  ui.problemNote.textContent = "";
  ui.workingBtn.hidden = true;
  ui.working.hidden = true;
}

function renderProblem(error = null) {
  const p = state.problem;
  const has = Boolean(p);
  ui.problemEmpty.hidden = has;
  ui.problemBody.hidden = !has;
  ui.problemClear.hidden = !has;
  if (!has) {
    ui.problemAnswer.textContent = "";
    ui.problemAnswer.className = "problem-answer pending";
    return;
  }
  ui.problemText.textContent = p.text;
  if (error || !p.answer) {
    ui.problemAsked.textContent = "";
    ui.problemAnswer.textContent = error ? "" : "?";
    ui.problemAnswer.className = "problem-answer pending";
    ui.problemNote.textContent = error ?? (p.awaitingHelp ? `Ask VoiceOS: “${HELP_PHRASE}”` : "Say “simulate the problem on my screen” to run it.");
    ui.workingBtn.hidden = true;
    ui.working.hidden = true;
    return;
  }
  ui.problemAsked.textContent = `${TOPIC_NAMES[p.type]} · asked: ${p.answer.label.toLowerCase()}`;
  ui.problemAnswer.textContent = p.revealed ? p.answer.text : "…";
  ui.problemAnswer.className = `problem-answer ${p.revealed ? "revealed" : "pending"}`;
  ui.problemNote.textContent = p.revealed ? p.answer.note ?? "" : "Watch the simulation…";
  const r = state.byType[p.type]?.results;
  const lines = workingFor(p.resultsSnapshot ?? r);
  ui.working.innerHTML = "";
  for (const l of lines) {
    const li = document.createElement("li");
    li.textContent = l.text;
    if (l.key === p.asked) li.className = "key";
    ui.working.append(li);
  }
  ui.workingBtn.hidden = lines.length === 0 || !p.revealed;
}

/** Highlight the answer when the problem's simulation lands (or finishes). */
function maybeReveal() {
  const p = state.problem;
  if (!p?.answer || p.revealed || p.results !== state.results) return;
  const r = state.results;
  const at = Number.isFinite(r.eventTime) ? Math.min(r.eventTime, r.duration) : r.duration;
  if (state.t + 1e-9 >= at || (!state.playing && state.t > 0)) {
    markRevealed(p);
    if (state.pendingSpeech) { speak(state.pendingSpeech); state.pendingSpeech = null; }
  }
}

function clearProblem() {
  state.problem = null;
  state.pendingSpeech = null;
  renderProblem();
  reportState();
}

ui.problemClear.addEventListener("click", clearProblem);
ui.workingBtn.addEventListener("click", () => {
  const open = ui.working.hidden;
  ui.working.hidden = !open;
  ui.workingBtn.setAttribute("aria-expanded", String(open));
  ui.workingBtn.textContent = open ? "Hide working" : "Show working";
});
ui.problemPasteBtn.addEventListener("click", () => {
  ui.problemInput.value = "";
  ui.problemDialog.returnValue = ""; // so closing with Esc never runs a stale "ok"
  ui.problemDialog.showModal();
  ui.problemInput.focus();
});
ui.problemDialog.addEventListener("close", () => {
  const text = ui.problemInput.value.trim();
  if (ui.problemDialog.returnValue === "ok" && text) {
    loadProblem({ text, source: "typed" });
    ui.problemClear.focus();
  }
});
// Ctrl+Enter (Cmd+Enter) submits the problem without tabbing to the button.
ui.problemInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ui.problemDialog.close("ok"); }
});
ui.problemSnapBtn.addEventListener("click", snapFromScreen);

// --- images: paste, drop, snap ---
async function imageToBase64(blobOrSource, maxSide = 1600) {
  const bmp = blobOrSource instanceof Blob ? await createImageBitmap(blobOrSource) : blobOrSource;
  const w = bmp.width || bmp.videoWidth, h = bmp.height || bmp.videoHeight;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const cx = c.getContext("2d");
  cx.fillStyle = "#fff"; cx.fillRect(0, 0, c.width, c.height);
  cx.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.9).split(",")[1];
}

async function loadProblemImage(blob, source = "typed") {
  if (!state.claude) {
    problemError("Reading screenshots needs the Claude brain (an API key on the server). Paste the problem text instead with Ctrl+V.", source);
    return;
  }
  try {
    const image = await imageToBase64(blob);
    await loadProblem({ image, mediaType: "image/jpeg", source });
  } catch (err) {
    problemError(`I couldn't open that image (${err.message}).`, source);
  }
}

async function snapFromScreen() {
  if (!state.claude) {
    problemError("Snapping a problem needs the Claude brain (an API key on the server). Paste the problem text instead with Ctrl+V.", "typed");
    return;
  }
  if (!navigator.mediaDevices?.getDisplayMedia) {
    problemError("This browser can't capture the screen. Use Chrome or Edge, or paste the problem text.", "typed");
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "window" }, audio: false });
  } catch {
    setReply("Screen capture was cancelled. Pick the window with the problem to try again.");
    return;
  }
  try {
    const video = document.createElement("video");
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    await video.play();
    await new Promise((r) => (video.readyState >= 2 ? r() : video.addEventListener("loadeddata", r, { once: true })));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const image = await imageToBase64(video);
    await loadProblem({ image, mediaType: "image/jpeg", source: "typed" });
  } catch (err) {
    problemError(`Screen capture failed (${err.message}).`, "typed");
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

const editing = () => {
  const el = document.activeElement;
  return el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
};

window.addEventListener("paste", (e) => {
  if (editing() || ui.problemDialog.open) return;
  const items = [...(e.clipboardData?.items ?? [])];
  const img = items.find((i) => i.kind === "file" && i.type.startsWith("image/"));
  if (img) { e.preventDefault(); loadProblemImage(img.getAsFile(), "typed"); return; }
  const text = e.clipboardData?.getData("text/plain")?.trim();
  if (text) {
    e.preventDefault();
    if (text.length < 40 && !looksLikeProblem(text)) handleCommand(text, "typed");
    else loadProblem({ text, source: "typed" });
  }
});

let dragDepth = 0;
ui.stage.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; ui.dropHint.hidden = false; ui.stage.classList.add("dragging"); });
ui.stage.addEventListener("dragover", (e) => e.preventDefault());
ui.stage.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; ui.dropHint.hidden = true; ui.stage.classList.remove("dragging"); } });
ui.stage.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0; ui.dropHint.hidden = true; ui.stage.classList.remove("dragging");
  const file = e.dataTransfer?.files?.[0];
  if (file?.type.startsWith("image/")) return loadProblemImage(file, "typed");
  if (file && (file.type.startsWith("text/") || /\.txt$/i.test(file.name))) {
    try { return loadProblem({ text: await file.text(), source: "typed" }); } catch { return problemError("I couldn't read that file.", "typed"); }
  }
  const text = e.dataTransfer?.getData("text/plain");
  if (text?.trim()) loadProblem({ text, source: "typed" });
  else if (file) problemError("Drop a screenshot (PNG or JPEG) or a .txt file with the problem.", "typed");
});

// ---------- Caption, reply, thinking ----------
let captionTimer;
function showCaption(text, source) {
  const label = { voiceos: "VoiceOS heard", voice: "You said", typed: "Command", tab: "Lab" }[source] ?? "Command";
  ui.caption.className = `caption ${source}`;
  ui.caption.replaceChildren(Object.assign(document.createElement("span"), { className: "src", textContent: label }), `“${text}”`);
  ui.caption.hidden = false;
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => ui.caption.classList.add("fade"), 5000);
}

function showStatusCaption(title, sub, cls, ms = 16000) {
  ui.caption.className = `caption ${cls}`;
  ui.caption.replaceChildren(Object.assign(document.createElement("span"), { className: "src", textContent: title }), sub);
  ui.caption.hidden = false;
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => ui.caption.classList.add("fade"), ms);
}

function setReply(text, label = "PhysLab says") {
  ui.reply.textContent = text;
  ui.replyLabel.textContent = label;
}

function setThinking(on, text = "Thinking…") {
  ui.reply.parentElement.classList.toggle("thinking", on);
  if (on) ui.reply.textContent = text;
}

function pushHistory(text, brain, source, action) {
  const src = { voiceos: "VoiceOS", voice: "mic", typed: "typed", tab: "tab" }[source] ?? source;
  const how = brain === "Claude" ? "Claude" : brain === "VoiceOS" ? "structured" : state.claude ? "instant" : "offline";
  const kind = { test_claim: " · experiment", reverse_goal: " · reverse physics", unsupported: " · not understood" }[action] ?? "";
  state.history.unshift({ text, tag: `${src} · ${how}${kind}` });
  state.history = state.history.slice(0, 7);
  ui.history.replaceChildren(...state.history.map((h) => {
    const li = document.createElement("li");
    li.textContent = h.text;
    li.append(Object.assign(document.createElement("span"), { textContent: h.tag }));
    return li;
  }));
}

// ---------- Stats ----------
const sw = (c) => `<span class="swatch" style="background:${c}"></span>`;
function statRows(r) {
  if (!r) return [];
  const u = (v, unit) => `${sig(v)} ${unit}`;
  switch (r.type) {
    case "projectile": return [
      ["Launch speed", u(r.speed, "m/s")], ["Angle", `${sig(r.angle)}°`], ["Launch height", u(r.height, "m")],
      ["Gravity", `${sig(r.g)} m/s²`], ["Time in the air", u(r.flightTime, "s")], ["Max height", u(r.maxHeight, "m")],
      ["Range", u(r.range, "m")], ["Landing speed", u(r.impactSpeed, "m/s")],
    ];
    case "incline": return [
      ["Mass", u(r.mass, "kg")], ["Ramp angle", `${sig(r.angle)}°`], ["Friction μ", sig(r.mu)], ["Ramp length", u(r.length, "m")],
      ["Start speed", u(r.v0, "m/s")], ["Gravity", `${sig(r.g)} m/s²`],
      ["Acceleration", r.holds ? "0 (held)" : u(r.acceleration, "m/s²")],
      ["Speed at bottom", r.holds ? "–" : r.reachesBottom ? u(r.finalSpeed, "m/s") : "stops early"],
      ["Time", r.holds ? "–" : u(r.time, "s")], ["Friction force", u(r.frictionForce, "N")], ["Heat", u(r.heat, "J")],
    ];
    case "collision": return [
      [`${sw("var(--red)")}Red mass`, u(r.m1, "kg")], [`${sw("var(--blue)")}Blue mass`, u(r.m2, "kg")],
      ["Bounciness", r.e === 0 ? "sticky" : r.e >= 1 ? "elastic" : sig(r.e)],
      ["Red velocity", `${sig(r.v1)} → ${r.collides ? sig(r.v1f) : "–"}`], ["Blue velocity", `${sig(r.v2)} → ${r.collides ? sig(r.v2f) : "–"}`],
      ["Momentum", `${sig(r.p)} → ${sig(r.collides ? r.pf : r.p)}`], ["KE lost", r.collides ? `${sig(r.keLost)} J (${sig(r.keLostPct, 2)}%)` : "–"],
    ];
    case "pendulum": return [
      ["Length", u(r.length, "m")], ["Release angle", `${sig(r.amplitude)}°`], ["Bob mass", u(r.mass, "kg")],
      ["Gravity", `${sig(r.g)} m/s²`], ["Period", u(r.period, "s")], ["Small-angle period", u(r.smallAnglePeriod, "s")],
      ["Max speed", u(r.maxSpeed, "m/s")],
    ];
    default: return [
      ["Balls", String(r.balls)], ["Boxes", String(r.boxes)], ["Ramp", r.ramp ? "on" : "off"],
      ["Bounciness", sig(r.bounciness)], ["Gravity", `${sig(r.gravity)} m/s²`],
    ];
  }
}

function renderStats() {
  const cur = statRows(state.results);
  const prevSame = state.prev?.type === state.results.type ? state.prev : null;
  const prev = new Map(statRows(prevSame));
  ui.panelTitle.textContent = `Numbers · ${TOPIC_NAMES[state.results.type].toLowerCase()}`;
  ui.prevHead.textContent = prevSame ? "Before" : "";
  ui.statsBody.replaceChildren(...cur.map(([label, val]) => {
    const tr = document.createElement("tr");
    const changed = prevSame && prev.get(label) !== val;
    tr.innerHTML = `<td>${label}</td><td class="${changed ? "changed" : ""}"></td><td class="prev"></td>`;
    tr.children[1].textContent = val;
    tr.children[2].textContent = prevSame ? prev.get(label) ?? "" : "";
    return tr;
  }));
}

// ---------- Tabs & chips ----------
function renderTabs() {
  for (const t of tabs) t.setAttribute("aria-selected", String(t.dataset.topic === state.scene.type));
}
for (const t of tabs) {
  t.addEventListener("click", () => enqueue(async () => {
    closeSketchIfOpen();
    const scene = cloneScene(state.scene);
    scene.type = t.dataset.topic;
    applyScene(scene);
    const say = `${describeScene(scene)} ${resultLine(state.results)}`.trim();
    finish({ text: TOPIC_NAMES[scene.type], source: "tab", say, brain: state.claude ? "Claude" : "Offline", action: "run" });
  }).catch((err) => failed(err)));
}

// Per lab: run it, a what-if, a misconception for the Counterexample Engine, a goal for Reverse Physics.
const CHIPS = {
  projectile: ["Launch a ball at 20 m/s at 45 degrees", "Now do it on the Moon", "I think a heavier ball would go farther", "Make it land 50 meters away", "How far did it go?"],
  incline: ["Put a 5 kg block on a 30 degree ramp with friction 0.2", "What if the ramp is frictionless?", "A heavier block slides down faster, right?", "Make it reach the bottom at 5 m/s"],
  collision: ["A 2 kg cart at 3 m/s hits a 1 kg cart at rest", "Make the blue cart way heavier", "If they stick together, momentum is lost", "Make the red cart stop dead"],
  pendulum: ["Swing a 2 meter pendulum from 20 degrees", "Now on the Moon", "On the Moon it would swing faster, right?", "Make the period exactly 2 seconds"],
  sandbox: ["Drop 10 balls", "Add 5 boxes", "Make everything super bouncy", "Moon gravity", "Clear everything"],
};
function renderChips() {
  if (!ui.chips) return; // the example prompts row was removed from the dock
  const type = state.scene.type;
  const chips = CHIPS[type].map((label) => {
    const b = Object.assign(document.createElement("button"), { className: "chip", type: "button", textContent: label });
    b.addEventListener("click", () => handleCommand(label, "typed"));
    return b;
  });
  const sample = SAMPLE_PROBLEMS.find((p) => p.topic === type);
  if (sample) {
    const b = Object.assign(document.createElement("button"), { className: "chip", type: "button", textContent: `Textbook problem ${sample.id}` });
    b.addEventListener("click", () => loadProblem({ text: sample.text, source: "typed" }));
    chips.push(b);
  }
  ui.chips.replaceChildren(...chips);
}

// ---------- Guided demo ----------
const TOUR = [
  { say: "Simulate the problem on my screen", hint: "Textbook problem 3.4 is pinned on the right. The answer gets highlighted when the ball lands.", enter: () => pinSample("3.4") },
  { say: "I think a heavier ball would go farther", hint: "Counterexample Engine: it designs a controlled experiment, three masses side by side." },
  { say: "Make it land 50 meters away", hint: "Reverse Physics: the optimizer finds the launch speed, with sensitivity." },
  { say: "Now do it on the Moon", hint: "The Earth throw stays as a dashed line for comparison." },
  { say: "Put a 5 kilogram block on a 30 degree ramp with friction 0.2", hint: "Live free-body diagram and energy bars." },
  { say: "A heavier block slides down faster, right?", hint: "Another assumption, tested automatically: mass cancels out." },
  { say: "A 2 kilogram cart at 3 meters per second hits a 1 kilogram cart at rest", hint: "Watch total momentum stay at 6 before and after." },
  { say: "Make the blue cart way heavier", hint: "Now the red cart bounces backward." },
  { say: "Why did the red cart bounce back?", hint: "Explained with real numbers, replayed in slow motion." },
  { say: "Make the red cart stop dead", hint: "Reverse Physics picks the blue cart's mass." },
  { say: "Swing a 2 meter pendulum from 20 degrees", hint: "Simple harmonic motion with the exact period." },
  { say: "On the Moon it would swing faster, right?", hint: "Disproved: weaker gravity means a longer period." },
];

/** Pin a sample problem, already solved offline, so "simulate the problem" runs instantly. */
function pinSample(id) {
  const sample = SAMPLE_PROBLEMS.find((p) => p.id === id);
  if (!sample || state.problem?.text === sample.text) return;
  const out = parseProblem(sample.text);
  if (out.error) {
    state.problem = { text: sample.text, asked: null, type: null, scene: null, pinnedOnly: true };
  } else {
    const scene = keepOtherLabs(sanitizeScene(out.scene, state.scene));
    state.problem = { text: sample.text, asked: validAsked(scene.type, out.asked), type: scene.type, scene, brain: "Offline", fresh: true };
  }
  renderProblem();
}

function renderTour() {
  ui.tour.hidden = state.tour < 0;
  ui.tourBtn.setAttribute("aria-pressed", String(state.tour >= 0));
  if (state.tour < 0) return;
  const step = TOUR[state.tour];
  ui.tourStep.textContent = `Guided demo, step ${state.tour + 1} of ${TOUR.length}`;
  ui.tourSay.textContent = `“${step.say}”`;
  ui.tourHint.textContent = step.hint;
  ui.tourBack.disabled = state.tour === 0;
  ui.tourNext.textContent = state.tour === TOUR.length - 1 ? "Finish" : "Next";
  step.enter?.();
}
function startTour() { state.tour = 0; renderTour(); }
function stopTour() {
  const hadFocus = ui.tour.contains(document.activeElement);
  state.tour = -1;
  renderTour();
  if (hadFocus) ui.tourBtn.focus();
}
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
ui.tourRun.addEventListener("click", () => {
  closeSketchIfOpen();
  const step = TOUR[state.tour];
  if (!step) return;
  step.enter?.();
  handleCommand(step.say, "typed");
});

// ---------- Sound effect (impact / landing) ----------
let audioCtx = null;
function thump(strength = 1) {
  if (state.muted) return;
  try {
    audioCtx ??= new AudioContext();
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(170, t0);
    osc.frequency.exponentialRampToValueAtTime(55, t0 + 0.18);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.min(0.45, 0.15 + 0.1 * strength), t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.3);
  } catch { /* audio unavailable */ }
}

// ---------- Speech out ----------
let voice = null;
function pickVoice() {
  const voices = speechSynthesis.getVoices();
  voice = voices.find((v) => /Google US English|Samantha|Aria|Jenny|Natural/i.test(v.name) && v.lang?.startsWith("en"))
    ?? voices.find((v) => v.lang?.startsWith("en")) ?? null;
}
if ("speechSynthesis" in window) {
  pickVoice();
  speechSynthesis.addEventListener?.("voiceschanged", pickVoice);
}
// Only VoiceOS talks: the browser's own voice is off (set to true to have typed commands read aloud again).
const BROWSER_VOICE = false;
function speak(msg) {
  if (!BROWSER_VOICE || state.muted || !msg || !("speechSynthesis" in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(msg.replace(/·/g, ","));
    if (voice) u.voice = voice;
    u.rate = 1.02;
    speechSynthesis.speak(u);
  } catch { /* speech unavailable */ }
}

// ---------- Keyboard ----------
const held = { ctrl: false, alt: false };
let hotkeyActive = false, thinkingTimer;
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
    showStatusCaption("VoiceOS is listening…", "Ask for an experiment, or say “simulate the problem on my screen”", "listening");
  } else if (!both && hotkeyActive) {
    hotkeyActive = false;
    ui.hotkey.classList.remove("listening");
    showStatusCaption("VoiceOS is thinking…", "Your experiment will appear here", "listening");
    thinkingTimer = setTimeout(() => {
      showStatusCaption("VoiceOS didn't send that to PhysLab", "Try starting with “In PhysLab, …”", "typed");
    }, 15000);
  }
}

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && pad?.isOpen && !ui.problemDialog.open) { onSketchClose(); return; }
  trackHotkey(e, true);
  if (editing() || ui.problemDialog.open || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key === "r" || e.key === "R") replay();
  else if (e.key === "s" || e.key === "S") toggleSlow();
  else if (e.key === "m" || e.key === "M") toggleMute();
});
window.addEventListener("keyup", (e) => {
  trackHotkey(e, false);
});
window.addEventListener("blur", () => { held.ctrl = held.alt = false; renderHotkey(); });

// ---------- Controls ----------
ui.experimentClear?.addEventListener("click", () => {
  state.experiment = null;
  state.dirty = true;
  ui.experimentSection.hidden = true;
  ui.experimentCard.replaceChildren();
  ui.stage.classList.remove("comparing");
  reportState();
});

function toggleSlow() {
  state.slow = !state.slow;
  ui.slowBtn.setAttribute("aria-pressed", String(state.slow));
  replay();
}
function toggleMute() {
  state.muted = !state.muted;
  if (state.muted && "speechSynthesis" in window) speechSynthesis.cancel();
  ui.muteBtn.setAttribute("aria-pressed", String(state.muted));
  ui.muteBtn.setAttribute("aria-label", state.muted ? "Unmute" : "Mute");
  ui.muteIcon.setAttribute("href", state.muted ? "#i-mute" : "#i-sound");
}
ui.replayBtn.addEventListener("click", replay);
ui.slowBtn.addEventListener("click", toggleSlow);
ui.muteBtn.addEventListener("click", toggleMute);
ui.textForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const v = ui.textInput.value;
  ui.textInput.value = "";
  ui.textInput.blur();
  if (looksLikeProblem(v)) loadProblem({ text: v, source: "typed" });
  else handleCommand(v, "typed");
});

function updateBrainPill() { /* the brain indicator was removed from the UI */ }

// ---------- VoiceOS bridge ----------
function snapshot() {
  const p = state.problem;
  const a = p?.answer;
  return {
    scene: state.scene,
    results: summarize(state.results),
    previousResults: summarize(state.prev?.type === state.results.type ? state.prev : null),
    sketch: state.sketchPending ? { summary: state.sketchPending.geom.summary, waitingFor: missingDetails(state.sketchPending.geom, state.sketchPending.values).keys } : null,
    problem: p && a ? { text: p.text, asked: p.asked, label: a.label, answer: a.text, answerSpoken: a.spoken } : null,
    experiment: state.experiment ? { headline: state.experiment.report.headline, verdict: state.experiment.report.verdict, say: state.experiment.report.say } : null,
  };
}

function reportState() {
  fetch("/api/state", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...snapshot(), id: state.tabId }) }).catch(() => {});
}

function presence() {
  if (document.visibilityState !== "visible") return;
  fetch("/api/presence", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: state.tabId }) }).catch(() => {});
}
window.addEventListener("focus", presence);
document.addEventListener("visibilitychange", presence);
window.addEventListener("pointerdown", presence, { passive: true });

function flashVoiceOS() {
  ui.voiceosPill.classList.remove("flash");
  void ui.voiceosPill.offsetWidth;
  ui.voiceosPill.classList.add("flash");
  setVoiceOSStatus(true);
}

function setVoiceOSStatus(connected) {
  state.voiceosConnected = connected;
  ui.hotkey.classList.toggle("connected", connected);
  ui.voiceosStatus.textContent = connected ? "Connected. VoiceOS answers out loud." : "Not connected yet. You can type commands below.";
  ui.voiceosPill.textContent = connected ? "VoiceOS connected" : "VoiceOS offline";
  ui.voiceosPill.classList.toggle("on", connected);
}

function connectVoiceOS() {
  if (!("EventSource" in window)) return;
  const es = new EventSource(`/api/events?id=${encodeURIComponent(state.tabId)}`);
  es.onopen = () => { reportState(); if (document.hasFocus()) presence(); };
  es.onmessage = async (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.type === "voiceos") { setVoiceOSStatus(msg.connected); return; }
    if (msg.type === "cancel") {
      cancelledJobs.add(msg.id);
      setTimeout(() => cancelledJobs.delete(msg.id), 60_000);
      return;
    }
    if (msg.type !== "command") return;
    let result;
    try {
      result = msg.structured
        ? await loadStructured(msg.structured, msg.id)
        : msg.problem
        ? await loadProblem({ text: msg.problem, source: "voiceos" }, msg.id)
        : await handleCommand(msg.command, "voiceos", msg.id);
    } catch (err) {
      result = { error: `PhysLab failed: ${err.message}` };
    }
    cancelledJobs.delete(msg.id);
    if (result === SKIPPED) return; // the server already answered VoiceOS
    fetch("/api/voiceos/result", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: msg.id, ...result }),
    }).catch(() => {});
  };
}

// ---------- Boot ----------
async function boot() {
  try {
    const res = await fetch("/api/status");
    const status = res.ok ? await res.json() : {};
    state.claude = status.claude === true;
    setVoiceOSStatus(status.voiceosConnected === true);
  } catch {
    state.claude = false;
    setVoiceOSStatus(false);
  }
  updateBrainPill();
  renderTabs();
  renderChips();
  renderStats();
  renderProblem();
  const params = new URLSearchParams(location.search);
  // Screenshot links (?seek=…) don't join the VoiceOS bridge, so they never steal commands from the real tab.
  if (!params.has("seek")) connectVoiceOS();
  if (params.has("tour")) { state.tour = Math.min(TOUR.length, Math.max(1, Number(params.get("tour")) || 1)) - 1; renderTour(); }
  if (params.has("problem")) {
    const sample = SAMPLE_PROBLEMS.find((p) => p.id === params.get("problem"));
    if (sample) await loadProblem({ text: sample.text, source: "typed" });
  }
  for (const c of params.getAll("cmd")) await handleCommand(c, "typed");
  if (params.has("seek")) {
    state.playing = false;
    state.t = state.results.duration * Math.min(1, Math.max(0, Number(params.get("seek")) || 0));
    state.dirty = true;
    renderSpeedBadge();
  }
  if (!params.has("seek") && !params.has("cmd") && !params.has("problem")) play(false);
  document.body.dataset.ready = "1";
}

// Test/automation hook (used by test/e2e.mjs and handy in the console).
window.physicsVoice = {
  state,
  run: (text) => handleCommand(text, "typed"),
  loadProblem: (text) => loadProblem({ text, source: "typed" }),
  idle: () => queue,
};

requestAnimationFrame(frame);
boot();
// Sketch to Reality whiteboard (an overlay on the stage).
import("./sketchpad.js").then((m) => {
  pad = m.createSketchpad({ stage: ui.stage, onDone: onSketchDone, onClose: onSketchClose });
}).catch((err) => console.warn("Sketch to Reality unavailable:", err.message));
document.getElementById("sketchBtn")?.addEventListener("click", () => { if (openSketch()) setReply("Sketch your setup: a slanted line for the ramp and a square for the block, or press Example. Then press Done."); });
