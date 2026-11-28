# PhysLab demo assets

Backup visuals for the pitch slides, and a fallback if the live demo fails. All shots are 1920x1080 (the textbook is
1280x900), captured headless from the offline brain, so every number matches the live app and `PITCH.md`.

## v3: Counterexample Engine, Reverse Physics, force diagrams (current look)

Taken in the pitch's order from problem 3.4 pinned, with the exact lines from `PITCH.md`. Use these for the slides;
the older shots below predate the restyle.

| File | Slide caption |
|---|---|
| `v3-counterexample-heavier-ball-midrun.png` | "I think a heavier ball would go farther": the app designs the experiment. Three trials (0.1, 1 and 10 kg) fly side by side on one clock; the Experiment card lists the idea, the changed variable and everything kept the same. |
| `v3-counterexample-heavier-ball-verdict.png` | Same experiment at the verdict: all three land at 43.3 m, equal bars, stamped **Disproved**: "mass doesn't change the range". |
| `v3-counterexample-ramp-verdict.png` | "A heavier block slides down faster, right?": 2.5, 5 and 10 kg on the same 30° ramp with μ = 0.2. The arrows grow with mass, the acceleration doesn't: 3.21 m/s² each, **Disproved**. |
| `v3-counterexample-pendulum-moon-verdict.png` | "On the Moon it would swing faster, right?": Moon, Earth and Jupiter side by side, periods 7.03, 2.86 and 1.8 s. **Disproved**: weaker gravity means a slower swing. |
| `v3-reverse-land-50m.png` | Reverse Physics, "Make it land 50 meters away": the optimizer changes only the launch speed (18 → 19.7 m/s), the new arc lands at 50 m past the dashed ghost of the 43.3 m throw, and the goal card shows how sensitive the range is to each knob. |
| `v3-forces-projectile.png` | Force diagram, projectile: in flight the only force is the weight, mg = 9.81 N, with the velocity and its components. |
| `v3-forces-ramp.png` | Force diagram, ramp: normal force, friction and weight on the 5 kg block mid-slide, with live energy bars (height, motion, heat). |
| `v3-forces-collision.png` | Force diagram, collision: at contact each cart pushes the other equally hard in opposite directions (Newton's third law), with the impulse J. |
| `v3-forces-pendulum.png` | Force diagram, pendulum: tension along the string and weight on the bob, with the velocity, for a 2 m pendulum released from 20° (period 2.86 s). |

## Earlier shots

| File | Slide caption |
|---|---|
| `01-problem-3.4-solved.png` | Textbook problem 3.4, simulated and solved: the ball lands 43.3 m out, the answer is highlighted, and the working shows each step with the problem's own numbers. |
| `02-moon-vs-earth-ghost.png` | "Now do it on the Moon": same kick, 204 m instead of 43.3 m, with the Earth arc kept as a dashed ghost. |
| `03-ramp-friction.png` | 5 kg block on a 30° ramp with μ = 0.2, mid-slide: free-body arrows (N, f, mg) and live energy bars, 3.21 m/s². |
| `04-ramp-frictionless.png` | "What if the ramp is frictionless?": 4.9 m/s², the friction arrow is gone and the heat bar stays empty. |
| `05-collision-mid-flight.png` | A 2 kg cart at 3 m/s heading for a 1 kg cart at rest; total momentum 6 kg·m/s. |
| `06-heavier-blue-cart-bounce.png` | "Make the blue cart way heavier": the red cart bounces back at 1.29 m/s and momentum is still 6. |
| `07-pendulum-earth-vs-moon.png` | 2 m pendulum from 20° on the Moon: period 7.03 s, against 2.86 s on Earth in the Before column. |
| `08-sandbox.png` | Free-play sandbox: balls and boxes dropped by voice, settled on the ramp and floor (Matter.js). |
| `09-textbook.png` | The worksheet the demo starts from (`textbook.html`): real word problems, copy or say "simulate the problem on my screen". |
| `10-guided-demo.png` | The built-in guided demo, step 1 of 11 (the demo now has 12 steps), with problem 3.4 pinned and the exact line to say on screen. |
| `frames-3.4/frame-01.png` … `frame-30.png` | 30 evenly spaced frames of problem 3.4 from launch to landing. The answer highlight appears on the last frame. Use them for a GIF or a click-through slide. |

Notes

- The top bar reads "VoiceOS offline" and "Brain: offline parser" because the captures run without VoiceOS or Claude.
  Crop the top bar if that distracts on a slide.
- The live demo runs on port 5173. The earlier shots used a separate server on port 5187 and the v3 shots port 5172, so
  they didn't touch the demo tab. The v3 shots hide the caption bubble and the speed badge.
- To rebuild a GIF from the frames, for example: `ffmpeg -framerate 10 -i frames-3.4/frame-%02d.png -vf "scale=960:-1" problem-3.4.gif`.
