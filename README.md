# physlab: PhysLab

PhysLab is a voice-powered virtual laboratory that challenges your understanding of physics, built for the
Terminal X26 hackathon (theme: web apps that integrate VoiceOS). A student opens a physics question and says
"Simulate this." You hold **Left Ctrl + Left Alt** and talk to VoiceOS, and the lab turns the question into an
interactive simulation with exact formulas, the highlighted answer and the worked solution. Then you can change
variables, see the forces and compare outcomes by voice:

- **Counterexample Engine.** State an assumption ("I think a heavier ball would go farther") and PhysLab designs a
  controlled experiment to test it: one variable at three levels, everything else held constant. It runs the
  trials side by side and gives a verdict (Confirmed, Disproved or Partly true) with a sensitivity figure.
- **Reverse Physics.** Describe the outcome you want ("make it land 50 meters away") and a constrained optimizer
  finds the parameters, makes the smallest change that works, and says which knob matters most.
- **Sketch to Reality.** Press **Sketch to Reality** (or say "open the whiteboard"), draw a ramp and a block with the
  pen (or the Ramp/Block/Ball/Ground/Arrow tools), and press **Done**. The board measures the drawing on its grid
  (1 square = 0.25 m): the ramp angle and the block's distance to the bottom come from what you drew. The app then
  waits for the physical details. Say "make this a two-kilogram block with a friction coefficient of 0.2 and bring it
  to life" and the rough lines straighten into a clean ramp and block, the force vectors appear, and the real ramp
  simulation takes over. Follow-ups such as "now on the Moon" or "make it frictionless" work as usual. Sketches it
  can't use (no ramp, a ball on a ramp, a block off the ramp, an uphill push) get a reason instead of a guess. A ball
  with a launch arrow becomes a projectile. Press **Example** for a ready-made sketch. Code: `public/sketchrec.js`
  (recognition and interpretation), `public/sketchpad.js` (whiteboard and transformation), `test/sketch.test.mjs`.

Claude only turns words into a validated scene, claim or goal; it never does the physics, designs the experiment
or picks the verdict. If Claude is slow or unavailable, offline engines take over. The app was called PhysicsVoice
up to v2; technical ids (`physics-sandbox/`, the VoiceOS integration id `com.terminalx.physicsvoice`, server id
`int_dtef7mz8nv_hr`) keep the old name.

**Prerequisites:** Node 22.12+, Chrome or Edge (the page's mic and the e2e test need one of them), and Bun only if
you connect VoiceOS (it runs the integration).

## Run it

```bash
cd physics-sandbox
npm install
```

Optional, to use Claude as the brain: create `physics-sandbox/.env` (gitignored) containing

```
ANTHROPIC_API_KEY=sk-ant-...
```

A key already set in the shell takes precedence. Without a key, the offline parser handles typed and spoken
commands and text problems, but it can't read screenshots.

```bash
npm start                # PhysLab running at http://localhost:5173
```

Open **http://localhost:5173** in Chrome or Edge and keep **one** PhysLab tab open. VoiceOS commands go to
the most recently focused tab. The browser mic also needs Chrome or Edge.

### Hook up VoiceOS

Follow [`VOICEOS_SETUP_PROMPT.md`](VOICEOS_SETUP_PROMPT.md) (paste it into Claude Code). In short:

```bash
cd physics-sandbox/voiceos-integration
bun install
bun verify.ts            # web app running + tab open; every line should start with ✓
```

Then install `physics-sandbox/voiceos-integration` into VoiceOS. The manifest is **v2.1.0**, named **PhysLab**,
with three tools (`physics_command`, `load_problem`, `get_experiment`). Its id is unchanged
(`com.terminalx.physicsvoice`), so VoiceOS keeps the same server id, `int_dtef7mz8nv_hr`.

**The manifest changed from v2.0.0 to v2.1.0, so re-install it.** VoiceOS keeps its own copy of the manifest, so
the new name and the routing text for claims and goals only take effect after a reinstall. Because the id is the
same, the reinstall replaces the old record; it doesn't add a second integration. The same steps work for a first
install. On the presenter's laptop (VoiceOS 0.1.43, Windows), "Install from folder" is hidden, so use **Option B**,
the fallback installer:

1. Quit VoiceOS fully: close it, then make sure no process is left (PowerShell: `Stop-Process -Name VoiceOS`).
2. From the repo root, in Command Prompt:

   ```
   node physics-sandbox/tools/add-integration.mjs "%APPDATA%\VoiceOS\config.json" "<abs path>\physics-sandbox\voiceos-integration"
   ```

   In PowerShell, write the first path as `"$env:APPDATA\VoiceOS\config.json"`. The script backs up the config
   (`config.json.backup-before-physicsvoice`) and never prints it. If it says no signed-in owner was found, open
   VoiceOS, sign in, quit it fully, and run it again.
3. Relaunch VoiceOS. If Bun was installed after VoiceOS last started, VoiceOS must be started fresh so it can find
   `bun` (`%USERPROFILE%\.bun\bin` on its PATH).
4. Confirm both:
   - `%APPDATA%\VoiceOS\logs\main.log` contains
     `Connection settled { serverId: 'int_dtef7mz8nv_hr', state: 'connected' }`.
   - With the app open, the top-bar pill turns to **VoiceOS connected** within about 15 s.

The VoiceOS Agent shortcut is **Left Ctrl + Left Alt**. Never paste or print `config.json`; it holds account
details.

On a VoiceOS build that shows it, Option A also works: Settings → Agent Mode → Integrations → Install from
folder (to upgrade, remove the old entry first, then install from the folder again). Whenever the manifest
changes, repeat whichever option you used: VoiceOS keeps its own copy, and `add-integration.mjs` replaces the old
record.

## What you can do

### Features at a glance

- **Simulate this.** Pin a textbook problem (paste, drop, snap from screen, or voice) and say "Simulate this problem" or
  "Simulate the problem on my screen". (A bare "Simulate this" needs Claude; the offline parser looks for the word
  "problem".) The lab sets it up, runs it with exact formulas and highlights the answer.
- **Counterexample Engine** (`public/experiments.js`). Say a prediction or assumption and PhysLab designs a
  controlled experiment: the variable in your claim at three levels (for example 0.1, 1 and 10 kg), every other
  variable held constant and listed. It runs the trials with the exact solver and returns a verdict (Confirmed,
  Disproved or Partly true), the measured values and an elasticity ("a 1 % change in mass changes the range by
  0 %").
- **Reverse Physics** (`public/reverse.js`). Describe the outcome you want and an optimizer finds the settings:
  bounded 1-D search (sampling, then bisection or golden-section), or Nelder–Mead for two variables with a penalty
  for changing more than needed. Every candidate stays inside the lab's ranges. The reply includes the sensitivity
  from central finite differences ("each extra meter per second adds about 4 meters").
- **Side-by-side comparisons** (`public/compare.js`). Trial panels animated on one clock and drawn to one scale, a
  bar chart of the measured outcome, a verdict stamp, and an experiment card ("Your idea", "Changed", "Kept the
  same", the trial table, "Why") or a goal card ("Goal reached" or "Closest possible", old → new values, "How
  sensitive").
- **Live force diagrams** in every exact lab: weight, normal force, friction and net force on the ramp, tension and
  the restoring component on the pendulum, weight and velocity on the projectile, equal and opposite contact forces
  in collisions.
- **What-ifs and why-questions** from v2 still work everywhere ("Now do it on the Moon", "Why is it faster?"), with
  the previous run kept as a dashed ghost.

### Example voice lines

| Feature | Try saying | What happens (solver values from `physics.js`) |
|---|---|---|
| Simulate | "Simulate this problem" (problem 3.4 pinned) | The ball leaves a 12 m cliff at 18 m/s and 35° and lands 43.3 m from the base |
| Counterexample | "I think a heavier ball would go farther" | Three masses, same 43.3 m landing point: disproved |
| Counterexample | "A heavier block slides down faster, right?" (5 kg, 30°, μ = 0.2 ramp) | Every mass accelerates at 3.21 m/s²: disproved |
| Counterexample | "On the Moon it would swing faster, right?" (2 m pendulum, 20°) | Periods 2.86 s (Earth), 4.65 s (Mars), 7.03 s (Moon): disproved, it swings slower |
| Reverse Physics | "Make it land 50 meters away" (from problem 3.4) | Speed about 19.7 m/s with the angle and height unchanged |
| Reverse Physics | "What angle hits 30 meters?", "Give me a period of exactly 2 seconds", "Make it go as far as possible" | The optimizer changes the named or default knob and reports the sensitivity |

The trial levels and the exact wording of verdicts and replies come from the engines; check them in the running
app before quoting them.

### Five labs

Tabs across the top:

| Lab | Try saying |
|---|---|
| Projectile | "Launch a ball at 20 meters per second at 45 degrees", "Now do it on the Moon", "How far did it go?" |
| Ramp (incline) | "Put a 5 kilogram block on a 30 degree ramp with friction 0.2", "What if the ramp is frictionless?", "Why is it faster?" |
| Collision | "A 2 kilogram cart at 3 meters per second hits a 1 kilogram cart at rest", "Make the blue cart way heavier", "What if they stick together?" |
| Pendulum | "Swing a 2 meter pendulum from 20 degrees", "Now on the Moon", "What's the period?" |
| Sandbox | "Open the sandbox", "Drop 10 balls" (live Matter.js world, which you can drag with the mouse; its numbers are qualitative) |

Gravity presets everywhere: Earth 9.81, Moon 1.62, Mars 3.71, Jupiter 24.79 m/s². Out-of-range values are
clamped (masses go down to 0.01 kg, ramp and pendulum lengths down to 0.1 m), and the reply says so. The offline
parser converts km/h, mph, cm, mm and grams to SI units. "Make it heavier" in the projectile lab explains that
mass doesn't change the path.

Every run reply ends with the headline result from the exact solver, for example "It lands 40.8 meters away
after 2.88 seconds", "It reaches the bottom at 5.06 meters per second" or "One full swing takes 2.86 seconds".

**Textbook problems, four ways in.** The problem is pinned on the right. Its answer is computed by our formulas
and highlighted when the animation lands, and "Show working" lists the substituted steps.

1. **Paste**: press Ctrl+V anywhere (text or a screenshot), or use the **Type or paste** dialog (Ctrl+Enter
   submits it).
2. **Drop**: drag a screenshot or `.txt` file onto the stage.
3. **Snap from screen**: capture one frame of another window, such as a PDF, and Claude vision transcribes it.
4. **Voice**: "Simulate the problem on my screen" runs the pinned problem. VoiceOS can also read a problem aloud
   into the `load_problem` tool.

Screenshots and snaps need the API key. Text problems always work offline. `public/textbook.html` (the **Sample
problems** link) has four original practice problems with copy buttons: 3.4 projectile (43.3 m), 4.7 ramp
(4.11 m/s), 6.2 collision (8.57 m/s) and 9.1 pendulum on the Moon (6.05 s).

**Ways to talk to it:**

- **VoiceOS** (primary): hold **Left Ctrl + Left Alt** and speak. The keycaps light up, the page shows "VoiceOS is
  listening… / thinking…", and VoiceOS speaks the reply. The pill shows "VoiceOS connected" based on a 15 s
  heartbeat.
- **Browser mic** (backup): hold **Space** or the mic button. The live transcript appears in the dock. When a
  button, tab or chip has keyboard focus, Space presses it instead.
- **Typing**: use the text box, the example chips for the current lab, or the guided demo's Run button.
- **Keys**: R replays, S toggles slow motion, M mutes.
- **Deep links** (for screenshots and rehearsal): `?cmd=<command>` (repeatable), `?problem=3.4`, `?tour=4`
  (open the guided demo at step 4), `?seek=0.5` (freeze at 50 % of the run; doesn't join the VoiceOS bridge).

## Test

```bash
cd physics-sandbox
npm test                 # unit tests: every solver vs hand-checked numbers, offline parser, problems, answers
npm run e2e              # headless Chrome/Edge: every lab, chip, sample problem, tour step, VoiceOS bridge,
                         # layouts; fails on any console error. Screenshots in test/screenshots/
npm run e2e -- --claude  # same, using the key from .env (slower, costs a few cents)

cd voiceos-integration
bun verify.ts            # MCP smoke test as VoiceOS would call it (needs npm start + the tab open)
```

The e2e test starts its own server on port 5199. Set `BROWSER_PATH` if Chrome or Edge isn't in a standard
location.

## Demo script

The 2-minute pitch is in [`PITCH.md`](PITCH.md). Its headline: a student's incorrect assumption gets disproven by
an automatically generated experiment.

1. With problem 3.4 pinned: "Simulate this problem." → lands 43.3 m from the base.
2. "I think a heavier ball would go farther." → three trials (0.1, 1, 10 kg) side by side, all land at 43.3 m →
   Disproved.
3. "Make it land 50 meters away." → speed about 19.7 m/s, plus the sensitivity line.
4. "Swing a 2 meter pendulum from 20 degrees." → "On the Moon it would swing faster, right?" → 2.86 / 4.65 / 7.03 s →
   Disproved. (Or the ramp: "Put a 5 kilogram block on a 30 degree ramp with friction 0.2." → "A heavier block
   slides down faster, right?" → 3.21 m/s² for every mass.)

Click **Guided demo** in the app to step through the full 12-step tour (`TOUR` in `public/app.js`). Each card has a
Run button as a backup for voice. Open `http://localhost:5173/textbook.html` in a second window next to the app, so
there's a real problem on screen.

1. "Simulate the problem on my screen" → textbook problem 3.4 is pinned. The ball flies off a 12 m cliff, and the
   answer is highlighted: it lands 43.3 m from the base.
2. "I think a heavier ball would go farther" → Counterexample Engine: three masses side by side, same range,
   Disproved.
3. "Make it land 50 meters away" → Reverse Physics finds the launch speed (about 19.7 m/s) and the sensitivity.
4. "Now do it on the Moon" → the Earth throw stays as a dashed line for comparison.
5. "Put a 5 kilogram block on a 30 degree ramp with friction 0.2" → live free-body diagram and energy bars;
   a = 3.21 m/s².
6. "A heavier block slides down faster, right?" → every mass accelerates at 3.21 m/s²: Disproved.
7. "A 2 kilogram cart at 3 meters per second hits a 1 kilogram cart at rest" → total momentum stays at 6.
8. "Make the blue cart way heavier" → the red cart bounces backward.
9. "Why did the red cart bounce back?" → explained with real numbers and replayed in slow motion.
10. "Make the red cart stop dead" → Reverse Physics picks the blue cart's mass (in an elastic collision the red
    cart stops when the masses are equal, so expect 2 kg).
11. "Swing a 2 meter pendulum from 20 degrees" → exact period 2.86 s.
12. "On the Moon it would swing faster, right?" → Disproved: weaker gravity means a longer period (7.03 s on the
    Moon).

The v2 lines still work outside the tour: "How far did it go?", "What if the ramp is frictionless?" (a = 4.9 m/s²,
empty heat bar), "Why is it faster?", "Now on the Moon" for the pendulum.

## Design direction (in progress)

The app is being restyled: Hanken Grotesk as the main typeface and the system font for text, a pale blue and
white palette with chartreuse highlights from a triadic colour scheme, and no rounded corners. The direction
follows two anti-AI design articles: jacob perks, "How to stop your frontend looking AI-generated", and PERC
Engage, "Anti-AI website design".

## Architecture

```
VoiceOS (Left Ctrl + Left Alt) → voiceos-integration/server.ts (MCP, stdio)
   → POST /api/voiceos/command → server.mjs → SSE → the focused tab
browser mic / text box / chips / paste / drop / snap ─┐
                                                      ▼
   command queue → claim? Counterexample Engine (design → 3 trials → verdict)
                 → goal?  Reverse Physics (constrained search → sensitivity)
                 → else   offline parser, or Claude (/api/command, /api/problem; it can also return
                          test_claim / reverse_goal, which the same engines then run)
   → sanitizeScene (clamp) → exact solver → answer + working → canvas renderer, force arrows, comparison panels
   → POST /api/voiceos/result → MCP reply → VoiceOS speaks
```

| File (`physics-sandbox/`) | What it does |
|---|---|
| `server.mjs` | Static app, `/vendor/*` (Rough.js, Matter.js and fonts from `node_modules`), `/api/status`, `/api/command` and `/api/problem` (Claude `claude-opus-5-5`, structured JSON output), VoiceOS bridge (`/api/events` SSE, `/api/presence`, `/api/voiceos/*`, `/api/state`) |
| `public/index.html`, `style.css` | Layout and "lab notebook on graph paper" design |
| `public/app.js` | State, command queue, brain selection, playback, voice in and out, VoiceOS bridge, problem card, guided demo, deep links |
| `public/physics.js` | Scene defaults and ranges, `sanitizeScene`, exact solvers for projectile, ramp, collision and pendulum |
| `public/answers.js` | Answerable quantities per lab, the answer, the "Show working" steps, and the summaries sent to Claude and VoiceOS |
| `public/parser.js` | Offline brain: commands, textbook-problem parsing, scene descriptions, explanations |
| `public/experiments.js` | Counterexample Engine: detect a claim, design a controlled three-trial experiment, run it, verdict and elasticity |
| `public/reverse.js` | Reverse Physics: detect a goal, constrained 1-D search or 2-D Nelder–Mead, finite-difference sensitivity |
| `public/compare.js` | Side-by-side trial panels, bar chart, verdict banner, experiment and goal cards |
| `public/sketch.js`, `public/scenes/*.js` | Hand-drawn Rough.js rendering (fixed seeds), one renderer per lab, live force diagrams |
| `public/sandbox.js` | Matter.js free-play world |
| `public/problems.js`, `public/textbook.html` | Sample practice problems and the page that shows them |
| `test/physics.test.mjs`, `test/e2e.mjs` | Unit tests and the headless-browser smoke test |
| `voiceos-integration/` | VoiceOS manifest v2.1.0, named PhysLab, id `com.terminalx.physicsvoice` (`physics_command`, `load_problem`, `get_experiment`; each returns a spoken `reply`), MCP server `server.ts`, `verify.ts` |
| `tools/add-integration.mjs` | Fallback VoiceOS installer (backs up the config and never prints it) |

| File (repo root) | What it is |
|---|---|
| `MASTER_PROMPT.md` | The build spec: v2 (scope, physics, design, build plan, demo, QA) and v3 PhysLab (Counterexample Engine, Reverse Physics, comparisons, force diagrams, v3 checklist) |
| `PITCH.md` | 2-minute pitch, 30-second version, judge Q&A, failure playbook, pre-demo checklist |
| `VOICEOS_SETUP_PROMPT.md` | Set up VoiceOS and the integration on a teammate's machine |
| `VOICEOS_MAIN_PATHWAY_PROMPT.md` | Making VoiceOS (Ctrl + Alt) the primary voice pathway |
| `image.jpg` | The prelim judging rubric |

## How reliability is handled

- **Claude first, offline fallback.** The browser waits up to 9 s for `/api/command` (8 s for a VoiceOS
  command), 20 s for a text problem (14 s from VoiceOS) and 40 s for a screenshot. On a timeout, an error, a
  refusal or a malformed reply, the offline parser runs the same command. With no key, the offline parser is used
  from the start. The brain pill shows which one ran.
- **Engines run locally first.** Claim and goal detection, experiment design, the optimizer and the physics run in
  the browser before any Claude call, so the headline demo lines never wait for the network. The three engine
  modules load lazily; if one fails to load, the v2 labs keep working.
- **Circuit breaker.** One slow Claude call only affects that command; the next one tries Claude again. After a
  network failure, or two timeouts in a row, the app skips Claude for 30 s and answers offline straight away, so
  flaky venue Wi-Fi doesn't make every command wait.
- **The LLM never does physics.** Claude only maps words to a scene, a claim or a goal. The experiment design,
  the verdict and the optimum come from our own code. Every parameter is clamped by
  `sanitizeScene`, and every number on screen and in replies comes from closed-form formulas in `physics.js`
  (the pendulum uses an exact elliptic-integral period with an RK4 animation).
- **No internet needed except for Claude.** Fonts, Rough.js and Matter.js are served from `node_modules`
  through `/vendor/`, with no CDN.
- **Command queue.** Commands from every input run one at a time, in order. Nothing is dropped with a "busy"
  response.
- **Focused-tab routing.** VoiceOS commands go only to the most recently focused tab, which pings
  `/api/presence`. The tab keeps its id across reloads, so a refresh keeps VoiceOS pointed at it, and a command
  caught mid-reload is re-sent once. If the tab doesn't answer within 24 s, the server returns a clear error and
  tells the tab to skip that job if it hasn't started. The MCP tool's own fetch gives up at 27 s, under VoiceOS's
  30 s tool limit.
- **Secrets stay on the server.** The API key never reaches the browser, and VoiceOS config values are never
  printed.
