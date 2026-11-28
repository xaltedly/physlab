# physlab — PhysicsVoice

A voice-driven physics lab for classrooms, built for the Terminal X26 hackathon (theme: web apps that integrate
VoiceOS). Hold **Ctrl + Alt**, ask VoiceOS for an experiment, watch it run, then ask "what if…?" and "why?" —
VoiceOS answers out loud using the simulation's exact numbers.

> "Physics is learned by asking *what if*. Sliders can't keep up with curiosity — your voice can."

## Run it

```bash
cd physics-sandbox
npm install
npm start                # http://localhost:5173  (set ANTHROPIC_API_KEY first to use Claude; otherwise an offline parser runs)
npm test                 # physics + parser tests
```

Open http://localhost:5173 in Chrome or Edge and keep **one** tab open.

### Hook up VoiceOS
Follow [`VOICEOS_SETUP_PROMPT.md`](VOICEOS_SETUP_PROMPT.md) (paste it into Claude Code). In short:

```bash
cd physics-sandbox/voiceos-integration
bun install
bun verify.ts            # needs the web app running and the tab open — every line should be ✓
```

Then install `physics-sandbox/voiceos-integration` into VoiceOS (Settings → Agent Mode → Integrations → Install
from folder, or the fallback `tools/add-integration.mjs`).

## What's where

| Path | What |
|---|---|
| `physics-sandbox/server.mjs` | Node server: static app, Claude scene interpreter (`/api/command`), VoiceOS bridge (SSE relay) |
| `physics-sandbox/public/` | The app: exact physics (`physics.js`), offline parser (`parser.js`), canvas UI (`app.js`) |
| `physics-sandbox/voiceos-integration/` | VoiceOS integration: manifest + MCP server (`physics_command`, `get_experiment`) |
| `physics-sandbox/tools/add-integration.mjs` | Fallback installer for VoiceOS builds without "Install from folder" |
| `MASTER_PROMPT.md` | The original build spec (scope, architecture, demo script, team split) |
| `VOICEOS_SETUP_PROMPT.md` | Set up VoiceOS + the integration on a teammate's machine |
| `VOICEOS_MAIN_PATHWAY_PROMPT.md` | Making VoiceOS (Ctrl + Alt) the primary voice pathway |
| `image.jpg` | The prelim judging rubric |

## Demo script (🎬 Guided demo button walks through it)

1. "In PhysicsVoice, a 2 kilogram cart at 3 meters per second hits a 1 kilogram cart at rest"
2. "Make the blue cart way heavier" → red cart bounces back
3. "Why did the red cart bounce back?" → spoken explanation with numbers, slow-mo replay
4. "What if they stick together?"
5. "Launch a ball at 20 meters per second at 45 degrees" → "Now do it on the Moon" → "How far did it go?"
