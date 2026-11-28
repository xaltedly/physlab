// Counterexample Engine: when a student states an assumption ("a heavier ball goes farther, right?"),
// detect the claim, design a controlled experiment (vary ONE variable, hold the rest), run every trial
// through the exact solvers in physics.js, and judge the claim. Pure ES module: no DOM, runs in Node and the browser.
import { solve, sanitizeScene, cloneScene, DEFAULTS, RANGES, PLANETS, sig, TOPIC_NAMES } from "./physics.js";
import { ASKED, answerFor } from "./answers.js";
import { normalize } from "./parser.js";

export const CLAIM_VARIABLES = {
  projectile: ["speed", "angle", "height", "gravity", "mass"], // mass is display-only: projectile physics ignores it
  incline: ["mass", "angle", "friction", "length", "v0", "gravity"],
  collision: ["m1", "m2", "v1", "v2", "restitution"],
  pendulum: ["length", "amplitude", "mass", "gravity"],
};
export const CLAIM_OUTCOMES = {
  projectile: ["range", "flightTime", "maxHeight", "impactSpeed"],
  incline: ["acceleration", "finalSpeed", "time", "heat"],
  collision: ["v1f", "v2f", "keLost", "pf"],
  pendulum: ["period", "maxSpeed"],
};
export const BELIEFS = ["increase", "decrease", "no_change"];

const LABS = Object.keys(CLAIM_VARIABLES);
const flip = (b) => (b === "increase" ? "decrease" : b === "decrease" ? "increase" : b);
const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (a) => (a.length <= 1 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
const clampTo = (x, [lo, hi]) => Math.min(hi, Math.max(lo, x));
const nice = (x) => Number(sig(x));

// ---------- Labels ----------

const VAR_META = {
  projectile: {
    speed: { label: "Launch speed", unit: "m/s", short: "speed", more: "more speed", less: "less speed" },
    angle: { label: "Launch angle", unit: "°", short: "angle", more: "a steeper launch", less: "a flatter launch" },
    height: { label: "Launch height", unit: "m", short: "height", more: "a higher launch point", less: "a lower launch point" },
    gravity: { label: "Gravity", unit: "m/s²", short: "gravity", more: "stronger gravity", less: "weaker gravity" },
    mass: { label: "Ball mass", unit: "kg", short: "mass", more: "a heavier ball", less: "a lighter ball" },
  },
  incline: {
    mass: { label: "Block mass", unit: "kg", short: "mass", more: "a heavier block", less: "a lighter block" },
    angle: { label: "Ramp angle", unit: "°", short: "angle", more: "a steeper ramp", less: "a gentler ramp" },
    friction: { label: "Friction coefficient", unit: "", short: "friction", more: "more friction", less: "less friction" },
    length: { label: "Ramp length", unit: "m", short: "length", more: "a longer ramp", less: "a shorter ramp" },
    v0: { label: "Starting speed", unit: "m/s", short: "start speed", more: "a faster start", less: "a slower start" },
    gravity: { label: "Gravity", unit: "m/s²", short: "gravity", more: "stronger gravity", less: "weaker gravity" },
  },
  collision: {
    m1: { label: "Red cart mass", unit: "kg", short: "red's mass", more: "a heavier red cart", less: "a lighter red cart" },
    m2: { label: "Blue cart mass", unit: "kg", short: "blue's mass", more: "a heavier blue cart", less: "a lighter blue cart" },
    v1: { label: "Red cart velocity", unit: "m/s", short: "red's speed", more: "a faster red cart", less: "a slower red cart" },
    v2: { label: "Blue cart velocity", unit: "m/s", short: "blue's velocity", more: "a faster blue cart", less: "a slower blue cart" },
    restitution: { label: "Bounciness (restitution)", unit: "", short: "bounciness", more: "a bouncier collision", less: "a stickier collision" },
  },
  pendulum: {
    length: { label: "String length", unit: "m", short: "length", more: "a longer string", less: "a shorter string" },
    amplitude: { label: "Release angle", unit: "°", short: "swing size", more: "a bigger swing", less: "a smaller swing" },
    mass: { label: "Bob mass", unit: "kg", short: "mass", more: "a heavier bob", less: "a lighter bob" },
    gravity: { label: "Gravity", unit: "m/s²", short: "gravity", more: "stronger gravity", less: "weaker gravity" },
  },
};

// short = badge word(s); say = spoken noun phrase; more/less = "Many people expect X to mean <more>"
const OUT_META = {
  range: { short: "range", say: "the range", more: "more range", less: "less range" },
  flightTime: { short: "air time", say: "the time in the air", more: "a longer flight", less: "a shorter flight" },
  maxHeight: { short: "peak height", say: "the peak height", more: "a higher peak", less: "a lower peak" },
  impactSpeed: { short: "landing speed", say: "the landing speed", more: "a faster landing", less: "a slower landing" },
  acceleration: { short: "acceleration", say: "the acceleration", more: "faster sliding", less: "slower sliding" },
  finalSpeed: { short: "final speed", say: "the speed at the bottom", more: "more speed at the bottom", less: "less speed at the bottom" },
  time: { short: "time", say: "the time to the bottom", more: "a longer trip", less: "a quicker trip" },
  heat: { short: "heat", say: "the heat from friction", more: "more heat", less: "less heat" },
  v1f: { short: "red's velocity", say: "the red cart's final velocity", more: "a faster red cart after", less: "red bouncing back" },
  v2f: { short: "blue's velocity", say: "the blue cart's final velocity", more: "a faster blue cart after", less: "a slower blue cart after" },
  keLost: { short: "energy lost", say: "the kinetic energy lost", more: "more energy lost", less: "less energy lost" },
  pf: { short: "momentum", say: "the total momentum after", more: "more momentum", less: "lost momentum" },
  period: { short: "period", say: "the period", more: "a slower swing", less: "a faster swing" },
  maxSpeed: { short: "top speed", say: "the speed at the bottom", more: "a faster swing at the bottom", less: "a slower swing at the bottom" },
};

const UNIT_WORDS = {
  m: "meters", s: "seconds", "m/s": "meters per second", "m/s²": "meters per second squared", N: "newtons", J: "joules",
  Hz: "hertz", "kg·m/s": "kilogram meters per second", kg: "kilograms", "°": "degrees", "": "",
};
function unitWords(unit, n) {
  const w = UNIT_WORDS[unit] ?? unit;
  return Math.abs(n) === 1 ? w.replace(/\b(meter|second|kilogram|degree|joule|newton)s\b/, "$1") : w;
}
const speak = (v) => (Number.isFinite(v) ? sig(v).replace(/^-/, "minus ") : "stuck");
const PLANET_SAY = { Moon: "the Moon", Earth: "Earth", Mars: "Mars", Jupiter: "Jupiter" };

// ---------- Claim detection ----------

const TOPIC_HINTS = {
  projectile: [[3, /\b(fall|falls|falling|fell|dropped|drops?|thrown|throw\w*|threw|launch\w*|kick\w*|cannon\w*|projectiles?|shoot\w*|fired?|cliff|range|in the air|the ground|hang time|air time|lands?|landing|farther|further|farthest|furthest|trajectory|arrow|golf\w*)\b/], [1, /\b(ball|balls|things|objects|degrees|height|higher)\b/]],
  incline: [[3, /\b(ramps?|incline\w*|slopes?|slides?|sliding|slid|friction|frictionless|icy|sled\w*)\b/], [1, /\b(block|blocks|box|crate|bottom|steeper)\b/]],
  collision: [[3, /\b(carts?|collid\w*|collisions?|crash\w*|stick together|sticks together|stuck together|momentum|inelastic|elastic|bounces? back|head on|restitution)\b/], [1, /\b(red|blue|stick|sticky|bouncier|hits)\b/]],
  pendulum: [[3, /\b(pendulums?|swing\w*|period|bob|oscillat\w*|string|frequency)\b/], [1, /\b(tick\w*|clock)\b/]],
};

function pickTopic(t, current) {
  const scores = {};
  for (const [topic, rules] of Object.entries(TOPIC_HINTS)) scores[topic] = rules.reduce((s, [w, re]) => s + (re.test(t) ? w : 0), 0);
  const best = Math.max(...Object.values(scores));
  if (best <= 0) return LABS.includes(current) ? current : "projectile";
  if (scores[current] === best) return current;
  return LABS.find((k) => scores[k] === best);
}

// Outcome rules: [regex, outcome, direction]. Direction null = noun without a direction ("the range").
// Within a topic the FIRST matching rule wins, so specific phrases come before generic ones.
const W = "(?:\\w+ )"; // one filler word
function nounRules(outcome, noun) {
  return [
    [new RegExp(`\\b(?:more|bigger|larger|greater|longer|higher) ${noun}\\b`), outcome, "increase"],
    [new RegExp(`\\b${noun} ${W}{0,2}(?:increases?|grows?|gets? (?:bigger|longer|larger|higher)|goes up|is (?:bigger|longer|larger|higher|more))\\b`), outcome, "increase"],
    [new RegExp(`\\b(?:less|smaller|shorter|lower) ${noun}\\b`), outcome, "decrease"],
    [new RegExp(`\\b${noun} ${W}{0,2}(?:decreases?|shrinks?|gets? (?:smaller|shorter|lower)|goes down|is (?:smaller|shorter|lower|less))\\b`), outcome, "decrease"],
    [new RegExp(`\\b${noun}\\b`), outcome, null],
  ];
}

const OUTCOME_RULES = {
  projectile: [
    [/\b(?:hits?|lands?|strikes?) (?:the ground )?(?:\w+ )?harder\b|\bimpact speed\b|\blanding speed\b|\bspeed when it lands\b|\bimpact\b/, "impactSpeed", "increase"],
    [/\b(?:falls?|fall|falling|drops?|drop|comes? down|lands?|hits? the ground|hits?|reach(?:es)? the ground)\b (?:\w+ ){0,3}?(?:faster|quicker|sooner|first|more quickly)\b/, "flightTime", "decrease"],
    [/\b(?:falls?|fall|falling|drops?|comes? down) (?:\w+ ){0,2}?(?:slower|more slowly)\b|\blands? later\b/, "flightTime", "increase"],
    [/\b(?:stays?|stay|hangs?|floats?) (?:up |in the air |aloft )?longer\b|\blonger in the air\b|\bin the air (?:\w+ )?longer\b|\bmore (?:hang |air )?time\b|\btakes? (?:\w+ )?longer\b/, "flightTime", "increase"],
    [/\bless time in the air\b|\bshorter (?:flight|time)\b|\btakes? less time\b/, "flightTime", "decrease"],
    ...nounRules("flightTime", "(?:hang time|air time|flight time|time in the air|time)"),
    [/\b(?:goes?|go|flies|fly|rises?|climbs?|gets?) (?:\w+ )?higher\b|\bhigher (?:peak|arc)\b/, "maxHeight", "increase"],
    [/\blower (?:peak|arc)\b|\b(?:goes?|go|flies|fly|rises?|climbs?|gets?) (?:\w+ )?lower\b/, "maxHeight", "decrease"],
    ...nounRules("maxHeight", "(?:max(?:imum)? height|peak height|peak)"),
    [/\b(?:not as|less|shorter|not so) (?:far|distance|range)\b|\bless far\b|\blands? (?:\w+ )?closer\b|\bshorter\b/, "range", "decrease"],
    [/\b(?:farther|further|farthest|furthest|longer distance|more distance|more range|bigger range|longer range|travels? (?:\w+ )?(?:more|farther|further))\b|\bgo(?:es)? far\b|\bas far\b/, "range", "increase"],
    ...nounRules("range", "(?:range|distance)"),
  ],
  incline: [
    [/\b(?:gets?|reach(?:es)?|arrives?|makes? it|hits?) (?:to )?(?:the bottom )?(?:\w+ )?(?:first|sooner|quicker|faster)\b|\b(?:first|sooner|quicker) to the bottom\b|\b(?:takes? )?less time\b/, "time", "decrease"],
    [/\btakes? (?:\w+ )?longer\b|\blonger to (?:reach|get)\b|\bmore time\b/, "time", "increase"],
    [/\b(?:faster|quicker|more speed|higher speed|going faster|moving faster) at the bottom\b|\bhits the bottom (?:\w+ )?(?:faster|harder)\b/, "finalSpeed", "increase"],
    [/\b(?:slower|less speed|lower speed) at the bottom\b/, "finalSpeed", "decrease"],
    ...nounRules("finalSpeed", "(?:speed at the bottom|final speed|final velocity)"),
    [/\b(?:hotter|warmer|more heat|more thermal|more energy (?:is )?(?:lost|wasted))\b|\b(?:heats?|warms?) up (?:more)?\b/, "heat", "increase"],
    [/\b(?:less heat|cooler)\b/, "heat", "decrease"],
    ...nounRules("heat", "(?:heat|thermal energy)"),
    [/\b(?:slides?|slide|sliding|slid|goes?|go|moves?|accelerates?|speeds? up|rolls?|comes? down)\b (?:\w+ ){0,3}?(?:faster|quicker|more quickly|harder)\b|\baccelerat\w+ (?:more|faster)\b/, "acceleration", "increase"],
    [/\b(?:slides?|slide|sliding|slid|goes?|go|moves?|accelerates?|rolls?|comes? down)\b (?:\w+ ){0,3}?(?:slower|more slowly)\b|\baccelerat\w+ less\b/, "acceleration", "decrease"],
    ...nounRules("acceleration", "acceleration"),
    [/\b(?:faster|quicker)\b/, "acceleration", "increase"],
    [/\bslower\b/, "acceleration", "decrease"],
  ],
  collision: [
    [/\b(?:(?:total |the )?momentum (?:\w+ ){0,2}?(?:is lost|lost|loses?|decreases?|disappears?|goes down|drops?|smaller|wasted|destroyed|gone|vanish\w*)|(?:lose|loses|losing|lost|less|wastes?|destroys?) (?:\w+ ){0,2}?momentum)\b/, "pf", "decrease"],
    [/\b(?:momentum (?:\w+ ){0,2}?(?:conserved|the same|same|stays?|constant|unchanged|kept)|(?:keeps?|conserves?) (?:\w+ ){0,2}?momentum)\b/, "pf", "no_change"],
    [/\b(?:momentum (?:\w+ ){0,2}?(?:increases?|grows?|gained|goes up)|(?:more|gains?) momentum)\b/, "pf", "increase"],
    [/\bmomentum\b/, "pf", null],
    [/\b(?:(?:kinetic )?energy (?:\w+ ){0,2}?(?:conserved|the same|stays?|kept)|less energy (?:is )?lost|(?:lose|loses|losing|wastes?) less (?:\w+ )?energy|keeps? (?:more |all )?(?:of )?(?:its |the |their )?(?:kinetic )?energy)\b/, "keLost", "decrease"],
    [/\b(?:(?:kinetic )?energy (?:\w+ ){0,2}?(?:is lost|lost|loses?|disappears?|wasted|turns into heat|goes)|(?:lose|loses|losing|lost|wastes?) (?:\w+ ){0,2}?energy|more energy (?:is )?lost)\b/, "keLost", "increase"],
    [/\b(?:kinetic )?energy\b/, "keLost", null],
    [/\b(?:bounces?|bounce|rebounds?|comes?|goes?|rolls?|moves?|flies) back(?:wards?)?\b|\breverses?\b|\bbackwards?\b|\bstops?(?: dead)?\b/, "v1f", "decrease"],
    [/\bkeeps? (?:on )?(?:going|moving|rolling)(?: forward)?\b|\bcontinues?(?: forward)?\b|\bgoes? forward\b|\bfollows? through\b|\bwins?\b/, "v1f", "increase"],
    [/\b(?:blue|other|second|target|stationary|parked) (?:cart |one )?(?:\w+ ){0,2}?(?:faster|quicker|farther|further|harder)\b|\bpush\w* (?:\w+ ){0,3}?(?:faster|harder|farther|further)\b|\b(?:flies|shoots?|zooms?) off\b/, "v2f", "increase"],
    [/\b(?:blue|other|second|target) (?:cart |one )?(?:\w+ ){0,2}?slower\b/, "v2f", "decrease"],
  ],
  pendulum: [
    [/\b(?:faster|quicker|more speed|higher speed) (?:at|through) the bottom\b|\bmoves? faster\b|\btop speed\b|\bmax(?:imum)? speed\b|\bspeed at the bottom\b/, "maxSpeed", "increase"],
    [/\bslower (?:at|through) the bottom\b/, "maxSpeed", "decrease"],
    [/\bswings? (?:\w+ ){0,2}?(?:faster|quicker|more often|more quickly)\b|\b(?:faster|quicker) swings?\b|\bshorter period\b|\btick\w* faster\b|\boscillates? faster\b|\b(?:takes? )?less time\b|\bhigher frequency\b/, "period", "decrease"],
    [/\bswings? (?:\w+ ){0,2}?(?:slower|more slowly)\b|\bslower swings?\b|\btakes? (?:\w+ )?longer\b|\blonger (?:period|swing time)\b|\bmore time\b|\blonger to swing\b|\blower frequency\b/, "period", "increase"],
    ...nounRules("period", "(?:period|swing time|time per swing)"),
    [/\bfrequency\b/, "period", null],
    [/\b(?:faster|quicker)\b/, "period", "decrease"],
    [/\bslower\b/, "period", "increase"],
  ],
};

// Variable rules: [regex, variable, change, priority]. Priority 2 = comparative ("heavier"), 1 = noun ("mass"), 0 = a number ("10 kg").
const GRAVITY_RULES = [
  [/\b(moon|lunar|mars|martian|jupiter|earth)\b/, "gravity", "planet", 2],
  [/\b(?:less|weaker|lower|low|reduced|smaller|no|zero|without) gravity\b|\bgravity (?:\w+ ){0,2}(?:weaker|lower|smaller|less)\b|\bweightless\b|\bin space\b/, "gravity", "decrease", 2],
  [/\b(?:more|stronger|higher|bigger|heavier|extra|double) gravity\b|\bgravity (?:\w+ ){0,2}(?:stronger|higher|bigger|more)\b/, "gravity", "increase", 2],
  [/\bgravity\b/, "gravity", null, 1],
];
const MASS_RULES = (v = "mass") => [
  [/\b(?:heavier|heavy|more massive|massive|more mass|bigger mass|larger mass|greater mass|more weight|weighs more|weighing more|denser|bowling ball|cannonball)\b/, v, "increase", 2],
  [/\b(?:lighter|light|less massive|less mass|smaller mass|less weight|weighs less|feather|ping pong ball|balloon)\b/, v, "decrease", 2],
  [/\b(?:mass|weight|weighs|weigh)\b/, v, null, 1],
  [/(?<![\d.])\d+(?:\.\d+)? kg\b/, v, null, 0],
];
const DEG_NUM = /(?<![\d.])\d+(?:\.\d+)? degrees\b/;
const MPS_NUM = /(?<![\d.])\d+(?:\.\d+)? mps\b/;

const VARIABLE_RULES = {
  projectile: [
    ...GRAVITY_RULES,
    ...MASS_RULES(),
    [/\b(?:steeper|higher angle|bigger angle|larger angle|greater angle|aim(?:ed|ing)? higher|more upward|point(?:ed)? (?:it )?higher|tilt(?:ed)? (?:it )?up(?: more)?)\b/, "angle", "increase", 2],
    [/\b(?:lower angle|smaller angle|flatter|shallower|aim(?:ed|ing)? lower|less steep|lower trajectory)\b/, "angle", "decrease", 2],
    [/\b(?:higher (?:cliff|building|tower|platform|ledge|table|place|point|spot|launch|roof|balcony|bridge)|taller|from higher(?: up)?|higher up|from (?:a |the )?(?:\w+ ){0,2}(?:cliff|building|tower|roof|rooftop|bridge|balcony|ledge)|off (?:a |the )?(?:\w+ ){0,2}(?:cliff|building|tower|roof|ledge)|on (?:a |the )?cliff|elevated|raised)\b/, "height", "increase", 2],
    [/\blower (?:cliff|building|height|launch|platform)\b|\bfrom (?:the )?ground(?: level)?\b/, "height", "decrease", 2],
    [/\b(?:faster|quicker|harder|more speed|higher speed|greater speed|more velocity|more force|more power|stronger|as fast|more quickly)\b/, "speed", "increase", 2],
    [/\b(?:slower|softer|gentler|less speed|lower speed|less force|weaker|less hard)\b/, "speed", "decrease", 2],
    [/\b(?:launch speed|initial speed|speed|velocity)\b/, "speed", null, 1],
    [/\b(?:launch angle|angle)\b/, "angle", null, 1],
    [/\b(?:height|cliff)\b/, "height", null, 1],
    [/\bhigher\b/, "height", "increase", 1],
    [MPS_NUM, "speed", null, 0],
    [DEG_NUM, "angle", null, 0],
    [/(?<![\d.])\d+(?:\.\d+)? meters? (?:high|tall|cliff|up|building|tower)\b/, "height", null, 0],
  ],
  incline: [
    ...GRAVITY_RULES,
    ...MASS_RULES(),
    [/\b(?:less steep|shallower|flatter|gentler|lower angle|smaller angle|lower the ramp)\b/, "angle", "decrease", 2],
    [/\b(?:steeper|steep|more tilted|tilt(?:ed)? (?:it )?more|higher angle|bigger angle|larger angle|raise the ramp|raised ramp)\b/, "angle", "increase", 2],
    [/\b(?:rougher|rough|more friction|higher friction|sandpaper|grippier|grippy|carpet|carpeted)\b/, "friction", "increase", 2],
    [/\b(?:icy|ice|slippery|smoother|smooth|frictionless|less friction|lower friction|no friction|greased|oiled|wet|waxed)\b/, "friction", "decrease", 2],
    [/\blonger (?:ramp|slope|incline|track|board|hill)\b|\b(?:ramp|slope|incline|track) (?:is |was )?longer\b/, "length", "increase", 2],
    [/\bshorter (?:ramp|slope|incline|track|board|hill)\b|\b(?:ramp|slope|incline|track) (?:is |was )?shorter\b/, "length", "decrease", 2],
    [/\b(?:push(?:ed)?|shove|starting speed|initial speed|head start|running start|faster start|already moving|start(?:s|ed)? (?:it )?(?:faster|moving)|give it a push)\b/, "v0", "increase", 2],
    [/\b(?:angle|incline angle|slope angle)\b/, "angle", null, 1],
    [/\b(?:friction|mu|coefficient)\b/, "friction", null, 1],
    [/\b(?:length|ramp length)\b/, "length", null, 1],
    [DEG_NUM, "angle", null, 0],
    [/(?<![\d.])\d+(?:\.\d+)? meters? (?:long|ramp)\b/, "length", null, 0],
    [MPS_NUM, "v0", null, 0],
  ],
  collision: [
    [/\b(?:stick together|sticks together|stuck together|perfectly inelastic|inelastic|stick|sticks|sticky|stickier|velcro|clay|putty|glue\w*|less bouncy|less elastic|lock together|couple together|coupled|latch)\b/, "restitution", "decrease", 2],
    [/\b(?:bouncier|bouncy|more elastic|perfectly elastic|elastic|springy|springs|super ball|rubber bumpers?|bounce off each other|bounce apart|more bounce)\b/, "restitution", "increase", 2],
    ...MASS_RULES("cartMass"),
    [/\b(?:faster|quicker|more speed|higher speed|harder)\b/, "cartSpeed", "increase", 2],
    [/\b(?:slower|less speed|softer|gentler)\b/, "cartSpeed", "decrease", 2],
    [/\b(?:restitution|bounciness|elasticity)\b/, "restitution", null, 1],
    [/\b(?:speed|velocity)\b/, "cartSpeed", null, 1],
    [MPS_NUM, "cartSpeed", null, 0],
  ],
  pendulum: [
    ...GRAVITY_RULES,
    ...MASS_RULES(),
    [/\blonger (?:string|rope|pendulum|cord|thread|wire|chain|arm)\b|\b(?:string|rope|cord|pendulum|wire|chain) (?:is |was |gets? )?longer\b|\blengthen\w*\b/, "length", "increase", 2],
    [/\bshorter (?:string|rope|pendulum|cord|thread|wire|chain|arm)\b|\b(?:string|rope|cord|pendulum|wire|chain) (?:is |was |gets? )?shorter\b|\bshorten\w*\b/, "length", "decrease", 2],
    [/\b(?:bigger|wider|larger|greater|higher|more) (?:swings?|arcs?|angle|amplitude|release|push)\b|\bswing(?:s|ing)? (?:it )?(?:higher|wider|bigger|further|farther)\b|\bpull(?:ed|ing)? (?:it )?(?:back )?(?:further|farther|more|higher)\b|\b(?:release|drop|let go)(?: it)? (?:from )?higher\b/, "amplitude", "increase", 2],
    [/\b(?:smaller|narrower|tinier|lower|gentler|less) (?:swings?|arcs?|angle|amplitude|release|push)\b/, "amplitude", "decrease", 2],
    [/\blength\b/, "length", null, 1],
    [/\b(?:amplitude|release angle|angle)\b/, "amplitude", null, 1],
    [DEG_NUM, "amplitude", null, 0],
    [/(?<![\d.])\d+(?:\.\d+)? meters?\b/, "length", null, 0],
  ],
};

const MENTION_RE = { kg: /(?<![\d.])(\d+(?:\.\d+)?) kg\b/g, degrees: /(?<![\d.])(\d+(?:\.\d+)?) degrees\b/g, meters: /(?<![\d.])(\d+(?:\.\d+)?) meters?\b/g, mps: /(?<![\d.])(\d+(?:\.\d+)?) mps\b/g };
const VAR_MENTION = { mass: "kg", m1: "kg", m2: "kg", angle: "degrees", amplitude: "degrees", height: "meters", length: "meters", speed: "mps", v0: "mps", v1: "mps", v2: "mps" };

const NEGATED = /(?:\bnot|n't|\bnever|\bno)\s+(?!(?:it|they|you|we|he|she)\b)(?:\w+\s+){0,2}$/;
const NO_CHANGE = /\b(?:the same|same (?:time|speed|rate|distance|range|period|acceleration|momentum|way)|no difference|(?:does ?n't|does not|do ?n't|do not|won't|will not|wouldn't|would not) (?:really )?(?:matter|change|affect|make (?:a|any) difference)|no effect|independent of|equally|unchanged|stays? (?:the )?(?:same|constant)|nothing changes|at once|(?<!stick |sticks |stuck |lock |couple )together)\b/;
const WHAT_IF = /\b(?:what if|what happens if|what happens when|what happens on|what would happen if|what about|suppose|imagine|would it|will it|does it|do they|does the|does a|do heavier|do lighter|is it)\b/;
const MATTERS = /\b(?:matters?|matter|affects?|affect|changes? anything|make a difference|makes a difference|depends? on|has an effect|have an effect|important)\b/;
const HOW_Q = /\bhow (?:far|long|high|fast|much|many|big)\b|\bwhat(?:'s| is| was) the\b/;
const STRONG_TRIGGER = /\b(?:i think|i thought|i bet|i guess|i believe|i reckon|i predict|i expect|i'm sure|surely|obviously|of course|definitely|always|never)\b/;
const CONDITION = /\b(?:if|when|with|on)\b/;
const FACTOR_RE = /\b(doubl\w*|twice|2 times|2x|tripl\w*|thrice|3 times|quadrupl\w*|4 times|halv\w*|half)\b/g;
const factorValue = (w) => (/^(doubl|twice|2)/.test(w) ? 2 : /^(tripl|thrice|3)/.test(w) ? 3 : /^(quadrupl|4)/.test(w) ? 4 : 0.5);

// Bare questions ("what if it's heavier?") state no belief. We never return belief "unknown": instead the claim
// carries the COMMON INTUITION for that variable (most people expect heavier → farther/faster), flagged
// `inferred: true`, and the report's `say` phrases it as "Many people expect …. Here's the test." so the
// experiment answers the question without putting words in the student's mouth.
// [outcome, belief when the variable INCREASES]
const INTUITION = {
  projectile: { mass: ["range", "increase"], speed: ["range", "increase"], angle: ["range", "increase"], height: ["range", "increase"], gravity: ["range", "decrease"] },
  incline: { mass: ["acceleration", "increase"], angle: ["acceleration", "increase"], friction: ["acceleration", "decrease"], length: ["finalSpeed", "increase"], v0: ["finalSpeed", "increase"], gravity: ["acceleration", "increase"] },
  collision: { m1: ["v2f", "increase"], m2: ["v1f", "decrease"], v1: ["v2f", "increase"], v2: ["v1f", "decrease"], restitution: ["pf", "increase"] },
  pendulum: { mass: ["period", "decrease"], length: ["period", "increase"], amplitude: ["period", "increase"], gravity: ["period", "increase"] },
};

function firstMatch(text, rules) {
  for (const [re, key, dir] of rules) {
    const m = re.exec(text);
    if (m) return { key, dir, index: m.index, end: m.index + m[0].length, text: m[0] };
  }
  return null;
}

function findVariable(text, rules) {
  let best = null;
  for (const [re, key, change, p] of rules) {
    const m = re.exec(text);
    if (!m) continue;
    const c = { key, change, p, index: m.index, end: m.index + m[0].length, text: m[0] };
    if (!best || c.p > best.p || (c.p === best.p && c.index < best.index)) best = c;
  }
  return best;
}

/** Which cart a mass/speed word refers to: the colour/role word just before it ("blue cart is heavier"),
 * else just after it ("heavier blue cart"), else red (the moving cart). */
function whichCart(text, at, end) {
  const ROLE = /\b(red|first|moving|front|my|blue|second|other|stationary|parked|target|resting)\b/g;
  const before = [...text.slice(Math.max(0, at - 30), at).matchAll(ROLE)].pop();
  const after = text.slice(end, end + 20).match(new RegExp(ROLE.source));
  const w = before?.[1] ?? after?.[1];
  return w && !/^(red|first|moving|front|my)$/.test(w) ? 2 : 1;
}

function safeScene(scene) {
  try { return sanitizeScene(scene ?? {}); } catch { return sanitizeScene({}); }
}

/** Detect a testable assumption in what the student said. Returns null if it isn't a claim/prediction. */
export function detectClaim(utterance, scene) {
  if (typeof utterance !== "string" || !utterance.trim()) return null;
  const t = normalize(utterance);
  const base = safeScene(scene);
  const topic = pickTopic(t, base.type);
  const claim = (o) => ({ topic, change: "increase", text: utterance, kind: null, inferred: false, factor: null, expectedFactor: null, planet: null, values: [], ...o });

  // --- Special: "45 degrees always goes farthest" ---
  if (/\b45 degrees\b|\b45\b/.test(t) && /\b(?:farthest|furthest|best|max\w*|longest|optimal|optimum|ideal|most range|greatest|farther|further)\b/.test(t)
    && !/\bhow\b/.test(t)) {
    const level = /\b(?:level|flat) ground\b|\bon the ground\b|\bground level\b/.test(t);
    return { topic: "projectile", variable: "angle", outcome: "range", belief: "increase", change: "increase", text: utterance,
      kind: "optimal_angle", inferred: false, factor: null, expectedFactor: null, planet: null, values: [], level };
  }

  // --- Outcome first (its words are then masked, so "falls faster" isn't read as a speed change) ---
  const out = firstMatch(t, OUTCOME_RULES[topic]);
  const masked = out ? t.slice(0, out.index) + " ".repeat(out.end - out.index) + t.slice(out.end) : t;
  const v = findVariable(masked, VARIABLE_RULES[topic]);
  if (!v) return null;

  // --- Is this a prediction at all? ---
  const imperative = /^\s*(?:(?:please|can you|could you|now|ok|okay|and|then|let's|lets|alright|so)\s+)*(?:make|set|change|put|give|launch|throw|kick|fire|shoot|drop|increase|decrease|raise|lower|double|halve|triple|add|remove|use|try|go|show|switch|reset|turn|tilt|swap|move|pull|push|slide|run|play|start|stop|take|let)\b/.test(t);
  const whatIf = WHAT_IF.test(t);
  const matters = MATTERS.test(t);
  const noChange = NO_CHANGE.test(masked) || NO_CHANGE.test(t.replace(/\bstick(?:s)? together|stuck together/g, ""));
  let inferred = false;
  if (out) {
    if (HOW_Q.test(t) && !STRONG_TRIGGER.test(t)) {
      if (!(CONDITION.test(t) && v.p >= 2)) return null; // "how far does it go?" is a measurement, not a claim
      inferred = true;
    }
  } else {
    if (imperative && !whatIf) return null;          // "make it heavier", "launch at 20 m/s"
    if (!(whatIf || matters || noChange)) return null;
    if (v.p < 1) return null;                        // "what if I launch at 30 degrees": plain what-if with a number
    if (!matters && !noChange && v.p < 2) return null;
    if (HOW_Q.test(t) && !CONDITION.test(t)) return null;
    inferred = !noChange;
  }

  // --- Resolve the variable (carts, planets) and the direction the student changes it ---
  let variable = v.key, change = v.change, planet = null;
  if (variable === "cartMass") variable = whichCart(masked, v.index, v.end) === 2 ? "m2" : "m1";
  if (variable === "cartSpeed") variable = whichCart(masked, v.index, v.end) === 2 ? "v2" : "v1";
  if (change === "planet") {
    const name = v.text.replace(/lunar/, "moon").replace(/martian/, "mars");
    planet = cap(name);
    // "On the Moon it would…" compares the Moon with Earth, even if the lab is already on the Moon.
    const reference = planet === "Earth" ? base[topic].gravity : PLANETS.Earth;
    change = PLANETS[planet] >= reference ? "increase" : "decrease";
  }

  // Numbers the student named for this variable ("a 10 kg ball goes farther than a 1 kg ball").
  const unit = VAR_MENTION[variable];
  const values = unit ? [...t.matchAll(MENTION_RE[unit])].map((m) => +m[1]) : [];
  if (!change && values.length >= 2 && /\bthan\b/.test(t)) change = values[0] > values[1] ? "increase" : "decrease";
  if (!change && values.length === 1) change = values[0] >= (base[topic][variable] ?? values[0]) ? "increase" : "decrease";

  // Factor claims: "doubling the speed doubles the range". Text order decides which factor belongs to which.
  const facs = [...t.matchAll(FACTOR_RE)].map((m) => ({ k: factorValue(m[1]), index: m.index }));
  let factor = null, expectedFactor = null;
  if (facs.length >= 2 && out) {
    const varFirst = v.index < out.index;
    factor = varFirst ? facs[0].k : facs[1].k;
    expectedFactor = varFirst ? facs[1].k : facs[0].k;
  } else if (facs.length >= 1) {
    const f = facs[0];
    const dv = Math.min(Math.abs(f.index - v.index), Math.abs(f.index - v.end));
    const dout = out ? Math.min(Math.abs(f.index - out.index), Math.abs(f.index - out.end)) : Infinity;
    if (dv <= dout) factor = f.k;
  }
  if (factor && !change) change = factor > 1 ? "increase" : "decrease";
  change = change || "increase";

  // --- Outcome and belief ---
  let outcome = out?.key ?? null;
  let belief = out?.dir ?? null;
  if (out && NEGATED.test(t.slice(Math.max(0, out.index - 40), out.index))) belief = "no_change";
  if (noChange) belief = "no_change";
  if (!belief && expectedFactor) belief = Math.abs(expectedFactor - 1) < 1e-9 ? "no_change" : expectedFactor > 1 ? "increase" : "decrease";
  const guess = INTUITION[topic][variable];
  if (!outcome) outcome = guess[0];
  if (!belief) {
    inferred = true;
    // Belief in the claim's own change direction ("lighter" → flip the intuition for "heavier").
    const b = outcome === guess[0] ? guess[1] : "increase";
    belief = change === "decrease" ? flip(b) : b;
  }

  // --- Special kinds ---
  let kind = null;
  if (topic === "collision" && (variable === "m1" || variable === "m2") && !/\b(?:red|blue|first|second)\b/.test(t)
    && (outcome === "v1f" || /\balways\b/.test(t)) && belief !== "decrease") {
    // "The heavier cart always keeps going forward": vary blue's mass across red's and watch red's final velocity.
    return claim({ variable: "m2", outcome: "v1f", belief: "no_change", change: "increase", kind: "heavier_cart", inferred, values: [] });
  }
  if (topic === "collision" && variable === "restitution" && outcome === "pf") kind = "momentum_sticky";
  if (topic === "pendulum" && variable === "amplitude" && outcome === "period") kind = "amplitude_period";
  if (variable === "mass" && !(topic === "incline" && outcome === "heat")) kind = "mass_independent";
  if (factor && expectedFactor) kind = "factor";

  return claim({ variable, outcome, belief, change, kind, inferred, factor, expectedFactor, planet, values });
}

// ---------- Experiment design ----------

function spread(x, [lo, hi], fallback) {
  let b = Number.isFinite(x) && x > Math.max(lo, 1e-9) ? x : fallback;
  if (b * 2 > hi) b = hi / 2;
  if (b / 2 < lo) b = lo * 2;
  return [b / 2, b, b * 2].map(nice);
}

function planetSet(planet) {
  const set = new Set([planet && planet !== "Earth" ? planet : "Moon", "Earth"]);
  set.add(planet === "Jupiter" ? "Moon" : "Jupiter");
  return [...set].sort((a, b) => PLANETS[a] - PLANETS[b]);
}

/** Highest-range launch angle for this speed/height/gravity, by scanning 0.1° steps with the exact solver. */
function optimumAngle(p) {
  let best = { angle: 45, range: -Infinity };
  for (let a = 0; a <= 900; a++) {
    const r = solve(sanitizeScene({ type: "projectile", projectile: { ...p, angle: a / 10 } })).range;
    if (r > best.range + 1e-12) best = { angle: a / 10, range: r };
  }
  return best;
}

function genericValues(topic, variable, p, claim) {
  const R = RANGES[topic][variable];
  const x = p[variable];
  switch (`${topic}.${variable}`) {
    case "projectile.mass": return [0.1, 1, 10];
    case "projectile.angle": return [20, 45, 70];
    case "projectile.height": return x > 0.5 ? spread(x, [0.5, 200], 10) : [0, 10, 20];
    case "projectile.speed": return spread(x, [1, 100], 20);
    case "incline.angle": return x > 2 ? spread(x, [2, 80], 30) : [15, 30, 45];
    case "incline.friction": return x > 0.02 ? spread(x, [0.02, 1.5], 0.2) : [0, 0.2, 0.4];
    case "incline.v0": return x > 0.2 ? spread(x, [0.2, 30], 2) : [0, 2, 4];
    case "incline.mass": case "pendulum.mass": case "collision.m1": case "collision.m2":
      return spread(x, R, DEFAULTS[topic][variable]);
    case "incline.length": case "pendulum.length": return spread(x, R, DEFAULTS[topic][variable]);
    case "pendulum.amplitude": return claim.kind === "amplitude_period" ? [10, 30, 60] : spread(x, [2, 90], 20);
    case "collision.restitution": return [0, 0.5, 1];
    case "collision.v1": return spread(Math.max(x, p.v2 + 0.5), [0.5, 50], 3);
    case "collision.v2": {
      const d = Math.max(1, nice(Math.abs(p.v1) / 2));
      return x + d < p.v1 ? [x - d, x, x + d] : [x - 2 * d, x - d, x];
    }
    default: return spread(x, R, DEFAULTS[topic][variable] || 1);
  }
}

function factorValues(topic, variable, p, k) {
  const R = topic === "projectile" && variable === "mass" ? [0.01, 1000] : RANGES[topic][variable];
  const fb = { speed: 20, angle: 30, height: 10, mass: 1, v0: 2, friction: 0.2, restitution: 0.5, amplitude: 20, v1: 3, v2: 1 };
  let b = topic === "projectile" && variable === "mass" ? 1 : p[variable];
  if (!(b > R[0] + 1e-9)) b = fb[variable] ?? DEFAULTS[topic][variable] ?? 1;
  if (k > 1 && b * k > R[1]) b = R[1] / k;
  if (k < 1 && b * k < R[0]) b = R[0] / k;
  return [b, b * k].map(nice).sort((a, c) => a - c);
}

function withMentions(values, mentions, R) {
  const M = [...new Set(mentions.map((m) => nice(clampTo(m, R))))];
  if (!M.length) return values;
  const out = [...M];
  const far = (v) => Math.min(...out.map((m) => Math.abs(m - v) / Math.max(Math.abs(m), Math.abs(v), 1e-9)));
  for (const v of [...values].sort((a, b) => far(b) - far(a))) {
    if (out.length >= 3) break;
    if (far(v) > 0.05) out.push(v);
  }
  return out.sort((a, b) => a - b);
}

function trialLabel(topic, variable, value) {
  if (variable === "gravity") return PLANETS[value] ? value : `${sig(value)} m/s²`;
  if (variable === "restitution") return value === 0 ? "e = 0 (sticks)" : value === 1 ? "e = 1 (elastic)" : `e = ${sig(value)}`;
  if (variable === "friction") return `μ = ${sig(value)}`;
  const u = VAR_META[topic][variable].unit;
  return u === "°" ? `${sig(value)}°` : `${sig(value)} ${u}`.trim();
}

/** Design a controlled experiment that tests the claim, starting from the current scene of that topic. */
export function designExperiment(claim, scene) {
  const topic = LABS.includes(claim?.topic) ? claim.topic : "projectile";
  const variable = CLAIM_VARIABLES[topic].includes(claim?.variable) ? claim.variable : CLAIM_VARIABLES[topic][0];
  const outcome = CLAIM_OUTCOMES[topic].includes(claim?.outcome) ? claim.outcome : CLAIM_OUTCOMES[topic][0];
  const base = safeScene(scene);
  const p = { ...base[topic] };
  let extra = {};

  // A collision test where the carts never meet shows nothing: fall back to the default approach speeds.
  if (topic === "collision" && variable !== "v1" && variable !== "v2" && !(p.v1 - p.v2 > 1e-9)) {
    p.v1 = DEFAULTS.collision.v1; p.v2 = DEFAULTS.collision.v2;
  }

  let values; // numbers, or planet names for gravity presets
  if (claim?.kind === "optimal_angle") {
    // "45° always goes farthest" is only true on level ground: test it from a real cliff (≥ 20 m, or higher for fast throws).
    if (!claim.level) p.height = nice(clampTo(Math.max(p.height, 20, Math.ceil((p.speed * p.speed) / (2 * p.gravity) / 5) * 5), RANGES.projectile.height));
    const opt = optimumAngle(p);
    const a = Math.round(opt.angle);
    values = Math.abs(a - 45) < 1 ? [30, 45, 60] : [a < 33 ? 20 : 30, a, 45].sort((x, y) => x - y);
    extra = { optimum: { angle: Number(opt.angle.toFixed(1)), range: opt.range } };
  } else if (claim?.kind === "heavier_cart") {
    const R = RANGES.collision.m2;
    values = [p.m1 / 2, p.m1, p.m1 * 2].map((m) => nice(clampTo(m, R)));
  } else if (variable === "gravity" && !claim?.factor) {
    values = planetSet(claim?.planet);
  } else if (claim?.factor && claim.factor !== 1) {
    values = factorValues(topic, variable, p, claim.factor);
  } else {
    values = genericValues(topic, variable, p, claim ?? {});
    const R = topic === "projectile" && variable === "mass" ? [0.01, 1000] : RANGES[topic][variable];
    if (claim?.values?.length) values = withMentions(values, claim.values, R);
  }
  values = [...new Map(values.map((x) => [String(x), x])).values()];
  if (values.length > 3) values = values.slice(0, 3);

  const ids = ["A", "B", "C"];
  const trials = values.map((val, i) => {
    const s = cloneScene(base);
    s.type = topic;
    s[topic] = { ...p };
    const value = variable === "gravity" && typeof val === "string" ? PLANETS[val] : val;
    if (!(topic === "projectile" && variable === "mass")) s[topic][variable] = value;
    const clean = sanitizeScene(s, base);
    if (topic === "projectile") clean.projectile.mass = variable === "mass" ? value : 1; // display-only
    return { id: ids[i], label: trialLabel(topic, variable, typeof val === "string" ? val : value), value: clean[topic][variable] ?? value, scene: clean };
  });

  const vm = VAR_META[topic][variable];
  const om = ASKED[topic][outcome];
  const ref = trials[0].scene[topic];
  const held = Object.keys(RANGES[topic]).filter((k) => k !== variable).map((k) => {
    const m = VAR_META[topic][k] ?? { label: k, unit: "" };
    return { param: k, label: m.label, value: ref[k], unit: m.unit };
  });

  return {
    claim, topic, variable, variableLabel: vm.label, variableUnit: vm.unit,
    outcome, outcomeLabel: om.label, outcomeUnit: om.unit,
    held, trials, ...extra,
  };
}

// ---------- Running and judging ----------

function outcomeOf(sol, topic, outcome) {
  if (topic === "collision" && !sol.collides) return { v1f: sol.v1, v2f: sol.v2, keLost: 0, pf: sol.p }[outcome];
  return sol[outcome];
}

const big = (v) => (v === Infinity ? 1e15 : v === -Infinity ? -1e15 : v);

function trend(ys) {
  const v = ys.map(big).filter(Number.isFinite);
  const scale = Math.max(...v.map(Math.abs), 1e-12);
  const rel = (Math.max(...v) - Math.min(...v)) / scale;
  if (v.length < 2 || rel < 0.01) return { actual: "no_change", rel };
  const d = v.slice(1).map((y, i) => y - v[i]);
  const tol = scale * 1e-6;
  if (d.every((x) => x >= -tol)) return { actual: "increase", rel };
  if (d.every((x) => x <= tol)) return { actual: "decrease", rel };
  return { actual: "mixed", rel };
}

function elasticityOf(xs, ys) {
  const pts = xs.map((x, i) => [x, ys[i]]).filter(([x, y]) => x > 0 && Number.isFinite(y) && Math.abs(y) > 1e-12);
  const sameSign = pts.every(([, y]) => Math.sign(y) === Math.sign(pts[0]?.[1]));
  if (pts.length < 2 || !sameSign) return null;
  const lx = pts.map(([x]) => Math.log(x)), ly = pts.map(([, y]) => Math.log(Math.abs(y)));
  const mx = lx.reduce((a, b) => a + b) / lx.length, my = ly.reduce((a, b) => a + b) / ly.length;
  const sxx = lx.reduce((a, x) => a + (x - mx) ** 2, 0);
  if (sxx < 1e-12) return null;
  const e = lx.reduce((a, x, i) => a + (x - mx) * (ly[i] - my), 0) / sxx;
  return Math.abs(e) < 1e-9 ? 0 : Number(e.toPrecision(3));
}

/** Run the trials with the exact solvers and judge the claim. */
export function runExperiment(experiment) {
  const exp = experiment;
  const { topic, variable, outcome, claim = {} } = exp;
  const om = ASKED[topic][outcome];
  const vm = VAR_META[topic][variable];
  const O = OUT_META[outcome];
  const results = exp.trials.map((tr) => {
    const sol = solve(tr.scene);
    const outcomeValue = outcomeOf(sol, topic, outcome);
    const a = answerFor(sol, outcome);
    const outcomeText = Number.isFinite(outcomeValue) && a?.text && a.text !== "They never meet" && !/doesn't move|Stops after/.test(a.text)
      ? a.text : a?.text ?? (Number.isFinite(outcomeValue) ? `${sig(outcomeValue)} ${om.unit}` : "∞");
    return { id: tr.id, label: tr.label, value: tr.value, outcomeValue, outcomeText, sol };
  });
  const xs = results.map((r) => r.value), ys = results.map((r) => r.outcomeValue);
  const { actual, rel } = trend(ys);
  const beliefUp = claim.change === "decrease" ? flip(claim.belief) : claim.belief; // belief as the variable INCREASES

  // ---- Verdict ----
  let verdict, ratio = null;
  if (claim.kind === "optimal_angle") {
    verdict = Math.abs(exp.optimum.angle - 45) < 1 ? "supported" : "refuted";
  } else if (claim.kind === "heavier_cart") {
    const fwd = ys.filter((y) => y > 1e-9).length;
    verdict = fwd === ys.length ? "supported" : fwd === 0 ? "refuted" : "partly";
  } else if (claim.kind === "factor" && results.length >= 2) {
    const lo = results[0], hi = results[results.length - 1];
    const up = claim.factor > 1;
    const [from, to] = up ? [lo, hi] : [hi, lo];
    ratio = Math.abs(from.outcomeValue) > 1e-12 ? to.outcomeValue / from.outcomeValue : NaN;
    verdict = Number.isFinite(ratio) && Math.abs(ratio / claim.expectedFactor - 1) < 0.05 ? "supported" : "refuted";
  } else if (actual === "mixed") {
    verdict = beliefUp === "no_change" ? "refuted" : "partly";
  } else if (beliefUp === actual) {
    verdict = (actual !== "no_change" && rel < 0.05) || claim.kind === "amplitude_period" ? "partly" : "supported";
  } else if (beliefUp === "no_change") {
    verdict = rel < 0.05 ? "partly" : "refuted";
  } else {
    verdict = "refuted";
  }

  // ---- Sensitivity ----
  const elasticity = actual === "no_change" ? 0 : elasticityOf(xs, ys);
  let stext;
  const fin = results.filter((r) => Number.isFinite(r.outcomeValue));
  const pairDouble = results.findIndex((r, i) => i > 0 && results[i - 1].value > 0 && Math.abs(r.value / results[i - 1].value - 2) < 1e-6);
  if (claim.kind === "optimal_angle") {
    stext = `The range peaked at ${exp.optimum.angle} degrees${claim.level ? "" : ` from a ${sig(exp.trials[0].scene.projectile.height)} meter height`}, not ${Math.abs(exp.optimum.angle - 45) < 1 ? "anywhere else" : "45"}.`;
  } else if (actual === "no_change") {
    stext = `Changing the ${vm.short} changed nothing.`;
  } else if (variable === "gravity" && !claim.factor) {
    const e = results.find((r) => r.label === "Earth"), o = results.find((r) => r.label === (claim.planet && claim.planet !== "Earth" ? claim.planet : "Moon"));
    stext = e && o && Math.abs(e.outcomeValue) > 1e-12 ? `Going from Earth to ${PLANET_SAY[o.label]} multiplied ${O.say} by ${sig(o.outcomeValue / e.outcomeValue)}.` : `Gravity changed ${O.say}.`;
  } else if (actual === "mixed") {
    const iMax = ys.indexOf(Math.max(...ys.map(big)));
    stext = `${cap(O.say)} peaked at ${results[iMax]?.label ?? "the middle"} and dropped on either side.`;
  } else if (ys.some((y) => y > 1e-9) && ys.some((y) => y < -1e-9)) {
    stext = `${cap(O.say)} changed sign, from ${fin[0].outcomeText} to ${fin[fin.length - 1].outcomeText}.`;
  } else if (pairDouble > 0 && Math.abs(results[pairDouble - 1].outcomeValue) > 1e-12 && Number.isFinite(results[pairDouble].outcomeValue)) {
    stext = `Doubling the ${vm.short} multiplied ${O.say} by ${sig(results[pairDouble].outcomeValue / results[pairDouble - 1].outcomeValue)}.`;
  } else if (fin.length >= 2 && Math.abs(fin[0].outcomeValue) > 1e-12) {
    stext = `Going from ${fin[0].label} to ${fin[fin.length - 1].label} multiplied ${O.say} by ${sig(fin[fin.length - 1].outcomeValue / fin[0].outcomeValue)}.`;
  } else {
    stext = `${cap(O.say)} went from ${results[0].outcomeText} to ${results[results.length - 1].outcomeText}.`;
  }

  const report = { ...exp, results, actual, verdict, sensitivity: { elasticity, text: stext } };
  report.why = whyFor(report);
  report.headline = headlineFor(report, ratio);
  report.say = sayFor(report, ratio);
  return report;
}

// ---------- Words ----------

const WHY = {
  "projectile.mass": ["Without air resistance every object falls with the same acceleration g, so mass never appears in the projectile equations.", "Without air resistance, mass never enters the motion."],
  "projectile.speed": ["More speed means more sideways velocity and more time in the air, so on level ground the range grows with the square of speed (R = v² sin 2θ / g).", "Faster means more sideways speed and more time aloft."],
  "projectile.speed.flightTime": ["Time in the air is set by the vertical speed v sin θ, which grows in proportion to the launch speed.", "More speed means more upward speed too."],
  "projectile.speed.maxHeight": ["Peak height is vᵧ² / 2g, so it grows with the square of the launch speed.", "Height grows with the square of the upward speed."],
  "projectile.angle": ["On level ground range follows sin 2θ, which peaks at 45°; steeper or flatter launches both land shorter. From a height the best angle is below 45°.", "Range peaks near 45 degrees, then drops."],
  "projectile.angle.flightTime": ["A steeper launch puts more of the speed into the vertical direction, so it stays up longer.", "More of the speed goes upward."],
  "projectile.angle.maxHeight": ["A steeper launch puts more of the speed into the vertical direction, so it climbs higher.", "More of the speed goes upward."],
  "projectile.height": ["Launching from higher gives the ball extra time to fall, and it keeps moving sideways the whole time.", "Extra height means extra fall time."],
  "projectile.gravity": ["Weaker gravity takes longer to turn the ball around and bring it down; range and flight time scale as 1/g.", "Weaker gravity keeps it in the air longer."],
  "incline.mass": ["Gravity's pull down the ramp (mg sin θ) and friction (μmg cos θ) both scale with mass, so a = g(sin θ − μ cos θ) has no mass in it.", "Gravity and friction both scale with mass, so it cancels."],
  "incline.mass.heat": ["Friction force μmg cos θ grows with mass, so a heavier block turns more energy into heat even though it slides at the same rate.", "Friction force grows with mass."],
  "incline.angle": ["A steeper ramp has a bigger downhill pull (g sin θ) and a smaller normal force, so less friction.", "Steeper means more downhill pull and less friction."],
  "incline.friction": ["Friction subtracts μg cos θ from the downhill acceleration and turns kinetic energy into heat.", "Friction subtracts from the downhill pull."],
  "incline.length": ["The acceleration doesn't depend on length, but a longer ramp lets the block speed up for longer: v = √(2aL).", "Same acceleration, just for longer."],
  "incline.v0": ["A starting push adds to the speed but not to the acceleration, which depends only on the angle, friction and g.", "A push adds speed, not acceleration."],
  "incline.gravity": ["Both the downhill pull and friction scale with g, so the acceleration is proportional to g.", "Acceleration is proportional to gravity."],
  "collision.m1": ["Momentum is conserved: a heavier red cart carries more momentum into the collision and hands more of it to blue.", "A heavier red cart brings more momentum."],
  "collision.m2": ["Momentum is conserved: a heavier blue cart takes more momentum, and if it outweighs red, red bounces back.", "A heavier target soaks up more momentum."],
  "collision.v1": ["More approach speed means more momentum to share, so both final velocities scale with it.", "More speed, more momentum to share."],
  "collision.v2": ["The final velocities depend on both carts' momentum and on their speed difference.", "Both carts' momentum counts."],
  "collision.restitution": ["Momentum is conserved in every collision, sticky or bouncy; bounciness only decides how much kinetic energy survives.", "Bounciness decides how much kinetic energy survives."],
  "collision.restitution.pf": ["Momentum is conserved in every collision, sticky or bouncy. What a sticky collision loses is kinetic energy, turned into heat and sound.", "Momentum is always conserved; sticking loses energy instead."],
  "pendulum.mass": ["Gravity's pull and the bob's inertia both scale with mass, so the period depends only on length and gravity: T ≈ 2π√(L/g).", "Mass cancels; only length and gravity matter."],
  "pendulum.mass.maxSpeed": ["Speed at the bottom is √(2gL(1 − cos θ₀)), with no mass in it.", "Mass cancels out of the energy balance."],
  "pendulum.length": ["The period grows as the square root of the length: T ≈ 2π√(L/g).", "Period grows as the square root of length."],
  "pendulum.amplitude": ["For small swings the period barely depends on amplitude; the exact (elliptic-integral) period grows only slowly, about 7% by 60°.", "Small swings take almost the same time."],
  "pendulum.amplitude.maxSpeed": ["A bigger swing releases the bob from higher, so it gains more speed by the bottom.", "Released higher, it gains more speed."],
  "pendulum.gravity": ["Weaker gravity pulls the bob back more gently, so T = 2π√(L/g) gets longer: about 2.46 times longer on the Moon than on Earth.", "Weaker gravity pulls it back gently, so it swings slower."],
  "pendulum.gravity.maxSpeed": ["Speed at the bottom is √(2gL(1 − cos θ₀)), so it grows with the square root of g.", "Stronger gravity, faster at the bottom."],
};
const whyPair = (topic, variable, outcome) => WHY[`${topic}.${variable}.${outcome}`] ?? WHY[`${topic}.${variable}`] ?? ["", ""];

function whyFor(r) {
  const { topic, variable, outcome, claim = {} } = r;
  if (claim.kind === "optimal_angle") {
    return claim.level
      ? "On level ground the range follows sin 2θ, which is largest at exactly 45°."
      : `From a height the ball spends extra time falling, so a flatter launch that keeps more horizontal speed wins: the best angle here is ${r.optimum.angle}°, not 45°.`;
  }
  if (claim.kind === "heavier_cart") {
    return "With blue at rest, red keeps going forward only while it outweighs blue (more precisely, m₁ > e·m₂); a heavier target, or a fast cart coming the other way, sends even a moving cart back.";
  }
  if (claim.kind === "factor" && topic === "projectile" && variable === "speed" && outcome === "range") {
    return "Doubling the speed doubles both the sideways velocity and the time in the air, so on level ground the range goes up by 2 × 2 = 4 (R = v² sin 2θ / g).";
  }
  return whyPair(topic, variable, outcome)[0] || `${VAR_META[topic][variable].label} ${r.actual === "no_change" ? "doesn't change" : "changes"} the ${ASKED[topic][outcome].label.toLowerCase()} in the exact solution.`;
}

function fitWords(s, n) {
  const w = s.trim().split(/\s+/);
  return w.length <= n ? s.trim() : w.slice(0, n).join(" ");
}

function headlineFor(r, ratio) {
  const { topic, variable, outcome, verdict, actual, claim = {} } = r;
  const V = VAR_META[topic][variable].short, O = OUT_META[outcome].short;
  const tag = { supported: "Confirmed", refuted: "Disproved", partly: "Partly" }[verdict];
  let h;
  if (claim.kind === "optimal_angle") h = verdict === "supported" ? "Confirmed: 45 degrees wins on level ground" : `Disproved: from a cliff, ${Math.round(r.optimum.angle)}° beats 45°`;
  else if (claim.kind === "heavier_cart") h = verdict === "partly" ? "It depends: red can bounce back" : `${tag}: red ${verdict === "supported" ? "keeps going forward" : "doesn't keep going"}`;
  else if (claim.kind === "momentum_sticky") h = actual === "no_change" ? `${tag}: momentum is always conserved` : `${tag}: momentum changed`;
  else if (claim.kind === "amplitude_period" && verdict === "partly") h = "Partly: bigger swings are only slightly slower";
  else if (claim.kind === "factor" && Number.isFinite(ratio)) h = `${tag}: ${O} ×${sig(ratio)}, not ×${sig(claim.expectedFactor)}`;
  else if (variable === "gravity" && claim.planet && claim.planet !== "Earth" && actual !== "no_change") {
    const e = r.results.find((x) => x.label === "Earth"), p = r.results.find((x) => x.label === claim.planet);
    const dir = e && p ? (p.outcomeValue > e.outcomeValue ? "rises" : "falls") : "changes";
    h = `${tag}: on ${PLANET_SAY[claim.planet]}, ${O} ${dir}`;
  } else if (actual === "no_change") h = `${tag}: ${V} doesn't change the ${O}`;
  else if (actual === "mixed") h = `${tag}: ${O} peaks, then drops`;
  else if (verdict === "partly") h = `Partly: ${V} barely changes ${O}`;
  else h = `${tag}: ${O} ${actual === "increase" ? "rises" : "falls"} as ${V} rises`;
  // The verdict stamp already says Confirmed/Disproved, so the headline states only the finding.
  h = h.replace(/^(Confirmed|Disproved|Partly|It depends):\s*/, "");
  return fitWords(h.charAt(0).toUpperCase() + h.slice(1), 8);
}

function trialPhrase(r) {
  const { variable, topic, results } = r;
  if (variable === "gravity" && PLANETS[results[0].label]) return `On ${list(results.map((x) => PLANET_SAY[x.label] ?? x.label))},`;
  if (variable === "restitution") {
    const w = results.map((x) => (x.value === 0 ? "stick" : x.value === 1 ? "fully bounce" : x.value === 0.5 ? "half bounce" : `bounce at ${speak(x.value)}`));
    return `Whether they ${list(w).replace(/ and /, " or ")},`;
  }
  const u = VAR_META[topic][variable].unit;
  const nums = results.map((x) => speak(x.value));
  if (!u) return `At ${VAR_META[topic][variable].short} ${list(nums)},`;
  return `At ${list(nums)} ${unitWords(u, results.length === 1 ? results[0].value : 2)},`;
}

function outcomePhrase(r) {
  const { outcome, topic, results, actual } = r;
  const u = ASKED[topic][outcome].unit;
  const O = OUT_META[outcome].say;
  if (actual === "no_change") return `${O} was ${speak(results[0].outcomeValue)} ${unitWords(u, results[0].outcomeValue)} every time.`;
  const vals = results.map((x) => speak(x.outcomeValue));
  const last = results[results.length - 1].outcomeValue;
  return `${O} was ${list(vals)} ${unitWords(u, results.length === 1 ? last : 2)}.`;
}

const assemble = (parts) => parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();

function sayFor(r, ratio) {
  const { topic, variable, outcome, verdict, claim = {}, results } = r;
  const lead = { supported: "Confirmed.", refuted: "Disproved.", partly: "Partly true." }[verdict];
  const shortWhy = whyPair(topic, variable, outcome)[1];
  const first = results[0], last = results[results.length - 1];
  const ou = ASKED[topic][outcome].unit;
  const candidates = [];

  if (claim.kind === "optimal_angle") {
    const at45 = results.find((x) => x.value === 45);
    const best = results.reduce((a, b) => (b.outcomeValue > a.outcomeValue ? b : a));
    const p = r.trials[0].scene.projectile;
    if (verdict === "supported") {
      const others = results.filter((x) => x.value !== 45);
      candidates.push(`Confirmed. On level ground 45 degrees wins with ${speak(at45.outcomeValue)} meters, versus ${list(others.map((x) => speak(x.outcomeValue)))} meters at ${list(others.map((x) => speak(x.value)))} degrees.`);
    } else {
      const head = `Disproved. From a ${speak(p.height)} meter cliff at ${speak(p.speed)} meters per second, 45 degrees lands at ${speak(at45.outcomeValue)} meters, but ${speak(best.value)} degrees reaches ${speak(best.outcomeValue)}.`;
      candidates.push(`${head} Flatter launches win from a height.`, head);
    }
  } else if (claim.kind === "heavier_cart") {
    const fate = (x) => (x.outcomeValue > 1e-9 ? `keeps going at ${speak(x.outcomeValue)} ${unitWords("m/s", x.outcomeValue)}` : Math.abs(x.outcomeValue) <= 1e-9 ? "stops dead" : `bounces back at ${speak(Math.abs(x.outcomeValue))} ${unitWords("m/s", x.outcomeValue)}`);
    const l = verdict === "partly" ? "It depends." : lead;
    candidates.push(`${l} Red ${fate(first)} when blue weighs ${speak(first.value)} ${unitWords("kg", first.value)}, but ${fate(last)} when blue weighs ${speak(last.value)}. Red only keeps going while it outweighs blue.`);
    candidates.push(`${l} Red ${fate(first)} when blue weighs ${speak(first.value)} ${unitWords("kg", first.value)}, but ${fate(last)} when blue weighs ${speak(last.value)}.`);
  } else if (claim.kind === "momentum_sticky") {
    const ke = (x) => x.sol.keLost;
    const stick = results.find((x) => x.value === 0) ?? first, bounce = results.find((x) => x.value === 1) ?? last;
    const pfx = r.actual === "no_change"
      ? `${lead} Total momentum stays ${speak(first.outcomeValue)} ${unitWords(ou, first.outcomeValue)} whether the carts stick or bounce.`
      : `${lead} ${cap(outcomePhrase(r))}`;
    candidates.push(`${pfx} Sticking loses kinetic energy instead, ${speak(ke(stick))} joules versus ${Math.abs(ke(bounce)) < 1e-9 ? "none" : speak(ke(bounce))}.`, pfx);
  } else if (claim.kind === "amplitude_period" && verdict !== "refuted") {
    const pct = Math.round((last.outcomeValue / first.outcomeValue - 1) * 100);
    const body = `From ${speak(first.value)} to ${speak(last.value)} degrees the period only grew from ${speak(first.outcomeValue)} to ${speak(last.outcomeValue)} seconds, about ${pct} percent.`;
    candidates.push(`${lead} ${body} ${shortWhy}`, `${lead} ${body}`);
  } else if (claim.kind === "factor" && results.length >= 2) {
    const k = claim.factor;
    const verb = k === 2 ? "Doubling" : k === 3 ? "Tripling" : k === 4 ? "Quadrupling" : "Halving";
    const [from, to] = k > 1 ? [first, last] : [last, first];
    const vu = VAR_META[topic][variable].unit;
    const vWords = vu ? ` ${unitWords(vu, 2)}` : "";
    const times = (x) => (Math.abs(x - 0.5) < 1e-9 ? "half" : Math.abs(x - 1) < 0.01 ? "no change" : `${speak(x)} times`);
    const tail = verdict === "supported" ? `, exactly ${times(claim.expectedFactor)}.` : `, ${times(ratio)}, not ${times(claim.expectedFactor).replace(" times", "")}.`;
    const body = `${verb} the ${VAR_META[topic][variable].short} from ${speak(from.value)} to ${speak(to.value)}${vWords} took ${OUT_META[outcome].say} from ${speak(from.outcomeValue)} to ${speak(to.outcomeValue)} ${unitWords(ou, 2)}${tail}`;
    candidates.push(`${lead} ${body} ${shortWhy}`, `${lead} ${body}`);
  }

  // Generic (also the fallback when a special sentence runs long).
  const numbers = `${trialPhrase(r)} ${outcomePhrase(r)}`;
  if (claim.inferred) {
    const V = VAR_META[topic][variable], O = OUT_META[outcome];
    const varP = variable === "gravity" && claim.planet && claim.planet !== "Earth" ? PLANET_SAY[claim.planet] : claim.change === "decrease" ? V.less : V.more;
    const outP = claim.belief === "no_change" ? `the same ${O.short}` : claim.belief === "increase" ? O.more : O.less;
    const end = { supported: "True.", refuted: "False.", partly: "Partly." }[verdict];
    const lead2 = `Many people expect ${varP} to mean ${outP}. Here's the test.`;
    candidates.unshift(...candidates.splice(0).map((c) => `${lead2} ${c.replace(/^(Confirmed|Disproved|Partly true|It depends)\.\s*/, "")} ${end}`));
    candidates.push(`${lead2} ${numbers} ${end} ${shortWhy}`, `${lead2} ${numbers} ${end}`);
  }
  candidates.push(`${lead} ${numbers} ${shortWhy}`, `${lead} ${numbers}`);
  candidates.push(`${lead} ${cap(OUT_META[outcome].say)} went from ${speak(first.outcomeValue)} to ${speak(last.outcomeValue)} ${unitWords(ou, 2)}.`);

  const clean = (s) => assemble([s.replace(/(^|[.?!]\s+)([a-z])/g, (m, a, b) => a + b.toUpperCase())]);
  const fit = candidates.map(clean).find((c) => words(c) <= 35 && !/[°²×→√θμ=%∞/]|NaN|undefined/.test(c));
  return fit ?? fitWords(clean(candidates[candidates.length - 1]).replace(/[°²×→√θμ=%∞/]/g, " "), 35);
}

/** Convenience: detect + design + run. Returns null if no claim. */
export function testClaim(utterance, scene) {
  const claim = detectClaim(utterance, scene);
  if (!claim) return null;
  return runExperiment(designExperiment(claim, scene));
}

/** Topic display name, re-exported for cards ("Pendulum experiment"). */
export const experimentTitle = (report) => `${TOPIC_NAMES[report?.topic] ?? "Lab"} experiment`;
