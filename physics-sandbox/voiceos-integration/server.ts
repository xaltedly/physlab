/**
 * PhysLab — VoiceOS integration (standard MCP over stdio, launched by VoiceOS as `bun server.ts`).
 * Tools call the PhysLab web app (../server.mjs), which relays commands to the open browser tab.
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
      throw new Error("PhysLab took too long to answer. Try again in a moment.");
    }
    throw new Error(`Couldn't reach PhysLab at ${BASE}. Is the web app running (npm start)?`);
  }
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `PhysLab returned ${res.status}`);
  return body as T;
}

type Results = Record<string, any> | null;
type Problem = { text: string; asked: string; label: string; answer: string; answerSpoken: string } | null;
type Trial = { id?: string; label?: string; outcomeText?: string };
type Experiment = { headline?: string; verdict?: string; say?: string } | null;
type ExperimentDetail = {
  topic?: string; variableLabel?: string; variableUnit?: string; outcomeLabel?: string; outcomeUnit?: string;
  trials?: Trial[]; sensitivity?: unknown;
} | null;
type Goal = { ok?: boolean; achieved?: string } | null;
type GoalDetail = {
  changed?: Array<{ label?: string; unit?: string; from?: unknown; to?: unknown }>;
  achievedText?: string; sensitivity?: unknown;
} | null;
type Outcome = {
  action: string; say: string; brain: string; scene: any;
  results: Results; previousResults: Results; problem?: Problem;
  experiment?: Experiment; experimentDetail?: ExperimentDetail;
  goal?: Goal; goalDetail?: GoalDetail;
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
  const header: Block = { type: "header", title: "PhysLab", icon: problem ? "sparkle" : "bolt", trailing };
  const blocks: Block[] = [header];
  if (problem) blocks.push({ type: "keyValue", pairs: [[problem.label || "Answer", problem.answer]] });
  blocks.push(...labBlocks(r));
  return blocks.slice(0, 3);
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
/** Sensitivity arrives as a string, {text}, or an array of either; return the non-empty texts. */
const sensTexts = (s: unknown): string[] =>
  (Array.isArray(s) ? s : [s]).map((x) => str(typeof x === "object" && x ? (x as any).text : x)).filter(Boolean);
const val = (v: unknown) => (typeof v === "number" ? (Number.isFinite(v) ? sig(v) : "–") : str(v) || "–");

const VERDICT_WORD: Record<string, string> = { refuted: "Disproved", supported: "Confirmed", partly: "Partly true" };

/** Counterexample Engine card: header + one stat per trial + headline/sensitivity. Never the single-run results. */
function claimBlocks(exp: Experiment | undefined, detail: ExperimentDetail | undefined): Block[] {
  const trailing = VERDICT_WORD[str(exp?.verdict)] ?? ACTION_LABEL.test_claim;
  const blocks: Block[] = [{ type: "header", title: "PhysLab", icon: "chart", trailing }];
  const trials = Array.isArray(detail?.trials) ? detail!.trials : [];
  const items = trials
    .filter((t) => t && (str(t.label) || str(t.outcomeText)))
    .slice(0, 4)
    .map((t) => ({ label: str(t.label) || "Trial", value: str(t.outcomeText) || "–" }));
  if (items.length) blocks.push({ type: "stats", items });
  const pairs: string[][] = [];
  const headline = str(exp?.headline);
  if (headline) pairs.push(["Result", headline]);
  const sens = sensTexts(detail?.sensitivity)[0];
  if (sens) pairs.push(["Sensitivity", sens]);
  if (pairs.length) blocks.push({ type: "keyValue", pairs });
  return blocks.slice(0, 3);
}

/** Reverse Physics card: header + changed params and achieved result (+ sensitivity). */
function goalBlocks(goal: Goal | undefined, detail: GoalDetail | undefined): Block[] {
  const trailing = goal?.ok === false ? "Closest possible" : goal?.ok ? "Goal reached" : ACTION_LABEL.reverse_goal;
  const blocks: Block[] = [{ type: "header", title: "PhysLab", icon: "sparkle", trailing }];
  const pairs: string[][] = [];
  const changed = Array.isArray(detail?.changed) ? detail!.changed : [];
  for (const c of changed.slice(0, 3)) {
    if (!c) continue;
    const unit = str(c.unit);
    pairs.push([str(c.label) || "Setting", `${val(c.from)} → ${val(c.to)}${unit ? ` ${unit}` : ""}`]);
  }
  const achieved = str(detail?.achievedText) || str(goal?.achieved);
  if (achieved) pairs.push(["Achieved", achieved]);
  if (pairs.length) blocks.push({ type: "keyValue", pairs });
  const sens = sensTexts(detail?.sensitivity)[0];
  if (sens) blocks.push({ type: "keyValue", pairs: [["Sensitivity", sens]] });
  return blocks.slice(0, 3);
}

/** Pick the glance blocks for any outcome. */
function outcomeBlocks(out: Outcome): Block[] {
  if (out.action === "test_claim") return claimBlocks(out.experiment, out.experimentDetail);
  if (out.action === "reverse_goal") return goalBlocks(out.goal, out.goalDetail);
  // An unsupported request changed nothing, so don't show the old experiment's numbers as if they were the answer.
  const unsupported = out.action === "unsupported";
  return resultBlocks(unsupported ? null : out.results, ACTION_LABEL[out.action] ?? out.action, unsupported ? null : out.problem ?? null);
}

/** The sentence to speak: `say`, else the experiment headline / goal result. */
function outcomeSay(out: Outcome): string {
  return (
    str(out?.say) ||
    str(out?.experiment?.say) ||
    str(out?.experiment?.headline) ||
    str(out?.goalDetail?.achievedText) ||
    (str(out?.goal?.achieved) ? `${out.goal?.ok === false ? "The closest I could get" : "Done"}: ${str(out.goal?.achieved)}.` : "")
  );
}

const ACTION_LABEL: Record<string, string> = {
  run: "Running", replay: "Replay", slowmo: "Slow-mo", explain: "Why", solve_problem: "Problem",
  test_claim: "Testing claim", reverse_goal: "Finding settings", unsupported: "Not supported",
};

const ANIMATES = new Set(["run", "replay", "slowmo", "solve_problem", "test_claim", "reverse_goal"]);
const instruction = (action: string) =>
  ANIMATES.has(action)
    ? "Say the reply to the user word for word. The animation is already playing on their screen."
    : "Say the reply to the user word for word.";

/** Shape the tab's outcome for VoiceOS: the sentence to speak first, then data, then the glance card. */
function outcomeResult(out: Outcome) {
  const say = outcomeSay(out);
  const action = str(out?.action);
  if (!say && !action) throw new Error(`PhysLab at ${BASE} sent an unexpected reply. Is the right app on that port?`);
  const isClaim = action === "test_claim";
  const isGoal = action === "reverse_goal";
  return jsonResult({
    reply: say || "Done. Have a look at the screen.",
    instruction: instruction(action),
    action,
    answer: out.problem ?? null,
    ...(isClaim ? { experiment: out.experiment ?? null, experimentDetail: out.experimentDetail ?? null } : {}),
    ...(isGoal ? { goal: out.goal ?? null, goalDetail: out.goalDetail ?? null } : {}),
    // A claim test's single run isn't the answer; the trials are.
    results: isClaim ? null : out.results ?? null,
    previousResults: isClaim ? null : out.previousResults ?? null,
    ...glanceResult(outcomeBlocks({ ...out, action })),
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

const server = new McpServer({ name: "physicsvoice", version: "2.2.1" });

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

// ---------- build_scenario: structured values from VoiceOS's agent, no LLM in PhysLab ----------
// Numbers may arrive as text after the student edits them on the confirmation card, so accept both;
// the web app (../public/scenario.js) coerces and validates them and answers with a speakable error.
const numArg = (d: string) => z.union([z.number(), z.string()]).optional().describe(d);
const LAB_NAME: Record<string, string> = { projectile: "Projectile", incline: "Ramp", collision: "Collision", pendulum: "Pendulum" };
type ScenarioOutcome = Outcome & {
  scenario: { type: string; values: Record<string, unknown>; rows: Array<[string, string]> };
  computed: Record<string, any>;
  answer: { label: string; text: string; spoken: string } | null;
};

/** Up to 3 headline numbers (the asked answer first) for the stats block. Values are pre-formatted, ≤ 20 chars. */
function scenarioStats(c: Record<string, any>, answer: ScenarioOutcome["answer"]): Block | null {
  const items: Array<{ label: string; value: string }> = [];
  if (answer) items.push({ label: answer.label.slice(0, 48), value: answer.text.slice(0, 20) });
  const add = (label: string, value: string) => { if (items.length < 3 && !items.some((i) => i.label === label)) items.push({ label, value }); };
  switch (c?.type) {
    case "projectile": add("Range", `${n(c.range, 1)} m`); add("Peak", `${n(c.maxHeight, 1)} m`); add("Time", `${n(c.flightTime, 2)} s`); break;
    case "incline":
      if (c.holds) { add("Result", "Block holds"); break; }
      add("Accel", `${n(c.acceleration)} m/s²`); add("Final speed", `${n(c.finalSpeed)} m/s`); add("Time", `${n(c.time)} s`); break;
    case "collision":
      if (!c.collides) { add("Result", "Never meet"); break; }
      add("First after", `${n(c.v1_after)} m/s`); add("Second after", `${n(c.v2_after)} m/s`); add("KE lost", `${n(c.ke_lost_percent, 0)}%`); break;
    case "pendulum": add("Period", `${n(c.period)} s`); add("Max speed", `${n(c.maxSpeed)} m/s`); add("Frequency", `${n(c.frequency)} Hz`); break;
  }
  return items.length ? { type: "stats", items } : null;
}

server.registerTool(
  "build_scenario",
  {
    title: "Build physics experiment",
    description: toolDescription("build_scenario"),
    inputSchema: {
      type: z.enum(["projectile", "incline", "collision", "pendulum"]).describe("Which lab"),
      speed: numArg("Projectile: launch speed in m/s"),
      angle: numArg("Projectile: launch angle in degrees"),
      height: numArg("Projectile: launch height in m (default 0)"),
      rampAngle: numArg("Incline: ramp angle in degrees"),
      mass: numArg("Incline or pendulum: mass in kg"),
      friction: numArg("Incline: coefficient of kinetic friction (default 0)"),
      length: numArg("Incline: ramp length in m. Pendulum: string length in m"),
      initialSpeed: numArg("Incline: speed at the top in m/s (default 0)"),
      amplitude: numArg("Pendulum: release angle in degrees (default 8)"),
      mass1: numArg("Collision: first object's mass in kg"),
      velocity1: numArg("Collision: first object's velocity in m/s"),
      mass2: numArg("Collision: second object's mass in kg"),
      velocity2: numArg("Collision: second object's velocity in m/s (negative if moving toward the first)"),
      collisionType: z.enum(["elastic", "sticky"]).optional().describe("Collision: elastic or sticky"),
      gravity: numArg("Gravity in m/s^2 (default Earth 9.81)"),
      asked: z.string().optional().describe("What the question asks for, e.g. range, finalSpeed, v1f, period"),
      problemText: z.string().max(4000).optional().describe("The full original problem text"),
    },
  },
  async (args) => {
    const out = await api<ScenarioOutcome>("/api/voiceos/scenario", { method: "POST", body: JSON.stringify(args) }, RELAY_FETCH_TIMEOUT_MS);
    console.error(`[physicsvoice] build_scenario ${args.type} -> ${out.action}`);
    const rows = (out.scenario?.rows ?? []).slice(0, 5).map(([k, v]) => [String(k).slice(0, 32), String(v).slice(0, 64)]);
    const blocks: Block[] = [{ type: "header", title: "PhysLab", icon: out.answer ? "sparkle" : "bolt", trailing: LAB_NAME[args.type] ?? "Experiment" }];
    if (rows.length) blocks.push({ type: "keyValue", pairs: rows });
    const stats = scenarioStats(out.computed, out.answer);
    if (stats) blocks.push(stats);
    return jsonResult({
      reply: str(out.say) || out.answer?.spoken || spokenSummary(out.results),
      instruction: instruction("run"),
      action: out.action,
      scenario: out.scenario ?? null,
      computed: out.computed ?? null,
      answer: out.answer ?? null,
      ...glanceResult(blocks.slice(0, 3)),
    });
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
