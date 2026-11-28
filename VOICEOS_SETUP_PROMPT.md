# VoiceOS + PhysicsVoice setup prompt

> Paste everything below the line into Claude Code, opened in the folder that contains `physics-sandbox/`
> (get it from the team repo first). It installs what's missing, runs the checks, and hooks PhysicsVoice
> into VoiceOS. It stops whenever it needs you.

---

You are helping me connect **VoiceOS** to our hackathon demo **PhysicsVoice** (a voice-driven physics lab in
`physics-sandbox/`). Work step by step, run commands yourself, and stop to ask me whenever a step needs me:
installing an app, signing in, speaking to VoiceOS, or approving changes to VoiceOS's settings.

## Background

- VoiceOS (voiceos.com) is a voice-assistant desktop app for Mac and Windows. Developers extend it with
  **integrations** (shown as **Apps**): a folder with `voiceos.integration.json` (manifest declaring tools)
  and `server.ts` (an MCP server over stdio that VoiceOS launches with `bun server.ts`).
  Docs: https://docs.voiceos.com/integrations/build-with-code
- Our integration lives in `physics-sandbox/voiceos-integration/` and has two tools:
  - `physics_command` — passes the user's words ("make the blue cart way heavier") to PhysicsVoice.
  - `get_experiment` — read-only; returns the current results.
- How a command flows:
  `VoiceOS → server.ts (MCP) → POST localhost:5173/api/voiceos/command → web server relays over SSE to the open
  PhysicsVoice tab → tab interprets (Claude or offline parser), animates, posts the result back → VoiceOS speaks
  the reply and shows a result card.` **The PhysicsVoice tab must be open** or tools return
  "PhysicsVoice isn't open in a browser".
- `physics_command` deliberately has **no confirmation card**: running a simulation is instantly reversible,
  like play/pause, which the VoiceOS docs treat as reads. If VoiceOS's validator rejects that, add a confirmation
  card that binds `{{command}}`.
- Known VoiceOS issues, already worked around:
  1. `bunx @voiceos/integration-sdk init/validate` 404s — the SDK isn't on npm. We don't need it; `verify.ts`
     checks the manifest rules we rely on.
  2. Some Windows builds (e.g. v0.1.43) hide **Install from folder**. Step 6 has a fallback
     (`physics-sandbox/tools/add-integration.mjs`) that adds the install record to VoiceOS's config, with a backup.

## Step 1: Prerequisites

Check `node` (v18+), `git`, and `bun`. If Bun is missing, install it:
- Windows: `powershell -c "irm bun.sh/install.ps1 | iex"` → `%USERPROFILE%\.bun\bin\bun.exe`
- Mac: `curl -fsSL https://bun.sh/install | bash` → `~/.bun/bin/bun`

If the shell can't find `bun` yet, use the full path and tell me to restart my terminal (and VoiceOS) later.

## Step 2: VoiceOS app (I do this)

Check whether VoiceOS is installed — verify the paths, don't assume:
- Windows: `C:\Program Files\VoiceOS\VoiceOS.exe` (also check `%LOCALAPPDATA%\Programs`), config `%APPDATA%\VoiceOS\config.json`
- Mac: `/Applications/VoiceOS.app`, config under `~/Library/Application Support/VoiceOS/`

If missing, tell me to download it from https://www.voiceos.com/download, sign in, and finish onboarding.
Wait for me to confirm. If Bun was installed *after* VoiceOS last started, I must fully quit and reopen VoiceOS
so it can find `bun`.

## Step 3: Install dependencies

```
cd physics-sandbox && npm install
cd voiceos-integration && bun install
```

## Step 4: Run PhysicsVoice

From `physics-sandbox/`, start the web app in the background: `npm start`. It prints
`PhysicsVoice running at http://localhost:5173`. Optional: set `ANTHROPIC_API_KEY` first to use Claude as the
brain; without it the offline parser handles everything. Then tell me to open **http://localhost:5173** in
Chrome or Edge and keep that tab open.

## Step 5: Verify

From `physics-sandbox/voiceos-integration/`, run `bun verify.ts` (needs the tab open). Every line must start
with ✓; it runs the demo script through MCP exactly as VoiceOS would, and the tab should animate each command.
Fix any ✗ before continuing. Also run `npm test` in `physics-sandbox/`.

## Step 6: Install the integration into VoiceOS

**Option A (preferred, needs me):** Ask me to open VoiceOS → **Settings → Agent Mode → Integrations → Install
from folder** (also check the sidebar **Apps** section: Official / My Apps / Custom). I pick
`physics-sandbox/voiceos-integration` and accept the "Nobody at VoiceOS checked this" warning.

**Option B (button missing):** Ask my permission first — it quits VoiceOS and edits its config. Then:
1. Quit VoiceOS fully (Windows: graceful close, then `Stop-Process -Name VoiceOS`; Mac: `osascript -e 'quit app "VoiceOS"'`).
2. `node physics-sandbox/tools/add-integration.mjs "<VoiceOS config.json>" "<absolute path to physics-sandbox/voiceos-integration>"`
   (it writes a `.backup-before-physicsvoice` copy first).
3. Relaunch VoiceOS. If it says no signed-in owner was found: I open VoiceOS, sign in, quit it, and you retry.

Never print or paste config.json contents — they include my account details.

## Step 7: Confirm VoiceOS connected

Search VoiceOS's main log for the server id **`int_dtef7mz8nv_hr`** (from manifest id `com.terminalx.physicsvoice`)
and look for `Connection settled ... state: 'connected'`.
- Windows: `%APPDATA%\VoiceOS\logs\main.log`
- Mac: probably `~/Library/Logs/VoiceOS/main.log` (search for `main.log` if not)

## Step 8: Test with my voice (I do this)

With the PhysicsVoice tab visible, I say to VoiceOS:
1. "A 2 kilogram cart at 3 meters per second hits a 1 kilogram cart at rest."
2. "Make the blue cart way heavier." → the red cart bounces back.
3. "Why did the red cart bounce back?" → spoken explanation with numbers, slow-mo replay.
4. "What if they stick together?"
5. "Launch a ball at 20 meters per second at 45 degrees." → "Now do it on the Moon."
6. "What's the range right now?" → should use `get_experiment`.

The log should show `Executing custom MCP tool: int_dtef7mz8nv_hr/physics_command`, and the tab's history should
tag each line "🗣 VoiceOS". If VoiceOS answers on its own instead of calling the tool, strengthen the tool
`description` (it's the routing rule) in **both** the manifest and `server.ts`.

Troubleshooting: web app not running · tab not open (or opened before the server restarted — reload it) ·
VoiceOS can't find `bun` (restart VoiceOS) · manifest validation error (read the log lines around it).
Keep exactly **one** PhysicsVoice tab open: every open tab receives VoiceOS commands. VoiceOS works in any
browser, but the page's own mic button needs Chrome or Edge.

Tested: Option B on VoiceOS 0.1.43 (Windows) → `Connection settled { serverId: 'int_dtef7mz8nv_hr', state: 'connected' }`.

## Rules for editing the integration later

- A tool's `description` is its routing rule: what it does and when to use it. Keep manifest and server.ts in sync.
- Acting tools need a `confirmation` card; pure reads must not have one. Every `{{binding}}` must be an
  `inputSchema` property.
- Return data for the model in the JSON plus 1–3 glance blocks. Header icons must be from the allowlist:
  calendar clock timer bed car mail message music sun moon cloud rain star folder file globe pin phone person
  heart bolt check x mic note list battery chart dollar home wifi coffee plane sparkle.
- Never `console.log` in `server.ts` (stdout is the MCP channel) — use `console.error`.
- After editing `server.ts`, hit the integration's Reload button (or restart VoiceOS). After editing the manifest
  with Option B, re-run `add-integration.mjs` — VoiceOS keeps its own copy.
- Keep tools well under 30 s. The relay waits up to 15 s for the tab; the tool's fetch times out at 18 s.

When everything works, give me a short summary: what's installed, where things live, how to start the app,
and what I said to test it.
