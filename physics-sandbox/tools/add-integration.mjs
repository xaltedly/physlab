// Fallback installer for VoiceOS builds without "Install from folder".
// Adds a local-folder integration record to VoiceOS's config.json (backing it up first).
// Usage: node tools/add-integration.mjs "<path to VoiceOS config.json>" "<integration folder>"
// Only run this with VoiceOS fully quit. Never prints config contents (they include account details).
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";

const [configPath, dirArg] = process.argv.slice(2);
if (!configPath || !dirArg) throw new Error("Usage: node add-integration.mjs <path to VoiceOS config.json> <integration folder>");
const dirPath = resolve(dirArg);
const cfg = JSON.parse(readFileSync(configPath, "utf8"));
const manifest = JSON.parse(readFileSync(join(dirPath, "voiceos.integration.json"), "utf8"));

const owner = cfg.installedIntegrationsSyncedOwner;
if (!owner) throw new Error("No signed-in owner found in config (installedIntegrationsSyncedOwner). Sign in to VoiceOS, quit it, and try again.");

const configValues = {};
for (const f of [...(manifest.auth?.fields ?? []).map((x) => ({ name: x.key, default: x.default })), ...(manifest.preferences ?? [])]) {
  if (f.default !== undefined && f.default !== "") configValues[f.name] = String(f.default);
}

const record = {
  manifest,
  dirPath,
  ownerUserId: owner,
  enabled: true,
  installedAt: new Date().toISOString(),
  source: "local-folder",
  serverId: serverIdFor(manifest.id),
  configValues,
};

const records = Array.isArray(cfg.installedIntegrations) ? cfg.installedIntegrations : [];
cfg.installedIntegrations = [...records.filter((r) => r.manifest?.id !== manifest.id), record];
delete cfg.installedIntegrationsSyncedOwner; // force a re-sync on next launch

const backup = `${configPath}.backup-before-${manifest.id.split(".").pop()}`;
copyFileSync(configPath, backup);
writeFileSync(configPath, JSON.stringify(cfg, null, "\t"));
console.log(`Added ${manifest.name} (${manifest.id}) as ${record.serverId}. Backup: ${backup}`);

export function serverIdFor(id) {
  const digest = createHash("sha256").update(id).digest("base64url").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 13);
  return `int_${digest}`;
}
