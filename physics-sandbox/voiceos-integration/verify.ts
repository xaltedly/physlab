/**
 * Smoke test: talks MCP over stdio to server.ts the way VoiceOS does.
 * Needs the web app running (npm start in ../) AND http://localhost:5173 open in a browser tab.
 *   bun verify.ts
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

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
await client.connect(new StdioClientTransport({ command: process.execPath, args: ["server.ts"], cwd: import.meta.dir }));
check(true, "initialize handshake");

const { tools } = await client.listTools();
const served = tools.map((t) => t.name).sort();
const declared = manifest.tools.map((t: { name: string }) => t.name).sort();
check(JSON.stringify(served) === JSON.stringify(declared), `tools match manifest — ${served.join(", ")}`);

const calls: Array<[string, Record<string, unknown>]> = [
  ["physics_command", { command: "A 2 kg cart at 3 m/s hits a 1 kg cart at rest" }],
  ["physics_command", { command: "make the blue cart way heavier" }],
  ["physics_command", { command: "why did the red cart bounce back?" }],
  ["physics_command", { command: "launch a ball at 20 m/s at 45 degrees" }],
  ["physics_command", { command: "now do it on the moon" }],
  ["get_experiment", {}],
];
for (const [name, args] of calls) {
  try {
    const res: any = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text;
    if (res.isError) {
      check(false, `${name} ${JSON.stringify(args)} → ${text}`);
      continue;
    }
    const data = JSON.parse(text);
    const blocks = data._voiceos_glance?.blocks ?? [];
    const iconsOk = blocks.every((b: any) => b.type !== "header" || ICONS.has(b.icon));
    check(blocks.length >= 1 && blocks.length <= 3 && iconsOk, `${name} ${args.command ? `"${args.command}"` : ""} → ${data.action ?? "state"}: ${data.reply ?? `${data.results?.type} results`}`);
  } catch (e) {
    check(false, `${name} call failed: ${e}`);
  }
}

await client.close();
process.exit(failed ? 1 : 0);
