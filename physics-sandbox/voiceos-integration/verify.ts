/**
 * Smoke test: talks MCP over stdio to server.ts the way VoiceOS does.
 * Needs the web app running (npm start in ../) AND that page open in a browser tab.
 *   bun verify.ts                                     # http://localhost:5173
 *   PHYSICS_URL=http://localhost:5198 bun verify.ts   # another port
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

const manifest = await Bun.file(new URL("./voiceos.integration.json", import.meta.url)).json();
let failed = false;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failed = true;
};

const ICONS = new Set("calendar clock timer bed car mail message music sun moon cloud rain star folder file globe pin phone person heart bolt check x mic note list battery chart dollar home wifi coffee plane sparkle".split(" "));

check(manifest.schemaVersion === 1, "manifest schema version is v1");
check(/^[a-z0-9]+(\.[a-z0-9-]+)+$/.test(manifest.id), `manifest id is valid (${manifest.id})`);
check(manifest.summary.length <= 140, "summary is ≤ 140 chars");

const client = new Client({ name: "verify", version: "1.0.0" });
// The SDK only forwards a small env allowlist to the child, so pass PHYSICS_URL through explicitly.
const env: Record<string, string> = { ...getDefaultEnvironment() };
if (process.env.PHYSICS_URL) env.PHYSICS_URL = process.env.PHYSICS_URL;
await client.connect(new StdioClientTransport({ command: process.execPath, args: ["server.ts"], cwd: import.meta.dir, env }));
check(true, "initialize handshake");

const BASE = (process.env.PHYSICS_URL || "http://localhost:5173").replace(/\/$/, "");
let beat = false;
for (let i = 0; i < 20 && !beat; i++) {
  beat = await fetch(`${BASE}/api/status`).then((r) => r.json()).then((s: any) => s.voiceosConnected === true, () => false);
  if (!beat) await Bun.sleep(250);
}
check(beat, `heartbeat: ${BASE}/api/status reports voiceosConnected`);

const { tools } = await client.listTools();
const served = tools.map((t) => t.name).sort();
const declared = manifest.tools.map((t: { name: string }) => t.name).sort();
check(JSON.stringify(served) === JSON.stringify(declared), `tools match manifest — ${served.join(", ")}`);

// Only build_scenario asks first (the student reviews the values the agent read); everything else is instantly reversible.
const CONFIRMED = new Set(["build_scenario"]);
check(
  manifest.tools.every((t: any) => Boolean(t.confirmation) === CONFIRMED.has(t.name)),
  `confirmation cards only on: ${[...CONFIRMED].join(", ")}`,
);
for (const t of manifest.tools.filter((t: any) => t.confirmation)) {
  const props = Object.keys(t.inputSchema?.properties ?? {});
  const bound = [...JSON.stringify(t.confirmation).matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1].split(".")[0]);
  const missing = [...new Set(bound)].filter((b) => !props.includes(b));
  const actions = JSON.stringify(t.confirmation.root?.footer ?? []);
  check(
    t.confirmation.schemaVersion === 1 && missing.length === 0 && actions.includes('"confirm"') && actions.includes('"cancel"'),
    `${t.name} confirmation: ${bound.length} bindings all in inputSchema, confirm + cancel actions${missing.length ? ` (missing: ${missing.join(", ")})` : ""}`,
  );
}
check((manifest.asr?.vocabulary?.length ?? 0) <= 10, "asr vocabulary is ≤ 10 terms");

const SOCCER =
  "A soccer ball is kicked from the top of a 12 m cliff at 18 m/s, 35° above the horizontal. How far from the base of the cliff does it land?";

// [tool, arguments, optional text the spoken reply must contain, optional expected action]
const calls: Array<[string, Record<string, unknown>, string?, string?]> = [
  ["physics_command", { command: "A 2 kg cart at 3 m/s hits a 1 kg cart at rest" }],
  ["physics_command", { command: "make the blue cart way heavier" }],
  ["physics_command", { command: "why did the red cart bounce back?" }],
  ["physics_command", { command: "what if they stick together?" }],
  ["physics_command", { command: "launch a ball at 20 m/s at 45 degrees" }],
  // Counterexample Engine and Reverse Physics, through the same tool VoiceOS calls.
  ["physics_command", { command: "I think a heavier ball would go farther" }, undefined, "test_claim"],
  ["physics_command", { command: "make it land 50 meters away" }, undefined, "reverse_goal"],
  ["physics_command", { command: "now do it on the moon" }],
  ["physics_command", { command: "put a 5 kilogram block on a 30 degree ramp with friction 0.2" }],
  ["physics_command", { command: "what if the ramp is frictionless" }],
  ["physics_command", { command: "swing a 2 meter pendulum from 20 degrees" }],
  ["physics_command", { command: "now on the moon" }],
  ["physics_command", { command: "open the sandbox" }],
  ["physics_command", { command: "drop 10 balls" }],
  ["get_experiment", {}], // no problem pinned yet: reply is built from the sandbox results
  ["load_problem", { problem: SOCCER }, "43.3"],
  ["get_experiment", {}],
  ["physics_command", { command: "bake me a chocolate cake" }],
  // build_scenario: values the agent extracted itself (no LLM in PhysLab). Same soccer problem → same 43.3 m.
  ["build_scenario", { type: "projectile", speed: 18, angle: 35, height: 12, asked: "range", problemText: SOCCER }, "43.3"],
  // Help with the pinned problem: simulate it, Claude writes a spoken walkthrough from the exact numbers.
  ["physics_command", { command: "can you help me with this question?" }, "43.3"],
  ["build_scenario", { type: "incline", rampAngle: 25, mass: 5, friction: 0.15, length: 3 }],
  ["build_scenario", { type: "collision", mass1: 1200, velocity1: 15, mass2: 900, velocity2: 0, collisionType: "sticky" }, "8.57"],
  ["build_scenario", { type: "pendulum", length: "1.5", gravity: "1.62" }], // card edits can arrive as text
];
// build_scenario must refuse bad values with a speakable reason (never clamp silently).
const rejects: Array<[Record<string, unknown>, string]> = [
  [{ type: "projectile", speed: 20, angle: 120 }, "between 0 and 90"],
  [{ type: "incline", rampAngle: 30, mass: -2 }, "mass"],
  [{ type: "collision", mass1: 2, velocity1: 3 }, "second cart mass"],
];
// Spoken replies must read cleanly aloud: no unit symbols, arrows, markup or leaked placeholders.
const UNSPEAKABLE = /undefined|NaN|null|Infinity|\[object|m\/s|°|²|→|←|≈|×|[{}<>\[\]*#_|~^]/;

for (const [name, args, expect, expectAction] of calls) {
  const label = args.command ? `"${args.command}"` : args.problem ? `"${String(args.problem).slice(0, 40)}…"` : args.type ? `${args.type} ${JSON.stringify({ ...args, type: undefined, problemText: args.problemText ? "…" : undefined })}` : "";
  try {
    const res: any = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text;
    if (res.isError) {
      check(false, `${name} ${label} → ${text}`);
      continue;
    }
    const data = JSON.parse(text);
    const blocks = data._voiceos_glance?.blocks ?? [];
    const iconsOk = blocks.every((b: any) => b.type !== "header" || ICONS.has(b.icon));
    const replyOk = !expect || String(data.reply ?? "").includes(expect);
    const summary = data.reply ?? `${data.results?.type} results${data.problem ? `, problem: ${data.problem.label} = ${data.problem.answer}` : ""}`;
    check(
      blocks.length >= 1 && blocks.length <= 3 && iconsOk && replyOk,
      `${name} ${label} → ${data.action ?? "state"}: ${summary}${expect && !replyOk ? ` (expected reply to contain "${expect}")` : ""}`,
    );
    if (expectAction) {
      const reply = String(data.reply ?? "");
      check(
        data.action === expectAction && reply.trim().length > 0 && !UNSPEAKABLE.test(reply),
        `${label} → action ${data.action} (expected ${expectAction}), speakable reply: "${reply}"${UNSPEAKABLE.test(reply) ? ` (contains "${reply.match(UNSPEAKABLE)?.[0]}")` : ""}`,
      );
    }
    if (name === "get_experiment") {
      const reply = String(data.reply ?? "");
      check(
        reply.trim().length > 0 && !/undefined|NaN|m\/s²/.test(reply) && typeof data.instruction === "string",
        `get_experiment reply is speakable: "${reply}"`,
      );
    }
  } catch (e) {
    check(false, `${name} call failed: ${e}`);
  }
}

for (const [args, expect] of rejects) {
  try {
    const res: any = await client.callTool({ name: "build_scenario", arguments: args });
    const text = String(res.content?.[0]?.text ?? "");
    check(Boolean(res.isError) && text.toLowerCase().includes(expect.toLowerCase()), `build_scenario rejects ${JSON.stringify(args)} → "${text}"`);
  } catch (e) {
    check(String(e).toLowerCase().includes(expect.toLowerCase()), `build_scenario rejects ${JSON.stringify(args)} → ${e}`);
  }
}

await client.close();
process.exit(failed ? 1 : 0);
