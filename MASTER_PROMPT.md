# Master Prompt: PhysLab, a voice-powered virtual physics laboratory

> Paste everything below the line into Claude Code, opened at the repo root (the folder that contains
> `physics-sandbox/`). It is written so one agent can build the whole thing, or several teammates can each
> take one phase and still fit together. The previous v1 spec is in git history (`git show 1fc59e1:MASTER_PROMPT.md`).
>
> **Two layers.** §0–§10 are the **v2** spec (the five labs, textbook problems, VoiceOS bridge, design). It is
> built and still applies in full. §11 onward is **v3: PhysLab**, which adds the Counterexample Engine, Reverse
> Physics, side-by-side comparisons and live force diagrams on top of v2. The app was called PhysicsVoice up to
> v2; the user-facing name is now **PhysLab**, but technical ids stay (`physics-sandbox/`, manifest id
> `com.terminalx.physicsvoice`, VoiceOS server id `int_dtef7mz8nv_hr`).

---

## 0. Role, goal, and how you'll be judged

You are the lead engineer on a hackathon team (Terminal X26, theme: *web apps that integrate VoiceOS*). You are
upgrading the existing **PhysLab** app in `physics-sandbox/` into a demo that can run live in front of judges
without breaking.

Judging rubric (from `image.jpg`), and what each line means for us:

| Pts | Category | What it means for this build |
|---|---|---|
| 30 | Technical complexity & execution | Every feature works **live, first try, in a noisy room**. Real VoiceOS integration (MCP tools), live sync between VoiceOS and the page, exact physics, offline fallback. |
| 25 | Impact & usefulness | A student points at a **real textbook problem**, says "simulate this", and sees it run with the answer and the worked solution. A teacher can ask "what if?" out loud. |
| 20 | Innovation & creativity | Voice → simulation → spoken explanation that uses the sim's own numbers. Snapping a problem off the screen. Hand-drawn "notebook" visuals that move. |
| 15 | Design & UX | Light, airy, human-feeling, projector-readable. Obvious what to do in 3 seconds. |
| 10 | Pitch | A guided demo built into the app, so the presenter can't get lost. |

**Reliability beats breadth.** If a feature can't be made bulletproof, cut it. No console errors, no dead buttons,
no "it worked on my machine".

## 1. What already exists (read before changing anything)

- `physics-sandbox/server.mjs`: Node HTTP server. Static files, `/api/command` (Claude turns words into a scene
  spec, structured JSON output, `claude-opus-5-5`, effort `low`, server-side refusal fallback), VoiceOS bridge
  (`/api/voiceos/command` → SSE `/api/events` → tab → `/api/voiceos/result`), heartbeat `/api/voiceos/hello`.
- `physics-sandbox/public/`: `physics.js` (exact closed-form collision + projectile), `parser.js` (offline
  rule-based brain with the same output shape as Claude), `app.js` (canvas UI, push-to-talk, VoiceOS hotkey
  feedback, guided demo), dark theme `style.css`.
- `physics-sandbox/voiceos-integration/`: VoiceOS manifest + MCP server (`physics_command`, `get_experiment`),
  `verify.ts` smoke test. Already installed into VoiceOS once (server id `int_dtef7mz8nv_hr`).
- Design rules that stay: **the LLM never does physics** (it only maps language to a validated scene spec and
  writes explanations from numbers we hand it); **Claude returns the full next scene**, not a diff; **every
  parameter is clamped**; **offline parser always works** with no key, no Wi-Fi.

## 2. Scope of v2 (build exactly this)

### 2.1 Topics: four exact labs + one free-play sandbox

Picked from the high-school curriculum (kinematics, dynamics, momentum, energy, SHM) because each one is visual,
has a classic textbook problem, and supports a strong "what if?" (the Moon, friction off, heavier, stickier).

| Tab | Curriculum unit | Params (clamped range) | Results it computes exactly |
|---|---|---|---|
| **Projectile** | 2D kinematics | speed 0–100 m/s, angle 0–90°, launch height 0–200 m, gravity 0.5–30 (planet presets) | flight time, range, max height, impact speed, time to apex |
| **Ramp** | Dynamics (Newton's 2nd law, friction, energy) | mass 0.1–1000 kg, angle 0–80°, friction μ 0–1.5, ramp length 0.5–50 m, initial speed down-slope 0–30 m/s, gravity | acceleration, time to bottom, final speed, normal force, friction force, net force, heat from friction, or "friction holds it" |
| **Collision** | Impulse & momentum | m1, m2 0.1–5000 kg, v1, v2 −50…50 m/s, restitution e 0–1 | final velocities, momentum before/after, KE before/after, KE lost (J and %), "never meet" |
| **Pendulum** | SHM / energy | length 0.1–50 m, amplitude 1–90°, bob mass 0.1–100 kg, gravity | exact period (elliptic integral), small-angle period 2π√(L/g), max speed at the bottom, frequency |
| **Sandbox** | Free play | balls 0–60, boxes 0–30, ramp on/off, bounciness 0–1, gravity | live rigid-body engine (Matter.js); drag things with the mouse |

Planet presets everywhere gravity appears: Earth 9.81, Moon 1.62, Mars 3.71, Jupiter 24.79.

**Demo topics (the three we pitch):** Projectile (from a textbook problem), Ramp, Collision. Pendulum and Sandbox
are for judges who want to play afterwards.

### 2.2 Textbook problems

The user can hand PhysLab a word problem four ways:

1. **Paste**: Ctrl+V anywhere on the page (text or a screenshot image).
2. **Drop**: drag an image or `.txt` file onto the stage.
3. **Snap from screen**: a button that uses `getDisplayMedia` to grab one frame of another window (e.g. the PDF
   textbook), then sends it to Claude vision to transcribe and set up.
4. **Voice**: "simulate the problem on my screen" (uses the pinned problem), or VoiceOS reads the problem aloud
   and calls the `load_problem` tool with the full text.

Pipeline: problem → `{problemText, scene, asked}` (Claude via `/api/problem`, or the offline `parseProblem`) →
clamp → simulate → **answer computed by our formulas** → shown on a problem card as the animation lands, with a
**"Show working"** list (the formula with the problem's numbers substituted, step by step). `asked` is one key from
a closed list per topic (e.g. projectile: `range | flightTime | maxHeight | impactSpeed`).

Ship `public/textbook.html`: an original practice-problem page (our own wording, no publisher branding) with one
problem per topic, so the presenter has a real "problem on screen" to point at.

Images need Claude (the API key). Without a key, image input shows a clear message: "Reading screenshots needs
the Claude brain. Paste the problem text instead." Text problems always work offline.

### 2.3 VoiceOS integration (primary voice path, real time)

- Presenter holds **Ctrl + Alt** (VoiceOS Agent shortcut on this Windows machine) and speaks. VoiceOS routes to
  our MCP tools, the page animates within ~1 s of the tool call, and **VoiceOS speaks the `reply`**.
- Tools (manifest + `server.ts` stay in sync; descriptions are the routing rules):
  - `physics_command {command}`: any experiment, what-if, replay, slow motion, why/how-far question, topic
    switch, "simulate the problem on my screen".
  - `load_problem {problem}`: a full textbook/homework problem text. Returns the computed answer.
  - `get_experiment {}`: read-only; current scene, results, pinned problem + answer.
- Bridge: commands go to **one** tab (the most recently focused), not every open tab. Commands are **queued**,
  never dropped with "busy". The page answers within 15 s or the server returns a clear error.
- The page mirrors VoiceOS state live: keycaps light while Ctrl+Alt is held, "VoiceOS is listening… / thinking…",
  status pill "VoiceOS connected / offline" from the 15 s heartbeat.
- Backups that always work: browser mic (Web Speech API, hold Space or the mic button, live interim transcript),
  text box, example chips, guided-demo Run buttons.

### 2.4 Out of scope (do not build)

Accounts, saving, multiplayer, circuits/thermo/fluids/waves/nuclear labs, a free-form LLM chat, mobile-first
layout (it must not break on a phone, but the demo is on a laptop + projector).

## 3. Architecture

```
            ┌──────── VoiceOS (Ctrl+Alt) ────────┐
            │  ASR → agent → MCP tool call       │
            └──────────────┬─────────────────────┘
                           ▼  bun server.ts (stdio MCP)
   POST /api/voiceos/command {command | problem}
                           ▼
   server.mjs ── SSE /api/events?id=<tab> ──► primary tab only (last focused)
                                                  │
     browser mic / text box / chips / paste ──────┤
                                                  ▼
                                   command queue (one at a time)
                                                  ▼
                 interpret: Claude /api/command ─(fail/timeout 9 s)─► offline parser
                 problems:  Claude /api/problem ─(fail/no key)──────► offline parseProblem
                                                  ▼
                 sanitizeScene (clamp) → solve (exact formulas) → answerFor / workingFor
                                                  ▼
       renderer per topic (canvas + Rough.js hand-drawn style) · stats table (this run vs previous)
       problem card (answer highlighted when the sim lands) · spoken reply (browser TTS unless VoiceOS speaks)
                                                  ▼
                    POST /api/voiceos/result {say, action, results, answer} → MCP → VoiceOS speaks
```

Files (`physics-sandbox/`):

| File | Owns |
|---|---|
| `server.mjs` | static + `/vendor/*` (serves Rough.js, Matter.js, fonts from `node_modules`, so no CDN is needed at the venue), `/api/status`, `/api/command`, `/api/problem`, VoiceOS bridge with primary-tab routing, `/api/state` |
| `public/physics.js` | scene defaults, `sanitizeScene`, `solve*` for all four labs, position/state functions, `fmt` |
| `public/answers.js` | `ASKED` registry per topic, `answerFor(results, key)`, `workingFor(results, key)`, `summarize(results)` |
| `public/parser.js` | offline brain: `parseOffline(utterance, scene)`, `parseProblem(text)`, `describeScene`, `explainOffline` |
| `public/sketch.js` | Rough.js wrapper with fixed seeds (no per-frame jitter), handwriting text, arrows, palette |
| `public/scenes/*.js` | one renderer per lab: `projectile`, `incline`, `collision`, `pendulum` |
| `public/sandbox.js` | Matter.js world, diffed against the sandbox spec; mouse drag; drawn with the same sketch style |
| `public/app.js` | state, command queue, brain selection, playback clock, UI wiring, voice in/out, VoiceOS bridge, problems, guided demo |
| `public/textbook.html` | sample problems page for the demo |
| `test/physics.test.mjs` | unit tests for every solver, the parser, problems and answers |
| `test/e2e.mjs` | headless Edge/Chrome smoke test: loads the page, runs every chip and tour step, fails on any console error, saves screenshots |
| `voiceos-integration/` | manifest + MCP server + `verify.ts` (runs the whole demo script through MCP) |

## 4. Exact physics (no physics engine for the four labs)

**Projectile.** `vx = v cosθ`, `vy = v sinθ`. `T = (vy + √(vy² + 2gh)) / g`, `R = vx T`, `H = h + vy²/(2g)`,
`t_apex = vy/g`, impact speed `√(vx² + (vy − gT)²)`. Position `x = vx t`, `y = h + vy t − ½gt²`.

**Ramp** (block released at the top, sliding down a ramp of length L, one μ for static and kinetic).
`N = mg cosθ`, `f = μN`, `a = g(sinθ − μ cosθ)`.
- `v0 = 0` and `tanθ ≤ μ` → it doesn't move ("friction holds it"; static friction = mg sinθ ≤ μN).
- `a > 0` (or `a = 0` with `v0 > 0`) → reaches the bottom: `t = (−v0 + √(v0² + 2aL)) / a` (`t = L/v0` if a = 0),
  `v = √(v0² + 2aL)`.
- `a < 0` with `v0 > 0` → slows, stops after `d = v0²/(2|a|)` if `d < L`, else reaches the bottom.
- Energy: `ΔPE = mg·(distance)·sinθ`, heat `= f·distance`, `KE_final = ½mv²` (check: ½mv0² + ΔPE − heat).

**Collision** (1D, restitution e). `v1' = (m1v1 + m2v2 + m2e(v2 − v1)) / (m1 + m2)`,
`v2' = (m1v1 + m2v2 + m1e(v1 − v2)) / (m1 + m2)`. Collision time = gap / (v1 − v2) when v1 > v2, else they never meet.

**Pendulum** (exact, any amplitude). `T = 4√(L/g)·K(k)`, `k = sin(θ0/2)`, `K(k) = π / (2·AGM(1, √(1−k²)))`.
Small-angle `T0 = 2π√(L/g)`. Max speed `√(2gL(1 − cosθ0))`. Animation: RK4 on `θ'' = −(g/L) sinθ` with a fixed
1/1000 s step, precomputed once per run.

**Sandbox.** Matter.js 0.20 (`engine.gravity.y = g / 9.81`). It's qualitative; never quote its numbers as exact.

## 5. Claude (server only, key never reaches the browser)

- `@anthropic-ai/sdk`, `client.beta.messages.create`, model `claude-opus-5-5`, `output_config: {effort: "low",
  format: {type: "json_schema", schema}}`, betas `["server-side-fallback-2026-07-01"]` + `fallbacks: "default"`.
  Don't send `thinking` (adaptive is the default on this model), temperature, or prefill.
- Check `stop_reason` (`refusal`, `max_tokens`) before parsing; any failure → HTTP 502 → client uses the offline brain.
- `/api/command` schema: `{action: run|replay|slowmo|explain|solve_problem|unsupported, scene: {type, projectile,
  incline, collision, pendulum, sandbox}, say}`. Strict: every object `additionalProperties: false`, all fields required.
- `/api/problem` schema: `{problemText, scene, asked, say}`; input is text or one base64 image (≤ 5 MB after the
  browser downscales to ≤ 1600 px).
- System prompts list conventions (A = red/left, B = blue/right, + = right/down-slope), ranges, defaults, the
  `asked` keys, and: `say` is ≤ 2 short spoken sentences, no symbols ("meters per second", not "m/s"), and
  explanations use only numbers from `lastResults`.

## 6. Design plan: "lab notebook on graph paper"

Brief: light, airy, human, nothing that looks AI-generated. The subject is a physics notebook. Every simulation
looks like a sketch a good teacher drew in the margin, except it moves.

**Palette** (cool, not cream; no terracotta, no purple gradients):

| Token | Hex | Use |
|---|---|---|
| paper | `#F8FAFD` | page background |
| grid | `#DCE5F0` | faint graph-paper lines on the stage |
| ink | `#1E2A44` | text, outlines, ground |
| pencil | `#6A7891` | secondary text, ticks, ghost runs |
| red | `#E0464E` | object A, projectile ball, block |
| blue | `#2D6CDF` | object B, links, focus ring |
| marker | `#FFE15A` | highlighter swipe behind the answer and changed numbers |
| leaf | `#2B9A66` | "conserved", connected states |

**Type.** Two families, clearly distinct, served locally via Fontsource:
- *Atkinson Hyperlegible* (400/700) for all UI and numbers (`font-variant-numeric: tabular-nums`). It was
  designed for low-vision readers, which suits a projector at the back of a room.
- *Caveat* (500/700) for handwriting: canvas annotations (labels, arrows, "peak 8.2 m"), the wordmark, and the
  answer on the problem card.
Scale: 14 / 16 / 20 / 28 / 40 px. Sentence case everywhere. No all-caps labels, no emoji as icons (inline SVG
strokes instead), no `→` appended to buttons.

**Hand-drawn rendering.** Rough.js draws objects (carts, block, ramp, ball, bob, platform) with a **fixed seed per
shape**, so a moving shape keeps its wobble instead of shimmering. Trajectories and the clock are crisp ink
lines for accuracy. Hachure fill on the carts and block, solid fill on balls.

**Layout** (desktop/projector, ≥ 1100 px):
```
┌───────────────────────────────────────────────────────────────────────────────┐
│ PhysLab (Caveat)        Projectile  Ramp  Collision  Pendulum  Sandbox    ● VoiceOS connected  Guided demo │
├──────────────────────────────────────────────────────────┬────────────────────┤
│                                                          │ Problem            │
│         stage: graph paper + sketch animation            │  text · asked ·    │
│         (caption of what was heard, bottom-center)       │  answer · working  │
│                                                          │ PhysLab says       │
│                                                          │ Numbers: this/prev │
│                                                          │ Your commands      │
├──────────────────────────────────────────────────────────┴────────────────────┤
│ [Ctrl]+[Alt] Hold and ask VoiceOS │ live transcript…                          │
│ status line                       │ [type a command……………] [Run] [mic]         │
│                                   │ example chips for the current topic       │
└───────────────────────────────────────────────────────────────────────────────┘
```
Left-aligned text. The right column is a notebook margin with thin ruled dividers, not a stack of identical cards.
Under 900 px everything stacks in one column with a 16 px gutter.

**The one memorable thing:** the answer reveal. When the animation lands, the answer on the problem card is
swiped with a yellow highlighter (one CSS animation, respects `prefers-reduced-motion`).

**Copy.** Plain and direct: "Hold Ctrl + Alt and ask VoiceOS", "Paste a problem, drop a screenshot, or snap one
from your screen", "Friction holds it: tan 20° is less than μ = 0.5". Errors say what happened and what to do.

## 7. Step-by-step build plan

Do the phases in order. Run `npm test` after each phase. Commit after each phase only if the user asked for commits.

1. **Deps & vendor.** `npm i roughjs matter-js @fontsource/atkinson-hyperlegible @fontsource/caveat`,
   `npm i -D puppeteer-core`. Server serves `/vendor/rough.js`, `/vendor/matter.js`, `/vendor/fonts/<pkg>/…`
   from `node_modules` (allowlist only; no path traversal).
2. **Physics.** Extend `physics.js` with incline + pendulum + sandbox specs, wider clamps, `solve()` dispatch.
   Write tests first for the textbook numbers (§9).
3. **Answers.** `answers.js`: asked keys, labels, units, working lines.
4. **Offline brain.** Parser handles all topics, topic switches ("show me a pendulum"), what-ifs (frictionless,
   steeper, longer, on the Moon), questions → explain, "simulate the problem", and `parseProblem` for textbook
   phrasing ("an angle of 35° above the horizontal", "coefficient of kinetic friction is 0.2", "a 1500 kg car").
5. **Server.** Extend the `/api/command` schema + prompt; add `/api/problem` (vision); primary-tab routing
   (`/api/events?id=`, `POST /api/presence`); `problem` passthrough on `/api/voiceos/command`; larger body limit
   only for `/api/problem`.
6. **Rendering.** `sketch.js` + four scene renderers + sandbox. Each renderer: `draw(ctx, view, sim, t, prev)`,
   plus `event time` for the impact sound and the answer reveal.
7. **App.** Rebuild `index.html`/`style.css` to the design plan; `app.js` with the command queue, topic tabs,
   problem card (paste/drop/snap/dialog), working toggle, guided demo, VoiceOS hotkey mirror, presence pings.
8. **VoiceOS.** The tools are `physics_command`, `load_problem` and `get_experiment`. Add `load_problem` to the
   manifest (bump it to v2.0.0) and `server.ts`, return the answer in `reply`, and extend `verify.ts`. Then
   reinstall into VoiceOS: re-run `tools/add-integration.mjs` with VoiceOS quit, or reinstall from the folder.
9. **Textbook page + README + setup notes.**
10. **QA** (§9) and the final check-over (§10).

## 8. Demo script (the guided demo walks through exactly this)

Open `textbook.html` in a second window next to PhysLab.

1. *Projectile from a textbook problem.* Copy problem 3.4 (or Snap from screen) → hold Ctrl+Alt: "Simulate the
   problem on my screen." → the ball flies off a 12 m cliff, and the highlighted answer says it lands 43.3 m from
   the base.
2. "Now do it on the Moon." → Earth arc stays as a dashed ghost; "How far did it go?"
3. *Ramp.* "Put a 5 kilogram block on a 30 degree ramp with friction 0.2." → "What if the ramp is frictionless?"
   → "Why is it faster?" (answer quotes acceleration 3.21 → 4.91 m/s² and zero heat).
4. *Collision.* "A 2 kilogram cart at 3 meters per second hits a 1 kilogram cart at rest." → "Make the blue cart way
   heavier." → "Why did the red cart bounce back?" (slow-mo replay, momentum stays 6).
5. *Bonus.* "Swing a 2 meter pendulum from 20 degrees." → "Now on the Moon." (period 2.86 s on Earth → 7.03 s
   on the Moon)

## 9. QA plan

- `npm test`: solvers against hand-checked textbook numbers (each within 0.01):
  projectile 20 m/s @ 45°, h = 0, Earth → R = 40.77 m, H = 10.19 m; ramp 30°, μ = 0.2, L = 4 m → a = 3.21 m/s²,
  v = 5.06 m/s; collision 2 kg @ 3 vs 1 kg at rest, e = 1 → v1' = 1, v2' = 4; pendulum L = 2 m, Earth, 20° →
  T ≈ 2.86 s (T0 = 2.84 s). Parser: every chip, every tour line, every textbook.html problem, nonsense →
  `unsupported`.
- `npm run e2e`: headless browser loads the app, clicks every topic tab, chip, and tour step, pastes each textbook
  problem, toggles slow-mo/replay/mute, and fails on any console error or uncaught exception. Saves screenshots to
  review the design by eye.
- `bun verify.ts` with the app open: all ✓, including `load_problem`.
- Manual: in Chrome/Edge, at 1366×768 and 1920×1080 and a 390 px phone width; with and without
  `ANTHROPIC_API_KEY`; with VoiceOS on and off; the full demo script by voice three times in a row.

## 10. Final check-over (must all be true before calling it done)

- [ ] `npm test` and `npm run e2e` pass; zero console errors in the browser.
- [ ] Every demo-script line works by VoiceOS, by browser mic, and by typing, with and without a Claude key.
- [ ] VoiceOS: pill shows connected; tools run; VoiceOS speaks the reply; only one tab animates.
- [x] No command is ever dropped while another runs (queue), and nothing hangs if the tab is closed (15 s timeout).
- [x] Every number on screen comes from `physics.js`, and the answers match §9.
- [x] Parameters out of range are clamped and the reply says what was used.
- [x] Works with no internet (fonts, Rough.js and Matter.js are local; Claude falls back to offline).
- [ ] Layout holds at 1366×768, 1920×1080 and 390 px; visible keyboard focus; `prefers-reduced-motion` respected.
- [x] No API key or VoiceOS config value is ever sent to the browser or logged.
- [x] README explains run, test, VoiceOS install/reinstall, and the demo script.

---

# v3: PhysLab

> Everything in §0–§10 stays true (exact physics, the LLM never does physics, clamping, offline brain, VoiceOS
> bridge, design language, reliability rules). v3 adds three engines and two visual features on top. Build v3 as
> **new modules plus small hooks** into `app.js`, `server.mjs` and the manifest, so the v2 labs keep working even
> if a v3 module fails to load (`app.js` imports the three new modules lazily and carries on without them).

## 11. Product description (from the team)

> **PhysLab**: a voice-powered virtual laboratory that challenges your understanding of physics. A student opens
> a physics question and says "Simulate this." VoiceOS converts it into an interactive simulation. They can change
> variables, visualize forces and compare outcomes through voice.
>
> **Counterexample Engine:** if a student makes an incorrect assumption, PhysLab automatically designs and runs
> experiments to challenge it.
>
> **Reverse Physics:** instead of entering values, students describe a desired outcome, and our optimization
> algorithm finds the parameters needed to achieve it.
>
> **Impact:** makes experimental physics accessible to students and schools without expensive laboratory
> equipment, while encouraging understanding instead of memorization. **Innovation:** automatically designs
> experiments to test students' reasoning rather than simply providing answers. **Technicality:** real physics
> engines, constrained optimization, automated experiment generation, sensitivity analysis and VoiceOS
> integration. **Design:** interactive simulations, live force diagrams and side-by-side experimental comparisons.
> **Pitch:** watch a student's incorrect assumption get disproven through an automatically generated experiment.
> Instead of giving students answers, we're giving them a laboratory that turns their curiosity into scientific
> experiments.

How the rubric reads for v3:

| Pts | Category | What v3 adds |
|---|---|---|
| 30 | Technical | Automated experiment design (one independent variable, controlled variables, three trials), constrained optimization (bounded 1-D search, 2-D Nelder–Mead with a minimal-change penalty), sensitivity analysis (elasticities), all on exact closed-form solvers, routed from VoiceOS. |
| 25 | Impact | A lab bench for schools without one. The student's own guess becomes the experiment. |
| 20 | Innovation | The app doesn't hand over the answer; it designs the experiment that tests the student's reasoning. |
| 15 | Design | Three trials side by side, a bar chart of the measured outcome, a verdict banner, live force arrows. |
| 10 | Pitch | One headline moment: a wrong assumption disproven on screen in under 15 seconds. |

## 12. What changes from v2

| File (`physics-sandbox/`) | Change |
|---|---|
| `public/experiments.js` (new) | Counterexample Engine: `detectClaim`, `designExperiment`, `runExperiment` (the app calls `testClaim(text, scene)`) |
| `public/reverse.js` (new) | Reverse Physics: `detectGoal`, `solveGoal`, sensitivity (the app calls `reverseSolve(text, scene)`) |
| `public/compare.js` (new) | Side-by-side trial panels, bar chart, verdict banner, experiment card |
| `public/scenes/*.js` | Live force diagrams in every exact lab (§16) |
| `public/app.js` | Lazy-load the three modules; try claim, then goal, then the normal parser on every command; render reports; new chips and tour steps; UI renamed to PhysLab |
| `server.mjs` | `/api/command` schema gains actions `test_claim` and `reverse_goal` plus `claim` and `goal` objects; prompts renamed to PhysLab |
| `voiceos-integration/voiceos.integration.json` | Renamed to **PhysLab**, version **2.1.0**, routing text covers claims and goals. **Id unchanged** (`com.terminalx.physicsvoice`), so the VoiceOS server id stays `int_dtef7mz8nv_hr`. A reinstall is still required because VoiceOS keeps its own copy of the manifest. |
| `test/physics.test.mjs`, `test/e2e.mjs`, `voiceos-integration/verify.ts` | Cover claims, goals and the comparison UI (§19) |

**Module contract** (what `app.js` and `compare.js` consume; keep the engines to it):

- `experiments.js` exports `testClaim(text, scene)` (detect + design + run, or `null`), `detectClaim`,
  `designExperiment(claim, scene)`, `runExperiment(plan)`, and the tables `CLAIM_VARIABLES[topic]`,
  `CLAIM_OUTCOMES[topic]`, `BELIEFS` (used to validate Claude's claim). A report carries `topic`, `verdict`
  (`supported | refuted | partly`), `headline`, `say`, `why`, `claim.text`, `variableLabel`/`variableUnit`,
  `outcomeLabel`/`outcomeUnit`, `held[]` (`{param, label, value, unit}`), `trials[]` (each with its `scene`), `results[]`
  (`{id, label, value, outcomeValue, outcomeText}`) and `sensitivity.text`.
- `reverse.js` exports `reverseSolve(text, scene)` (detect + solve, or `null`), `detectGoal`,
  `solveGoal(goal, scene)`, and `GOAL_OUTCOMES[topic]`, `COMPARATORS`, `ADJUSTABLE[topic]`. A solution carries
  `scene` (the solved, clamped scene), `ok`, `say`, `achieved`/`achievedText`, `changed[]` (`{param, label, from, to,
  unit}`), `sensitivity[]` (each with `text`), `reason` (when not reachable), `method`, and `goal.text`.

## 13. Counterexample Engine (`public/experiments.js`)

**Goal:** when a student states a cause-and-effect assumption, turn it into a controlled experiment, run it with
the exact solvers, and show whether the data supports it. The app never just says "wrong"; it shows the trials.

### 13.1 Detection: `detectClaim(text, scene)` returns a claim or `null`

A claim is a prediction about what one variable does to one outcome:

```
{ topic, variable, change: "increase" | "decrease", outcome, belief: "increase" | "decrease" | "no_change" }
```

- **Triggers:** belief markers ("I think", "I bet", "surely", "right?", "doesn't it…?", "will it…?", "always") or
  a comparative cause-and-effect sentence ("heavier balls go farther", "heavier things fall faster", "on the Moon
  it swings faster").
- **Variable words:** heavier/lighter → mass (projectile, ramp, pendulum) or m1/m2 in collisions (red/blue);
  faster/slower launch → speed; steeper → angle; higher cliff → height; longer/shorter string → length; rougher
  or more friction → friction; "on the Moon/Mars/Jupiter" → gravity (change = decrease or increase vs the
  current g).
- **Outcome words** (same map as the Claude prompt): go or land farther → range; stay up longer → flightTime; go
  higher → maxHeight; hit harder → impactSpeed; slide faster → acceleration; faster at the bottom → finalSpeed;
  take longer → time; swing faster → period with belief **decrease**; faster at the bottom of the swing →
  maxSpeed; bounce back faster → v1f; lose more energy → keLost.
- **Topic:** the lab named in the sentence, otherwise the current lab. A claim about another lab switches to it.
- Commands without a belief ("make it heavier") stay normal what-ifs, unchanged from v2. Requests that are
  really goals ("how fast do I need…") go to Reverse Physics.
- Mass is a valid variable even in labs where it cancels out of the formula (projectile, ramp, pendulum). That
  is the point: those are the most common misconceptions.

### 13.2 Experiment design: `designExperiment(claim, scene)` returns a plan

Rules (these are what make it an experiment and not just another run):

1. **One independent variable**: the claim's variable. Everything else is a **controlled variable**, held at the
   current scene's values and listed on the experiment card ("Held constant: speed 18 m/s, angle 35°, height
   12 m, Earth gravity").
2. **Three trials** at levels spread widely enough to show an effect: for mass a ×0.1 / ×1 / ×10 ladder (e.g.
   0.1, 1, 10 kg); for gravity, planet presets (e.g. Earth, Mars, Moon); for angles, lengths, speeds and friction
   a low / current / high spread. Where possible the current value is one of the levels, so the student's own
   setup is the control trial.
3. **Clamp every level** with `sanitizeScene` / `RANGES`. If clamping collapses two levels, pick the next valid
   level instead of running a duplicate.
4. **Measure the claim's outcome** with the exact solver (`solve()` in `physics.js`). Show secondary numbers
   (e.g. flight time next to range) on each panel.
5. **Prediction first.** The card shows "You predicted: range increases as mass increases" before the trials
   animate, so the result reads as a test, not a correction.

### 13.3 Running and the verdict: `runExperiment(plan)` returns a report

- Each trial: `solve(trialScene)` gives the outcome value. No randomness, so results are reproducible.
- **Observed trend** across the ordered levels:
  - relative spread below a small tolerance → **no effect** (e.g. range 43.3 / 43.3 / 43.3 m);
  - monotonic up or down → that direction;
  - non-monotonic (e.g. range vs angle around 45°) → **mixed**.
- **Verdict** (the claim's belief against the observed trend):

  | Belief \ observed | increases | decreases | no effect | mixed |
  |---|---|---|---|---|
  | increase | **supported** | **refuted** | **refuted** | **partly** |
  | decrease | **refuted** | **supported** | **refuted** | **partly** |
  | no_change | **refuted** | **refuted** | **supported** | **refuted** |

  The UI uses plain words (`VERDICTS` in `compare.js`): refuted → **"Disproved"**, supported → **"Confirmed"**,
  partly → **"Partly true"**. The exact tolerance and
  any finer rules (for example a "partly" verdict when the effect is real but tiny) live in `experiments.js`;
  keep the tests and this table in step with it.
- **Sensitivity as elasticity:** `E = Δln(outcome) / Δln(variable)` across the trials, i.e. "a 1 % change in the
  variable changes the outcome by about E %". Mass on range: E = 0. Gravity on pendulum period: E = −0.5
  (T ∝ g^−½). Spoken as one sentence ("Ten times the mass changed the range by 0 %").
- **Why line:** one sentence from a small table of physics reasons keyed by (topic, variable, outcome), filled
  with the trial numbers, e.g. "Without air resistance every mass falls with the same acceleration g, so the path
  doesn't depend on mass." Claude may reword it but must not change a number.
- Reply (spoken by VoiceOS, at most 2–3 short sentences): verdict, the measured values, the why line.

### 13.4 Numbers the demo relies on (computed with `physics.js`)

| Claim | Trials | Outcome per trial | Expected verdict |
|---|---|---|---|
| "A heavier ball would go farther" (problem 3.4: 18 m/s, 35°, 12 m cliff, Earth) | mass 0.1 / 1 / 10 kg | range **43.3 m** each, flight 2.94 s each | Disproved (E = 0) |
| "A heavier block slides down faster" (30°, μ = 0.2, 4 m, Earth) | e.g. mass 0.5 / 5 / 50 kg | acceleration **3.21 m/s²** each, 5.06 m/s at the bottom | Disproved (E = 0) |
| "On the Moon it would swing faster, right?" (2 m, 20°) | Earth / Mars / Moon | period **2.86 / 4.65 / 7.03 s** | Disproved: it swings *slower* (E = −0.5) |

The solver values are exact (`solveProjectile`, `solveIncline`, `solvePendulum`). The trial levels are chosen by
`designExperiment`, so check the levels on screen in the running app before quoting them in the pitch.

## 14. Reverse Physics (`public/reverse.js`)

**Goal:** the student names an outcome and PhysLab finds the settings. Instead of plugging in 18 m/s, the student
says "make it land 50 meters away" and the lab searches the parameter space, using the exact solver as the model.

### 14.1 Detection: `detectGoal(text, scene)` returns a goal or `null`

```
{ topic, outcome, comparator: "eq" | "ge" | "le" | "max" | "min", target, adjust: [variables] }
```

- Phrasings: "make it land 50 meters away" (range eq 50), "what angle hits 30 meters" (adjust [angle]), "what
  speed do I need to reach 20 meters high" (maxHeight, adjust [speed]), "a period of exactly 2 seconds", "make
  the block take 3 seconds to reach the bottom", "stop the red cart dead" (v1f eq 0), "as far as possible"
  (max), "twice as far" (target = 2 × the current result).
- Units converted to SI (km/h, cm, feet). Relative targets are computed from the current results.
- Empty `adjust` → a default knob per (topic, outcome), e.g. range → speed, period → length, v1f → m2.

### 14.2 Solver: `solveGoal(goal, scene)` returns a solution

- **Model:** `f(x) = solve(scene with x)[outcome]`, the same exact solver the labs use.
- **Constraints:** a box. Each adjusted variable stays inside `RANGES` (plus physical limits such as angle
  0–90°). Every candidate goes through `sanitizeScene`, so the optimizer can never propose a value the lab
  couldn't run.
- **One variable (bounded 1-D):** sample the allowed interval on a coarse grid to find a bracket where
  `f(x) − target` changes sign, then **bisection** to a tight tolerance. For `max` / `min`, or a non-monotonic
  outcome (range vs angle), start from the best grid point and refine with **golden-section** search. When two
  roots exist (a low and a high angle can both reach 30 m), prefer the one closest to the current value and
  mention the other.
- **Two variables:** **Nelder–Mead** on the normalized box (each variable scaled to 0–1 of its range) with
  objective `((f(x) − target) / target)² + λ · Σ ((xᵢ − xᵢ⁰) / rangeᵢ)²`. The second term is the **minimal-change
  penalty**: among the many settings that hit the target, prefer the one closest to the student's current setup.
  Every vertex is projected back into the box.
- **Infeasible targets:** if the target can't be reached inside the box, say so and return the closest reachable
  value ("The farthest this setup can go is X meters, at Y degrees") instead of failing.
- **Result:** the new parameter values (old → new), the achieved outcome from a final exact solve, the error, the
  number of solver evaluations, and the sensitivity.

### 14.3 Sensitivity (central finite differences)

At the solution `x*`: `∂f/∂xᵢ ≈ (f(x* + hᵢ) − f(x* − hᵢ)) / (2hᵢ)` with a step that is small relative to the range,
reported per unit and as an elasticity `(∂f/∂xᵢ) · xᵢ / f`. Spoken as one line, e.g. "Each extra meter per second
adds about 4 meters." This tells the student which knob matters, which is the understanding we want instead of a
memorized formula.

### 14.4 Numbers the demo relies on (computed with `physics.js`)

From problem 3.4 (18 m/s, 35°, 12 m cliff, Earth; lands at 43.3 m), goal "land 50 meters away", changing only
the speed: **speed ≈ 19.7 m/s**, where dR/dv ≈ 4.0 m per m/s and the elasticity is ≈ 1.6. At a fixed 18 m/s the
farthest it can go by changing only the angle is about 43.4 m (at about 37°), so an angle-only search for 50 m is
infeasible and must say so. These values were computed directly from `solveProjectile`; confirm that `solveGoal`
picks speed as the default knob and shows the same numbers before quoting them.

## 15. Comparison UI (`public/compare.js`)

Exports: `drawComparison(S, report, t)`, `comparisonDuration`, `comparisonRate`, `renderExperimentCard`,
`clearExperimentCard`, `renderGoalCard`, `VERDICTS`.

- **Trial panels:** two or three panels side by side on the stage (stacked on narrow screens), one per trial. Each
  reuses the lab's own scene drawing in the same sketch style, all on one shared clock, so the student sees them
  land together (or not). Projectile and pendulum panels share one meters-per-pixel scale, so "farther" really
  looks farther. Each panel header shows the trial name and level, and its measured outcome once that trial's
  event happens; the winning value gets the highlighter swipe.
- **Bar chart:** one bar per trial for the measured outcome, titled "<outcome> (unit), same scale". Equal bars
  are the visual proof of "no effect".
- **Verdict banner:** while the trials run it reads "Testing: “<the student's words>”"; when the last trial
  lands, a hand-drawn stamp shows **Disproved** (red), **Confirmed** (leaf green) or **Partly true** (amber), with
  the headline beside it. The word always accompanies the colour.
- **Experiment card** (notebook margin): the verdict, the headline, "Your idea:" (the student's words),
  "Changed:" (the independent variable and its levels), "Kept the same:" (the controlled variables), a trial
  table (trial, level, outcome; the winner highlighted), "Why:", and the sensitivity sentence.
- **Goal card** for Reverse Physics: "Goal reached" or "Closest possible", "Your goal:", "Changed:" (each
  variable old → new), "Result:" (the achieved value), "How sensitive:" (up to two lines), the reason when the
  target can't be reached, and "found by <method>".
- Reduced motion: under `prefers-reduced-motion` the flourishes (highlighter growth, stamp scale) are skipped.
  The card is plain DOM text (set through `textContent`), so the verdict is readable by screen readers.

## 16. Live force diagrams (all exact labs)

Drawn on the stage every frame from the exact state at time t:

- **Projectile:** weight `mg` straight down and the velocity arrow along the path. There is no horizontal force
  (no air resistance), which is itself the lesson behind the mass claim.
- **Ramp:** weight, its components along and into the slope, normal force `N = mg cosθ`, friction `μN` up the slope
  (or static friction when it holds), and the net force. Labels in newtons.
- **Collision:** during contact, equal and opposite force arrows on both carts (Newton's third law); momentum
  arrows before and after.
- **Pendulum:** weight, tension along the string, and the restoring component `mg sinθ`.
- One arrow scale per run, shared by the trial panels, so panels are comparable. With mass-scaled arrows the mass
  claims become visible: a heavier object has a longer weight arrow and proportionally more inertia, so the
  acceleration is the same.

## 17. Routing claims and goals (offline, Claude, VoiceOS)

Order on every command in `runCommand` (deterministic paths first, so the headline demo never waits for the
network):

1. Looks like a full word problem → problem reader (v2).
2. `experiments.testClaim(text, scene)` returns a report → show it (brain: Offline).
3. `reverse.reverseSolve(text, scene)` returns a solution → show it (brain: Offline).
4. Offline parser (v2). If it understands the command, act immediately; Claude double-checks `run` commands in the
   background, as in v2.
5. Only if the offline parser doesn't understand it, ask Claude. Claude can return `test_claim` with a `claim`
   object or `reverse_goal` with a `goal` object (all enums: claim `{topic, variable, outcome, belief, change}`,
   goal `{topic, outcome, comparator, target, adjust[]}`; the unused object is filled with `"none"`). The app then
   runs the same experiment design or optimizer on Claude's structured claim or goal. **Claude extracts; the
   engines decide.** Claude never picks trial values, the verdict or the optimum, and its `say` is empty for these
   actions, so the reply is built from the engine's numbers.

VoiceOS: the manifest (v2.1.0) tells `physics_command` to take predictions and assumptions ("I think a heavier
ball goes farther", "on the Moon it swings faster, right?") and goals ("make it land 50 meters away", "what angle
hits 30 meters") in the user's own words, and never to answer them from its own knowledge. The page returns a short
spoken `reply` (verdict plus numbers, or the settings found plus sensitivity) and VoiceOS says it.

## 18. v3 demo script (the headline)

Open `textbook.html` next to PhysLab with problem 3.4 visible.

1. **"Simulate this problem."** (or "Simulate the problem on my screen"; the offline parser needs the word
   "problem", so a bare "Simulate this" only works when Claude is reachable) → problem 3.4 runs: the ball leaves a 12 m cliff
   at 18 m/s and 35°, and lands **43.3 m** from the base (highlighted). Force arrow: weight only.
2. **"I think a heavier ball would go farther."** → the Counterexample Engine designs the experiment (mass 0.1 / 1
   / 10 kg; speed, angle, height and gravity held constant). Three panels animate together and all land at
   **43.3 m**; the bars are equal; the banner says **Disproved**, with the why line about mass not changing the
   path without air resistance.
3. **"Make it land 50 meters away."** → Reverse Physics changes the speed to **≈ 19.7 m/s** (angle and height
   unchanged), it lands at 50.0 m, and the sensitivity line says about 4 meters per extra meter per second.
4. **Second counterexample** (pick one):
   - Ramp: "Put a 5 kilogram block on a 30 degree ramp with friction 0.2." → "A heavier block slides down faster,
     right?" → three masses, all **3.21 m/s²** → Disproved.
   - Pendulum: "Swing a 2 meter pendulum from 20 degrees." → "On the Moon it would swing faster, right?" → Earth / Mars / Moon
     periods **2.86 / 4.65 / 7.03 s** → Disproved: it swings slower.
5. The v2 lines (Moon what-if, "make the blue cart way heavier", "why did the red cart bounce back?") still work
   for questions afterwards.

The in-app guided demo (`TOUR` in `app.js`) has 12 steps in this order: simulate problem 3.4, the heavier-ball
claim, "make it land 50 meters away", the Moon what-if, the ramp setup, the heavier-block claim, the three collision
lines, "make the red cart stop dead" (Reverse Physics on the blue cart's mass), the pendulum setup, and "On the Moon
it would swing faster, right?". The 2-minute pitch uses steps 1, 2, 3, 5 and 6 (see `PITCH.md`).

## 19. v3 QA additions

- `npm test`: `detectClaim` on every demo phrasing and on non-claims ("make it heavier" must stay a what-if);
  `designExperiment` holds every non-independent variable equal across trials and respects `RANGES`; every cell of
  the verdict table on hand-built results; the §13.4 and §14.4 numbers within 0.01; Nelder–Mead respects the box
  and prefers the minimal change; infeasible goals report the closest value; finite-difference sensitivity matches
  the analytic derivative for projectile range vs speed.
- `npm run e2e`: every claim and goal chip and tour step; three trial panels render; the verdict banner text; zero
  console errors; screenshots of the comparison view at 1366×768 and 390 px.
- `bun verify.ts`: a claim and a goal through `physics_command`; the claim reply contains "Disproved" (or the
  engine's equivalent word) and 43.3, and the goal reply contains the new speed.
- Offline: every v3 demo line works with no API key and no network (steps 2–4 of §18 never depend on Claude).

## 20. Final check-over for v3 (all must be true)

- [ ] The v2 checklist (§10) still passes, and the v2 demo lines are unchanged.
- [ ] UI, replies, page title and the VoiceOS app name say **PhysLab**; technical ids (`physics-sandbox/`,
      `com.terminalx.physicsvoice`, `int_dtef7mz8nv_hr`) are unchanged.
- [ ] Manifest is v2.1.0 and has been **re-installed** in VoiceOS (Option B: quit VoiceOS,
      `node physics-sandbox/tools/add-integration.mjs "%APPDATA%\VoiceOS\config.json" "<abs path>\physics-sandbox\voiceos-integration"`,
      relaunch). `main.log` shows `Connection settled { serverId: 'int_dtef7mz8nv_hr', state: 'connected' }`.
- [ ] "I think a heavier ball would go farther" → three trials at the same range → Disproved, by VoiceOS, browser
      mic and typing, with and without a key.
- [ ] Every trial holds all other variables constant, and the card lists them.
- [ ] Verdicts match §13.3; an elasticity is shown; no verdict or number comes from Claude.
- [ ] "Make it land 50 meters away" → ≈ 19.7 m/s, 50.0 m achieved, sensitivity line; impossible targets report the
      closest reachable value instead of failing.
- [ ] The optimizer never proposes a value outside `RANGES` (every candidate goes through `sanitizeScene`).
- [ ] Ramp and pendulum counterexamples both work (3.21 m/s² three times; 2.86 / 4.65 / 7.03 s).
- [ ] Force arrows visible in all four exact labs, on one scale per run, readable on a projector.
- [ ] Comparison view holds at 1366×768, 1920×1080 and 390 px; the verdict is in the experiment card as text;
      `prefers-reduced-motion` respected.
- [ ] If `experiments.js`, `reverse.js` or `compare.js` fails to load, the v2 labs still work and nothing throws.
- [ ] README, PITCH and the VoiceOS prompts describe v3 and the reinstall.
