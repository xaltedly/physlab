/**
 * PhysicsVoice — VoiceOS integration (standard MCP over stdio, launched by VoiceOS as `bun server.ts`).
 * Tools call the PhysicsVoice web app (../server.mjs), which relays commands to the open browser tab.
 * Never console.log here: stdout is the MCP channel. Use console.error (shows in VoiceOS logs).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

function glanceResult(blocks: Array<Record<string, unknown> & { type: string }>) {
  if (blocks.length === 0 || blocks.length > 3) throw new Error("glanceResult: pass 1-3 blocks");
  return { _voiceos_glance: { blocks } };
}
const jsonResult = (payload: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(payload) }],
});

const BASE = (process.env.PHYSICS_URL || "http://localhost:5173").replace(/\/$/, "");

// Tool descriptions are the routing rules; read them from the manifest so the two never drift apart.
const manifest = await Bun.file(new URL("./voiceos.integration.json", import.meta.url)).json();
const toolDescription = (name: string): string =>
  manifest.tools.find((t: { name: string }) => t.name === name)?.description ?? name;

// Timeouts nest so VoiceOS never gives up first: browser tab (~10 s command / ~20 s problem) < web-app relay
// (24 s, RELAY_TIMEOUT_MS in ../server.mjs) < this fetch (27 s) < VoiceOS's 30 s tool limit.
const RELAY_FETCH_TIMEOUT_MS = 27_000;

async function api<T>(path: string, init?: RequestInit, timeoutMs = 8000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      ...init,
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if ((err as Error)?.name === "TimeoutError") {
      throw new Error("PhysicsVoice took too long to answer. Try again in a moment.");
    }
    throw new Error(`Couldn't reach PhysicsVoice at ${BASE}. Is the web app running (npm start)?`);
  }
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `PhysicsVoice returned ${res.status}`);
  return body as T;
}

type Results = Record<string, any> | null;
type Problem = { text: string; asked: string; label: string; answer: string; answerSpoken: string } | null;
type Outcome = {
  action: string; say: string; brain: string; scene: any;
  results: Results; previousResults: Results; problem?: Problem;
};
type Block = Record<string, unknown> & { type: string };

const n = (v: unknown, d = 2) => (typeof v === "number" ? String(Number(v.toFixed(d))) : "–");
const where = (r: Record<string, any>) => (r.planet ? `${n(r.gravity)} m/s² (${r.planet})` : `${n(r.gravity)} m/s²`);

/** Lab-specific detail blocks (at most two) for the current results. */
function labBlocks(r: Results): Block[] {
  if (!r) return [];
  switch (r.type) {
    case "projectile":
      return [
        {
          type: "stats",
          items: [
            { label: "Range", value: `${n(r.range, 1)} m` },
            { label: "Peak", value: `${n(r.maxHeight, 1)} m` },
            { label: "Time", value: `${n(r.flightTime, 1)} s` },
          ],
        },
        { type: "keyValue", pairs: [["Launch", `${n(r.speed, 1)} m/s at ${n(r.angle, 0)}°`], ["Gravity", where(r)]] },
      ];
    case "incline":
      return [
        {
          type: "stats",
          items: [
            { label: "Accel", value: `${n(r.acceleration)} m/s²` },
            { label: "Final speed", value: r.holds ? "0 m/s" : `${n(r.finalSpeed)} m/s` },
            { label: "Time", value: r.holds ? "–" : `${n(r.time, 1)} s` },
          ],
        },
        {
          type: "keyValue",
          pairs: [
            ["Block", `${n(r.mass, 1)} kg on ${n(r.angle, 0)}°`],
            ["Friction", r.holds ? `μ = ${n(r.friction)} (block holds)` : `μ = ${n(r.friction)}`],
          ],
        },
      ];
    case "collision":
      if (!r.collides) return [{ type: "keyValue", pairs: [["Result", "The carts never meet"]] }];
      return [
        {
          type: "keyValue",
          pairs: [
            ["Red cart", `${n(r.m1, 1)} kg: ${n(r.v1_before)} → ${n(r.v1_after)} m/s`],
            ["Blue cart", `${n(r.m2, 1)} kg: ${n(r.v2_before)} → ${n(r.v2_after)} m/s`],
            ["Momentum", `${n(r.momentum_before)} → ${n(r.momentum_after)} kg·m/s`],
            ["Energy lost", `${n(r.ke_lost_percent, 0)}%`],
          ],
        },
      ];
    case "pendulum":
      return [
        {
          type: "stats",
          items: [
            { label: "Period", value: `${n(r.period)} s` },
            { label: "Max speed", value: `${n(r.maxSpeed)} m/s` },
          ],
        },
        { type: "keyValue", pairs: [["Pendulum", `${n(r.length)} m from ${n(r.amplitude, 0)}°`], ["Gravity", where(r)]] },
      ];
    default:
      return [
        {
          type: "stats",
          items: [
            { label: "Balls", value: n(r.balls, 0) },
            { label: "Boxes", value: n(r.boxes, 0) },
            { label: "Gravity", value: `${n(r.gravity)} m/s²` },
          ],
        },
      ];
  }
}

/** Glance card: header, then the problem's answer (if any), then lab details. Always 1-3 blocks. */
function resultBlocks(r: Results, trailing: string, problem?: Problem): Block[] {
  const header: Block = { type: "header", title: "PhysicsVoice", icon: problem ? "sparkle" : "bolt", trailing };
  const blocks: Block[] = [header];
  if (problem) blocks.push({ type: "keyValue", pairs: [[problem.label || "Answer", problem.answer]] });
  blocks.push(...labBlocks(r));
  return blocks.slice(0, 3);
}

const ACTION_LABEL: Record<string, string> = {
  run: "Running", replay: "Replay", slowmo: "Slow-mo", explain: "Why", solve_problem: "Problem", unsupported: "Not supported",
};

const ANIMATES = new Set(["run", "replay", "slowmo", "solve_problem"]);
const instruction = (action: string) =>
  ANIMATES.has(action)
    ? "Say the reply to the user word for word. The animation is already playing on their screen."
    : "Say the reply to the user word for word.";

/** Shape the tab's outcome for VoiceOS: the sentence to speak first, then data, then the glance card. */
function outcomeResult(out: Outcome) {
  if (typeof out?.say !== "string" || !out.say) throw new Error(`PhysicsVoice at ${BASE} sent an unexpected reply. Is the right app on that port?`);
  const problem = out.problem ?? null;
  // An unsupported request changed nothing, so don't show the old experiment's numbers as if they were the answer.
  const shown = out.action === "unsupported" ? null : out.results;
  return jsonResult({
    reply: out.say,
    instruction: instruction(out.action),
    action: out.action,
    answer: problem,
    results: out.results,
    previousResults: out.previousResults,
    ...glanceResult(resultBlocks(shown, ACTION_LABEL[out.action] ?? out.action, out.action === "unsupported" ? null : problem)),
  });
}

/** Speakable number: 3 significant figures, plain digits (no exponent, no "-0"). */
const sig = (v: number) => {
  const x = Number(v.toPrecision(3));
  return String(Object.is(x, -0) ? 0 : x);
};
const qty = (v: unknown, unit: string) => {
  if (typeof v !== "number" || !Number.isFinite(v)) return "";
  const s = sig(v);
  return `${s} ${s === "1" ? unit : `${unit}s`}`;
};
const ok = (...vals: unknown[]) => vals.every((v) => typeof v === "number" && Number.isFinite(v));

/** A cart's motion after the collision, as words (positive velocity = to the right). */
function cartMotion(name: string, v: number): string {
  if (Math.abs(v) < 0.005) return `the ${name} cart stops`;
  return `the ${name} cart moves ${v > 0 ? "right" : "left"} at ${qty(Math.abs(v), "meter")} per second`;
}

/** One spoken sentence describing the current results (no symbols, units spelled out). */
function spokenSummary(r: Results): string {
  if (!r) return "There's no experiment on the screen yet. Ask me to launch, slide, collide or swing something.";
  switch (r.type) {
    case "projectile":
      if (ok(r.range, r.flightTime)) {
        const peak = ok(r.maxHeight) ? `, peaking at ${qty(r.maxHeight, "meter")}` : "";
        return `It lands ${qty(r.range, "meter")} away after ${qty(r.flightTime, "second")}${peak}.`;
      }
      return "The projectile lab is set up, but it hasn't been launched yet.";
    case "incline":
      if (r.holds) return "The block holds still. Friction is strong enough to stop it from sliding.";
      if (r.reachesBottom && ok(r.finalSpeed, r.time)) {
        return `The block reaches the bottom after ${qty(r.time, "second")}, moving at ${qty(r.finalSpeed, "meter")} per second.`;
      }
      if (ok(r.distance, r.time)) return `The block slides ${qty(r.distance, "meter")} and stops after ${qty(r.time, "second")}.`;
      return "The incline lab is set up with a block on the ramp.";
    case "collision":
      if (!r.collides) return "The carts never meet, so there's no collision.";
      if (ok(r.v1_after, r.v2_after)) return `After the collision, ${cartMotion("red", r.v1_after)} and ${cartMotion("blue", r.v2_after)}.`;
      return "The carts collide.";
    case "pendulum":
      if (ok(r.period)) {
        const top = ok(r.maxSpeed) ? `, with a top speed of ${qty(r.maxSpeed, "meter")} per second` : "";
        return `One full swing takes ${qty(r.period, "second")}${top}.`;
      }
      return "The pendulum lab is set up.";
    default: {
      const balls = ok(r.balls) ? r.balls : 0;
      const boxes = ok(r.boxes) ? r.boxes : 0;
      const count = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
      const g = ok(r.gravity) ? `, with gravity at ${qty(r.gravity, "meter")} per second squared` : "";
      return `The sandbox has ${count(balls, "ball", "balls")} and ${count(boxes, "box", "boxes")}${g}.`;
    }
  }
}

/** Only the current lab's parameters (the scene carries every lab's last values). */
function currentLab(scene: any) {
  const type = scene?.type;
  return typeof type === "string" && scene[type] ? { type, [type]: scene[type] } : scene ?? null;
}

/** Friendly, speakable input checks (a schema validation error would read out as "MCP error -32602 …"). */
function requireText(value: string, what: string, max: number): string {
  const text = value.trim();
  if (!text) throw new Error(`Tell me the ${what} first.`);
  if (text.length > max) throw new Error(`That ${what} is too long (${text.length} characters). Keep it under ${max}, just the numbers and the question.`);
  return text;
}

const server = new McpServer({ name: "physicsvoice", version: "2.0.0" });

server.registerTool(
  "physics_command",
  {
    title: "Run physics experiment",
    description: toolDescription("physics_command"),
    inputSchema: {
      command: z.string().describe("The user's physics request, close to how they said it, e.g. 'make the blue cart twice as heavy'"),
    },
  },
  async (args) => {
    const command = requireText(args.command, "physics request", 500);
    const out = await api<Outcome>("/api/voiceos/command", { method: "POST", body: JSON.stringify({ command }) }, RELAY_FETCH_TIMEOUT_MS);
    console.error(`[physicsvoice] "${command}" -> ${out.action} (${out.brain})`);
    // VoiceOS narrates this JSON, so lead with the exact sentence we want spoken.
    return outcomeResult(out);
  },
);

server.registerTool(
  "load_problem",
  {
    title: "Solve physics problem",
    description: toolDescription("load_problem"),
    inputSchema: {
      problem: z.string().describe("The full word problem, with all numbers, units and the question"),
    },
  },
  async (args) => {
    const problem = requireText(args.problem, "problem", 4000);
    const out = await api<Outcome>("/api/voiceos/command", { method: "POST", body: JSON.stringify({ problem }) }, RELAY_FETCH_TIMEOUT_MS);
    console.error(`[physicsvoice] problem "${problem.slice(0, 60)}" -> ${out.action} (${out.brain})`);
    return outcomeResult(out);
  },
);

server.registerTool(
  "get_experiment",
  {
    title: "Show experiment",
    description: toolDescription("get_experiment"),
    inputSchema: {},
  },
  async () => {
    const s = await api<{ scene: any; results: Results; previousResults: Results; problem?: Problem }>("/api/state");
    const problem = s.problem ?? null;
    return jsonResult({
      reply: problem?.answerSpoken || spokenSummary(s.results),
      instruction: instruction("get_experiment"),
      problem,
      scene: currentLab(s.scene),
      results: s.results,
      previousResults: s.previousResults,
      ...glanceResult(resultBlocks(s.results, "Now", problem)),
    });
  },
);

await server.connect(new StdioServerTransport());

// Exit when VoiceOS closes our stdin; otherwise the heartbeat timer keeps an orphan alive that reports "connected".
const quit = () => process.exit(0);
process.stdin.on("end", quit);
process.stdin.on("close", quit);
server.server.onclose = quit;

// Heartbeat: lets the web page show "VoiceOS: connected" while VoiceOS has this integration running.
async function hello() {
  try {
    await fetch(`${BASE}/api/voiceos/hello`, { method: "POST", signal: AbortSignal.timeout(3000) });
  } catch {
    /* web app not running yet — try again next tick */
  }
}
hello();
setInterval(hello, 15_000);
