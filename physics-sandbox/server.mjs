// PhysLab server: static app + vendored libraries, Claude scene interpreter, textbook-problem reader,
// and the VoiceOS bridge (MCP integration -> this server -> SSE -> the focused browser tab -> back).
// Run:  npm start   (set ANTHROPIC_API_KEY to use Claude; without it the browser's offline brain runs everything)
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { RANGES, DEFAULTS, PLANETS } from "./public/physics.js";
import { ASKED, ALL_ASKED_KEYS, defaultAsked } from "./public/answers.js";
import { buildScenario, keyResults, scenarioAnswer, valueRows } from "./public/scenario.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// Optional physics-sandbox/.env (gitignored) with ANTHROPIC_API_KEY=... ; a key already set in the shell wins.
try { process.loadEnvFile(path.join(here, ".env")); } catch { /* no .env file: fine */ }
const PUBLIC = path.join(here, "public");
const MODULES = path.join(here, "node_modules");
const PORT = Number(process.env.PORT) || 5173;
const MODEL = "claude-opus-5-5";

const hasCredentials = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const client = hasCredentials ? new Anthropic({ timeout: 20_000, maxRetries: 0 }) : null;

// ---------- Claude: schemas + prompts (built from the same tables the browser uses) ----------
const num = { type: "number" };
const obj = (props) => ({ type: "object", additionalProperties: false, required: Object.keys(props), properties: props });
const SCENE_SCHEMA = obj({
  type: { type: "string", enum: ["projectile", "incline", "collision", "pendulum", "sandbox"] },
  projectile: obj({ speed: num, angle: num, height: num, gravity: num, planet: { type: "string" } }),
  incline: obj({ mass: num, angle: num, friction: num, length: num, v0: num, gravity: num, planet: { type: "string" } }),
  collision: obj({ m1: num, v1: num, m2: num, v2: num, restitution: num }),
  pendulum: obj({ length: num, amplitude: num, mass: num, gravity: num, planet: { type: "string" } }),
  sandbox: obj({ balls: { type: "integer" }, boxes: { type: "integer" }, ramp: { type: "boolean" }, bounciness: num, gravity: num, planet: { type: "string" } }),
});
const strEnum = (values) => ({ type: "string", enum: values });
const TOPIC_ENUM = ["projectile", "incline", "collision", "pendulum", "none"];
const CLAIM_SCHEMA = obj({
  topic: strEnum(TOPIC_ENUM),
  variable: strEnum(["speed", "angle", "height", "gravity", "mass", "friction", "length", "v0", "m1", "m2", "v1", "v2", "restitution", "amplitude", "none"]),
  outcome: strEnum(["range", "flightTime", "maxHeight", "impactSpeed", "acceleration", "finalSpeed", "time", "heat", "v1f", "v2f", "keLost", "pf", "period", "maxSpeed", "none"]),
  belief: strEnum(["increase", "decrease", "no_change", "none"]),
  change: strEnum(["increase", "decrease", "none"]),
});
const GOAL_SCHEMA = obj({
  topic: strEnum(TOPIC_ENUM),
  outcome: strEnum(["range", "flightTime", "maxHeight", "impactSpeed", "acceleration", "finalSpeed", "time", "heat", "v1f", "v2f", "keLost", "keLostPct", "period", "frequency", "maxSpeed", "none"]),
  comparator: strEnum(["eq", "ge", "le", "max", "min", "none"]),
  target: num,
  adjust: { type: "array", items: strEnum(["speed", "angle", "height", "gravity", "friction", "length", "v0", "m1", "m2", "v1", "v2", "restitution", "amplitude"]) },
});
const COMMAND_SCHEMA = obj({
  action: { type: "string", enum: ["run", "replay", "slowmo", "explain", "solve_problem", "test_claim", "reverse_goal", "unsupported"] },
  scene: SCENE_SCHEMA,
  say: { type: "string" },
  claim: CLAIM_SCHEMA,
  goal: GOAL_SCHEMA,
});
const PROBLEM_SCHEMA = obj({
  supported: { type: "boolean" },
  problemText: { type: "string" },
  scene: SCENE_SCHEMA,
  asked: { type: "string", enum: ALL_ASKED_KEYS },
  say: { type: "string" },
});

const rangeText = Object.entries(RANGES)
  .map(([t, r]) => `${t}: ${Object.entries(r).map(([k, [lo, hi]]) => `${k} ${lo} to ${hi}`).join(", ")}`)
  .join("\n");
const defaultsText = Object.entries(DEFAULTS).map(([t, d]) => `${t}: ${JSON.stringify(d)}`).join("\n");
const askedText = Object.entries(ASKED)
  .filter(([, keys]) => Object.keys(keys).length)
  .map(([t, keys]) => `${t}: ${Object.entries(keys).map(([k, m]) => `${k} (${m.label})`).join(", ")}`)
  .join("\n");
const planetsText = Object.entries(PLANETS).map(([p, g]) => `${p} ${g}`).join(", ");

const CONVENTIONS = `Labs (scene.type):
- projectile: speed (m/s), angle (degrees above horizontal), height (launch height in m), gravity (m/s^2), planet label.
- incline ("the ramp"): a block of mass (kg) released at the top of a ramp of length (m) at angle (degrees), kinetic = static friction coefficient "friction", initial speed v0 down the slope (m/s), gravity.
- collision: 1D carts on a track. Cart A is RED and starts on the LEFT; cart B is BLUE and starts on the RIGHT. m1/v1 = red A, m2/v2 = blue B, velocities in m/s, positive = moving right. "Toward it", "head-on" for cart B means negative v2. "At rest"/"stopped" means 0. restitution: 1 = perfectly elastic bounce, 0 = they stick together.
- pendulum: length (m), amplitude (release angle in degrees), bob mass (kg), gravity.
- sandbox: free play with a live rigid-body engine: balls and boxes counts, ramp on/off, bounciness 0-1, gravity.
Planet presets: ${planetsText}. Always set planet to the matching name, or "custom gravity".
Allowed ranges:
${rangeText}
Classroom defaults:
${defaultsText}`;

const COMMAND_SYSTEM = `You are the voice brain of PhysLab, a physics lab shown on a classroom projector. Convert the user's spoken command into the NEXT full scene plus a short spoken reply. You never compute physics results yourself; you only quote numbers given to you in lastResults.

${CONVENTIONS}

Rules:
- Always return the COMPLETE scene for every lab. Start from currentScene and change only what the user asked ("twice as heavy" -> double that mass; "way heavier" -> about 5x; "faster" -> about 1.5x; "steeper" -> +10 degrees; "frictionless" -> friction 0; "on the Moon" -> Moon gravity). Keep the other labs' values unchanged.
- If the user names a different lab or describes a brand-new experiment, set scene.type accordingly and fill unspecified values of that lab with the classroom defaults (Earth gravity).
- In the sandbox, "drop 5 balls" ADDS 5 to the current count; "clear" sets balls and boxes to 0.
- action: "run" for any new or changed scene or lab switch; "replay" to replay unchanged; "slowmo" to replay unchanged in slow motion; "explain" for why/how/what-is questions about the current run (scene unchanged); "solve_problem" when the user asks to simulate or solve "the problem", "this question", "my homework", "the one on my screen" (scene unchanged; the app holds the problem text); "test_claim" and "reverse_goal" as described below; "unsupported" for anything outside these labs (scene unchanged).
- test_claim: the user states or implies a PREDICTION or assumption about cause and effect: "I think heavier balls go farther", "heavier things fall faster", "a longer pendulum always swings faster, right?", "what if it's heavier, will it go farther?", "doesn't friction slow it down?". Set claim.topic to the lab it is about (the current lab unless they name another), claim.variable to the parameter they change, claim.change to which way they change it, claim.outcome to the result they predict about, and claim.belief to what they expect that result to do (increase, decrease, or no_change for "it won't matter" or "the same"). Map words to outcomes: "go farther", "land farther" -> range; "stay in the air longer", "fall slower" -> flightTime; "go higher" -> maxHeight; "hit harder", "land faster" -> impactSpeed; on the ramp "slide faster", "speed up more" -> acceleration, "faster at the bottom" -> finalSpeed, "take longer" -> time, "more heat" -> heat; in collisions "bounce back faster" -> v1f, "push the blue cart faster" -> v2f, "lose more energy" -> keLost, "more momentum after" -> pf; on the pendulum "swing faster", "take longer per swing" -> period (swing faster means period decreases), "move faster at the bottom" -> maxSpeed. Valid variables: projectile speed, angle, height, gravity, mass; incline mass, angle, friction, length, v0, gravity; collision m1, m2, v1, v2, restitution; pendulum length, amplitude, mass, gravity. Valid claim outcomes: projectile range, flightTime, maxHeight, impactSpeed; incline acceleration, finalSpeed, time, heat; collision v1f, v2f, keLost, pf; pendulum period, maxSpeed. A "heavier ball" means projectile mass; a heavier or faster cart with no color named means the red cart (m1 or v1). Leave scene unchanged and say empty: the app runs the controlled experiment and speaks the verdict. A plain what-if WITHOUT a prediction ("make it heavier", "what if the ramp is steeper") is "run", not test_claim.
- reverse_goal: the user describes a DESIRED OUTCOME and wants the lab to find the settings: "make it land 50 meters away", "what angle hits 30 meters", "what speed do I need to reach 20 meters high", "give me a period of exactly 2 seconds", "make the block take 3 seconds to reach the bottom", "stop the red cart dead" (collision v1f eq 0), "make it go as far as possible" (comparator max), "twice as far" (target = 2 x the lastResults value). Set goal.topic, goal.outcome, goal.comparator (eq for exactly or a plain target; ge for "at least", "more than", "over"; le for "at most", "under", "less than"; max or min for "as far, high, fast, long as possible" or "as little as possible", with target 0), goal.target in SI units (convert km/h, cm, feet; compute relative targets like "twice as far", "10 meters farther", "half the period" from lastResults), and goal.adjust with the parameters they allow to change ("what angle" -> ["angle"], "what speed" -> ["speed"], "by changing the mass of blue" -> ["m2"]); leave adjust empty if they don't say. Valid goal outcomes: projectile range, flightTime, maxHeight, impactSpeed; incline acceleration, finalSpeed, time, heat; collision v1f, v2f, keLost, keLostPct (percent of energy lost, 0 to 100), pf; pendulum period, frequency, maxSpeed. lastResults names collision outcomes v1_after, v2_after, ke_lost, ke_lost_percent, momentum_after; they are v1f, v2f, keLost, keLostPct, pf here. Leave scene unchanged and say empty: the app searches for the settings and speaks the result. A request that directly sets a parameter ("launch at 30 degrees") is "run", not reverse_goal.
- claim and goal are always present: for every action other than test_claim, set claim to topic "none", variable "none", outcome "none", belief "none", change "none"; for every action other than reverse_goal, set goal to topic "none", outcome "none", comparator "none", target 0, adjust [].
- say: it is read aloud, so at most 2 short natural sentences and under 35 words; no markdown, no symbols that read badly aloud (write "meters per second", not "m/s"; "degrees", not "°"). For "run", briefly say what will happen without predicting numbers. For "explain", answer with the 2 or 3 most relevant concrete numbers from lastResults, rounded to 2 or 3 significant figures (and compare with previousResults if the question is about a change); never invent a number that isn't there. For "unsupported", say what the lab can do and suggest one example. Leave say empty for "solve_problem", "test_claim" and "reverse_goal".`;

const PROBLEM_SYSTEM = `You read physics word problems (typed text or a photo/screenshot of a textbook page) for PhysLab, a physics lab that simulates them with exact formulas. You never solve the problem; the app does that.

${CONVENTIONS}

Answerable quantities ("asked") per lab:
${askedText}

Rules:
- problemText: the problem exactly as written (if there are several problems in an image, pick the most prominent complete one; if the user's note names one, use that). Plain text, no markdown.
- supported: false if it isn't a projectile, ramp/incline, 1D collision or pendulum problem; then put any valid scene and asked "range" and explain briefly in say.
- scene.type is the lab; fill that lab's values from the problem in SI units (convert km/h, cm, g, etc.). Every other lab keeps its classroom defaults.
- Unstated values: projectile height 0; incline friction 0 unless friction is mentioned, v0 0 ("from rest"); collision restitution 1 for elastic, 0 for stick together/couple/perfectly inelastic or when unstated; pendulum amplitude 8 degrees unless stated. Use the stated g if given, else Earth.
- "Thrown horizontally" means angle 0. "Dropped" means speed 0. A car or truck is still a cart in the collision lab (red = the first/moving one).
- asked: the quantity the question asks for, from that lab's list. If it asks for something not listed, choose the closest and mention it in say.
- say: one short spoken sentence describing the setup, no symbols, no answer numbers.`;

function betaRequest(system, content, schema, maxTokens = 2000) {
  return client.beta.messages.create(
    {
      model: MODEL,
      max_tokens: maxTokens,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema } },
      system,
      messages: [{ role: "user", content }],
    },
    { timeout: 25_000, maxRetries: 0 },
  );
}

function parseStructured(response) {
  if (response.stop_reason === "refusal") throw new Error("refusal");
  if (response.stop_reason === "max_tokens") throw new Error("truncated");
  const text = response.content.find((b) => b.type === "text")?.text;
  if (!text) throw new Error("no text block");
  return JSON.parse(text);
}

async function interpretCommand({ utterance, currentScene, lastResults, previousResults, problem }) {
  const payload = { utterance, currentScene, lastResults, previousResults: previousResults ?? null, pinnedProblem: problem ?? null };
  // Replies are small (full scene + claim + goal + one sentence, ~300-450 tokens), so a tight cap keeps a runaway
  // generation from blowing the browser's 9 s timeout.
  const response = await betaRequest(COMMAND_SYSTEM, JSON.stringify(payload), COMMAND_SCHEMA, 700);
  if (process.env.CLAUDE_DEBUG) console.log(`[claude] usage out=${response.usage?.output_tokens} stop=${response.stop_reason}`);
  return parseStructured(response);
}

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
// "Can you help me with this question?": a short spoken walkthrough of the pinned problem. VoiceOS reads it aloud,
// so Claude only writes words; every number comes from the app's exact solver (answer + working).
const HELP_SCHEMA = obj({ say: { type: "string" } });
const HELP_SYSTEM = `You are a friendly physics tutor inside PhysLab. A student uploaded a textbook problem and asked for help. The app has already simulated it with exact formulas and gives you the problem, the quantity asked, the answer, the worked steps and the results.
Write what the voice assistant will say out loud:
- 3 to 4 short sentences, under 75 words, for a high school student.
- Name the physics idea, walk through the key steps using ONLY numbers from the input (rounded to 3 significant figures), and finish with the final answer and its unit.
- Plain spoken English: no markdown, lists, symbols, Greek letters or equations. Write "meters per second", "degrees", "kilograms", "squared", "times", "divided by".
- Never invent or recompute a number that isn't given.`;

async function helpWithProblem({ problem, asked, answer, working, results }) {
  const payload = { problem, asked, answer, workedSteps: working, results };
  return parseStructured(await betaRequest(HELP_SYSTEM, JSON.stringify(payload), HELP_SCHEMA, 600));
}

async function readProblem({ text, image, mediaType, note }) {
  const content = [];
  if (image) content.push({ type: "image", source: { type: "base64", media_type: mediaType, data: image } });
  content.push({
    type: "text",
    text: image
      ? `Read the physics problem in this image and set it up.${note ? ` The user says: ${note}` : ""}`
      : `Set up this physics problem:\n\n${text}`,
  });
  return parseStructured(await betaRequest(PROBLEM_SYSTEM, content, PROBLEM_SCHEMA, 4000));
}

function logClaudeError(where, err) {
  if (err instanceof Anthropic.RateLimitError) console.error(`[claude:${where}] rate limited`);
  else if (err instanceof Anthropic.AuthenticationError) console.error(`[claude:${where}] bad API key`);
  else if (err instanceof Anthropic.APIConnectionTimeoutError) console.error(`[claude:${where}] timed out`);
  else if (err instanceof Anthropic.APIConnectionError) console.error(`[claude:${where}] connection error`);
  else if (err instanceof Anthropic.APIError) console.error(`[claude:${where}] API ${err.status}: ${err.message}`);
  else console.error(`[claude:${where}] failed: ${err.message}`);
}

// ---------- HTTP helpers ----------
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png",
  ".jpg": "image/jpeg", ".woff2": "font/woff2", ".woff": "font/woff", ".ico": "image/x-icon",
};

class BodyTooLarge extends Error {}
function readBody(req, limit = 100_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(new BodyTooLarge()); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
async function readJson(req, limit) {
  try { return JSON.parse(await readBody(req, limit)); } catch (err) { if (err instanceof BodyTooLarge) throw err; return null; }
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(obj));
}

async function sendFile(res, file) {
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream", "cache-control": "no-cache" });
    res.end(data);
  } catch {
    sendJson(res, 404, { error: "not found" });
  }
}

/** Inside `root`, or null (blocks ../ traversal). */
function safeJoin(root, rel) {
  const file = path.normalize(path.join(root, rel));
  return file === root || file.startsWith(root + path.sep) ? file : null;
}

// Third-party files served from node_modules so the demo works with no internet.
const VENDOR_FILES = {
  "rough.js": path.join(MODULES, "roughjs", "bundled", "rough.esm.js"),
  "matter.js": path.join(MODULES, "matter-js", "build", "matter.min.js"),
  "three.min.js": path.join(MODULES, "three", "build", "three.min.js"),
  "vanta.waves.min.js": path.join(MODULES, "vanta", "dist", "vanta.waves.min.js"),
};
const VENDOR_DIRS = {
  "fonts/atkinson": path.join(MODULES, "@fontsource", "atkinson-hyperlegible"),
  "fonts/caveat": path.join(MODULES, "@fontsource", "caveat"),
  "fonts/hanken": path.join(MODULES, "@fontsource", "hanken-grotesk"),
};

// ---------- VoiceOS bridge ----------
// The VoiceOS integration (voiceos-integration/server.ts) POSTs commands here. We relay each one to ONE browser
// tab (the most recently focused) over Server-Sent Events. The tab runs it through the same pipeline as the mic,
// animates, and POSTs the outcome back, which we return to VoiceOS.
//
// SSE messages a tab receives (one JSON object per `data:` line):
//   { type: "voiceos", connected: boolean }        integration online/offline (sent to every tab)
//   { type: "command", id, command }               run a spoken command, then POST /api/voiceos/result {id, ...}
//   { type: "command", id, problem, command? }     load a word problem, then POST /api/voiceos/result {id, ...}
//   { type: "command", id, structured }            build a validated scene ({scene, asked, problemText}), no LLM
//   { type: "cancel", id }                         the relay gave up on `id`; skip it if not started (result is ignored)
const tabs = new Map(); // tabId -> { res, connectedAt, mem } (live SSE connections)
const tabMemory = new Map(); // tabId -> { focusedAt, state }; survives SSE reconnects (same ?id=)
const pending = new Map(); // command id -> { id, payload, resolve, tabId, res (target SSE connection), resent, deadline, timers }
let legacyState = null; // state POSTed without a tab id (older browser builds)
let voiceosLastSeen = null;
let voiceosHeartbeat = 0;
let voiceosConnected = false;
const HEARTBEAT_STALE_MS = 40_000;
// Timeouts nest so VoiceOS never gives up first: tab work (~10 s command / ~20 s problem) < this relay (24 s)
// < the integration's fetch (27 s, voiceos-integration/server.ts) < VoiceOS's 30 s tool limit.
const RELAY_TIMEOUT_MS = 24_000;

function send(res, obj) { res.write(`data: ${JSON.stringify(obj)}\n\n`); }
function broadcast(obj) { for (const t of tabs.values()) send(t.res, obj); }

function remember(id) {
  let mem = tabMemory.get(id);
  if (!mem) {
    mem = { focusedAt: 0, state: null };
    tabMemory.set(id, mem);
    if (tabMemory.size > 100) for (const old of tabMemory.keys()) { if (!tabs.has(old)) { tabMemory.delete(old); break; } }
  }
  return mem;
}

// The tab the presenter last focused wins. connectedAt only breaks ties (e.g. right after a server restart, before
// any tab has reported focus), so a background tab that reconnects can't steal VoiceOS commands.
function primaryTab() {
  let best = null;
  for (const [id, t] of tabs) {
    if (!best || t.mem.focusedAt > best.tab.mem.focusedAt
      || (t.mem.focusedAt === best.tab.mem.focusedAt && t.connectedAt > best.tab.connectedAt)) best = { id, tab: t };
  }
  return best;
}

function setVoiceOSConnected(connected) {
  if (connected === voiceosConnected) return;
  voiceosConnected = connected;
  console.log(`[voiceos] integration ${connected ? "connected" : "offline"}`);
  broadcast({ type: "voiceos", connected });
}
setInterval(() => {
  if (voiceosConnected && Date.now() - voiceosHeartbeat > HEARTBEAT_STALE_MS) setVoiceOSConnected(false);
}, 10_000).unref();
setInterval(() => { for (const t of tabs.values()) t.res.write(": ping\n\n"); }, 20_000).unref();

// A pending entry remembers which SSE connection it was sent to. If that connection drops mid-command (tab
// reloaded or closed), we wait briefly for the same tab id to reconnect (a reload keeps its id), else hand the
// command to the current primary tab — at most one re-send per command — else answer 503 right away.
const RECONNECT_GRACE_MS = 1_500;
const RESEND_MIN_MS = 8_000;
const TAB_GONE_ERROR = "The PhysLab tab was reloaded or closed. Open it and say that again.";

function settlePending(p, status, body) {
  if (pending.get(p.id) !== p) return; // already answered
  pending.delete(p.id);
  clearTimeout(p.timer);
  clearTimeout(p.graceTimer);
  p.resolve({ status, body });
}

function sendPending(p, tabId, res) {
  p.tabId = tabId;
  p.res = res;
  send(res, { type: "command", id: p.id, ...p.payload });
}

function resendPending(p, tabId, res) {
  if (p.resent) return settlePending(p, 503, { id: p.id, error: TAB_GONE_ERROR });
  p.resent = true;
  clearTimeout(p.graceTimer);
  clearTimeout(p.timer);
  // At least RESEND_MIN_MS, but never past 26 s from the original request: the integration's fetch gives up at 27 s.
  const now = Date.now();
  const wait = Math.min(Math.max(RESEND_MIN_MS, p.deadline - now), p.deadline + 2_000 - now);
  p.timer = setTimeout(() => timeoutPending(p), Math.max(1_000, wait));
  console.log(`[voiceos] re-sending ${p.id.slice(0, 8)} to tab ${tabId.slice(0, 8)}`);
  sendPending(p, tabId, res);
}

function timeoutPending(p) {
  const res = p.res ?? tabs.get(p.tabId)?.res;
  if (res && !res.writableEnded) send(res, { type: "cancel", id: p.id });
  settlePending(p, 504, { id: p.id, error: "The PhysLab tab didn't answer in time. Make sure it is open and visible, then try again." });
}

// The connection `res` closed: orphan every command aimed at it.
function orphanPending(res) {
  for (const p of pending.values()) {
    if (p.res !== res) continue;
    p.res = null;
    clearTimeout(p.graceTimer);
    p.graceTimer = setTimeout(() => {
      if (pending.get(p.id) !== p || p.res) return; // answered, or the same tab id reconnected
      const next = primaryTab();
      if (next) resendPending(p, next.id, next.tab.res);
      else settlePending(p, 503, { id: p.id, error: TAB_GONE_ERROR });
    }, RECONNECT_GRACE_MS);
  }
}

// A new SSE connection arrived for `tabId`: commands that were aimed at an earlier connection of the same tab
// (orphaned, or on the connection this one replaces) are re-sent here.
function adoptPending(tabId, res) {
  for (const p of [...pending.values()]) {
    if (p.tabId === tabId && p.res !== res) resendPending(p, tabId, res);
  }
}

function relayCommand(payload) {
  const target = primaryTab();
  if (!target) return Promise.resolve({ status: 409, body: { error: `PhysLab isn't open in a browser. Open http://localhost:${PORT} first.` } });
  const id = randomUUID();
  return new Promise((resolve) => {
    const p = { id, payload, resolve, tabId: null, res: null, resent: false, deadline: Date.now() + RELAY_TIMEOUT_MS, timer: null, graceTimer: null };
    p.timer = setTimeout(() => timeoutPending(p), RELAY_TIMEOUT_MS);
    pending.set(id, p);
    sendPending(p, target.id, target.tab.res);
  });
}

// ---------- Routes ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const route = `${req.method} ${url.pathname}`;
  try {
    switch (route) {
      case "GET /api/status":
        return sendJson(res, 200, { claude: hasCredentials, model: MODEL, voiceosLastSeen, voiceosConnected, tabs: tabs.size });

      case "GET /api/events": {
        const id = (url.searchParams.get("id") || randomUUID()).slice(0, 64);
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.write(": connected\n\n");
        tabs.get(id)?.res.end();
        tabs.set(id, { res, connectedAt: Date.now(), mem: remember(id) }); // a reconnect keeps its focusedAt
        send(res, { type: "voiceos", connected: voiceosConnected });
        adoptPending(id, res);
        req.on("close", () => {
          if (tabs.get(id)?.res === res) tabs.delete(id);
          orphanPending(res);
        });
        return;
      }

      case "POST /api/presence": {
        const body = await readJson(req);
        const tab = tabs.get(body?.id);
        if (tab) tab.mem.focusedAt = Date.now();
        res.writeHead(204); return res.end();
      }

      case "POST /api/voiceos/hello":
        voiceosHeartbeat = Date.now();
        setVoiceOSConnected(true);
        res.writeHead(204); return res.end();

      // Body: the tab's snapshot() plus `id` (its SSE ?id=). Each tab's state is kept separately and GET returns the
      // primary tab's, so a background tab can't overwrite what VoiceOS reads. A body without `id` (older browser
      // builds) is kept as a fallback, used only when the primary tab hasn't reported with an id.
      case "POST /api/state": {
        const body = await readJson(req, 200_000);
        if (!body || typeof body !== "object") return sendJson(res, 400, { error: "bad json" });
        const { id, ...snap } = body;
        if (typeof id === "string" && id) {
          const tab = tabs.get(id);
          if (tab) tab.mem.state = snap; // unknown ids (no SSE connection) are ignored
        } else legacyState = snap;
        res.writeHead(204); return res.end();
      }
      case "GET /api/state": {
        const primary = primaryTab();
        if (!primary) return sendJson(res, 409, { error: `PhysLab isn't open in a browser. Open http://localhost:${PORT}` });
        const state = primary.tab.mem.state ?? legacyState;
        return state ? sendJson(res, 200, state) : sendJson(res, 404, { error: "No experiment yet." });
      }

      case "POST /api/voiceos/command": {
        const body = await readJson(req, 50_000);
        const command = typeof body?.command === "string" ? body.command.trim() : "";
        const problem = typeof body?.problem === "string" ? body.problem.trim() : "";
        if (!command && !problem) return sendJson(res, 400, { error: "command or problem is required" });
        console.log(`[voiceos] ${problem ? `problem: "${problem.slice(0, 80)}…"` : `"${command}"`}`);
        voiceosLastSeen = Date.now();
        voiceosHeartbeat = Date.now();
        setVoiceOSConnected(true);
        const { status, body: out } = await relayCommand(problem ? { problem, command } : { command });
        return sendJson(res, status, out);
      }

      // build_scenario: VoiceOS's agent already extracted the values, so no LLM here. Validate (never clamp), solve
      // with the exact formulas, then relay the scene to the tab so it animates (and pins the problem text, if any).
      case "POST /api/voiceos/scenario": {
        const body = await readJson(req, 50_000);
        const built = buildScenario(body ?? {});
        if (!built.ok) return sendJson(res, 400, { error: built.error });
        const { raw, summary } = keyResults(built.scene);
        const answer = scenarioAnswer(raw, built.type, built.asked ?? (built.problemText ? defaultAsked(built.type) : null));
        console.log(`[voiceos] scenario ${built.type} ${JSON.stringify(built.values)}`);
        voiceosLastSeen = Date.now();
        voiceosHeartbeat = Date.now();
        setVoiceOSConnected(true);
        const structured = { scene: built.scene, asked: answer?.key ?? null, problemText: built.problemText };
        const { status, body: out } = await relayCommand({ structured });
        if (status !== 200) return sendJson(res, status, out);
        return sendJson(res, 200, { ...out, scenario: { type: built.type, values: built.values, rows: valueRows(built.type, built.values) }, computed: summary, answer });
      }

      case "POST /api/voiceos/result": {
        const body = await readJson(req, 200_000);
        if (!body) return sendJson(res, 400, { error: "bad json" });
        const p = pending.get(body.id);
        if (p) settlePending(p, body.error ? 409 : 200, body);
        res.writeHead(204); return res.end();
      }

      case "POST /api/command": {
        if (!client) return sendJson(res, 503, { error: "no ANTHROPIC_API_KEY on server" });
        const body = await readJson(req);
        if (typeof body?.utterance !== "string" || !body.utterance.trim()) return sendJson(res, 400, { error: "missing utterance" });
        const started = Date.now();
        try {
          const result = await interpretCommand(body);
          console.log(`[claude] ${Date.now() - started}ms "${body.utterance}" -> ${result.action}`);
          return sendJson(res, 200, result);
        } catch (err) {
          logClaudeError("command", err);
          return sendJson(res, 502, { error: "interpretation failed" });
        }
      }

      case "POST /api/help": {
        if (!client) return sendJson(res, 503, { error: "no ANTHROPIC_API_KEY on server" });
        const body = await readJson(req, 50_000);
        const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
        const problem = text(body?.problem, 4000);
        if (!problem) return sendJson(res, 400, { error: "problem is required" });
        const started = Date.now();
        try {
          const result = await helpWithProblem({
            problem,
            asked: text(body.asked, 200),
            answer: text(body.answer, 200),
            working: Array.isArray(body.working) ? body.working.slice(0, 12).map((l) => text(l, 300)) : [],
            results: body.results && typeof body.results === "object" ? body.results : null,
          });
          console.log(`[claude] ${Date.now() - started}ms help`);
          return sendJson(res, 200, { say: text(result.say, 1200) });
        } catch (err) {
          logClaudeError("help", err);
          return sendJson(res, 502, { error: "Couldn't write the help." });
        }
      }

      case "POST /api/problem": {
        if (!client) return sendJson(res, 503, { error: "no ANTHROPIC_API_KEY on server" });
        const body = await readJson(req, 8_000_000);
        const text = typeof body?.text === "string" ? body.text.trim().slice(0, 4000) : "";
        const image = typeof body?.image === "string" ? body.image : "";
        const mediaType = body?.mediaType;
        if (!text && !image) return sendJson(res, 400, { error: "text or image is required" });
        if (image && !IMAGE_TYPES.has(mediaType)) return sendJson(res, 400, { error: "image must be png, jpeg, webp or gif" });
        const started = Date.now();
        try {
          const result = await readProblem({ text, image, mediaType, note: typeof body?.note === "string" ? body.note.slice(0, 300) : "" });
          console.log(`[claude] ${Date.now() - started}ms problem (${image ? "image" : "text"}) -> ${result.scene?.type}/${result.asked}`);
          return sendJson(res, 200, result);
        } catch (err) {
          logClaudeError("problem", err);
          return sendJson(res, 502, { error: "Couldn't read that problem." });
        }
      }
    }

    if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "method not allowed" });

    // vendored libraries + fonts
    if (url.pathname.startsWith("/vendor/")) {
      const rel = decodeURIComponent(url.pathname.slice("/vendor/".length));
      if (VENDOR_FILES[rel]) return sendFile(res, VENDOR_FILES[rel]);
      for (const [prefix, dir] of Object.entries(VENDOR_DIRS)) {
        if (rel.startsWith(prefix + "/")) {
          const file = safeJoin(dir, rel.slice(prefix.length + 1));
          if (file && /\.(css|woff2?)$/.test(file)) return sendFile(res, file);
        }
      }
      return sendJson(res, 404, { error: "not found" });
    }

    // static app
    const rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
    const file = safeJoin(PUBLIC, rel);
    if (!file) return sendJson(res, 403, { error: "forbidden" });
    return sendFile(res, file);
  } catch (err) {
    if (err instanceof BodyTooLarge) return sendJson(res, 413, { error: "That's too large. Try a smaller screenshot." });
    console.error(`[server] ${route} failed: ${err.message}`);
    if (!res.headersSent) sendJson(res, 500, { error: "server error" });
  }
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use. Is PhysLab already running? Close it, or use another port: PORT=5174 npm start (Mac/Linux) or $env:PORT=5174; npm start (PowerShell).`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, () => {
  console.log(`PhysLab running at http://localhost:${PORT}`);
  console.log(hasCredentials ? `Claude: ON (${MODEL})` : "Claude: OFF (no ANTHROPIC_API_KEY) - the in-browser offline brain handles everything");
});
