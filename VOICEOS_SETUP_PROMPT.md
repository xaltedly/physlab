# VoiceOS + PhysLab setup prompt

> Paste everything below the line into Claude Code, opened in the folder that contains `physics-sandbox/`
> (get it from the team repo first). It installs what's missing, runs the checks, and hooks PhysLab
> into VoiceOS. It stops whenever it needs you.

---

You are helping me connect **VoiceOS** to our hackathon demo **PhysLab** (a voice-powered physics laboratory in
`physics-sandbox/`, called PhysicsVoice up to v2). Work step by step, run commands yourself, and stop to ask me whenever a step needs me:
installing an app, signing in, speaking to VoiceOS, or approving changes to VoiceOS's settings.

## Background

- VoiceOS (voiceos.com) is a voice-assistant desktop app for Mac and Windows. Developers extend it with
  **integrations** (shown as **Apps**): a folder with `voiceos.integration.json` (manifest declaring tools)
  and `server.ts` (an MCP server over stdio that VoiceOS launches with `bun server.ts`).
  Docs: https://docs.voiceos.com/integrations/build-with-code
- Our integration lives in `physics-sandbox/voiceos-integration/` (manifest **v2.1.0**, named **PhysLab**). Its
  id is still `com.terminalx.physicsvoice`, so VoiceOS's server id stays **`int_dtef7mz8nv_hr`**; only the name,
  version and routing text changed. It has three tools:
  - `physics_command`: passes the user's words to PhysLab. This covers any of the five labs (projectile,
    ramp, collision, pendulum, sandbox), what-ifs, replay, slow motion, why or how-far questions, switching labs,
    "simulate this problem" / "simulate the problem on my screen", **predictions and assumptions** for the Counterexample
    Engine ("I think a heavier ball would go farther"), and **desired outcomes** for Reverse Physics ("make it
    land 50 meters away").
  - `load_problem`: passes a full textbook word problem. PhysLab simulates it, computes the answer with
    exact formulas, and returns the answer in `reply`.
  - `get_experiment`: read-only. Returns the current scene, its results, and the pinned problem with its answer,
    plus a spoken `reply` (the problem's answer if one is pinned, otherwise one sentence about the current
    results, e.g. "It lands 40.8 meters away after 2.88 seconds, …").
- Run replies from `physics_command` end with the headline result from the exact solver, e.g. "It lands 40.8
  meters away after 2.88 seconds." or "One full swing takes 2.86 seconds."
- `server.ts` reads the tool descriptions from the manifest, so the two can't drift apart.
- How a command flows:
  `VoiceOS → server.ts (MCP) → POST localhost:5173/api/voiceos/command → web server relays over SSE to the open
  PhysLab tab → tab interprets (Claude or offline parser), animates, posts the result back → VoiceOS speaks
  the reply and shows a result card.` **The PhysLab tab must be open** or tools return
  "PhysLab isn't open in a browser".
- `physics_command` and `load_problem` deliberately have **no confirmation card**. Running a simulation is instantly reversible,
  like play/pause, which the VoiceOS docs treat as reads. If VoiceOS's validator rejects that, add a confirmation
  card that binds `{{command}}` (or `{{problem}}` for `load_problem`).
- Known VoiceOS issues, already worked around:
  1. `bunx @voiceos/integration-sdk init/validate` 404s, because the SDK isn't on npm. We don't need it; `verify.ts`
     checks the manifest rules we rely on.
  2. Some Windows builds (e.g. v0.1.43) hide **Install from folder**. Step 6 has a fallback
     (`physics-sandbox/tools/add-integration.mjs`) that adds the install record to VoiceOS's config, with a backup.
- **Presenter's laptop:** VoiceOS 0.1.43 on Windows, which hides "Install from folder". Use **Option B** in
  Step 6. Whether an older version (v2.0.0, named PhysicsVoice) is installed there or nothing is, run the same
  Option B steps: the manifest is now v2.1.0, and the installer replaces any old record with the same id.
- VoiceOS's Agent shortcut on that laptop is **Left Ctrl + Left Alt**.

## Step 1: Prerequisites

Check `node` (v22.12+, as `physics-sandbox/package.json` requires), `git`, `bun`, and that Chrome or Edge is
installed (the page's mic and the e2e test need one of them). If Bun is missing, install it:
- Windows: `powershell -c "irm bun.sh/install.ps1 | iex"` → `%USERPROFILE%\.bun\bin\bun.exe`
- Mac: `curl -fsSL https://bun.sh/install | bash` → `~/.bun/bin/bun`

If the shell can't find `bun` yet, use the full path and tell me to restart my terminal (and VoiceOS) later.

## Step 2: VoiceOS app (I do this)

Check whether VoiceOS is installed. Verify the paths instead of assuming them:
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

`bun install` in `voiceos-integration/` is required. It installs the MCP SDK and zod that `server.ts` and
`verify.ts` import. Without it, VoiceOS can't start the integration.

## Step 4: Run PhysLab

Optional: to use Claude as the brain, ask me for my Anthropic API key and have me put it in
`physics-sandbox/.env` (gitignored) as a single line `ANTHROPIC_API_KEY=sk-ant-...`. You can create the file, but
don't print, echo or commit the key. The server loads that file on start, and a key already set in the shell
wins. Without a key, the offline parser handles commands and text problems, but screenshots can't be read.

From `physics-sandbox/`, start the web app in the background with `npm start`. It prints
`PhysLab running at http://localhost:5173` and `Claude: ON` or `Claude: OFF`. Then tell me to open
**http://localhost:5173** in Chrome or Edge and keep that tab open. Optionally, I can also open
**http://localhost:5173/textbook.html** in a second window for the problem tests.

## Step 5: Verify

From `physics-sandbox/voiceos-integration/`, run `bun verify.ts` (needs the tab open). Every line must start
with ✓. It runs the demo script through MCP exactly as VoiceOS would, covering all five labs, `load_problem`
with textbook problem 3.4 (the reply must contain 43.3), and `get_experiment`. The tab should animate each
command. Fix any ✗ before continuing. Also run `npm test` (unit tests) and `npm run e2e` (headless browser;
needs Chrome or Edge installed) in `physics-sandbox/`.

## Step 6: Install the integration into VoiceOS

**Option A (preferred, needs me):** Ask me to open VoiceOS → **Settings → Agent Mode → Integrations → Install
from folder** (also check the sidebar **Apps** section: Official / My Apps / Custom). I pick
`physics-sandbox/voiceos-integration` and accept the "Nobody at VoiceOS checked this" warning.

**Option B (button missing; the path on VoiceOS 0.1.43 for Windows, for a first install or an upgrade):** Ask my
permission first, because it quits VoiceOS and edits its config. Then:
1. Quit VoiceOS fully (Windows: graceful close, then `Stop-Process -Name VoiceOS`; Mac: `osascript -e 'quit app "VoiceOS"'`).
2. Windows (Command Prompt, from the folder that contains `physics-sandbox/`):
   `node physics-sandbox/tools/add-integration.mjs "%APPDATA%\VoiceOS\config.json" "<abs path>\physics-sandbox\voiceos-integration"`
   (in PowerShell use `"$env:APPDATA\VoiceOS\config.json"`). On a Mac, pass the config path from Step 2 and the
   absolute path to `physics-sandbox/voiceos-integration`. It writes a `.backup-before-physicsvoice` copy first
   and prints only the server id and backup path.
3. Relaunch VoiceOS. If it says no signed-in owner was found: I open VoiceOS, sign in, quit it, and you retry.
4. Continue with Step 7 to confirm the connection.

**Already installed an older version?** The manifest is now **v2.1.0** (renamed to PhysLab, with routing text for
claims and goals; v2.0.0 added `load_problem`). VoiceOS keeps its own copy of the manifest, so a manifest change
does not take effect until you reinstall. The id is unchanged, so the server id stays `int_dtef7mz8nv_hr` and the
reinstall replaces the old entry. Use whichever option you used before. With Option A, I remove the old entry
(it may still be listed as PhysicsVoice) and install it from the folder again. With Option B, ask my
permission, quit VoiceOS fully, re-run the `add-integration.mjs` command above (it replaces the old record and
makes a new backup), and relaunch. Afterwards, VoiceOS should list three tools.

Never print or paste config.json contents: they include my account details.

## Step 7: Confirm VoiceOS connected

Search VoiceOS's main log for the server id **`int_dtef7mz8nv_hr`** (from manifest id `com.terminalx.physicsvoice`)
and look for `Connection settled { serverId: 'int_dtef7mz8nv_hr', state: 'connected' }`.
- Windows: `%APPDATA%\VoiceOS\logs\main.log`
- Mac: probably `~/Library/Logs/VoiceOS/main.log` (search for `main.log` if not)

Print only the matching lines, not the whole log. Then, with the PhysLab tab open, the top-bar pill should
say **VoiceOS connected** within about 15 s (the integration's heartbeat).

## Step 8: Test with my voice (I do this)

With the PhysLab tab visible, I hold **Left Ctrl + Left Alt** and say to VoiceOS (start with "In PhysLab, …" if
VoiceOS answers on its own):

Collision
1. "A 2 kilogram cart at 3 meters per second hits a 1 kilogram cart at rest." → momentum stays at 6.
2. "Make the blue cart way heavier." → the red cart bounces back.
3. "Why did the red cart bounce back?" → spoken explanation with numbers, slow-mo replay.
4. "What if they stick together?"

Projectile
5. "Launch a ball at 20 meters per second at 45 degrees." → reply ends "It lands 40.8 meters away after 2.88
   seconds." → "Now do it on the Moon." → "How far did it go?" → "Make it heavier." (explains that mass doesn't
   change the path)

Ramp
6. "Put a 5 kilogram block on a 30 degree ramp with friction 0.2." → acceleration 3.21 m/s².
7. "What if the ramp is frictionless?" → 4.9 m/s², reply ends "It reaches the bottom at 6.26 meters per
   second." Then "Why is it faster?"

Pendulum
8. "Swing a 2 meter pendulum from 20 degrees." → period 2.86 s. "Now on the Moon." → 7.03 s.

Sandbox
9. "Open the sandbox." → "Drop 10 balls."

Counterexample Engine and Reverse Physics (new in v2.1.0)
- With problem 3.4 pinned: "Simulate this problem." → lands 43.3 m. Then "I think a heavier ball would go farther." → three
  trials side by side (masses such as 0.1, 1 and 10 kg), all land at 43.3 m, and the verdict is disproved.
- "Make it land 50 meters away." → the speed changes to about 19.7 m/s, and the reply includes a sensitivity line.
- "Swing a 2 meter pendulum from 20 degrees." → "On the Moon it would swing faster, right?" → periods 2.86, 4.65 and 7.03 s;
  disproved, it swings slower.
- If VoiceOS answers these from its own knowledge ("Yes, heavier objects…") instead of calling
  `physics_command`, the old manifest is probably still installed: reinstall per Step 6.

Textbook problems (open `http://localhost:5173/textbook.html` in a second window)
10. Copy problem 3.4 and press Ctrl+V on the PhysLab page. Then say "Simulate the problem on my screen." →
    `physics_command`. The ball lands 43.3 m from the base, and the answer is highlighted.
11. Read problem 6.2 aloud: "A 1200 kilogram car travelling at 15 meters per second rear-ends a 900 kilogram car
    that is stopped at a traffic light. The two cars lock together. What is their speed just after the
    collision?" → `load_problem`, answer 8.57 m/s. Other answers: 4.7 is 4.11 m/s and 9.1 is 6.05 s.
12. "What was the answer to the problem?" or "What's the period right now?" → `get_experiment`.

The log should show `Executing custom MCP tool: int_dtef7mz8nv_hr/physics_command` (or `/load_problem`,
`/get_experiment`), and the tab's history should tag each line as VoiceOS. If VoiceOS answers on its own instead
of calling the tool, strengthen the tool `description` (it's the routing rule) in the manifest, which
`server.ts` reads, and then reinstall (see Step 6).

Troubleshooting: if the web app isn't running, start it (Step 4). If the tab isn't open, or was opened before
the server restarted, open or reload it. If VoiceOS can't find `bun`, restart VoiceOS. On a manifest validation
error, read the log lines around it. If VoiceOS sends only the old tools, the v1 manifest is still installed:
reinstall per Step 6. If `bun install` wasn't run in `voiceos-integration/`, run it there. Keep **one** PhysLab tab open. Commands go only to the most recently focused tab,
but extra tabs are confusing during a demo. VoiceOS works in any browser, but the page's own mic needs Chrome
or Edge.

Tested: Option B on VoiceOS 0.1.43 (Windows) → `Connection settled { serverId: 'int_dtef7mz8nv_hr', state: 'connected' }`.

## Rules for editing the integration later

- A tool's `description` is its routing rule: what it does and when to use it. Edit it in the manifest only.
  `server.ts` reads descriptions from there, but a new tool still needs a `registerTool` call in `server.ts`.
- Acting tools need a `confirmation` card; pure reads must not have one. Every `{{binding}}` must be an
  `inputSchema` property.
- Return data for the model in the JSON plus 1–3 glance blocks. Header icons must be from the allowlist:
  calendar clock timer bed car mail message music sun moon cloud rain star folder file globe pin phone person
  heart bolt check x mic note list battery chart dollar home wifi coffee plane sparkle.
- Never `console.log` in `server.ts` (stdout is the MCP channel). Use `console.error`.
- After editing `server.ts`, hit the integration's Reload button (or restart VoiceOS). After editing the manifest,
  bump its `version`, then reinstall: with Option B, re-run `add-integration.mjs` with VoiceOS quit; with
  Option A, reinstall from the folder. VoiceOS keeps its own copy.
- Keep tools well under 30 s. Timeouts nest: for VoiceOS jobs the tab gives Claude 8 s per command and 14 s per
  text problem (20 s per screenshot) before the offline brain answers, the relay waits up to 24 s, and the tool's
  fetch times out at 27 s. After a network failure or two Claude timeouts in a row, the tab skips Claude for 30 s.

When everything works, give me a short summary: what's installed, where things live, how to start the app,
and what I said to test it.
