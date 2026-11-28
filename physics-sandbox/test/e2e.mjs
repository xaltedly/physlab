// End-to-end smoke test in a real browser (headless Edge or Chrome via puppeteer-core).
//   npm run e2e              offline brain (Claude disabled for the test server)
//   npm run e2e -- --claude  use the ANTHROPIC_API_KEY from .env (costs a few cents, slower)
// Starts its own server on port 5199, clicks through every lab, chip, sample problem and guided-demo step,
// sends commands through the VoiceOS bridge, and fails on any console error, page error or failed request.
// Screenshots go to test/screenshots/.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { SAMPLE_PROBLEMS } from "../public/problems.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const shots = process.env.E2E_SHOTS ? path.resolve(process.env.E2E_SHOTS) : path.join(here, "screenshots");
mkdirSync(shots, { recursive: true });
const useClaude = process.argv.includes("--claude");
const PORT = Number(process.env.E2E_PORT) || 5199;
// Chips that state a prediction (Counterexample Engine) or a desired outcome (Reverse Physics).
const CLAIM_CHIP = /^I think|right\?$|^If .+, .+ is lost$/i;
const GOAL_CHIP = /^Make (it land|it reach|the period|the red cart stop)/i;
const BASE = `http://localhost:${PORT}`;

const BROWSERS = [
  process.env.BROWSER_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);
const executablePath = BROWSERS.find((p) => existsSync(p));
if (!executablePath) { console.error("No Chrome/Edge found. Set BROWSER_PATH."); process.exit(1); }

let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? "✓" : "✗"} ${msg}`); if (!ok) failures++; };

// --- server ---
const env = { ...process.env, PORT: String(PORT) };
if (!useClaude) { env.ANTHROPIC_API_KEY = ""; env.ANTHROPIC_AUTH_TOKEN = ""; }
const server = spawn(process.execPath, ["server.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`server didn't start:\n${serverLog}`)), 8000);
  server.stdout.on("data", () => { if (serverLog.includes("running at")) { clearTimeout(t); resolve(); } });
});

// A throwaway profile, so this works even while your normal Edge/Chrome is open.
const userDataDir = mkdtempSync(path.join(os.tmpdir(), "physlab-e2e-"));
let browser;
try {
  browser = await puppeteer.launch({
    executablePath, headless: true, userDataDir,
    args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio", "--no-first-run", "--no-default-browser-check"],
  });
} catch (err) {
  server.kill();
  console.error(`Couldn't start ${executablePath}: ${err.message}`);
  process.exit(1);
}
const problems = [];
try {
  const page = await browser.newPage();
  page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  page.on("requestfailed", (r) => {
    // A slow live Claude call is aborted by the app's own timeout and the offline brain answers instead: by design, so note it.
    if (/\/api\/(command|problem)$/.test(r.url()) && r.failure()?.errorText === "net::ERR_ABORTED") console.log(`  note: Claude call timed out, offline backup used (${r.url()})`);
    else problems.push(`request failed: ${r.url()} ${r.failure()?.errorText}`);
  });
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("/api/command") && !r.url().includes("/api/problem")) problems.push(`HTTP ${r.status()} ${r.url()}`); });

  await page.setViewport({ width: 1366, height: 768 });
  await page.goto(BASE, { waitUntil: "load" });
  await page.waitForSelector("body[data-ready='1']", { timeout: 10000 });
  check(true, "page loaded");

  const fonts = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family); });
  check(fonts.some((f) => f.includes("Atkinson Hyperlegible")) && fonts.some((f) => f.includes("Caveat")), `local fonts loaded (${[...new Set(fonts)].join(", ")})`);
  check(await page.evaluate(() => typeof window.Matter === "object"), "Matter.js loaded from /vendor");

  const idle = () => page.evaluate(() => window.physicsVoice.idle());
  const settle = async (ms = 400) => { await idle(); await new Promise((r) => setTimeout(r, ms)); };
  const st = () => page.evaluate(() => ({
    type: window.physicsVoice.state.scene.type,
    reply: document.getElementById("reply").textContent,
    answer: document.getElementById("problemAnswer").textContent,
    tag: window.physicsVoice.state.history[0]?.tag ?? "",
  }));
  check((await page.title()) === "PhysLab", `page title is “${await page.title()}”`);
  // The engines load lazily (dynamic import); wait until both have been fetched before clicking chips.
  await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => /\/experiments\.js$/.test(e.name)) && performance.getEntriesByType("resource").some((e) => /\/reverse\.js$/.test(e.name)), { timeout: 10000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 300));

  // What the Counterexample Engine / Reverse Physics left behind.
  const exState = () => page.evaluate(() => {
    const ex = window.physicsVoice.state.experiment;
    const sec = document.getElementById("experimentSection");
    return {
      ex: ex ? { t: ex.t, duration: ex.duration, playing: ex.playing, verdict: ex.report?.verdict, topic: ex.report?.topic, say: ex.report?.say, trials: ex.report?.trials?.length ?? 0 } : null,
      visible: Boolean(sec && !sec.hidden && sec.getBoundingClientRect().height > 0),
      cardVerdict: document.querySelector("#experimentCard .xp-verdict")?.textContent ?? "",
      card: document.getElementById("experimentCard")?.textContent ?? "",
      reply: document.getElementById("reply").textContent,
      tag: window.physicsVoice.state.history[0]?.tag ?? "",
      results: window.physicsVoice.state.results,
      sceneType: window.physicsVoice.state.scene.type,
    };
  });
  const VERDICT_WORD = { refuted: "Disproved", supported: "Confirmed", partly: "Partly true" };
  // The spoken reply leads with the verdict ("Disproved. …") or, for an inferred claim, ends with it ("… False.").
  const VERDICT_SAY = {
    refuted: /\bDisproved\b|\bFalse\./,
    supported: /\bConfirmed\b|\bTrue\./,
    partly: /\bPartly\b|\bIt depends\b/,
  };
  const checkClaim = async (label, topic) => {
    const s = await exState();
    const ok = s.ex && s.visible && VERDICT_WORD[s.ex.verdict] && s.cardVerdict === VERDICT_WORD[s.ex.verdict] && s.ex.trials >= 2;
    check(ok, `    claim → experiment card “${s.cardVerdict}” (${s.ex?.verdict}, ${s.ex?.trials} trials, ${s.ex?.topic} lab)`);
    check(s.tag.includes("experiment"), `    claim is logged as an experiment (${s.tag})`);
    check(Boolean(s.ex?.say) && s.reply === s.ex.say && VERDICT_SAY[s.ex?.verdict]?.test(s.reply), `    reply speaks the verdict: “${s.reply.slice(0, 90)}”`);
    check(s.ex?.topic === topic, `    claim stays in the ${topic} lab (${s.ex?.topic})`);
    // Every claim chip and tour claim is a classic misconception, so the experiment must disprove it
    // whatever the lab's current settings are (e.g. already on the Moon).
    check(s.ex?.verdict === "refuted", `    “${label}” is disproved (got ${s.ex?.verdict})`);
  };
  // Goal chips and what "reached" means for each (state.results is the exact solver's output).
  const GOAL_EXPECT = [
    [/land 50 meters/i, (r) => r.type === "projectile" && Math.abs(r.range - 50) / 50 <= 0.01, (r) => `range ${r.range?.toFixed(3)} m`],
    [/bottom at 5 m\/s/i, (r) => r.type === "incline" && r.reachesBottom && Math.abs(r.finalSpeed - 5) / 5 <= 0.01, (r) => `final speed ${r.finalSpeed?.toFixed(3)} m/s`],
    [/period exactly 2 seconds/i, (r) => r.type === "pendulum" && Math.abs(r.period - 2) / 2 <= 0.01, (r) => `period ${r.period?.toFixed(4)} s`],
    [/red cart stop dead/i, (r) => r.type === "collision" && Math.abs(r.v1f) < 0.03, (r) => `red after ${r.v1f?.toFixed(4)} m/s`],
  ];
  const checkGoal = async (label, topic) => {
    const s = await exState();
    check(s.visible && /Goal reached|Closest possible/.test(s.cardVerdict) && s.tag.includes("reverse physics") && s.sceneType === topic,
      `    goal → card “${s.cardVerdict}” (${s.tag}, ${s.sceneType} lab)`);
    const exp = GOAL_EXPECT.find(([re]) => re.test(label));
    if (exp) check(exp[1](s.results), `    goal achieved: ${exp[2](s.results)}`);
  };

  // The commands a presenter would say in each lab: run, what-if, a misconception, a goal.
  const LAB_COMMANDS = {
    projectile: ["Launch a ball at 20 m/s at 45 degrees", "Now do it on the Moon", "I think a heavier ball would go farther", "Make it land 50 meters away", "How far did it go?"],
    incline: ["Put a 5 kg block on a 30 degree ramp with friction 0.2", "What if the ramp is frictionless?", "A heavier block slides down faster, right?", "Make it reach the bottom at 5 m/s"],
    collision: ["A 2 kg cart at 3 m/s hits a 1 kg cart at rest", "Make the blue cart way heavier", "If they stick together, momentum is lost", "Make the red cart stop dead"],
    pendulum: ["Swing a 2 meter pendulum from 20 degrees", "Now on the Moon", "On the Moon it would swing faster, right?", "Make the period exactly 2 seconds"],
    sandbox: ["Drop 10 balls", "Add 5 boxes", "Make everything super bouncy", "Moon gravity", "Clear everything"],
  };

  // every lab tab
  for (const topic of ["projectile", "incline", "collision", "pendulum", "sandbox"]) {
    await page.click(`.tab[data-topic="${topic}"]`);
    await settle(topic === "sandbox" ? 1500 : 600);
    const s = await st();
    check(s.type === topic, `tab ${topic} → ${s.reply.slice(0, 70)}`);
    // the example commands for that lab (the dock no longer shows them as chips, so they're typed in)
    check(!(await page.$("#chips")), "no example-prompt chips in the dock");
    for (const label of LAB_COMMANDS[topic]) {
      const kind = CLAIM_CHIP.test(label) ? "claim" : GOAL_CHIP.test(label) ? "goal" : "run";
      await page.evaluate((label) => window.physicsVoice.run(label), label);
      await settle(250);
      const after = await st();
      // A claim's verdict can legitimately say "doesn't"/"didn't", so only plain failures count there.
      const failure = kind === "claim" ? /went wrong|I can run|couldn't do/ : /didn't|couldn't|went wrong|I can run/;
      check(!failure.test(after.reply) && !after.tag.includes("not understood"), `  chip “${label}” → ${after.reply.slice(0, 80)}`);
      if (kind === "claim") await checkClaim(label, topic);
      else if (kind === "goal") await checkGoal(label, topic);
      else if (/experiment|reverse physics/.test(after.tag)) console.log(`  note: plain chip “${label}” was handled as ${after.tag.split(" · ").pop()}`);
    }
    await page.screenshot({ path: path.join(shots, `lab-${topic}.png`) });
  }

  // sample problems: answer appears after the animation lands
  const EXPECT = { "3.4": "43.3 m", "4.7": "4.11 m/s", "6.2": "8.57 m/s", "9.1": "6.05 s" };
  for (const p of SAMPLE_PROBLEMS) {
    await page.evaluate((t) => window.physicsVoice.loadProblem(t), p.text);
    await page.waitForFunction((v) => document.getElementById("problemAnswer").textContent === v, { timeout: 20000 }, EXPECT[p.id]).catch(() => {});
    const s = await st();
    check(s.answer === EXPECT[p.id], `problem ${p.id} → answer “${s.answer}” (expected ${EXPECT[p.id]})`);
    await page.screenshot({ path: path.join(shots, `problem-${p.id}.png`) });
  }
  await page.click("#workingBtn");
  check(await page.$eval("#working", (el) => !el.hidden && el.children.length > 1), "show working lists steps");

  // paste a problem as text (Ctrl+V on the page)
  await page.click("#problemClear");
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, SAMPLE_PROBLEMS[1].text);
  await page.waitForFunction((v) => document.getElementById("problemAnswer").textContent === v, { timeout: 20000 }, "4.11 m/s").catch(() => {});
  check((await st()).answer === "4.11 m/s", "pasted problem text is solved");

  // typed problem via the dialog
  await page.click("#problemClear");
  await page.click("#problemPasteBtn");
  await page.type("#problemInput", "A stone is thrown horizontally at 15 m/s from a 20 m high building. How long does it take to hit the ground?");
  await page.click("#problemSubmit");
  await page.waitForFunction((v) => document.getElementById("problemAnswer").textContent === v, { timeout: 20000 }, "2.02 s").catch(() => {});
  check((await st()).answer === "2.02 s", "dialog problem is solved");

  // typed command + controls
  await page.click("#textInput");
  await page.keyboard.type("launch a ball at 30 m/s at 60 degrees on mars");
  await page.keyboard.press("Enter");
  await settle();
  check((await page.evaluate(() => window.physicsVoice.state.scene.projectile.planet)) === "Mars", "typed command runs");
  check((await st()).reply.includes("Mars"), "reply names the planet actually used");
  for (const id of ["#slowBtn", "#replayBtn", "#slowBtn", "#muteBtn", "#muteBtn"]) await page.click(id);
  check(true, "replay / slow motion / mute buttons");

  // guided demo, every step via Run
  await page.click("#tourBtn");
  let steps = 0;
  const tourPos = () => page.$eval("#tour", (el) => (el.hidden ? -1 : window.physicsVoice.state.tour));
  while ((await tourPos()) >= 0 && steps < 20) {
    const before = await tourPos();
    const say = await page.$eval("#tourSay", (el) => el.textContent);
    await page.click("#tourRun");
    await settle(900);
    const s = await st();
    const after = await tourPos();
    check(!/went wrong|no problem loaded|I can run|couldn't do/.test(s.reply) && !s.tag.includes("not understood") && (after === -1 || after === before + 1),
      `tour ${before + 1}: ${say} → ${s.reply.slice(0, 80)}`);
    if (/heavier ball would go farther/.test(say)) await checkClaim(say, "projectile");
    if (/land 50 meters/.test(say)) await checkGoal(say, "projectile");
    steps++;
    // A step that didn't run doesn't advance the tour; skip it instead of retrying it forever.
    if (after === before) await page.click("#tourNext");
  }
  check(steps === 12, `guided demo completed (${steps} of 12 steps)`);

  // Counterexample Engine on the stage: mid-run and end screenshots, Replay restarts the comparison, Close hides it.
  await page.evaluate(() => window.physicsVoice.run("Launch a ball at 20 m/s at 45 degrees"));
  await settle(100);
  await page.evaluate(() => window.physicsVoice.run("I think a heavier ball would go farther"));
  await idle();
  let s = await exState();
  check(s.ex && s.ex.duration > 0, `comparison running (${s.ex?.trials} trials, ${s.ex?.duration?.toFixed(2)} s of sim time)`);
  if (s.ex) {
    await page.waitForFunction(() => { const ex = window.physicsVoice.state.experiment; return !ex || ex.t >= ex.duration * 0.4; }, { timeout: 30000, polling: "raf" }).catch(() => {});
    await page.screenshot({ path: path.join(shots, "experiment-mid.png") });
    s = await exState();
    check(s.ex && s.ex.t > 0 && s.ex.t < s.ex.duration, `comparison mid-run screenshot at t=${s.ex?.t?.toFixed(2)} s`);
    await page.waitForFunction(() => { const ex = window.physicsVoice.state.experiment; return !ex || !ex.playing; }, { timeout: 30000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 300));
    s = await exState();
    check(s.ex && !s.ex.playing && Math.abs(s.ex.t - s.ex.duration) < 1e-6, `comparison finished (t=${s.ex?.t?.toFixed(2)} of ${s.ex?.duration?.toFixed(2)} s)`);
    await page.screenshot({ path: path.join(shots, "experiment-end.png") });
    const tEnd = s.ex?.t ?? 0;
    await page.click("#replayBtn");
    s = await exState();
    check(s.ex && s.ex.playing && s.ex.t < tEnd * 0.5, `Replay restarts the comparison (t ${tEnd.toFixed(2)} → ${s.ex?.t?.toFixed(2)})`);
    await page.click("#experimentClear");
    s = await exState();
    check(!s.visible && s.ex === null, "Experiment card Close hides it and leaves the comparison");
  }

  // Reverse Physics result
  await page.evaluate(() => window.physicsVoice.run("Make it land 50 meters away"));
  await idle();
  await checkGoal("Make it land 50 meters away", "projectile");
  await page.waitForFunction(() => !window.physicsVoice.state.playing, { timeout: 30000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 300));
  await page.screenshot({ path: path.join(shots, "goal-land-50m.png") });

  // VoiceOS bridge: server relays to the open tab and returns the outcome
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const post = async (body) => {
    const r = await fetch(`${BASE}/api/voiceos/command`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  let r = await post({ command: "a 2 kg cart at 3 m/s hits a 1 kg cart at rest" });
  check(r.status === 200 && r.body.results?.type === "collision", `VoiceOS command → ${r.status} ${r.body.say ?? r.body.error}`);
  r = await post({ command: "why did it do that" });
  check(r.status === 200 && r.body.action === "explain", `VoiceOS question → ${r.body.say ?? r.body.error}`);
  r = await post({ problem: SAMPLE_PROBLEMS[0].text });
  check(r.status === 200 && r.body.problem?.answer === "43.3 m" && /43\.3/.test(r.body.say), `VoiceOS load_problem → ${r.body.say ?? r.body.error}`);
  const state = await (await fetch(`${BASE}/api/state`)).json();
  check(state.problem?.answer === "43.3 m", "GET /api/state includes the pinned problem");
  r = await post({ command: "I think a heavier ball would go farther" });
  check(r.status === 200 && r.body.action === "test_claim" && Boolean(VERDICT_WORD[r.body.experiment?.verdict]) && Boolean(r.body.say),
    `VoiceOS claim → ${r.body.action} ${r.body.experiment?.verdict}: ${r.body.say ?? r.body.error}`);
  const st2 = await (await fetch(`${BASE}/api/state`)).json();
  check(Boolean(st2.experiment?.verdict) && st2.experiment.verdict === r.body.experiment?.verdict, `GET /api/state includes the experiment (${st2.experiment?.verdict})`);
  r = await post({ command: "make it land 50 meters away" });
  check(r.status === 200 && r.body.action === "reverse_goal" && r.body.goal?.ok === true && Math.abs(r.body.results?.range - 50) <= 0.5 && Boolean(r.body.say),
    `VoiceOS goal → ${r.body.action} (range ${r.body.results?.range}): ${r.body.say ?? r.body.error}`);
  await page.screenshot({ path: path.join(shots, "voiceos.png") });

  // ---- Sketch to Reality: draw (example), Done, the app listens for details, then the sketch comes alive ----
  {
    await page.setViewport({ width: 1366, height: 768 });
    await page.click("#sketchBtn");
    await page.waitForSelector(".sketchpad:not([hidden])", { timeout: 5000 });
    check(true, "Sketch to Reality opens the whiteboard");
    await page.click(".sk-example");
    const seen = await page.$eval(".sk-status", (el) => el.textContent);
    check(/I see a [\d.]+ degree ramp/.test(seen), `example sketch recognized: “${seen.slice(0, 80)}”`);
    await page.screenshot({ path: path.join(shots, "sketch-drawn.png") });
    await page.click(".sk-done");
    await idle();
    const listen = await page.evaluate(() => ({
      status: document.querySelector(".sk-status").textContent,
      listening: document.querySelector(".sketchpad").classList.contains("listening"),
      pending: Boolean(window.physicsVoice.state.sketchPending),
      reply: document.getElementById("reply").textContent,
    }));
    check(listen.listening && listen.pending && /mass/.test(listen.status) && /friction/.test(listen.status), `after Done the app listens for details: “${listen.reply.slice(0, 90)}”`);
    const before = await page.evaluate(() => window.physicsVoice.state.scene.type);
    await page.evaluate(() => window.physicsVoice.run("it's a two kilogram block"));
    const partial = await page.evaluate(() => ({ reply: document.getElementById("reply").textContent, open: !document.querySelector(".sketchpad").hidden, type: window.physicsVoice.state.scene.type }));
    check(partial.open && /still need/.test(partial.reply) && /friction/.test(partial.reply) && partial.type === before, `partial details keep listening: “${partial.reply}”`);
    await page.evaluate(() => { window.__sketchRun = window.physicsVoice.run("with a friction coefficient of 0.2, bring it to life"); });
    await new Promise((r) => setTimeout(r, 650));
    await page.screenshot({ path: path.join(shots, "sketch-morph.png") });
    await page.evaluate(() => window.__sketchRun);
    await new Promise((r) => setTimeout(r, 900));
    const live = await page.evaluate(() => ({ scene: window.physicsVoice.state.scene, open: !document.querySelector(".sketchpad").hidden, reply: document.getElementById("reply").textContent, pending: window.physicsVoice.state.sketchPending }));
    const inc = live.scene.incline;
    check(live.scene.type === "incline" && inc.mass === 2 && inc.friction === 0.2 && inc.angle > 20 && inc.angle < 35 && !live.open && !live.pending,
      `sketch became a running ramp: ${inc.angle.toFixed(1)}°, ${inc.mass} kg, μ ${inc.friction}, ${inc.length.toFixed(2)} m; “${live.reply.slice(0, 70)}”`);
    await page.screenshot({ path: path.join(shots, "sketch-sim.png") });
    await page.evaluate(() => window.physicsVoice.run("now do it on the Moon"));
    check((await page.evaluate(() => window.physicsVoice.state.scene.incline.planet)) === "Moon", "follow-up command changes gravity on the sketched ramp");
    await page.evaluate(() => window.physicsVoice.run("make it frictionless"));
    const after = await page.evaluate(() => window.physicsVoice.state.scene.incline);
    check(after.friction === 0 && Math.abs(after.angle - inc.angle) < 1e-9, "follow-up command changes friction and keeps the drawn angle");

    // invalid sketch: nothing drawn -> a reason, no simulation
    await page.click("#sketchBtn");
    await page.waitForSelector(".sketchpad:not([hidden])");
    await page.click(".sk-clear");
    await page.click(".sk-done");
    await idle();
    const err = await page.$eval(".sk-status", (el) => ({ text: el.textContent, warn: el.classList.contains("warn") }));
    check(err.warn && /can't find a ramp/.test(err.text), `empty sketch is rejected: “${err.text.slice(0, 70)}”`);
    await page.click(".sk-close");

    // the same flow through the VoiceOS bridge
    const vo = async (body) => (await fetch(`${BASE}/api/voiceos/command`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const opened = await vo({ command: "open the whiteboard" });
    check(opened.action === "sketch" && (await page.$eval(".sketchpad", (el) => !el.hidden)), `VoiceOS opens the whiteboard: “${opened.say?.slice(0, 60)}”`);
    await page.click(".sk-example");
    const made = await vo({ command: "Make this a two-kilogram block with a friction coefficient of 0.2 and bring it to life" });
    check(made.action === "run" && made.scene?.type === "incline" && made.scene.incline.mass === 2 && /sketch is now a simulation/.test(made.say ?? ""),
      `VoiceOS brings the sketch to life: “${(made.say ?? made.error ?? "").slice(0, 90)}”`);
  }

  // the footer never overlaps the main area, even on short windows (the page scrolls instead)
  for (const [w, h] of [[1366, 560], [1366, 768], [1920, 1080], [1024, 640]]) {
    await page.setViewport({ width: w, height: h });
    await new Promise((res) => setTimeout(res, 300));
    const gap = await page.evaluate(() => document.querySelector('.dock').getBoundingClientRect().top - document.querySelector('.layout').getBoundingClientRect().bottom);
    check(gap >= -1, );
  }

  // the footer never overlaps the main area, even on short windows (the page scrolls instead)
  for (const [w, h] of [[1366, 560], [1366, 768], [1920, 1080], [1024, 640]]) {
    await page.setViewport({ width: w, height: h });
    await new Promise((res) => setTimeout(res, 300));
    const gap = await page.evaluate(() => document.querySelector(".dock").getBoundingClientRect().top - document.querySelector(".layout").getBoundingClientRect().bottom);
    check(gap >= -1, `${w}x${h}: footer below the main area (gap ${Math.round(gap)} px)`);
  }

  // layouts
  for (const [w, h, name] of [[1920, 1080, "1080p"], [390, 844, "phone"]]) {
    await page.setViewport({ width: w, height: h });
    await new Promise((res) => setTimeout(res, 500));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    check(!overflow, `${name}: no horizontal scroll`);
    await page.screenshot({ path: path.join(shots, `layout-${name}.png`), fullPage: name === "phone" });
  }

  // textbook page
  const tb = await browser.newPage();
  tb.on("console", (m) => { if (m.type() === "error") problems.push(`textbook console: ${m.text()}`); });
  tb.on("pageerror", (e) => problems.push(`textbook page error: ${e.message}`));
  await tb.setViewport({ width: 1280, height: 900 });
  await tb.goto(`${BASE}/textbook.html`, { waitUntil: "networkidle0" });
  const count = await tb.$$eval("button", (b) => b.filter((x) => /copy/i.test(x.textContent)).length);
  check(count === SAMPLE_PROBLEMS.length, `textbook page lists ${count} problems with copy buttons`);
  await tb.screenshot({ path: path.join(shots, "textbook.png"), fullPage: true });
} catch (err) {
  check(false, `e2e crashed: ${err.stack}`);
} finally {
  await browser.close();
  server.kill();
  try { rmSync(userDataDir, { recursive: true, force: true }); } catch { /* Windows may still hold a lock */ }
}

for (const p of problems) check(false, p);
console.log(failures ? `\n${failures} check(s) failed. Screenshots: ${shots}` : `\nAll e2e checks passed. Screenshots: ${shots}`);
process.exit(failures ? 1 : 0);
