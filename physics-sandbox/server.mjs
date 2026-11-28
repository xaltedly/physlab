// PhysicsVoice server: serves the static app and turns spoken commands into scene specs with Claude.
// Run:  ANTHROPIC_API_KEY=sk-... npm start   (without a key the browser uses its offline parser)
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, "public");
const PORT = Number(process.env.PORT) || 5173;
const MODEL = "claude-opus-5-5";

const hasCredentials = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const client = hasCredentials ? new Anthropic({ timeout: 15_000, maxRetries: 1 }) : null;

const num = { type: "number" };
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["action", "scene", "say"],
  properties: {
    action: { type: "string", enum: ["run", "replay", "slowmo", "explain", "unsupported"] },
    scene: {
      type: "object",
      additionalProperties: false,
      required: ["type", "collision", "projectile"],
      properties: {
        type: { type: "string", enum: ["collision", "projectile"] },
        collision: {
          type: "object",
          additionalProperties: false,
          required: ["m1", "v1", "m2", "v2", "restitution"],
          properties: { m1: num, v1: num, m2: num, v2: num, restitution: num },
        },
        projectile: {
          type: "object",
          additionalProperties: false,
          required: ["speed", "angle", "height", "gravity", "planet"],
          properties: { speed: num, angle: num, height: num, gravity: num, planet: { type: "string" } },
        },
      },
    },
    say: { type: "string" },
  },
};

const SYSTEM = `You are the voice brain of PhysicsVoice, a physics lab used by teachers and students on a classroom projector.
Convert the user's spoken command into the NEXT full scene plus a short spoken reply. You never compute physics results yourself except by quoting numbers given to you in lastResults.

Scenarios:
- collision: 1D carts on a track. Cart A is RED and starts on the LEFT; cart B is BLUE and starts on the RIGHT. Velocities in m/s, positive = moving right. m1/v1 = red cart A, m2/v2 = blue cart B. restitution e: 1 = perfectly elastic bounce, 0 = they stick together, in between = partly bouncy. "Moving toward it/head-on" for cart B means a negative v2. "At rest" means 0.
- projectile: speed (m/s), angle (degrees above horizontal), height (launch height in m), gravity (m/s^2), planet label. Presets: Earth 9.81, Moon 1.62, Mars 3.71, Jupiter 24.79.

Ranges: mass 0.1-100 kg, |velocity| <= 30 m/s, restitution 0-1, speed 0-60 m/s, angle 0-90, height 0-50, gravity 0.5-30.

Rules:
- Always return the COMPLETE scene. Start from currentScene and change only what the user asked ("twice as heavy" -> double that mass; "way heavier" -> about 5x; "faster" -> about 1.5x). Keep the unused scenario's values unchanged.
- If the user names a new experiment, set scene.type accordingly and fill unspecified values with sensible classroom defaults (collision: m1 2, v1 3, m2 1, v2 0, e 1; projectile: 20 m/s, 45 deg, 0 m, Earth).
- action: "run" for any new or changed scene; "replay" to replay unchanged; "slowmo" to replay unchanged in slow motion; "explain" for why/how questions (keep the scene unchanged); "unsupported" for anything outside carts/projectiles (keep the scene unchanged).
- say: at most 2 short, natural spoken sentences for a classroom, no markdown, no symbols that read badly aloud (write "meters per second", not "m/s"). For "run", briefly describe what will happen. For "explain", explain the physical reason using the concrete numbers in lastResults (momentum, energy, velocities, range, flight time); if previousResults is present and the question is about a change, compare the two runs. For "unsupported", say you can do cart collisions or projectiles and suggest an example.`;

async function interpret({ utterance, currentScene, lastResults, previousResults }) {
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: JSON.stringify({ utterance, currentScene, lastResults, previousResults: previousResults ?? null }),
      },
    ],
  });
  if (response.stop_reason === "refusal") throw new Error("refusal");
  if (response.stop_reason === "max_tokens") throw new Error("truncated");
  const text = response.content.find((b) => b.type === "text")?.text;
  if (!text) throw new Error("no text block");
  return JSON.parse(text);
}

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 100_000) reject(new Error("body too large"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(obj));
}

// ---------- VoiceOS bridge ----------
// The VoiceOS integration (voiceos-integration/server.ts) POSTs commands here. We relay them to the open
// PhysicsVoice tab over Server-Sent Events, the tab runs them through the same pipeline as the mic
// (Claude or the offline parser), animates, and POSTs the outcome back, which we return to VoiceOS.
const sseClients = new Set();
const pending = new Map(); // id -> resolve
let lastState = null; // latest scene + results the tab reported
let voiceosLastSeen = null; // when VoiceOS last sent a command (for the "VoiceOS live" pill)
let voiceosHeartbeat = 0; // last /api/voiceos/hello from the integration (it pings every 15 s while VoiceOS runs it)
let voiceosConnected = false;
const HEARTBEAT_STALE_MS = 40_000;

function setVoiceOSConnected(connected) {
  if (connected === voiceosConnected) return;
  voiceosConnected = connected;
  console.log(`[voiceos] integration ${connected ? "connected" : "offline"}`);
  broadcast({ type: "voiceos", connected });
}
setInterval(() => {
  if (voiceosConnected && Date.now() - voiceosHeartbeat > HEARTBEAT_STALE_MS) setVoiceOSConnected(false);
}, 10_000).unref();
const RELAY_TIMEOUT_MS = 15_000;

function broadcast(obj) {
  const msg = `data: ${JSON.stringify(obj)}\n\n`;
  for (const client of sseClients) client.write(msg);
}
setInterval(() => { for (const c of sseClients) c.write(": ping\n\n"); }, 20_000).unref();

function relayCommand(command) {
  const id = randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ status: 504, body: { error: "PhysicsVoice tab didn't answer in time." } });
    }, RELAY_TIMEOUT_MS);
    pending.set(id, (body) => {
      clearTimeout(timer);
      pending.delete(id);
      resolve({ status: body.error ? 409 : 200, body });
    });
    broadcast({ type: "command", id, command });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/api/status") {
    return sendJson(res, 200, { claude: hasCredentials, model: MODEL, voiceosLastSeen, voiceosConnected });
  }

  if (url.pathname === "/api/voiceos/hello" && req.method === "POST") {
    voiceosHeartbeat = Date.now();
    setVoiceOSConnected(true);
    res.writeHead(204); return res.end();
  }

  if (url.pathname === "/api/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    res.write(": connected\n\n");
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }

  if (url.pathname === "/api/state") {
    if (req.method === "POST") {
      try { lastState = JSON.parse(await readBody(req)); } catch { return sendJson(res, 400, { error: "bad json" }); }
      res.writeHead(204); return res.end();
    }
    if (!sseClients.size) return sendJson(res, 409, { error: "PhysicsVoice isn't open in a browser. Open http://localhost:" + PORT });
    return lastState ? sendJson(res, 200, lastState) : sendJson(res, 404, { error: "no experiment yet" });
  }

  if (url.pathname === "/api/voiceos/command" && req.method === "POST") {
    let command;
    try { command = JSON.parse(await readBody(req)).command; } catch { /* handled below */ }
    if (typeof command !== "string" || !command.trim()) return sendJson(res, 400, { error: "command is required" });
    if (!sseClients.size) {
      return sendJson(res, 409, { error: `PhysicsVoice isn't open in a browser. Open http://localhost:${PORT} first.` });
    }
    console.log(`[voiceos] "${command}"`);
    voiceosLastSeen = Date.now();
    voiceosHeartbeat = Date.now();
    setVoiceOSConnected(true);
    const { status, body } = await relayCommand(command.trim());
    return sendJson(res, status, body);
  }

  if (url.pathname === "/api/voiceos/result" && req.method === "POST") {
    try {
      const body = JSON.parse(await readBody(req));
      pending.get(body.id)?.(body);
      res.writeHead(204); return res.end();
    } catch {
      return sendJson(res, 400, { error: "bad json" });
    }
  }

  if (url.pathname === "/api/command" && req.method === "POST") {
    if (!client) return sendJson(res, 503, { error: "no ANTHROPIC_API_KEY on server" });
    const started = Date.now();
    try {
      const body = JSON.parse(await readBody(req));
      if (typeof body.utterance !== "string" || !body.utterance.trim()) {
        return sendJson(res, 400, { error: "missing utterance" });
      }
      const result = await interpret(body);
      console.log(`[claude] ${Date.now() - started}ms  "${body.utterance}" -> ${result.action}`);
      return sendJson(res, 200, result);
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) console.error("[claude] rate limited");
      else if (err instanceof Anthropic.AuthenticationError) console.error("[claude] bad API key");
      else if (err instanceof Anthropic.APIConnectionError) console.error("[claude] connection error");
      else if (err instanceof Anthropic.APIError) console.error(`[claude] API ${err.status}: ${err.message}`);
      else console.error("[claude] failed:", err.message);
      return sendJson(res, 502, { error: "interpretation failed" });
    }
  }

  // static files
  const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) return sendJson(res, 403, { error: "forbidden" });
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    sendJson(res, 404, { error: "not found" });
  }
});

server.listen(PORT, () => {
  console.log(`PhysicsVoice running at http://localhost:${PORT}`);
  console.log(hasCredentials ? `Claude: ON (${MODEL})` : "Claude: OFF (no ANTHROPIC_API_KEY) - using the in-browser offline parser");
});
