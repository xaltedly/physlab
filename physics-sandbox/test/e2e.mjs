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
const userDataDir = mkdtempSync(path.join(os.tmpdir(), "physicsvoice-e2e-"));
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
  check(fonts.some((f) => f.includes("Atkinson")) && fonts.some((f) => f.includes("Caveat")), `local fonts loaded (${[...new Set(fonts)].join(", ")})`);
  check(await page.evaluate(() => typeof window.Matter === "object"), "Matter.js loaded from /vendor");

  const idle = () => page.evaluate(() => window.physicsVoice.idle());
  const settle = async (ms = 400) => { await idle(); await new Promise((r) => setTimeout(r, ms)); };
  const st = () => page.evaluate(() => ({
    type: window.physicsVoice.state.scene.type,
    reply: document.getElementById("reply").textContent,
    answer: document.getElementById("problemAnswer").textContent,
  }));

  // every lab tab
  for (const topic of ["projectile", "incline", "collision", "pendulum", "sandbox"]) {
    await page.click(`.tab[data-topic="${topic}"]`);
    await settle(topic === "sandbox" ? 1500 : 600);
    const s = await st();
    check(s.type === topic, `tab ${topic} → ${s.reply.slice(0, 70)}`);
    // every chip for that lab
    const chips = await page.$$eval("#chips .chip", (els) => els.map((e) => e.textContent));
    for (let i = 0; i < chips.length; i++) {
      if (chips[i].startsWith("Textbook problem")) continue;
      await page.evaluate((i) => document.querySelectorAll("#chips .chip")[i].click(), i);
      await settle(250);
      const after = await st();
      check(!/didn't|couldn't|went wrong|I can run/.test(after.reply), `  chip “${chips[i]}” → ${after.reply.slice(0, 80)}`);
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
  while (await page.$eval("#tour", (el) => !el.hidden) && steps < 20) {
    const say = await page.$eval("#tourSay", (el) => el.textContent);
    await page.click("#tourRun");
    await settle(900);
    const s = await st();
    check(!/went wrong|no problem loaded|I can run/.test(s.reply), `tour: ${say} → ${s.reply.slice(0, 80)}`);
    steps++;
  }
  check(steps >= 10, `guided demo completed (${steps} steps)`);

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
  await page.screenshot({ path: path.join(shots, "voiceos.png") });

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
