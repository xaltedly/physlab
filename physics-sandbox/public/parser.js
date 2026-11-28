// Offline "brain": a rule-based parser + explanation templates with the same output shape as Claude's.
// It keeps the demo alive with no API key, no Wi-Fi, or a slow API.
import { DEFAULT_SCENE, PLANETS, cloneScene, fmt } from "./physics.js";

const NUMBER_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  "a half": 0.5, half: 0.5,
};

export function normalize(text) {
  let t = ` ${text.toLowerCase()} `
    .replace(/[,!?]/g, " ")
    .replace(/(\d)\s*kilo(gram)?s?\b/g, "$1 kg")
    .replace(/\bkilo(gram)?s?\b/g, "kg")
    .replace(/\bmetres?\b/g, "meters")
    .replace(/\bmeters? per second\b|\bm\/s\b|\bmps\b|\bmeters? a second\b/g, "mps")
    .replace(/°/g, " degrees")
    .replace(/\bdeg\b/g, "degrees");
  // "twenty five" -> 25, then single number words -> digits
  t = t.replace(/\b(twenty|thirty|forty|fifty)[\s-](one|two|three|four|five|six|seven|eight|nine)\b/g,
    (_, a, b) => String(NUMBER_WORDS[a] + NUMBER_WORDS[b]));
  for (const [w, n] of Object.entries(NUMBER_WORDS)) {
    if (w === "half" || w === "a half") continue;
    t = t.replace(new RegExp(`\\b${w}\\b(?=\\s*(kg|mps|degrees|meters?|m\\b))`, "g"), String(n));
  }
  t = t.replace(/(\d+)\s*(?:and a half|point five)/g, "$1.5");
  return t.replace(/\s+/g, " ");
}

const has = (t, re) => re.test(t);

const COLLISION_WORDS = /\b(carts?|collid\w*|collision|crash\w*|hit\w*|block|stick\w*|bounc\w*|elastic|inelastic|heav\w*|light\w*|mass|red|blue)\b/;
const PROJECTILE_WORDS = /\b(launch\w*|throw\w*|projectile|ball|cannon\w*|shoot\w*|fire|kick\w*|angle|degrees|moon|mars|jupiter|earth|gravity|cliff|tower)\b/;

function targetCart(t) {
  if (/\b(red|first|cart a|left|lighter one)\b/.test(t)) return "A";
  if (/\b(blue|second|cart b|right|other|target)\b/.test(t)) return "B";
  return null;
}

function massFactor(t) {
  if (!/\b(heav\w*|light\w*|mass|weigh\w*)\b/.test(t)) return null;
  if (/\b(three times|triple)\b/.test(t)) return 3;
  if (/\b(ten times)\b/.test(t)) return 10;
  if (/\b(twice|double)\b/.test(t)) return 2;
  if (/\b(half)\b/.test(t)) return 0.5;
  if (/\b(way|much|lot|super|really) (heavier|more massive)\b/.test(t)) return 5;
  if (/\b(way|much|lot|super|really) lighter\b/.test(t)) return 0.2;
  if (/\bheavier\b/.test(t)) return 2;
  if (/\blighter\b/.test(t)) return 0.5;
  return null;
}

function speedFactor(t) {
  if (/\b(twice as fast|double the speed|double speed)\b/.test(t)) return 2;
  if (/\bhalf (as fast|the speed)\b/.test(t)) return 0.5;
  if (/\b(way|much) faster\b/.test(t)) return 2;
  if (/\bfaster\b/.test(t)) return 1.5;
  if (/\bslower\b/.test(t) && !/slow[\s-]?mo|slow motion/.test(t)) return 0.5;
  return null;
}

/** Parse an utterance into { action, scene, say, recognized }. */
export function parseOffline(utterance, currentScene) {
  const t = normalize(utterance);
  const scene = cloneScene(currentScene ?? DEFAULT_SCENE);
  const hasNumbers = /\d/.test(t);

  if (has(t, /\b(why|how come|explain|what happened|what's happening|reason|how far|how high|how long|what's the range|what is the range|results?)\b/) && !hasNumbers) {
    return { action: "explain", scene, say: "" };
  }
  if (has(t, /slow[\s-]?mo|slow motion|slowly/) && !hasNumbers) {
    return { action: "slowmo", scene, say: "Here it is in slow motion." };
  }
  if (has(t, /\b(replay|again|repeat|one more time|run it)\b/) && !hasNumbers && !massFactor(t) && !speedFactor(t)) {
    return { action: "replay", scene, say: "Replaying." };
  }
  if (has(t, /\b(reset|start over|clear)\b/)) {
    const fresh = cloneScene(DEFAULT_SCENE);
    fresh.type = scene.type;
    return { action: "run", scene: fresh, say: "Back to the default setup." };
  }

  // Decide which scenario the user is talking about.
  const wantsCollision = has(t, COLLISION_WORDS);
  const wantsProjectile = has(t, PROJECTILE_WORDS);
  if (wantsProjectile && !/\bcarts?\b/.test(t)) scene.type = "projectile";
  else if (wantsCollision) scene.type = "collision";

  let changed = false;

  if (scene.type === "collision") {
    const c = scene.collision;
    const explicitCarts = /\bcarts?\b/.test(t) && /\d/.test(t);
    const masses = [...t.matchAll(/(\d+(?:\.\d+)?)\s*kg/g)].map((m) => +m[1]);
    const vels = [...t.matchAll(/(\d+(?:\.\d+)?)\s*mps|\b(at rest|stationary|not moving|standing still|parked|still)\b/g)]
      .map((m) => (m[2] ? 0 : +m[1]));

    if (explicitCarts && (masses.length || vels.length)) {
      // A fresh experiment description: fill gaps with defaults instead of the old scene.
      Object.assign(c, DEFAULT_SCENE.collision);
    }
    if (masses.length >= 1) { c.m1 = masses[0]; changed = true; }
    if (masses.length >= 2) { c.m2 = masses[1]; changed = true; }
    if (vels.length >= 1) { c.v1 = vels[0]; changed = true; }
    if (vels.length >= 2) { c.v2 = vels[1]; changed = true; }
    if (vels.length === 1 && masses.length >= 2 && !/\b(at rest|stationary)\b/.test(t)) {
      c.v2 = 0; // "a 2 kg cart at 3 m/s hits a 1 kg cart" -> second cart at rest
    }
    if (has(t, /\b(toward|towards|head[\s-]?on|opposite|each other|coming back)\b/) && c.v2 > 0) {
      c.v2 = -c.v2; changed = true;
    }

    if (has(t, /\b(stick\w*|together|sticky|clay|velcro|glue\w*|inelastic|don't bounce|do not bounce)\b/)) {
      c.restitution = 0; changed = true;
    } else if (has(t, /\b(half bouncy|partly|somewhat|a bit bouncy|kind of bouncy)\b/)) {
      c.restitution = 0.5; changed = true;
    } else if (has(t, /\b(bounc\w*|elastic|perfectly elastic|spring\w*)\b/)) {
      c.restitution = 1; changed = true;
    }

    const mf = massFactor(t);
    if (mf && !masses.length) {
      const who = targetCart(t) ?? "B";
      if (who === "A") c.m1 *= mf; else c.m2 *= mf;
      changed = true;
    }
    const sf = speedFactor(t);
    if (sf && !vels.length) {
      const who = targetCart(t) ?? "A";
      if (who === "A") c.v1 *= sf; else c.v2 *= sf;
      changed = true;
    }
    if (!changed && (/\b(carts?|collid\w*|collision|crash\w*)\b/.test(t))) changed = true; // "show me two carts colliding"
  } else {
    const p = scene.projectile;
    const speed = t.match(/(\d+(?:\.\d+)?)\s*mps/);
    const angle = t.match(/(\d+(?:\.\d+)?)\s*degrees/);
    const height = t.match(/(\d+(?:\.\d+)?)\s*(?:meters?|m)\b\s*(?:high|tall|up|cliff|tower|building|platform)?/);
    const fromGround = /\b(from the ground|ground level)\b/.test(t);

    if (speed) { p.speed = +speed[1]; changed = true; }
    if (angle) { p.angle = +angle[1]; changed = true; }
    if (height && /\b(cliff|tower|building|platform|high|tall|off|from)\b/.test(t)) { p.height = +height[1]; changed = true; }
    if (fromGround) { p.height = 0; changed = true; }
    if (/\bstraight up\b/.test(t)) { p.angle = 90; changed = true; }
    if (/\b(flat|horizontal\w*|sideways)\b/.test(t)) { p.angle = 0; changed = true; }
    if (/\b(steeper|higher angle|aim higher)\b/.test(t)) { p.angle = Math.min(90, p.angle + 15); changed = true; }
    if (/\b(flatter|lower angle|aim lower)\b/.test(t)) { p.angle = Math.max(0, p.angle - 15); changed = true; }

    for (const name of Object.keys(PLANETS)) {
      if (new RegExp(`\\b${name.toLowerCase()}\\b`).test(t)) {
        p.gravity = PLANETS[name]; p.planet = name; changed = true;
      }
    }
    if (/\b(no gravity|zero gravity)\b/.test(t)) { p.gravity = 0.5; p.planet = "almost zero-g"; changed = true; }
    if (/\b(double|twice the) gravity\b/.test(t)) { p.gravity *= 2; p.planet = "custom"; changed = true; }

    const sf = speedFactor(t);
    if (sf && !speed) { p.speed *= sf; changed = true; }
    if (!changed && /\b(launch\w*|throw\w*|projectile|ball|cannon\w*|shoot\w*|fire|kick\w*)\b/.test(t)) changed = true;
  }

  if (!changed) {
    return {
      action: "unsupported",
      scene: cloneScene(currentScene ?? DEFAULT_SCENE),
      say: "I can run cart collisions or projectile launches. Try: launch a ball at 20 meters per second at 45 degrees.",
    };
  }
  return { action: "run", scene, say: describeScene(scene) };
}

// ---------- Spoken descriptions & explanations ----------

const mps = (v) => `${fmt(Math.abs(v), 1)} meters per second`;

export function describeScene(scene) {
  if (scene.type === "projectile") {
    const p = scene.projectile;
    const where = p.planet && p.planet !== "custom" ? ` on ${p.planet === "Earth" ? "Earth" : `the ${p.planet}`}` : ` with gravity ${fmt(p.gravity, 2)}`;
    const from = p.height > 0 ? ` from ${fmt(p.height, 1)} meters up` : "";
    return `Launching at ${mps(p.speed)} and ${fmt(p.angle, 0)} degrees${from}${where}.`;
  }
  const c = scene.collision;
  const v2 = c.v2 === 0 ? "at rest" : `moving ${c.v2 < 0 ? "toward it" : "away"} at ${mps(c.v2)}`;
  const kind = c.restitution === 0 ? "They will stick together." : c.restitution >= 1 ? "Perfectly bouncy collision." : "A partly bouncy collision.";
  return `A ${fmt(c.m1, 1)} kilogram red cart at ${mps(c.v1)} meets a ${fmt(c.m2, 1)} kilogram blue cart ${v2}. ${kind}`;
}

/** Explanation built only from simulated numbers. `prev` is the previous run's results (or null). */
export function explainOffline(r, prev) {
  if (!r) return "Run an experiment first, then ask me why.";
  if (r.type === "projectile") {
    let s = `It flew ${fmt(r.range, 1)} meters in ${fmt(r.flightTime, 1)} seconds and peaked at ${fmt(r.maxHeight, 1)} meters.`;
    if (prev?.type === "projectile") {
      if (Math.abs(prev.g - r.g) > 0.05) {
        const ratio = r.range / prev.range;
        s += ` Gravity went from ${fmt(prev.g, 2)} to ${fmt(r.g, 2)}, so it ${r.g < prev.g ? "stays up longer and travels" : "falls sooner and travels"} ${fmt(ratio, 1)} times as far.`;
      } else if (Math.abs(prev.angle - r.angle) > 0.5) {
        s += ` Forty-five degrees gives the longest range from the ground; this angle trades ${r.angle > 45 ? "distance for height" : "height for distance"}.`;
      } else if (Math.abs(prev.speed - r.speed) > 0.01) {
        s += ` Range grows with the square of speed, so ${fmt(r.speed / prev.speed, 2)} times the speed gives ${fmt(r.range / prev.range, 1)} times the range.`;
      }
    }
    return s;
  }
  if (!r.collides) return "The blue cart is moving away at least as fast as the red cart, so they never meet.";
  const p = `Momentum stays at ${fmt(r.p, 1)} kilogram meters per second before and after.`;
  if (r.e === 0) {
    return `They stick, so both move together at ${mps(r.v1f)}. ${p} But ${fmt(r.keLostPct, 0)} percent of the kinetic energy turns into heat and sound.`;
  }
  if (r.v1f < -1e-6) {
    return `The blue cart is heavier, ${fmt(r.m2, 1)} versus ${fmt(r.m1, 1)} kilograms, so it pushes the red cart back at ${mps(r.v1f)} while it moves off at ${mps(r.v2f)}. ${p}`;
  }
  if (Math.abs(r.v1f) < 1e-6 && r.e >= 1) {
    return `Equal masses in a perfectly bouncy collision swap velocities: the red cart stops dead and the blue cart leaves at ${mps(r.v2f)}. ${p}`;
  }
  const lost = r.keLostPct > 0.5 ? ` ${fmt(r.keLostPct, 0)} percent of the kinetic energy is lost.` : " No kinetic energy is lost.";
  return `The red cart slows from ${mps(r.v1)} to ${mps(r.v1f)} and the blue cart speeds up to ${mps(r.v2f)}. ${p}${lost}`;
}
