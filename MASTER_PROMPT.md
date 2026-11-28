# Master Prompt — "PhysicsVoice": a voice-driven physics lab

> Paste everything below the line into Claude Code / Cursor / any coding agent to (re)build the demo.
> It's written so 7 people can each take one section and still fit together.

---

## Role & goal

You are building a **hackathon demo web app** in under 6 hours. The theme is *web apps that integrate a voice OS*.
Judging: 30 technical execution (working + reliable), 25 impact, 20 innovation, 15 design/UX, 10 pitch.
**Reliability beats breadth.** Every feature must work live, in a noisy room, on the first try.

**Product:** *PhysicsVoice* — a voice-driven physics lab for classrooms. A teacher (or student) **says** an
experiment, watches it run, then asks **"what if…?"** follow-ups and **"why?"** questions. The app changes the
scene, replays it, and explains the result **using the simulation's actual numbers**.

**Pitch line:** "Physics is learned by asking *what if*. Sliders can't keep up with curiosity — your voice can."

## Scope (do NOT expand beyond this)

Exactly two scenario types, rock solid:

1. **1D cart collisions** — cart A (red) and cart B (blue) on a track. Params: `m1, v1, m2, v2` (kg, m/s, +right),
   `restitution` e ∈ [0,1] (1 = elastic bounce, 0 = stick together).
2. **Projectile motion** — params: `speed` (m/s), `angle` (deg), `height` (launch height, m), `gravity`
   (m/s²) with presets Earth 9.81 / Moon 1.62 / Mars 3.71 / Jupiter 24.79.

Voice commands map to a small, closed set of actions: `run` (new or modified scene), `replay`, `slowmo`,
`explain`, `unsupported`. Anything else → friendly "I can do cart collisions or projectiles — try …".

## Architecture

```
Mic (push-to-talk) ──► Web Speech API (STT, live transcript on screen)
        │                      │
        │                 text command  (+ typed-input fallback box, always visible)
        ▼                      ▼
   POST /api/command  { utterance, currentScene, lastResults }
        │
        ├─► Claude (claude-opus-5-5, effort "low", structured JSON output) ─► { action, scene, say }
        └─► if server/LLM unavailable → LOCAL rule-based parser in the browser (same output shape)
                               ▼
   Deterministic physics (closed-form formulas, NOT a physics engine) ─► results (p, KE, range…)
                               ▼
   Canvas renderer (animation, ghost of previous run, slow-mo) + stats panel (this run vs previous)
                               ▼
   speechSynthesis reads `say` aloud
```

Key design rules:
- **The LLM never does physics.** It only turns language into a validated scene spec, and writes explanations
  from numbers we hand it. All numbers on screen come from exact formulas.
- **The LLM returns the FULL next scene** (not a diff) given the current scene — "make it twice as heavy" is just
  "current scene with m2 doubled". This keeps client logic trivial.
- **Clamp every parameter** client-side (mass 0.1–100 kg, |v| ≤ 30 m/s, angle 0–90°, speed 0–60 m/s,
  height 0–50 m, gravity 0.5–30).
- **Always-working fallback:** if Claude errors/times out (>8 s) or there's no API key, use the local regex
  parser. The UI shows which brain answered ("Claude" vs "Offline parser").

## Physics (exact)

Collision (1D, coefficient of restitution e):
```
v1' = (m1 v1 + m2 v2 + m2 e (v2 − v1)) / (m1 + m2)
v2' = (m1 v1 + m2 v2 + m1 e (v1 − v2)) / (m1 + m2)
p = m1 v1 + m2 v2 (conserved)     KE = ½m1v1² + ½m2v2²     ΔKE% = (KE − KE') / KE
```
Carts start with a gap; collision time = gap / (v1 − v2) when v1 > v2, else "they never meet" (say so!).

Projectile: `x = v cosθ t`, `y = h + v sinθ t − ½ g t²`.
Flight time `T = (v sinθ + √((v sinθ)² + 2gh)) / g`, range `R = v cosθ T`, max height `h + (v sinθ)²/(2g)`.

## Claude call (server, Node + `@anthropic-ai/sdk`)

- Model `claude-opus-5-5`, `output_config: { effort: "low", format: { type: "json_schema", schema } }`
  (strict schema: every object `additionalProperties: false`, all fields required).
- Beta `server-side-fallback-2026-07-01` with `fallbacks: "default"` (via `client.beta.messages.create`).
- Check `stop_reason` (`refusal`, `max_tokens`) before parsing; on any problem return HTTP 502 → client falls back.
- API key stays server-side (`ANTHROPIC_API_KEY` env var). Never ship it to the browser.
- System prompt: conventions (A = red/left, B = blue/right, + = rightward), param ranges, presets, the action
  list, and: `say` must be ≤ 2 short sentences, spoken-friendly, using numbers from `lastResults` when explaining.

Output schema:
```json
{ "action": "run|replay|slowmo|explain|unsupported",
  "scene": { "type": "collision|projectile",
             "collision": { "m1": 0, "v1": 0, "m2": 0, "v2": 0, "restitution": 0 },
             "projectile": { "speed": 0, "angle": 0, "height": 0, "gravity": 0, "planet": "Earth" } },
  "say": "string" }
```

## UI / UX (one screen)

- Big canvas (center), stats panel (right): "This run" vs "Previous run" columns.
- Bottom bar: **mic button (hold to talk; also hold Spacebar)**, live transcript, text box fallback, 4 example chips.
- Header: brain indicator (Claude / Offline), speed toggle (1× / 0.25×), Replay button.
- Projectile: draw the previous trajectory as a faded **ghost** so "what if" comparisons are visual.
- Collision: velocity arrows + labels on carts, flash at impact, momentum bar before/after.
- Dark, high-contrast, projector-friendly, large type. Works without a mouse (keyboard + voice).

## Demo script (build exactly what this needs)

1. "Show me a 2 kilogram cart at 3 meters per second hitting a 1 kilogram cart at rest."
2. "Make the blue cart way heavier." → red cart bounces back.
3. "Why did the red cart bounce backward?" → explanation with numbers, slow-mo replay.
4. "What if they stick together?" → replays; says momentum conserved, X% KE lost.
5. "Launch a ball at 20 meters per second at 45 degrees." → "Now do it on the Moon." → ghost comparison.

(Order matters: once they're sticky, "heavier" can't make the red cart bounce back.)
Rehearsal aid: `/?cmd=...&cmd=...&seek=0.7` runs commands on load and freezes the frame — use it for slide screenshots.

## Team split

| Who | Owns |
|---|---|
| 2 × Voice/AI | STT push-to-talk, `/api/command`, prompt + schema, TTS, local fallback parser |
| 2 × Sim/Render | physics.js formulas, canvas animation, ghosting, slow-mo |
| 1 × Explain | explanation templates (offline) + prompt tuning for `explain` |
| 1 × UI | layout, stats panel, chips, accessibility, projector styling |
| 1 × Pitch/QA | demo script, noisy-room testing, backup video at hour 5, slides |

## Definition of done

- All 5 demo-script lines work by voice in Chrome **and** by typing, with and without an API key.
- No console errors. Each command → visible result in < 3 s (offline) / < 6 s (Claude).
- Feature freeze at hour 4:30; only polish/rehearsal after.
