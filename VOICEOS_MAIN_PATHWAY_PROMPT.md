# Master prompt — make VoiceOS the main way to talk to PhysLab

> Paste below the line into Claude Code, opened in the folder that contains `physics-sandbox/`.
> Prerequisite: `VOICEOS_SETUP_PROMPT.md` has been run (VoiceOS installed, signed in, integration installed,
> `bun install` done in `physics-sandbox/voiceos-integration/`).

---

Make **VoiceOS the primary voice pathway** for PhysLab. The presenter holds **Left Ctrl + Left Alt** (VoiceOS's Agent
shortcut on the presenter's Windows laptop; check `settings.keyboardShortcuts` in VoiceOS's config, find the entry with `mode: 3`, and
read only that key) and speaks. VoiceOS routes the request to one of our tools, the page animates, and **VoiceOS
speaks the answer back** (its `agentVoiceEnabled` setting must be on). The page's own mic and text box stay as
backups. Work step by step and run commands yourself. Never print VoiceOS config values other than the shortcut
keys.

## What to build

### 1. Integration (`physics-sandbox/voiceos-integration/`, manifest v2.1.0)
- The manifest is named **PhysLab** (v2.1.0). Its id stays `com.terminalx.physicsvoice`, so VoiceOS's server id
  stays `int_dtef7mz8nv_hr`. VoiceOS keeps its own copy of the manifest, so the v2.1.0 change needs a reinstall
  (Apply and verify, step 3).
- **Tools** (the manifest is the source of truth: `server.ts` reads each tool's description from it, and each
  tool still needs a `registerTool` call in `server.ts`):
  - `physics_command {command}`: any experiment in the five labs (projectile, ramp, collision, pendulum,
    sandbox), what-ifs, replay, slow motion, why or how-far questions, switching labs, "simulate this problem" / "simulate
    the problem on my screen" (the page holds the pinned problem), predictions and assumptions for the
    Counterexample Engine ("I think a heavier ball would go farther", "on the Moon it swings faster, right?"), and
    desired outcomes for Reverse Physics ("make it land 50 meters away", "what angle hits 30 meters"). The
    description must tell VoiceOS never to confirm or deny a physics claim from its own knowledge; the page runs
    the experiment and the reply carries the verdict.
  - `load_problem {problem}`: the full text of a textbook or homework problem that the user reads aloud or that
    VoiceOS can see. The page simulates it and returns the computed answer in `reply`.
  - `get_experiment {}`: read-only. Returns the current scene, its results, and the pinned problem with its
    answer, plus a spoken `reply` (the pinned problem's answer, or one sentence about the current results). It
    has no confirmation card.
- **Talk-back:** VoiceOS has no "speak this" field, so the model narrates the tool's JSON. Return
  `{ "reply": "<exact sentence>", "instruction": "Say the reply to the user, as written.", ...data }`. Keep
  `reply` short and speakable (no symbols), and end each acting tool's description with "Then say the reply to
  the user word for word." A run reply ends with the headline result from the solver, e.g. "It lands 40.8
  meters away after 2.88 seconds."
- **Routing:** the tool description is the routing rule. Name the on-screen lab explicitly and list every kind of
  request (new experiment in each lab, what-if, replay, slow motion, why or how-far questions, textbook problems)
  so VoiceOS doesn't answer physics questions from its own knowledge. `load_problem` must tell VoiceOS to pass
  the full problem text with every number, and to fall back to `physics_command` with "simulate the problem on my
  screen" if it can't see the problem.
- **ASR hints:** `"asr": { "vocabulary": [...] }` with at most 10 terms (they count against the host budget).
  Currently: PhysLab, kilogram, momentum, projectile, pendulum, incline, friction, coefficient, newtons,
  sandbox.
- **Do NOT add `intents`** for now. An intent's `response` is only *displayed*, and we want the spoken
  explanation from the normal agent path.
- **Heartbeat:** on startup and every 15 s, `server.ts` POSTs `/api/voiceos/hello` (ignore errors; never
  `console.log`). This tells the web page that VoiceOS has the integration loaded.

### 2. Web server (`physics-sandbox/server.mjs`)
- `POST /api/voiceos/hello` records the time and broadcasts `{type:"voiceos", connected:true}` over SSE.
- Every 10 s, if no hello for 40 s, broadcast `{type:"voiceos", connected:false}`.
- `/api/status` includes `voiceosConnected`.
- `POST /api/voiceos/command` accepts `{command}` or `{problem}`, relays it to **one** tab (the most recently
  focused, from `/api/presence`; the tab keeps its id across reloads), and waits up to 24 s for the result. On
  timeout it sends the tab a `cancel` so an unstarted job is skipped. The integration's fetch waits 27 s, under
  VoiceOS's 30 s tool limit. The tab gives Claude 8 s per VoiceOS command (14 s per text problem) before the
  offline brain answers.
- Claude key: `ANTHROPIC_API_KEY` in `physics-sandbox/.env` (gitignored, loaded on start; a shell variable
  wins). Never print it. Without it, the offline parser runs everything except screenshot reading.

### 3. Web page (`physics-sandbox/public/`)
- **Dock:** the main control is a big "Hold **Ctrl** + **Alt** and talk to VoiceOS" panel with keycaps and a
  live status line. The browser mic is a small backup button. Holding Space for push-to-talk and the text box
  remain.
- **Ctrl + Alt feedback:** while both keys are held in the page, light the keycaps and show a "VoiceOS is
  listening…" caption. On release, show "VoiceOS is thinking…" until the command arrives. After 15 s, show a hint
  instead: "VoiceOS didn't send that to PhysLab — try starting with 'In PhysLab…'". If VoiceOS swallows
  the keys, nothing shows, which is harmless.
- **Status pill:** "VoiceOS connected / VoiceOS offline" from SSE + `/api/status`.
- For VoiceOS commands, label the reply "VoiceOS says" and don't use browser TTS (VoiceOS is speaking).
- Guided demo cards say "Hold Ctrl + Alt and say:".

## Apply and verify
1. `npm test` and `npm run e2e` in `physics-sandbox/`. Then restart the web server (`npm start`).
2. `bun install` in `voiceos-integration/` if `node_modules` is missing.
3. Install the integration into VoiceOS (it keeps its own copy of the manifest, so any manifest change also needs
   a reinstall, and v2.1.0 is a manifest change). On the presenter's laptop (VoiceOS 0.1.43, Windows), "Install
   from folder" is hidden, so use Option B, whether this is a first install or an upgrade from v2.0.0 (the same id
   means the old record is replaced). Ask the user before quitting
   VoiceOS.
   - **Option B (fallback installer):** quit VoiceOS fully (close it, then `Stop-Process -Name VoiceOS`), run
     `node physics-sandbox/tools/add-integration.mjs "%APPDATA%\VoiceOS\config.json" "<abs path>\physics-sandbox\voiceos-integration"`
     from the repo root (it backs up the config and never prints it), and relaunch VoiceOS with
     `%USERPROFILE%\.bun\bin` on PATH.
   - **Option A (builds that show the button):** Settings → Agent Mode → Integrations → Install from folder. To
     upgrade, the user removes the old entry (it may still be listed as PhysicsVoice) and installs it again from
     the folder.
4. The VoiceOS log (`%APPDATA%\VoiceOS\logs\main.log`) shows `Connection settled { serverId: 'int_dtef7mz8nv_hr', state: 'connected' }`.
5. Within about 15 s, the page's pill says "VoiceOS connected".
6. Open exactly one PhysLab tab and run `bun verify.ts` in `voiceos-integration/`. Every line should be ✓,
   covering all five labs, `load_problem` (reply contains 43.3) and `get_experiment`.
7. The user holds Left Ctrl + Left Alt and says these lines. Expect the animation plus a spoken answer each time:
   - Collision: "In PhysLab, a 2 kilogram cart at 3 meters per second hits a 1 kilogram cart at rest" →
     "Make the blue cart way heavier" → "Why did the red cart bounce back?"
   - Projectile: "Launch a ball at 20 meters per second at 45 degrees" → "Now do it on the Moon" → "How far did it
     go?"
   - Ramp: "Put a 5 kilogram block on a 30 degree ramp with friction 0.2" (3.21 m/s²) → "What if the ramp is
     frictionless?" (4.9 m/s²) → "Why is it faster?"
   - Pendulum: "Swing a 2 meter pendulum from 20 degrees" (2.86 s) → "Now on the Moon" (7.03 s)
   - Sandbox: "Open the sandbox" → "Drop 10 balls"
   - Problem on screen: with problem 3.4 from `textbook.html` pasted (Ctrl+V), say "Simulate the problem on my
     screen". It should land 43.3 m from the base.
   - Problem read aloud: read problem 6.2 from `textbook.html`, which should call `load_problem` (8.57 m/s).
     Then "What was the answer?" should call `get_experiment`.
   - Counterexample Engine: with problem 3.4 pinned, "Simulate this problem" → "I think a heavier ball would go farther"
     → three trials side by side, all 43.3 m, verdict disproved, spoken by VoiceOS.
   - Reverse Physics: "Make it land 50 meters away" → speed about 19.7 m/s plus a sensitivity line.
   - Pendulum claim: "Swing a 2 meter pendulum from 20 degrees" → "On the Moon it would swing faster, right?" → 2.86, 4.65 and
     7.03 s, disproved.

   The log should show `Executing custom MCP tool: int_dtef7mz8nv_hr/physics_command` (and `/load_problem`,
   `/get_experiment`). If VoiceOS answers on its own, strengthen the tool description in the manifest, reinstall
   (step 3), and try again.
