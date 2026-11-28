# PhysLab pitch: rehearsal sheet

For the presenting team. Read it aloud at least three times with the app running. The headline moment, the one
thing judges must remember, is this: **a student's incorrect assumption gets disproven by an experiment the app
designs and runs by itself.** Everything else in the two minutes sets that moment up or pays it off.

Roles (suggested): **Driver** holds Ctrl+Alt (the **left** Ctrl and **left** Alt keys, VoiceOS's Agent shortcut)
and speaks the student's lines. **Narrator** talks to the judges. With one presenter, pause the narration while you
hold Ctrl+Alt. The Driver plays the student, so say the lines like a student would, not like a command.

Say the quoted lines word for word: they are the phrasings the offline engines recognise (each one was run through
them), so the demo works even if Claude or the Wi-Fi is down. They are also guided-demo steps (`TOUR` in
`physics-sandbox/public/app.js`), so the panel shows the line and has a **Run** button. The panel's step 1 reads
"Simulate the problem on my screen"; "Simulate this problem" (and even a bare "Simulate this") runs the pinned
problem offline in exactly the same way.

This version uses guided-demo steps **1, 2, 3, 5 and 6** (press **Next** to skip step 4, the Moon what-if). Steps
7–12 (collisions, "make the red cart stop dead", the pendulum claim) are for questions.

## Numbers you will see on screen

Every row was checked by running the exact line through the app's own engines (`parser.js`, `experiments.js`,
`reverse.js`, `physics.js`) in the order of this pitch, starting from problem 3.4 pinned. The replies are what
PhysLab says (and VoiceOS reads) with the offline brain, word for word.

| Step | What lands on screen | Reply |
|---|---|---|
| "Simulate this problem" (problem 3.4: 18 m/s, 35°, 12 m cliff) | lands **43.3 m** from the base, flight 2.94 s, answer highlighted | "Horizontal distance is 43.3 meters." |
| "I think a heavier ball would go farther" | three trials side by side, mass **0.1 / 1 / 10 kg**; kept the same: speed 18 m/s, angle 35°, height 12 m, gravity 9.81 m/s²; all land at **43.3 m**; equal bars; stamp **Disproved**, headline "Disproved: mass doesn't change the range"; "Changing the mass changed nothing." | "Disproved. At 0.1, 1 and 10 kilograms, the range was 43.3 meters every time. Without air resistance, mass never enters the motion." |
| "Make it land 50 meters away" | stamp **Goal reached**, "Launch speed 18 m/s → **19.7 m/s**" (19.72 exactly), angle and height unchanged, lands at 50 m (3.1 s); "Each extra meter per second of launch speed adds 4.04 m of range." | "To land 50 meters away, launch at 19.7 meters per second. Each extra meter per second adds about 4.04 meters." |
| Ramp: "Put a 5 kilogram block on a 30 degree ramp with friction 0.2" | 4 m ramp, acceleration **3.21 m/s²**, 5.06 m/s at the bottom | "A 5 kilogram block on a 4 meter ramp at 30 degrees with friction 0.2 on Earth. It reaches the bottom at 5.06 meters per second." |
| "A heavier block slides down faster, right?" | mass **2.5 / 5 / 10 kg**, acceleration **3.21 m/s²** for each; **Disproved** ("Disproved: mass doesn't change the acceleration") | "Disproved. At 2.5, 5 and 10 kilograms, the acceleration was 3.21 meters per second squared every time. Gravity and friction both scale with mass, so it cancels." |
| Pendulum: "Swing a 2 meter pendulum from 20 degrees" | period **2.86 s** on Earth | "A 2 meter pendulum released from 20 degrees on Earth. One full swing takes 2.86 seconds." |
| "On the Moon it would swing faster, right?" | Moon / Earth / Jupiter: **7.03 / 2.86 / 1.8 s**; **Disproved** ("Disproved: on the Moon, period rises"); "Going from Earth to the Moon multiplied the period by 2.46." | "Disproved. On the Moon, Earth and Jupiter, the period was 7.03, 2.86 and 1.8 seconds. Weaker gravity pulls it back gently, so it swings slower." |

---

## 1. The 2-minute pitch

Seven beats. Start with problem 3.4 pinned (reload the app, open **Guided demo**, or click **Textbook problem 3.4**
in the projectile chips) and `textbook.html` open next to the app.

| Time | On screen | Say |
|---|---|---|
| **0:00–0:15** The problem | `textbook.html` on the left, PhysLab on the right, problem 3.4 pinned. | "Ask a class whether a heavier ball flies farther and some of them say yes. They memorize that it doesn't, but they never test it, because not every school has a lab for it. PhysLab is that lab, and you run it with your voice." |
| **0:15–0:30** Simulate this problem | Driver holds **Ctrl+Alt**: *"Simulate this problem."* Ball flies off the 12 m cliff; **43.3 m** gets the highlighter swipe. Force arrow on the ball: weight only. | "A real homework problem, set up and run from one sentence to VoiceOS. Exact answer, 43.3 meters, with the working one click away." |
| **0:30–0:55** **The headline** | Ctrl+Alt: *"I think a heavier ball would go farther."* The experiment card shows the prediction, then three panels (0.1, 1, 10 kg) launch together and land on the same spot; equal bars; the stamp says **Disproved**. VoiceOS reads the verdict. | "Watch what it does with a wrong idea. It doesn't say 'wrong'. It designs an experiment: one variable, mass, at a hundred-fold spread, with speed, angle, height and gravity held constant. Three trials, same landing point, 43.3 meters. The student's own assumption just got disproven by data." |
| **0:55–1:15** Reverse Physics | Ctrl+Alt: *"Make it land 50 meters away."* Goal card: "Goal reached", launch speed 18 → 19.7 m/s; the new arc passes the dashed ghost and lands at 50 m. Sensitivity line. | "Now the other direction. She doesn't type numbers; she names the outcome. A constrained optimizer searches the lab's allowed ranges and makes the smallest change that works: about 19.7 meters per second. And it tells her which knob matters: every extra meter per second is about 4 more meters." |
| **1:15–1:30** Second assumption (ramp) | Press **Next** past the Moon step. Ctrl+Alt: *"Put a 5 kilogram block on a 30 degree ramp with friction 0.2."* Free-body arrows appear. Then *"A heavier block slides down faster, right?"* Three masses (2.5, 5 and 10 kg) side by side, each at 3.21 m/s²; **Disproved**. | "Different topic, same trap. A heavier block has more weight pulling it down, but also more friction and more inertia. The arrows grow; the acceleration doesn't: 3.21 for every mass." |
| **1:30–1:45** How it works | Leave the comparison view on screen. | "Under the hood: VoiceOS calls our MCP tool, the sentence becomes a structured claim, and our engine designs controlled trials, runs them on exact physics, and compares the result with the prediction. Claude only reads the words; it never picks a number or a verdict. It works offline too." |
| **1:45–2:00** Close | Point at the three equal bars. | "Instead of giving students answers, we're giving them a laboratory that turns their curiosity into scientific experiments. That's PhysLab." |

**Pendulum alternative for 1:15–1:30** (guided-demo steps 11 and 12; use it if the ramp misbehaves in rehearsal):
*"Swing a 2 meter pendulum from 20 degrees."* → *"On the Moon it would swing faster, right?"* → Moon, Earth and
Jupiter side by side, periods 7.03, 2.86 and 1.8 s, Disproved. Say: "Weaker gravity, so faster? The experiment says the
opposite: on the Moon one swing takes 7 seconds instead of 2.9." This one is a nice contrast because the variable
does matter, just in the other direction.

Delivery notes:

- Talk while the trials animate. The three panels landing together is the moment, so point at them as they land.
- Let VoiceOS finish the verdict before the next Ctrl+Alt. Commands are queued, so nothing is dropped, but talking
  over the reply sounds messy.
- Say "Disproved" with the stamp, not before it. Let the data land first.

### Where each rubric line is earned

| Pts | Category | Shown at | What to make sure the judges see or hear |
|---|---|---|---|
| 30 | Technical complexity & execution | 0:30–1:45 | Automatic experiment generation (independent and controlled variables, three trials), constrained optimization with sensitivity analysis, exact physics, a real VoiceOS MCP round trip with spoken replies, all live and first try. |
| 25 | Impact & usefulness | 0:00–0:30, 1:45 | Schools without lab equipment; starts from a real homework problem; students test ideas instead of memorizing them. |
| 20 | Innovation & creativity | 0:30–0:55 | The app designs the experiment that tests the student's reasoning instead of handing over the answer. Reverse Physics turns "what do I need?" into a search. |
| 15 | Design & UX | 0:30–1:30 | Side-by-side trials, equal bars, the verdict stamp, live force arrows, the hand-drawn notebook look, the highlighter swipe. |
| 10 | Pitch & presentation | whole | Misconception in the first sentence, live by 0:15, headline by 0:55, one-sentence close. |

---

## 2. The 30-second version (hallway judge)

Have the app open on problem 3.4.

> "Students memorize physics instead of testing it, because not every school has a lab. PhysLab is a lab you
> run by voice. Watch."
>
> Ctrl+Alt: *"Simulate this problem."* (ball lands at 43.3 m)
>
> Ctrl+Alt: *"I think a heavier ball would go farther."*
>
> "It just designed an experiment: three masses, everything else held constant. Same landing spot. Disproved by
> data, not by a teacher. And if you tell it what you want, say 'make it land 50 meters away', it finds the
> settings for you. Want to try a wrong idea of your own?"

Then hand them the laptop and suggest "On the Moon it would swing faster, right?" in the pendulum lab.

---

## 3. Likely judge questions

**How does it know the assumption is wrong?**
It doesn't decide; the experiment does. The sentence becomes a structured claim: which variable changes (mass),
which way (heavier), which outcome (range), and what the student expects (it increases). The engine runs controlled
trials and compares the observed trend with the prediction. Same range for every mass contradicts "increases", so
the verdict is Disproved. A correct idea gets "Confirmed" in the same way, and a mixed result gets "Partly true".

**How is the experiment designed?**
Like a lab report. One independent variable, the one in the claim. Three levels spread widely (0.1, 1 and 10 kg for the ball;
half, same and double the block's 5 kg; Moon, Earth and Jupiter), including the student's own setup where possible. Every other variable is a controlled
variable, held at the current values and listed on the card. Every level is clamped to the lab's allowed range.
The prediction is shown before the trials run. The engine also fits an elasticity (what a 1 % change in the variable does to
the outcome: 0 for mass, −0.5 for the pendulum's gravity), and the card says it in plain words, for example "Going
from Earth to the Moon multiplied the period by 2.46."

**What optimizer do you use, and what are the constraints?**
For one variable: a 200-point scan of the allowed range to bracket the target, then bisection (the root closest to
the current value wins), or golden-section search for "as far as possible" and for the closest reachable value. For two variables: Nelder–Mead on a normalized box
with a minimal-change penalty, so it prefers the setting closest to what the student already has. The constraints
are the lab's physical ranges (for example speed 0–100 m/s, angle 0–90°), and every candidate goes through the same
clamp as every other scene. If a target is impossible, it says the closest reachable value. Sensitivity comes from
central finite differences at the solution.

**Is it a real physics engine?**
Two kinds. The four exact labs (projectile, ramp, collision, pendulum) use closed-form solutions of the equations of
motion, so the numbers match a textbook to rounding and are unit-tested against hand-checked values. The pendulum
uses the exact large-angle period (an elliptic integral) with an RK4 animation. The sandbox runs Matter.js, a live
rigid-body engine, for free play. We use exact solutions for the experiments because a verdict must not depend on
numerical error.

**Isn't "mass doesn't matter" only true without air resistance?**
Yes, and the why line says so: our projectile model has no drag. With drag, two same-size balls of different mass
do land slightly differently. That's the honest scope of the model, and a good next experiment for a student.

**Doesn't the AI hallucinate?**
The language model never computes a number. Claude only turns words into a scene, a claim or a goal using a strict
JSON schema with closed lists of values. The experiment design, the verdict and the optimum all come from our own
code running exact physics. For the demo lines, the offline engines handle the sentence without calling Claude at
all.

**What if VoiceOS mishears you?**
The caption on the stage shows exactly what was heard. Say it again, type it, or hold Space for the browser mic.
Out-of-range values are clamped and the reply says what was used.

**What if the Wi-Fi dies?**
It keeps working. Claim detection, experiment design, the optimizer and the physics all run in the browser. Fonts
and libraries are served by our own server. If Claude doesn't answer within 9 seconds (8 for a VoiceOS command), the
offline brain answers. Reading a screenshot is the one feature that needs Claude.

**Why VoiceOS instead of a mic button?**
VoiceOS is already on the student's desktop and works across apps: read the problem in a PDF, hold Ctrl+Alt, and say
"simulate this problem" without switching windows. It also speaks the verdict back. We keep a browser mic as a backup.

**How is this different from PhET or a calculator?**
PhET sims are excellent, but you set the sliders yourself and they don't argue with you. PhysLab starts from your
homework problem, takes your guess as a hypothesis, and designs the experiment that tests it. A calculator gives a
number; we give the experiment behind it.

**What's next?**
Air resistance as a variable (so the mass experiment gets more interesting), more units such as circuits and waves,
and a teacher mode that collects the class's predictions before running the experiment.

**What does it cost, and how fast is it?**
The demo lines cost nothing: they run locally. Other commands use one short Claude call at low effort with
structured output. The demo lines run in the browser, so the page animates as soon as the tab receives the command.

**Can I try it?**
Yes. Ask them for a physics belief and say it to PhysLab.

---

## 4. Failure playbook

| Symptom | What to do, in order |
|---|---|
| **The claim runs as a normal what-if** (one throw, no three panels) | Say it again with a belief marker: "I think a heavier ball would go farther." Then press the guided demo's **Run** for that step. If panels still don't appear, say "Make it heavier": the projectile lab explains that mass doesn't change the path, and keep narrating. |
| **Trial panels or bar chart missing, verdict only** | The comparison module didn't load. Keep going; read the three numbers from the reply ("all three landed 43.3 meters away"). Reload between pitches, not during one. |
| **VoiceOS answers on its own** ("Yes, heavier objects…") | That's VoiceOS's own model, not PhysLab. Say "In PhysLab, I think a heavier ball would go farther." Then Space (browser mic) or type it. Afterwards, check that the v2.1.0 manifest is installed. |
| **"Make it land 50 meters away" says it can't** | It may have searched the angle at a fixed speed, which tops out at 43.4 m (37.3°); the reply then suggests 19.7 m/s itself. Say "What speed makes it land 50 meters away?" |
| **Different numbers than this sheet** | Trust the screen; the solver is exact. Read the number on the panel. Fix this sheet after the pitch. |
| **VoiceOS doesn't respond** | 1. Is the pill "VoiceOS connected"? 2. Start with the app name: "In PhysLab, …". 3. Hold **Space** for the browser mic and say the same line. 4. Press **Run** in the guided demo. Say "Let me run that from the demo panel." |
| **Pill says "VoiceOS offline"** | Don't debug on stage. Use Space or Run for the rest of the pitch. Afterwards: restart VoiceOS and wait for the 15 s heartbeat. |
| **Claude is slow** | Do nothing. The demo's claim and goal lines don't use Claude. Other commands fall back offline after 9 s (8 for VoiceOS) and the Brain pill says so. |
| **Wi-Fi is gone** | VoiceOS and the browser mic may need the network. Type the line or press Run. Every demo line works offline. |
| **"PhysLab isn't open in a browser"** (older builds may still say "PhysicsVoice") | The tab was closed or the server restarted. Open `http://localhost:5173` and reload. Reloading the same tab is safe; it keeps its id. |
| **The wrong tab animates, or nothing visible happens** | Commands go to the most recently focused tab. Close every other PhysLab tab, then click once on the app window. |
| **Projector is dim** | Night light off, brightness to maximum, browser zoom with Ctrl and plus. Point at the bars and the banner. |
| **Sound missing** | Check the mute button (M) and system volume. |

Keyboard shortcuts on the stage: **R** replay, **S** slow motion, **M** mute.

---

## 5. Pre-demo checklist

- [ ] In `physics-sandbox/`, run `npm start` (Node 22.12+). The console prints "PhysLab running at
      http://localhost:5173" and "Claude: ON".
- [ ] Exactly one Chrome or Edge tab open at `http://localhost:5173`. Close other copies.
- [ ] **PhysLab manifest v2.1.0 installed in VoiceOS.** The manifest changed (name and routing text), and VoiceOS
      keeps its own copy, so install it again even if an older version is installed. The id is unchanged, so it
      replaces the old record. Do this the day before, not on stage. On VoiceOS 0.1.43 (Windows), use Option B:
      1. Quit VoiceOS fully (close it, then `Stop-Process -Name VoiceOS` in PowerShell).
      2. In Command Prompt, from the repo root: `node physics-sandbox/tools/add-integration.mjs "%APPDATA%\VoiceOS\config.json" "<abs path>\physics-sandbox\voiceos-integration"`
         (in PowerShell, use `"$env:APPDATA\VoiceOS\config.json"` for the first path). It backs up the config and
         never prints it; never paste the config anywhere.
      3. Relaunch VoiceOS.
      4. `%APPDATA%\VoiceOS\logs\main.log` shows `Connection settled { serverId: 'int_dtef7mz8nv_hr', state: 'connected' }`.
- [ ] The pill in the app shows **VoiceOS connected** (allow about 15 s).
- [ ] Agent shortcut checked: hold **Left Ctrl + Left Alt** once and confirm VoiceOS starts listening.
- [ ] Brain pill says "Brain: Claude" (the headline lines work either way).
- [ ] `http://localhost:5173/textbook.html` open in a second window, problem 3.4 visible.
- [ ] Rehearsed once by voice in the room: "Simulate this problem" → heavier-ball claim (three panels, Disproved)
      → "Make it land 50 meters away" → ramp claim (or the pendulum on the Moon). Numbers match the table at the top.
- [ ] Reload the app page to reset, then pin problem 3.4.
- [ ] Laptop volume up, app not muted, projector audio tested with one command.
- [ ] Notifications off (Windows Focus), screen saver off, charger plugged in.
