# Master prompt — make VoiceOS the main way to talk to PhysicsVoice

> Paste below the line into Claude Code, opened in the folder that contains `physics-sandbox/`.
> Prerequisite: `VOICEOS_SETUP_PROMPT.md` has been run (VoiceOS installed, signed in, integration installed).

---

Make **VoiceOS the primary voice pathway** for PhysicsVoice: the presenter holds **Ctrl + Alt** (VoiceOS's Agent
shortcut on Windows; check `settings.keyboardShortcuts` in VoiceOS's config — the entry with `mode: 3` — and
read only that key), speaks, VoiceOS routes the request to our `physics_command` tool, the page animates, and
**VoiceOS speaks the answer back** (its `agentVoiceEnabled` setting must be on). The page's own mic and text box
stay as backups. Work step by step and run commands yourself. Never print VoiceOS config values other than the
shortcut keys.

## What to build

### 1. Integration (`physics-sandbox/voiceos-integration/`)
- **Talk-back:** VoiceOS has no "speak this" field — the model narrates the tool's JSON. So return
  `{ "reply": "<exact sentence>", "instruction": "Say the reply to the user, as written.", ...data }`, keep `reply`
  short and speakable (no symbols), and end the tool description with "Then say the `reply` to the user word for word."
- **Routing:** the tool description is the routing rule. Name the on-screen lab explicitly and list every kind of
  request (new experiment, what-if, replay, slow motion, why/how far questions) so VoiceOS doesn't answer physics
  questions from its own knowledge.
- **ASR hints:** add `"asr": { "vocabulary": ["PhysicsVoice", "kilogram", "momentum", "projectile", "elastic"] }`
  (≤ 10 terms count against the host budget).
- **Do NOT add `intents`** for now: an intent's `response` is only *displayed*, and we want the spoken explanation
  from the normal agent path.
- **Heartbeat:** on startup and every 15 s, `server.ts` POSTs `/api/voiceos/hello` (ignore errors; never `console.log`).
  This tells the web page VoiceOS has the integration loaded.

### 2. Web server (`physics-sandbox/server.mjs`)
- `POST /api/voiceos/hello` records the time and broadcasts `{type:"voiceos", connected:true}` over SSE.
- Every 10 s, if no hello for 40 s, broadcast `{type:"voiceos", connected:false}`.
- `/api/status` includes `voiceosConnected`.

### 3. Web page (`physics-sandbox/public/`)
- **Dock:** the main control is a big "Hold **Ctrl** + **Alt** and talk to VoiceOS" panel with keycaps and a live
  status line. The browser mic becomes a small "🎙 Browser mic (backup)" button; Space push-to-talk and the text
  box remain.
- **Ctrl + Alt feedback:** while both are held in the page, light the keycaps and show a "🗣 VoiceOS is listening…"
  caption; on release show "VoiceOS is thinking…" until the command arrives (or after 15 s, a hint: "VoiceOS didn't
  send that to PhysicsVoice — try starting with 'In PhysicsVoice…'"). If VoiceOS swallows the keys, nothing shows —
  harmless.
- **Status pill:** "VoiceOS: connected / offline / live" from SSE + `/api/status`.
- For VoiceOS commands, label the reply "VoiceOS says" and don't use browser TTS (VoiceOS is speaking).
- Guided demo cards say "Hold Ctrl + Alt and say:".

## Apply and verify
1. `npm test` in `physics-sandbox/`; restart the web server (`npm start`).
2. Manifest changed → ask the user before quitting VoiceOS, then: quit VoiceOS, re-run
   `node tools/add-integration.mjs "%APPDATA%\VoiceOS\config.json" "<abs path>\voiceos-integration"` (it backs up
   the config), relaunch VoiceOS with `%USERPROFILE%\.bun\bin` on PATH.
3. VoiceOS log (`%APPDATA%\VoiceOS\logs\main.log`) shows `Connection settled { serverId: 'int_dtef7mz8nv_hr' … 'connected' }`.
4. Within ~15 s the page's pill says "VoiceOS: connected".
5. Open exactly one PhysicsVoice tab, run `bun verify.ts` in `voiceos-integration/` — all ✓.
6. The user holds Ctrl + Alt and says "In PhysicsVoice, a 2 kilogram cart at 3 meters per second hits a 1 kilogram
   cart at rest", then "Make the blue cart way heavier", then "Why did the red cart bounce back?". Expect the
   animation plus a spoken answer. The log should show `Executing custom MCP tool: int_dtef7mz8nv_hr/physics_command`.
   If VoiceOS answers on its own, strengthen the tool description and reload.
