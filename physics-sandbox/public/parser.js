// Offline "brain": rule-based parser + explanation templates with the same output shape as Claude's.
// It keeps the demo alive with no API key, no Wi-Fi, or a slow API.
import { DEFAULTS, DEFAULT_SCENE, PLANETS, TOPIC_NAMES, cloneScene, sig, solve } from "./physics.js";
import { ASKED, answerFor, defaultAsked } from "./answers.js";

// ---------- Normalization ----------

const SMALL = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const WORD = `(?:${[...Object.keys(TENS), ...Object.keys(SMALL)].join("|")})`;

function wordsToNumber(phrase) {
  let total = 0, cur = 0;
  for (const w of phrase.split(/[\s-]+/)) {
    if (w in SMALL) cur += SMALL[w];
    else if (w in TENS) cur += TENS[w];
    else if (w === "hundred") cur = (cur || 1) * 100;
    else if (w === "thousand") { total += (cur || 1) * 1000; cur = 0; }
  }
  return total + cur;
}

export function normalize(text) {
  let t = ` ${String(text).toLowerCase()} `
    .replace(/[‘’]/g, "'")
    .replace(/(\d),(\d{3})\b/g, "$1$2")
    .replace(/μ|µ/g, " mu ")
    .replace(/[,!?;:"“”()]/g, " ")
    .replace(/(\d)\.(?!\d)/g, "$1 ")
    .replace(/\s\.(?=\s)/g, " ");
  // Digits after "point" are read one by one ("zero point two five" = 0.25, "one point five" = 1.5).
  const DIGIT = "(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)";
  t = t.replace(new RegExp(`\\bpoint((?:\\s+${DIGIT}\\b)+)`, "g"), (_, ds) =>
    `point ${ds.trim().split(/\s+/).map((d) => (d === "oh" ? 0 : SMALL[d])).join("")}`);
  t = t.replace(/\bone(?=\s+point\s+\d)/g, "1").replace(/\ban? (hundred|thousand)\b/g, "one $1");
  // spoken numbers: "twenty five", "two hundred", "zero point two"
  t = t.replace(new RegExp(`\\b${WORD}(?:[\\s-]+(?:${WORD}|hundred|thousand))*\\b`, "g"), (m) => {
    const words = m.trim();
    if (words === "one") return m; // "one" stays a word ("the blue one") unless a unit follows (below)
    return ` ${wordsToNumber(words)} `;
  });
  t = t.replace(/\bone\b(?=\s*(?:kg|kilo\w*|meters?|metres?|m\b|cm\b|centi\w*|grams?\b|degrees?|second|newtons?))/g, "1");
  t = t.replace(/(?<!\d)(\d+)\s+point\s+(\d+)/g, "$1.$2").replace(/\bpoint\s+(\d+)/g, "0.$1");
  t = t.replace(/(?<!\d)(\d+)\s*(?:and a half)/g, (_, a) => String(+a + 0.5));
  // Unit conversions to SI: km/h, mph -> m/s; cm, mm, km -> m; grams -> kg.
  const conv = (re, k, unit) => { t = t.replace(re, (_, v) => ` ${String(+(v * k).toFixed(4))} ${unit} `); };
  t = t.replace(/\b(kilo|centi|milli)metres?\b/g, "$1meters");
  conv(/(?<!\d)(\d+(?:\.\d+)?)\s*(?:km\s*\/\s*h(?:r|our)?|kph|kmh|(?:km|kilometers?)\s+(?:per|an|a)\s+hour)\b/g, 1 / 3.6, "mps");
  conv(/(?<!\d)(\d+(?:\.\d+)?)\s*(?:mph|miles?\s+(?:per|an|a)\s+hour)\b/g, 0.44704, "mps");
  conv(/(?<!\d)(\d+(?:\.\d+)?)\s*(?:cm|centimeters?)\b/g, 0.01, "meters");
  conv(/(?<!\d)(\d+(?:\.\d+)?)\s*(?:mm|millimeters?)\b/g, 0.001, "meters");
  conv(/(?<!\d)(\d+(?:\.\d+)?)\s*(?:km|kilometers?)\b(?!\s*\/)/g, 1000, "meters");
  conv(/(?<!\d)(\d+(?:\.\d+)?)\s*(?:grams?|gm|g)\b(?!\s*=)/g, 0.001, "kg");
  t = t
    .replace(/(\d)\s*kilo(gram)?s?\b/g, "$1 kg").replace(/\bkilo(gram)?s?\b/g, "kg").replace(/(\d)\s*kg\b/g, "$1 kg")
    .replace(/\bmetres?\b/g, "meters")
    .replace(/m\s*\/\s*s\s*(?:\^\s*2|²|squared)|m\s*\/\s*s\s*\/\s*s|meters? per second squared|meters? per second per second/g, " mps2 ")
    .replace(/\bmeters? per second\b|\bmeters? a second\b|(\d)\s*m\s*\/\s*s\b|\bm\s*\/\s*s\b|\bmps\b/g, (m, d) => (d ? `${d} mps ` : " mps "))
    .replace(/°/g, " degrees ")
    .replace(/\bdeg(ree)?s?\b/g, "degrees")
    .replace(/(\d)\s*m\b(?!\s*\/)/g, "$1 meters")
    .replace(/(\d)\s*-\s*(meters?|kg|degrees)/g, "$1 $2")
    .replace(/\bmeter\b/g, "meters")
    .replace(/(\d)\s*n\b/g, "$1 newtons");
  return t.replace(/\s+/g, " ");
}

const NUM = "(?<!\\d)(-?\\d+(?:\\.\\d+)?)"; // the lookbehind keeps long digit runs from backtracking
const has = (t, re) => re.test(t);
const firstNum = (t, ...res) => {
  for (const re of res) {
    const m = t.match(re);
    if (m) for (let i = 1; i < m.length; i++) if (m[i] !== undefined) return +m[i];
  }
  return null;
};

// ---------- Topic detection ----------

const TOPIC_WORDS = {
  projectile: [
    [3, /\b(launch\w*|throw\w*|thrown|threw|tossed|toss|kick\w*|projectiles?|cannon\w*|shoot\w*|shot|fired?|horizontally|above the horizontal|golf\w*|basketball|baseball|soccer|arrow)\b/],
    [2, /\b(cliff|trajectory|range|dropped|rolls? off|rolled off)\b|\bhits? the ground\b|\b(?:from|off) (?:the top of |the edge of )?(?:a|an|the) (?:[\w.]+ ){0,3}(?:building|bridge|balcony|tower|roof|table|window|plane)\b/],
    [1, /\b(ball|degrees|tower|building)\b/],
  ],
  incline: [
    [3, /\b(ramps?|incline\w*|slopes?|sled|sliding|slides?|slid|coefficient of (?:kinetic |static )?friction|frictionless|friction)\b/],
    [1, /\b(block|box|crate|hill)\b/],
  ],
  collision: [
    [3, /\b(carts?|cars?|trucks?|collid\w*|collisions?|crash\w*|stick together|sticks together|inelastic|elastic|momentum|restitution|head[\s-]?on)\b/],
    [2, /\b(hits?|strikes?|bump\w*|stick\w*|bounc\w* (?:off|back))\b/],
    [1, /\b(red|blue|at rest|stationary)\b/],
  ],
  pendulum: [
    [3, /\b(pendulums?|swing\w*|bob|oscillat\w*|simple harmonic|shm|grandfather clock)\b/],
    [2, /\b(period|frequency|string)\b/],
  ],
  sandbox: [
    [3, /\b(sandbox|free[\s-]?play|playground|pile|dominoes)\b/],
    [2, /\b(?:drop|add)\b.*\b(balls|boxes)\b/],
  ],
};

const TOPIC_SWITCH = {
  projectile: /\b(projectiles?|launch(?:es|ing)?|throw(?:s|ing)?)\b/,
  incline: /\b(ramps?|incline|inclines|slope)\b/,
  collision: /\b(collisions?|carts?)\b/,
  pendulum: /\b(pendulums?)\b/,
  sandbox: /\b(sandbox|free[\s-]?play|playground)\b/,
};

const NAVIGATE = /\b(?:show me|switch to|go to|go back to|back to|open|let's do|lets do|take me to|now do)\s+(?:the |a |an |some )?(\w+)/;

const OFF_EDGE = /\b(?:slides?|slid|sliding|rolls?|rolled|rolling|skids?|skidded|runs?|ran|drives?|drove|falls?|fell|pushed|knocked|shoved|slide|roll|push|knock|shove|drive) (?:(?:it|them|(?:a|an|the) \w+) )?(?:right |straight |horizontally )?off (?:of )?(?:the (?:edge|end|top) of )?(?:a|an|the|its) (?:[\w.]+ ){0,4}?(?:table|desk|counter|roof|rooftop|cliff|ledge|building|bridge|balcony|shelf|bench|platform|edge|wall|tower|window)\b|\boff the edge\b(?! of (?:the |a )?(?:ramp|incline|slope))/;

export function detectTopic(t, current) {
  // Explicit navigation ("show me the ramp", "switch to collisions") always wins.
  const nav = t.match(NAVIGATE);
  if (nav) for (const [topic, re] of Object.entries(TOPIC_SWITCH)) if (re.test(nav[1])) return topic;
  const scores = {};
  for (const [topic, rules] of Object.entries(TOPIC_WORDS)) {
    scores[topic] = rules.reduce((s, [w, re]) => s + (re.test(t) ? w : 0), 0);
  }
  // Inside the sandbox, "add a ramp", "drop balls", "boxes" are sandbox requests.
  if (current === "sandbox" && /\b(balls?|box(es)?|ramp|bouncy|bounc\w*|clear|empty)\b/.test(t)) scores.sandbox += 3;
  // "slides off a 1.2 m table", "rolls off the edge of a roof": a horizontal launch, not the ramp lab.
  if (OFF_EDGE.test(t)) scores.projectile += 4;
  // "block on a ramp" is the ramp lab even though "block" could be a cart.
  const best = Math.max(...Object.values(scores));
  if (best <= 0) return null;
  if (scores[current] === best) return current;
  // A lone weak hint ("set the angle to 45 degrees" while on the ramp) doesn't switch labs.
  if (current && best <= 1) return current;
  return Object.keys(scores).find((k) => scores[k] === best);
}

// ---------- Shared helpers ----------

function planetIn(t) {
  for (const name of Object.keys(PLANETS)) if (new RegExp(`\\b${name.toLowerCase()}\\b`).test(t)) return name;
  return null;
}

/** Gravity changes: planets, "no gravity", "double gravity", "g = 1.6". Returns new g or null. */
function gravityChange(t, g) {
  const planet = planetIn(t);
  if (planet) return PLANETS[planet];
  const explicit = firstNum(t, new RegExp(`\\bg\\s*=\\s*${NUM}`), new RegExp(`\\bgravity (?:of|is|=|to) ${NUM}`));
  if (explicit !== null) return explicit;
  if (/\b(no|zero|without|turn off|remove|switch off|get rid of) (the )?gravity\b|\b(turn|switch) gravity off\b|\bgravity off\b|\bweightless\b|\bin space\b/.test(t)) return 0.5;
  if (/\b(double|twice|2 times) (the )?gravity\b|\bgravity (?:\w+ ){0,2}(doubled|twice as strong|double)\b/.test(t)) return g * 2;
  if (/\bhalf (the |as much )?gravity\b|\bgravity (?:\w+ ){0,2}(halved|half as strong|half)\b/.test(t)) return g / 2;
  if (/\b(more|stronger) gravity\b|\bgravity (?:\w+ ){0,2}(stronger|higher|bigger)\b/.test(t)) return g * 2;
  if (/\b(less|weaker|lower) gravity\b|\bgravity (?:\w+ ){0,2}(weaker|lower|smaller)\b/.test(t)) return g / 2;
  return null;
}

function massFactor(t) {
  if (!/\b(heav\w*|light|lighter|lightest|mass\w*|weigh\w*)\b/.test(t) || /\btraffic light/.test(t)) return null;
  if (/\b(three times|triple|3 times)\b/.test(t)) return 3;
  if (/\b(ten times|10 times)\b/.test(t)) return 10;
  if (/\b(twice|double|2 times)\b/.test(t)) return 2;
  if (/\bhalf\b/.test(t)) return 0.5;
  if (/\b(way|much|lot|super|really|a lot) (heavier|more massive)\b/.test(t)) return 5;
  if (/\b(way|much|lot|super|really) lighter\b/.test(t)) return 0.2;
  if (/\bheavier\b/.test(t)) return 2;
  if (/\blighter\b/.test(t)) return 0.5;
  return null;
}

function speedFactor(t) {
  if (/\b(twice as fast|double the speed|double speed|2 times as fast)\b/.test(t)) return 2;
  if (/\bhalf (as fast|the speed)\b/.test(t)) return 0.5;
  if (/\b(way|much) faster\b/.test(t)) return 2;
  if (/\bfaster\b|\bharder\b/.test(t)) return 1.5;
  if (/\bslower\b|\bsofter\b|\bgentler\b/.test(t) && !/slow[\s-]?mo|slow motion/.test(t)) return 0.5;
  return null;
}

function lengthFactor(t) {
  if (/\b(three times|triple|3 times) (as )?long\b/.test(t)) return 3;
  if (/\b(four times|4 times) (as )?long\b|\bquadruple\b/.test(t)) return 4;
  if (/\b(twice|double|2 times) (as )?long\b|\bdouble the length\b|\b(much|way|a lot) longer\b/.test(t)) return 2;
  if (/\bhalf as long\b|\bhalf the length\b|\b(much|way|a lot) shorter\b/.test(t)) return 0.5;
  if (/\blonger\b/.test(t)) return 2;
  if (/\bshorter\b/.test(t)) return 0.5;
  return null;
}

const MASS_RE =new RegExp(`${NUM}\\s*kg`, "g");
const VEL_RE = new RegExp(`${NUM}\\s*mps\\b|\\b(at rest|stationary|not moving|standing still|parked|stopped|still)\\b`, "g");

// ---------- Topic parsers: mutate `p` (the topic's params); return true if anything changed ----------

function parseProjectile(t, p) {
  let changed = false;
  const speed = firstNum(t, new RegExp(`${NUM}\\s*mps\\b`));
  const angle = firstNum(t, new RegExp(`${NUM}\\s*degrees`));
  const height = firstNum(
    t,
    new RegExp(`${NUM} meters?(?: high| tall)?\\s+(?:high |tall )?(?:cliff|tower|building|platform|table|roof|bridge|hill|wall|balcony|ledge)`),
    new RegExp(`(?:height|altitude|elevation) of ${NUM} meters`),
    new RegExp(`${NUM} meters? (?:high|tall|above|up)\\b`),
    new RegExp(`(?:from|off|at) (?:a height of )?${NUM} meters\\b`),
    new RegExp(`(?:cliff|tower|building|bridge|roof|balcony|ledge|platform|table|window)(?: that is| which is| is)? ${NUM} meters\\b(?! (?:away|from|long|wide))`),
  );
  if (speed !== null) { p.speed = speed; changed = true; }
  if (angle !== null) { p.angle = angle; changed = true; }
  if (height !== null) { p.height = height; changed = true; }
  if (/\b(from the ground|ground level|on the ground|from the floor)\b/.test(t)) { p.height = 0; changed = true; }
  if (/\bstraight up\b/.test(t)) { p.angle = 90; changed = true; }
  if ((/\b(horizontally|flat|sideways|rolls? off|rolled off|rolling off|runs? off|ran off|drives? off|slides? off)\b/.test(t) || OFF_EDGE.test(t)) && angle === null) { p.angle = 0; changed = true; }
  if (/\b(dropped|drop it|drop the ball|let go of it|let it fall|falls? from)\b/.test(t) && speed === null) { p.speed = 0; p.angle = 0; changed = true; }
  if (/\b(steeper|higher angle|aim higher|aim it higher|more upward|(?:raise|increase) the angle)\b/.test(t)) { p.angle = Math.min(90, p.angle + 15); changed = true; }
  if (/\b(flatter|lower angle|aim lower|aim it lower|shallower|(?:lower|decrease|reduce) the angle)\b/.test(t)) { p.angle = Math.max(0, p.angle - 15); changed = true; }
  const PERCH = "(?:cliff|tower|building|platform|ledge|bridge|launch point|height)";
  if (new RegExp(`\\b(higher|taller|bigger) ${PERCH}|\\b${PERCH} (?:\\w+ )?(higher|taller)\\b|\\b(raise|increase) the ${PERCH}|\\bhigher up\\b`).test(t) && height === null) {
    p.height = p.height > 0 ? p.height * 2 : 10; changed = true;
  }
  if (new RegExp(`\\b(lower|shorter|smaller) ${PERCH}|\\b${PERCH} (?:\\w+ )?(lower|shorter)\\b`).test(t) && height === null) { p.height = p.height / 2; changed = true; }
  const g = gravityChange(t, p.gravity);
  if (g !== null) { p.gravity = g; changed = true; }
  const sf = speedFactor(t);
  if (sf && speed === null) { p.speed *= sf; changed = true; }
  return changed;
}

function parseIncline(t, p) {
  let changed = false;
  const mass = firstNum(t, new RegExp(`${NUM}\\s*kg`));
  const angle = firstNum(t, new RegExp(`${NUM}\\s*degrees`));
  const mu = firstNum(
    t,
    new RegExp(`coefficient of (?:kinetic |static |sliding )?friction[^\\d]{0,50}?${NUM}`),
    new RegExp(`\\bmu\\s*(?:k|s|sub k)?\\s*(?:=|is|of|was|to|equals|at|of about)?\\s*${NUM}`),
    new RegExp(`friction (?:coefficient )?(?:of |is |= |to |was |equals |at |be )?\\s*${NUM}`),
    new RegExp(`${NUM} (?:coefficient of )?friction`),
  );
  const length = firstNum(
    t,
    new RegExp(`${NUM} meters?(?: long)?\\s*(?:long|ramp|incline|slope|hill|plank|board)`),
    new RegExp(`(?:length|distance) (?:of |to |is |= )?${NUM} meters`),
    new RegExp(`(?:ramp|incline|slope|plank)(?: to| is| of| =)? ${NUM} meters`),
    new RegExp(`(?:is|are|for|slides?|travels?) ${NUM} meters`),
    new RegExp(`${NUM} meters (?:down|along)`),
  );
  const v0 = firstNum(t, new RegExp(`${NUM}\\s*mps\\b(?!2)`));
  if (mass !== null) { p.mass = mass; changed = true; }
  if (angle !== null) { p.angle = angle; changed = true; }
  if (mu !== null) { p.friction = mu; changed = true; }
  if (length !== null) { p.length = length; changed = true; }
  if (v0 !== null) { p.v0 = Math.abs(v0); changed = true; }
  if (/\bfrom rest\b|\breleased\b/.test(t) && v0 === null) { p.v0 = 0; changed = true; }
  if (mu !== null) { /* explicit value wins */ }
  else if (/\b(frictionless|no friction|without friction|zero friction|smooth|perfectly smooth|(?:turn off|remove|get rid of|ignore|ignoring|neglect|neglecting|switch off) (?:the |all )?friction|friction (?:is )?(?:off|negligible|ignored|can be ignored))\b/.test(t)) { p.friction = 0; changed = true; }
  else if (/\b(icy|ice)\b/.test(t)) { p.friction = 0.05; changed = true; }
  else if (/\b(sandpaper|rough|carpet|rubber)\b/.test(t)) { p.friction = 0.6; changed = true; }
  else if (/\b(more|extra|double the|twice the|add more|increase the) friction\b|\bstickier\b|\bgrippier\b/.test(t)) { p.friction = p.friction > 0 ? p.friction * 2 : 0.3; changed = true; }
  else if (/\b(less|half the|reduce the|lower the|lower|decrease the) friction\b|\bslipper(?:y|ier)\b|\bslicker\b/.test(t)) { p.friction /= 2; changed = true; }
  else if (/\badd(?: some)? friction\b|\bwith friction\b|\bturn on (?:the )?friction\b/.test(t) && p.friction === 0) { p.friction = 0.2; changed = true; }
  if (angle === null && /\b(steeper|tilt it up|raise the ramp|more tilted|(?:raise|increase) the angle)\b/.test(t)) { p.angle = Math.min(80, p.angle + 10); changed = true; }
  if (angle === null && /\b(shallower|less steep|gentler slope|flatter|lower the ramp|(?:lower|decrease|reduce) the angle)\b/.test(t)) { p.angle = Math.max(0, p.angle - 10); changed = true; }
  const lf = lengthFactor(t);
  if (lf && length === null) { p.length *= lf; changed = true; }
  if (/\b(push|pushed|shove|nudge)\b/.test(t) && v0 === null) { p.v0 = p.v0 > 0 ? p.v0 * 1.5 : 2; changed = true; }
  const mf = massFactor(t);
  if (mf && mass === null) { p.mass *= mf; changed = true; }
  const g = gravityChange(t, p.gravity);
  if (g !== null) { p.gravity = g; changed = true; }
  return changed;
}

/** Which cart the user means: whichever is mentioned first ("make the blue cart move toward the red one" -> B). */
function targetCart(t) {
  const a = t.search(/\b(red|first|cart a|left one|lighter one|car a)\b/);
  const b = t.search(/\b(blue|second|cart b|right one|other one|other cart|target|car b)\b/);
  if (a < 0 && b < 0) return null;
  if (b < 0) return "A";
  if (a < 0) return "B";
  return a < b ? "A" : "B";
}

function parseCollision(t, c, fresh) {
  let changed = false;
  const masses = [...t.matchAll(MASS_RE)].map((m) => +m[1]);
  const vels = [...t.matchAll(VEL_RE)].map((m) => (m[2] ? 0 : +m[1]));
  if (fresh && (masses.length || vels.length)) Object.assign(c, DEFAULTS.collision);
  // A follow-up about one cart ("make the blue cart 10 kg", "what if the blue cart moved at 2 m/s") targets that cart.
  const onlyB = !fresh && targetCart(t) === "B";
  if (masses.length === 1 && onlyB) { c.m2 = masses[0]; changed = true; }
  else if (masses.length >= 1) { c.m1 = masses[0]; changed = true; }
  if (masses.length >= 2) { c.m2 = masses[1]; changed = true; }
  if (vels.length === 1 && onlyB) { c.v2 = vels[0]; changed = true; }
  else if (vels.length >= 1) { c.v1 = vels[0]; changed = true; }
  if (vels.length >= 2) { c.v2 = vels[1]; changed = true; }
  if (!masses.length && /\b(same|equal|identical) (mass|masses|weight)\b|\bequally heavy\b|\bweigh the same\b/.test(t)) { c.m2 = c.m1; changed = true; }
  // "head on, both at 3 m/s", "each moving at 3 m/s", "at the same speed": the blue cart matches the red cart's speed.
  const sameSpeed = /\b(?:same|equal|identical|matching) (?:speeds?|velocit\w*)\b|\bequally fast\b|\bas fast as each other\b|\bequal and opposite (?:speeds?|velocit\w*)\b/.test(t) ||
    (vels.length === 1 && /\bboth\b|\beach\b(?! other)/.test(t));
  if (sameSpeed && vels.length <= 1) { c.v2 = Math.abs(c.v1); changed = true; }
  else if (vels.length === 1 && masses.length >= 2) c.v2 = 0; // "a 2 kg cart at 3 m/s hits a 1 kg cart" -> second at rest
  if (has(t, /\b(toward|towards|head[\s-]?on|opposite directions?|each other|coming back|moving left|to the left|equal and opposite)\b/) && c.v2 > 0) {
    c.v2 = -c.v2; changed = true;
  }
  const e = firstNum(t, new RegExp(`coefficient of restitution[^\\d]{0,20}?${NUM}`), new RegExp(`\\be\\s*=\\s*${NUM}`), new RegExp(`restitution (?:of|is|=|to) ${NUM}`));
  if (e !== null) { c.restitution = e; changed = true; }
  else if (has(t, /\b(stick\w*|together|sticky|clay|velcro|glue\w*|perfectly inelastic|completely inelastic|lock together|couple)\b|don't bounce|do not bounce/)) {
    c.restitution = 0; changed = true;
  } else if (has(t, /\b(half bouncy|partly|partially|somewhat|a bit bouncy|kind of bouncy|inelastic)\b/)) {
    c.restitution = 0.5; changed = true;
  } else if (has(t, /\b(bounc\w*|elastic\w*|perfectly elastic|spring\w*|rubber)\b/)) {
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
  return changed;
}

function parsePendulum(t, p) {
  let changed = false;
  const length = firstNum(
    t,
    new RegExp(`${NUM} meters?(?: long)?\\s*(?:long|pendulum|string|rope|cord)`),
    new RegExp(`(?:length|string|rope|cord|pendulum)(?: of| to| is| =| that is| which is)? ${NUM} meters`),
    new RegExp(`(?:is|has a|are) ${NUM} meters`),
  );
  const amp = firstNum(t, new RegExp(`${NUM}\\s*degrees`));
  const mass = firstNum(t, new RegExp(`${NUM}\\s*kg`));
  if (length !== null) { p.length = length; changed = true; }
  if (amp !== null) { p.amplitude = amp; changed = true; }
  if (mass !== null) { p.mass = mass; changed = true; }
  const lf = lengthFactor(t);
  if (lf && length === null) { p.length *= lf; changed = true; }
  if (/\b(bigger|wider|larger|higher) (swing|angle|amplitude)\b|\bpull it (back )?(further|higher)\b/.test(t)) { p.amplitude = Math.min(90, p.amplitude + 25); changed = true; }
  if (/\b(smaller|narrower|lower) (swing|angle|amplitude)\b/.test(t)) { p.amplitude = Math.max(1, p.amplitude / 2); changed = true; }
  const mf = massFactor(t);
  if (mf && mass === null) { p.mass *= mf; changed = true; }
  const g = gravityChange(t, p.gravity);
  if (g !== null) { p.gravity = g; changed = true; }
  return changed;
}

function parseSandbox(t, s) {
  let changed = false;
  const count = (noun) => {
    const m = t.match(new RegExp(`(drop|add|throw in|spawn|put|make|create)\\s+(?:in\\s+)?(\\d+|a few|a couple of|a couple|a bunch of|a lot of|lots of|a|an|another|some|more|several|many)?\\s*(?:more\\s+)?(?:\\w+\\s+)?${noun}\\b`));
    if (!m) return null;
    const q = m[2];
    // "make the balls heavier / bouncier" changes the balls; it doesn't add one.
    if (!q && (m[1] === "make" || m[1] === "create")) return null;
    if (!q || q === "a" || q === "an" || q === "another") return 1;
    if (q === "a couple" || q === "a couple of") return 2;
    if (q === "some" || q === "a few" || q === "several") return 5;
    if (q === "more" || q === "a bunch of" || q === "lots of" || q === "a lot of" || q === "many") return 10;
    return +q;
  };
  const balls = count("balls?");
  const boxes = count("(?:box(?:es)?|blocks?|crates?)");
  if (balls !== null) { s.balls += balls; changed = true; }
  if (boxes !== null) { s.boxes += boxes; changed = true; }
  if (/\b(clear|empty|remove everything|start over|reset)\b/.test(t)) { s.balls = 0; s.boxes = 0; changed = true; }
  if (/\b(remove|no|take away|without|delete|get rid of|take out|hide) (the )?ramp\b|\bramp (off|away)\b/.test(t)) { s.ramp = false; changed = true; }
  else if (/\b(add|put|with|bring back) (a |the )?ramp\b/.test(t)) { s.ramp = true; changed = true; }
  if (/\b(super|really|very|extra) bouncy\b|\bbouncier\b|\bmax bounc\w*/.test(t)) { s.bounciness = 0.95; changed = true; }
  else if (/\b(not bouncy|no bounce|dead|less bouncy|clay)\b/.test(t)) { s.bounciness = 0.1; changed = true; }
  else if (/\bbouncy\b/.test(t)) { s.bounciness = 0.8; changed = true; }
  const g = gravityChange(t, s.gravity);
  if (g !== null) { s.gravity = g; changed = true; }
  return changed;
}

const PARSERS = { projectile: parseProjectile, incline: parseIncline, collision: parseCollision, pendulum: parsePendulum, sandbox: parseSandbox };

// ---------- Commands ----------

const NEW_OBJECT = /\b(a|an)\b(?:\s+[\w.]+){0,4}?\s+(ball|rock|stone|cannonball|projectile|object|cart|car|truck|block|box|crate|sled|ramp|incline|slope|pendulum|bob)\b/;
const STRONG_QUESTION = /\b(why|how come|explain|what happened|how far|how high|how long|how fast)\b/;
const QUESTION = /\b(what's the|what is the|whats the|what was the|what's its|what is its|what were the|tell me|results?|answer|how much)\b/;
const PHYSICS_NOUN = /\b(range|distance|height|time|speed|velocity|period|frequency|acceleration|momentum|energy|heat|force|friction|answer|results?|it|that|they|carts?|ball|block|pendulum|bob|numbers?)\b/;
const UNIT_NUMBER = /\d\s*(?:kg|mps|meters|degrees|newtons)\b/;
const PROBLEM_REF = /\b(problem|question|exercise|homework|textbook|worksheet)\b/;

/** Does this text read like a full textbook problem (rather than a short command)? */
export function looksLikeProblem(text) {
  const t = normalize(text);
  const numbers = (t.match(/\d+(?:\.\d+)?/g) ?? []).length;
  const asks = /\b(find|calculate|determine|compute|what is|what was|how far|how high|how long|how fast|how much|what will|what speed|what velocity|what maximum)\b/.test(t) || /\?/.test(text);
  // Textbook problems have a setup sentence and a question; "dropped from a 30 m bridge" problems carry one number.
  const sentences = /[.?!]\s+\S/.test(String(text).trim());
  return text.trim().length >= 80 && asks && (numbers >= 2 || (numbers >= 1 && sentences && UNIT_NUMBER.test(t)));
}

/** Labs where mass has no effect on the motion, and the sentence that teaches it. */
export const MASS_NOTE = {
  projectile: "Mass doesn't change a projectile's path: without air resistance a heavy ball and a light ball fly the same way.",
  sandbox: "Mass doesn't change how things fall: without air resistance heavy and light objects fall together.",
};
const mentionsMass = (t) => /\b(heav\w*|lighter|lightest|mass\w*|weigh\w*|bowling ball|feather)\b|\d\s*kg\b/.test(t) && !/\btraffic light/.test(t);
const massNote = (type, r) => (type === "projectile" && r?.type === "projectile"
  ? `${MASS_NOTE.projectile} It still flies ${sig(r.range)} meters in ${sig(r.flightTime)} seconds.`
  : MASS_NOTE[type]);

/** Parse an utterance into { action, scene, say }. */
export function parseOffline(utterance, currentScene) {
  const t = normalize(utterance);
  const current = cloneScene(currentScene ?? DEFAULT_SCENE);
  const hasNumbers = /\d/.test(t);

  if (looksLikeProblem(utterance)) {
    return { action: "solve_problem", scene: current, say: "", problemText: utterance.trim() };
  }
  if (PROBLEM_REF.test(t) && /\b(simulate|solve|run|do|show|set up|try|load|work|animate|play|help|answer|figure out|read|check)\b|on my screen|this one/.test(t) && !UNIT_NUMBER.test(t)) {
    return { action: "solve_problem", scene: current, say: "" };
  }
  // The product's key phrase: a student points at a question and says "Simulate this."
  if (/^\s*(?:(?:please|can you|could you|hey|ok|okay|now)\s+)*(?:simulate|solve|animate|model)\s+(?:this|that|it)(?:\s+(?:for me|please|one|question))*[\s.]*$/.test(t)) {
    return { action: "solve_problem", scene: current, say: "" };
  }
  const isQuestion = STRONG_QUESTION.test(t) || (QUESTION.test(t) && PHYSICS_NOUN.test(t));
  if (isQuestion && !hasNumbers && !/\b(what if|what happens if|suppose|imagine)\b/.test(t) && !planetIn(t)) {
    return { action: "explain", scene: current, say: "" };
  }
  if (/slow[\s-]?mo|slow motion|slowly|\bslow (?:it|that|this) down\b|\bin slow\b/.test(t) && !hasNumbers) {
    return { action: "slowmo", scene: current, say: "Here it is in slow motion." };
  }

  const topic = detectTopic(t, current.type) ?? current.type;
  const scene = cloneScene(current);
  const switching = topic !== current.type;
  scene.type = topic;

  if (/\b(reset|start over|default)\b/.test(t) && topic !== "sandbox") {
    scene[topic] = { ...DEFAULTS[topic] };
    return { action: "run", scene, say: `Back to the default ${TOPIC_NAMES[topic].toLowerCase()} setup.` };
  }

  // A fully described new experiment ("launch a ball at ...", "a 2 kg cart at 3 m/s hits ...") starts from the
  // topic's defaults (Earth gravity); a follow-up ("now launch it at 30 m/s") keeps everything else.
  const fresh = hasNumbers && (switching || NEW_OBJECT.test(t));
  if (fresh && topic !== "collision" && topic !== "sandbox") scene[topic] = { ...DEFAULTS[topic] };

  let changed = PARSERS[topic](t, scene[topic], fresh);
  // "make it heavier" in the projectile lab or sandbox: mass can't change the motion, so explain why (the app replays).
  if (!changed && !switching && MASS_NOTE[topic] && mentionsMass(t)) {
    return { action: "explain", scene: current, say: massNote(topic, solve(current)) };
  }
  if (!changed && (switching || TOPIC_SWITCH[topic].test(t))) changed = true; // "show me a pendulum"

  if (!changed) {
    if (/\b(replay|again|repeat|one more time|run it|play it|rerun|redo|rewind)\b|^\s*(?:go|run|play|start)\s*$|\bgo again\b/.test(t)) {
      return { action: "replay", scene: current, say: "Replaying." };
    }
    return {
      action: "unsupported",
      scene: current,
      say: "I can run projectiles, ramps, cart collisions, pendulums and the sandbox. Try: launch a ball at 20 meters per second at 45 degrees.",
    };
  }
  return { action: "run", scene, say: describeScene(scene) };
}

// ---------- Textbook problems ----------

const ASK_RULES = {
  projectile: [
    ["impactSpeed", /\b(speed|velocity|how fast)\b[^.]*\b(hits?|hitting|land\w*|impact|strikes?|struck|reaches the ground|just before|touches down)\b|\bimpact speed\b/],
    ["maxHeight", /\b(how high|maximum height|max height|highest|peak|greatest height)\b/],
    ["flightTime", /\b(how long|how much time|time of flight|time in the air|time (?:it takes|to hit|to land|to reach)|in the air)\b/],
    ["range", /\b(how far|horizontal distance|range|where does it land|from the base|distance)\b/],
  ],
  incline: [
    ["acceleration", /\bacceleration\b|\bhow quickly does it speed up\b/],
    ["normal", /\bnormal force\b/],
    ["frictionForce", /\b(friction(?:al)? force|force of friction)\b/],
    ["heat", /\b(heat|thermal|energy (?:is )?(?:lost|dissipated|converted))\b/],
    ["time", /\b(how long|how much time|time)\b/],
    ["finalSpeed", /\b(speed|velocity|how fast)\b/],
  ],
  collision: [
    ["keLost", /\b(kinetic energy|energy)\b[^.]*\b(lost|loss|dissipated|converted|change)\b|\benergy lost\b/],
    ["pf", /\b(total )?momentum\b[^.]*\bafter\b/],
    ["v2f", /\b(velocity|speed|how fast|going|moving)\b[^.]*\b(second|blue|other|target|struck|stationary|parked|b)\b(?! together)|\b(second|blue|target) (?:cart|car|ball|one|block|truck)\b[^.]*\b(velocity|speed|going|moving|move)\b/],
    ["v1f", /\b(velocity|speed|how fast|move)\b/],
  ],
  pendulum: [
    ["frequency", /\bfrequency\b/],
    ["maxSpeed", /\b(speed|velocity|how fast)\b/],
    ["period", /\b(period|how long|time for one|one (?:full )?(?:swing|oscillation|cycle))\b/],
  ],
};

function questionPart(text) {
  const sentences = text.split(/(?<=[.?!])\s+/);
  const q = sentences.filter((s) => /\?|^\s*(find|calculate|determine|compute|what|how)\b/i.test(s));
  return (q.length ? q.join(" ") : sentences[sentences.length - 1] ?? text).toLowerCase();
}

export function detectAsked(type, text) {
  const rules = ASK_RULES[type];
  if (!rules) return defaultAsked(type);
  for (const where of [questionPart(text), text.toLowerCase()]) {
    for (const [key, re] of rules) if (re.test(where)) return key;
  }
  return defaultAsked(type);
}

/**
 * Turn a textbook problem into { problemText, scene, asked, say } or { error }.
 * Every unspecified value falls back to the topic's defaults (not the current scene), with Earth gravity.
 */
export function parseProblem(text) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return { error: "That problem is empty. Paste or type the full problem text." };
  const t = normalize(clean);
  const type = detectTopic(t, null);
  if (!type || type === "sandbox") {
    return { error: "I couldn't tell which kind of problem this is. I can set up projectiles, ramps, collisions and pendulums." };
  }
  const scene = cloneScene(DEFAULT_SCENE);
  scene.type = type;
  scene[type] = { ...DEFAULTS[type] };
  if (type === "projectile") scene.projectile.height = 0;
  if (type === "incline" && !/\bfriction|\bmu\b|coefficient/.test(t)) scene.incline.friction = 0;
  if (type === "incline" && !/\d+(?:\.\d+)?\s*mps\b/.test(t)) scene.incline.v0 = 0;
  // Textbook pendulum problems use the small-angle formula; without a stated angle, swing gently (8°).
  if (type === "pendulum" && !/\d\s*degrees/.test(t)) scene.pendulum.amplitude = 8;
  PARSERS[type](t, scene[type], true);
  if (type === "collision") {
    const r = firstNum(t, new RegExp(`coefficient of restitution[^\\d]{0,20}?${NUM}`), new RegExp(`\\be\\s*=\\s*${NUM}`));
    if (r !== null) scene.collision.restitution = r;
    else if (/\b(stick|sticks|stuck|together|perfectly inelastic|completely inelastic|couple|couples|lock|locks)\b/.test(t)) scene.collision.restitution = 0;
    else if (/\belastic\w*/.test(t)) scene.collision.restitution = 1;
    else if (/\binelastic\w*/.test(t)) scene.collision.restitution = 0.5;
    else if (!/\bbounc/.test(t)) scene.collision.restitution = 0; // unspecified: textbooks usually mean they couple
  }
  let asked = detectAsked(type, clean);
  if (type === "collision" && (asked === "v1f" || asked === "v2f")) {
    // "Find the velocity of the 1 kg cart" names a cart by its mass.
    const m = firstNum(normalize(questionPart(clean)), new RegExp(`(?:velocity|speed|of) (?:of )?the ${NUM} kg`));
    const { m1, m2 } = scene.collision;
    if (m !== null && m1 !== m2) asked = Math.abs(m - m2) < 1e-9 ? "v2f" : Math.abs(m - m1) < 1e-9 ? "v1f" : asked;
  }
  return { problemText: clean, scene, asked, say: `Setting up the ${TOPIC_NAMES[type].toLowerCase()} problem.` };
}

// ---------- Spoken descriptions & explanations ----------

const mps = (v) => `${sig(Math.abs(v))} ${sig(Math.abs(v)) === "1" ? "meter" : "meters"} per second`;
const onPlanet = (planet, g) =>
  PLANETS[planet] ? (planet === "Earth" ? " on Earth" : ` on ${planet === "Moon" ? "the Moon" : planet}`) : ` with gravity ${sig(g)}`;

export function describeScene(scene) {
  switch (scene.type) {
    case "projectile": {
      const p = scene.projectile;
      const from = p.height > 0 ? ` from ${sig(p.height)} meters up` : "";
      return `Launching at ${mps(p.speed)} and ${sig(p.angle)} degrees${from}${onPlanet(p.planet, p.gravity)}.`;
    }
    case "incline": {
      const r = scene.incline;
      const fr = r.friction === 0 ? "no friction" : `friction ${sig(r.friction)}`;
      const push = r.v0 > 0 ? `, pushed at ${mps(r.v0)}` : "";
      return `A ${sig(r.mass)} kilogram block on a ${sig(r.length)} meter ramp at ${sig(r.angle)} degrees with ${fr}${push}${onPlanet(r.planet, r.gravity)}.`;
    }
    case "collision": {
      const c = scene.collision;
      const v2 = c.v2 === 0 ? "at rest" : `moving ${c.v2 < 0 ? "toward it" : "away"} at ${mps(c.v2)}`;
      const kind = c.restitution === 0 ? "They will stick together." : c.restitution >= 1 ? "Perfectly bouncy collision." : "A partly bouncy collision.";
      return `A ${sig(c.m1)} kilogram red cart at ${mps(c.v1)} meets a ${sig(c.m2)} kilogram blue cart ${v2}. ${kind}`;
    }
    case "pendulum": {
      const p = scene.pendulum;
      return `A ${sig(p.length)} meter pendulum released from ${sig(p.amplitude)} degrees${onPlanet(p.planet, p.gravity)}.`;
    }
    default: {
      const s = scene.sandbox;
      const what = s.balls + s.boxes === 0 ? "An empty sandbox" : `${s.balls} balls and ${s.boxes} boxes`;
      return `${what}${s.ramp ? " with a ramp" : ""}${onPlanet(s.planet, s.gravity)}. Drag things around with the mouse.`;
    }
  }
}

/** Which result the user is asking about ("how far did it go" -> range), or null. */
function askedFromQuestion(type, t) {
  const rules = ASK_RULES[type];
  if (!rules) return null;
  for (const [key, re] of rules) if (re.test(t)) return key;
  return null;
}

/** Explanation built only from simulated numbers. `prev` is the previous run's results (or null). */
export function explainOffline(r, prev, utterance = "") {
  if (!r) return "Run an experiment first, then ask me why.";
  const t = normalize(utterance);
  const isWhy = /\b(why|how come|explain|what happened)\b/.test(t);
  // "make it heavier" / "does mass matter?" in the projectile lab or sandbox.
  if (MASS_NOTE[r.type] && mentionsMass(t)) return massNote(r.type, r);
  const key = isWhy ? null : askedFromQuestion(r.type, t);
  const lead = key ? answerFor(r, key)?.spoken ?? "" : "";
  const same = prev?.type === r.type ? prev : null;

  if (r.type === "projectile") {
    let s = lead || (r.range < 0.01 && r.angle < 89.5
      ? `It fell ${sig(r.height)} meters in ${sig(r.flightTime)} seconds and hit the ground at ${mps(r.impactSpeed)}.`
      : `It flew ${sig(r.range)} meters in ${sig(r.flightTime)} seconds and peaked at ${sig(r.maxHeight)} meters.`);
    if (same && !lead) {
      if (Math.abs(same.g - r.g) > 0.05) {
        if (same.range > 0.01 && r.range > 0.01) {
          s += ` Gravity went from ${sig(same.g)} to ${sig(r.g)}, so it ${r.g < same.g ? "stays up longer and travels" : "falls sooner and travels"} ${sig(r.range / same.range, 2)} times as far.`;
        } else {
          // Dropped straight down (no range to compare): compare fall times instead.
          s += ` Gravity went from ${sig(same.g)} to ${sig(r.g)}, so it takes ${r.g < same.g ? "longer" : "less time"} to fall: ${sig(r.flightTime)} seconds instead of ${sig(same.flightTime)}.`;
        }
      } else if (Math.abs(same.angle - r.angle) > 0.5) {
        s += " From level ground, 45 degrees gives the longest range; this angle trades " + (r.angle > 45 ? "distance for height." : "height for distance.");
      } else if (Math.abs(same.speed - r.speed) > 0.01 && same.speed > 0.01 && same.range > 0.01) {
        s += ` Range grows with the square of speed, so ${sig(r.speed / same.speed, 2)} times the speed gives ${sig(r.range / same.range, 2)} times the range.`;
      } else if (Math.abs(same.height - r.height) > 0.01) {
        s += ` Starting ${r.height > same.height ? "higher" : "lower"} gives it ${r.height > same.height ? "more" : "less"} time to fall, so it lands ${r.height > same.height ? "farther" : "closer"}.`;
      }
    } else if (!lead) {
      s += " Sideways speed stays constant while gravity pulls the vertical speed down, which makes the curve a parabola.";
    }
    return s;
  }

  if (r.type === "incline") {
    if (r.holds) {
      const held = key === "normal" || key === "frictionForce" ? `${lead} ` : "";
      if (r.gravityAlong < 1e-9) return `${held}It doesn't move: the ramp is flat, so gravity has nothing pulling it along. Tilt it or give it a push.`;
      return `${held}It doesn't move. Gravity pulls it down the ramp with ${sig(r.gravityAlong)} newtons, but friction can push back with up to ${sig(r.mu * r.normal)} newtons, so friction wins.`;
    }
    let s = lead || (r.reachesBottom
      ? `It speeds up at ${sig(r.acceleration)} meters per second squared and reaches the bottom at ${mps(r.finalSpeed)} after ${sig(r.time)} seconds.`
      : `Friction slows it at ${sig(-r.acceleration)} meters per second squared, so it stops after ${sig(r.distance)} meters.`);
    if (same && !lead) {
      if (Math.abs(same.mu - r.mu) > 1e-6) {
        s += ` With friction ${sig(same.mu)} the acceleration was ${sig(same.acceleration)}; now it's ${sig(r.acceleration)}. ` +
          (r.mu < same.mu ? `Less friction means less energy turned into heat: ${sig(r.heat)} joules instead of ${sig(same.heat)}.` : `More friction turns ${sig(r.heat)} joules into heat.`);
      } else if (Math.abs(same.mass - r.mass) > 1e-6 && Math.abs(same.angle - r.angle) < 1e-6) {
        s += " Mass cancels out: gravity and friction both grow with mass, so the acceleration doesn't change.";
      } else if (Math.abs(same.angle - r.angle) > 1e-6) {
        s += ` A ${r.angle > same.angle ? "steeper" : "gentler"} ramp means more of gravity points ${r.angle > same.angle ? "along" : "into"} the slope.`;
      } else if (Math.abs(same.g - r.g) > 0.05) {
        s += ` Gravity went from ${sig(same.g)} to ${sig(r.g)}, and the acceleration scales with it.`;
      }
    } else if (!lead) {
      s += ` Gravity's pull along the slope is ${sig(r.gravityAlong)} newtons and friction pushes back with ${sig(r.frictionForce)}.`;
    }
    return s;
  }

  if (r.type === "collision") {
    if (!r.collides) return "The blue cart is moving away at least as fast as the red cart, so they never meet.";
    if (lead) return `${lead} Momentum stays at ${sig(r.p)} kilogram meters per second.`;
    const p = `Momentum stays at ${sig(r.p)} kilogram meters per second before and after.`;
    if (r.e === 0) {
      return `They stick, so both move together at ${mps(r.v1f)}. ${p} But ${sig(r.keLostPct, 2)} percent of the kinetic energy turns into heat and sound.`;
    }
    if (r.v1f < -1e-6 && r.m2 > r.m1) {
      return `The blue cart is heavier, ${sig(r.m2)} versus ${sig(r.m1)} kilograms, so it pushes the red cart back at ${mps(r.v1f)} while it moves off at ${mps(r.v2f)}. ${p}`;
    }
    if (r.v1f < -1e-6) {
      // Lighter blue cart, but it was coming in fast: its incoming momentum knocks the red cart back.
      return `The blue cart was coming in at ${mps(r.v2)}, carrying ${sig(Math.abs(r.m2 * r.v2))} kilogram meters per second of momentum toward the red cart, so the bounce sends the red cart back at ${mps(r.v1f)} while the blue cart moves off at ${mps(r.v2f)}. ${p}`;
    }
    if (Math.abs(r.v1f) < 1e-6 && r.e >= 1) {
      return `Equal masses in a perfectly bouncy collision swap velocities: the red cart stops dead and the blue cart leaves at ${mps(r.v2f)}. ${p}`;
    }
    const lost = r.keLostPct > 0.5 ? ` ${sig(r.keLostPct, 2)} percent of the kinetic energy is lost.` : " No kinetic energy is lost.";
    return `The red cart goes from ${mps(r.v1)} to ${mps(r.v1f)} and the blue cart leaves at ${mps(r.v2f)}. ${p}${lost}`;
  }

  if (r.type === "pendulum") {
    let s = lead || `One full swing takes ${sig(r.period)} seconds, and the bob is fastest at the bottom, ${mps(r.maxSpeed)}.`;
    if (same && !lead) {
      if (Math.abs(same.g - r.g) > 0.05) s += ` Gravity went from ${sig(same.g)} to ${sig(r.g)}; the period goes with one over the square root of g, so it's ${sig(r.period / same.period, 2)} times as long.`;
      else if (Math.abs(same.length - r.length) > 1e-6) s += ` The period grows with the square root of the length: ${sig(r.length / same.length, 2)} times the length gives ${sig(r.period / same.period, 2)} times the period.`;
      else if (Math.abs(same.mass - r.mass) > 1e-6) s += " The mass doesn't matter: the period depends only on length and gravity.";
      else if (Math.abs(same.amplitude - r.amplitude) > 1e-6) s += ` Bigger swings take a little longer: the small-angle formula says ${sig(r.smallAnglePeriod)} seconds.`;
    } else if (!lead) {
      s += ` The small-angle formula, two pi root L over g, gives ${sig(r.smallAnglePeriod)} seconds.`;
    }
    return s;
  }

  return `Everything in the sandbox falls with the same acceleration, ${sig(r.gravity)} meters per second squared, no matter how heavy it is. Bounciness ${sig(r.bounciness)} sets how much speed survives each bounce.`;
}

export { ASKED };
