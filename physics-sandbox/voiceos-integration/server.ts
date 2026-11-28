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

async function api<T>(path: string, init?: RequestInit, timeoutMs = 8000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      ...init,
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error(`Couldn't reach PhysicsVoice at ${BASE}. Is the web app running (npm start)?`);
  }
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `PhysicsVoice returned ${res.status}`);
  return body as T;
}

type Results = Record<string, any> | null;
type Outcome = { action: string; say: string; brain: string; scene: any; results: Results; previousResults: Results };

const n = (v: unknown, d = 2) => (typeof v === "number" ? String(Number(v.toFixed(d))) : "–");

/** Short card describing the current results. */
function resultBlocks(r: Results, trailing: string) {
  const header = { type: "header", title: "PhysicsVoice", icon: "bolt", trailing };
  if (!r) return [header];
  if (r.type === "projectile") {
    return [
      header,
      {
        type: "stats",
        items: [
          { label: "Range", value: `${n(r.range, 1)} m` },
          { label: "Peak", value: `${n(r.maxHeight, 1)} m` },
          { label: "Time", value: `${n(r.flightTime, 1)} s` },
        ],
      },
      { type: "keyValue", pairs: [["Launch", `${n(r.speed, 1)} m/s at ${n(r.angle, 0)}°`], ["Gravity", `${n(r.gravity)} (${r.planet})`]] },
    ];
  }
  if (!r.collides) return [header, { type: "keyValue", pairs: [["Result", "The carts never meet"]] }];
  return [
    header,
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
}

const ACTION_LABEL: Record<string, string> = {
  run: "Running", replay: "Replay", slowmo: "Slow-mo", explain: "Why", unsupported: "Not supported",
};

const server = new McpServer({ name: "physicsvoice", version: "1.0.0" });

server.registerTool(
  "physics_command",
  {
    title: "Run physics experiment",
    description: toolDescription("physics_command"),
    inputSchema: {
      command: z.string().min(1).max(500).describe("The user's physics request, close to how they said it, e.g. 'make the blue cart twice as heavy'"),
    },
  },
  async ({ command }) => {
    const out = await api<Outcome>("/api/voiceos/command", { method: "POST", body: JSON.stringify({ command }) }, 18000);
    console.error(`[physicsvoice] "${command}" -> ${out.action} (${out.brain})`);
    // VoiceOS narrates this JSON, so lead with the exact sentence we want spoken.
    return jsonResult({
      reply: out.say,
      instruction: "Say the reply to the user, as written. The animation is already playing on their screen.",
      action: out.action,
      results: out.results,
      previousResults: out.previousResults,
      ...glanceResult(resultBlocks(out.results, ACTION_LABEL[out.action] ?? out.action)),
    });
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
    const s = await api<{ scene: any; results: Results; previousResults: Results }>("/api/state");
    return jsonResult({ scene: s.scene, results: s.results, previousResults: s.previousResults, ...glanceResult(resultBlocks(s.results, "Now")) });
  },
);

await server.connect(new StdioServerTransport());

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
