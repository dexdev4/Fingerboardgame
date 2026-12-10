// Text prompts → animation tweaks. Runs on the device (no AI service, no network): a phrase parser
// that understands everyday instructions such as
//   "raise the arms 20 degrees and make it loop"
//   "slow it down by half, then mirror it"
//   "bend the knees a bit more, lean forward 10°, less jitter"
// Each instruction becomes an edit op (see edits.js) or a settings change (smoothing, movement).
// Several instructions can be chained with commas, "and", "then".
//
// It also follows the conversation: given the tweaks already applied (ctx.edits), it understands
// follow-ups such as "more", "a bit less", "again", "the other way", "make it 30 degrees",
// "now the left arm", "same for the legs", "bend it too", "remove the loop", "undo the mirror".
// Loose wording is accepted too: complaints ("the arms are too low", "it's too fast"), moods
// ("make it look tired", "walk like a zombie"), target lengths ("make it 3 seconds long"),
// polite filler ("could you please…") and typos ("rasie the arsm").
// Context it keeps track of:
//   - time: "raise the arms in the first second", "lean forward at the end", "between 1 and 2 s",
//     "after 2 seconds", "in the second half", and the follow-up "only at the start";
//   - earlier tweaks by name, not just the last one: "more lean", "make the lean 20 degrees",
//     "flip the head turn", "the lean is too much", "set the speed to 1.5x";
//   - exceptions: "exaggerate everything except the legs";
//   - questions: "what have I changed?", "how long is it?", "how fast is it?";
//   - bulk removals: "undo the last 2 tweaks", "keep only the loop".

import { STOCK, defaultBlend } from "./stock.js";
import { BONE_NAMES } from "./skeleton.js";
const SMALL = 0.5;
const LARGE = 2;

/** Example prompts shown as suggestions in the editor. */
export const EXAMPLES = [
  "raise the arms 20 degrees",
  "make it loop",
  "slow it down by half",
  "a bit more",
  "the other way",
  "the arms are too low",
  "make it look happy",
  "walk like a zombie",
  "exaggerate the movement",
  "bend the knees more",
  "mirror it",
  "lean forward a bit",
  "less jitter",
  "make it 3 seconds long",
  "turn around",
  "hold the last pose for 1 second",
  "lean forward at the end",
  "raise the arms in the first second",
  "make the lean 20 degrees",
  "exaggerate everything except the legs",
  "what have I changed?",
  "help",
];

// ---- text clean-up ---------------------------------------------------------------------------

const UNITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

// Words the parser knows (and everyday words it should leave alone); typos are corrected to these.
const VOCAB = new Set(`
  raise lift lower drop bend bent straighten straight straighter exaggerate amplify tone lean turn rotate tilt look spread move push pull
  bring put swing make cut trim hold pause extend tuck open close loop looping seamless mirror mirrored flip reverse reversed backwards
  rewind slow slower slowmo faster fast quick quicker speed tempo pace half double twice times smooth smoother smoothing jitter jittery
  shaky noisy steady stable detail sharper crisper snappier place spot stationary follow movement motion travel guess hidden unseen
  missing invisible offscreen frame view degrees degree percent seconds second centimetres meters metres forward forwards backward
  front ahead behind higher upward upwards downward downwards wider apart outward inward together closer narrower arms legs knees knee
  elbow elbows forearm forearms hand hands wrist wrists feet foot ankle ankles toes head neck spine torso chest body back shoulders
  shoulder thigh thighs shin shins hips limbs whole character left right both other opposite side sides again more less much
  little slightly bit really very undo reset remove delete again instead actually amount energy energetic dramatic intense expressive
  subtle subtler calm calmer bigger smaller stronger weaker posture upright slouch slouching hunched around face facing spin tired
  exhausted sleepy sad happy cheerful excited confident proud sneaky stealthy angry aggressive relaxed casual zombie elderly heavy
  bouncy robotic stiff floaty rushed sluggish jerky twitchy long short longer shorter lasts last first start end beginning ending
  please could would want like help example examples what same also then turn nod chin stance crouch squat kick step steps stride
  strides arm leg the and with this that them they these those make look looks looking down cancel scrap ditch without tweak tweaks
  high low wide tight near enough fully completely away still apart lot way far out too now put bit all but for not set use try its his her one two few big top low end yes off our get got see say
  kneel kneeling lie lying laying lay seated chair cross legged blend blended blending combine mix layer base stock sitting sprinting sneaking stomach onto over while crossed plank cheer pointing pose poses
  level levelled leveled lock locked locking unlock unlocked pelvis waist slide sliding slides skate skating glide gliding plant planted
  horizontal flat tilting rolling wobble wobbling free release natural let lets stop stops keep keeps allow even square
  between during middle halfway until till after before except excluding besides only list show which how long fast speed
  stronger weaker increase decrease intensify flip changed dont done have
  edit edits change changes walk walking run running dance dancing jump jumping wave waving punch kick throw stand standing sit
  person persons people actor actors dancer dancers performer performers everyone everybody guy girl man woman each
  joint joints limit limits limited humanly human humanlike possible impossible realistic realistically anatomical anatomically
  hyperextend hyperextended hyperextending wrong rubber unlimited range ranges freely anywhere permit disable ignore avoid prevent
  bending bends twist twists twisting twisted
`.trim().split(/\s+/));

/** Damerau–Levenshtein distance (with an early exit above `max`). */
function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Fix a misspelt word if one known word is clearly the closest ("rasie" → "raise", "arsm" → "arms"). */
function correct(w) {
  if (w.length < 3 || VOCAB.has(w) || /\d/.test(w)) return w;
  const max = w.length >= 7 ? 2 : 1;
  let best = null;
  let bestScore = Infinity;
  let tie = false;
  for (const v of VOCAB) {
    if (v.length < 3 || (w.length === 3 && (v.length !== 4 || v[0] !== w[0]))) continue;
    const dist = editDistance(w, v, max);
    if (dist > max || (dist === 2 && v[0] !== w[0])) continue;
    // Prefer: fewer edits, then the same first letter, same length, same last letter.
    const score = dist * 10 - (v[0] === w[0] ? 3 : 0) - (v.length === w.length ? 2 : 0) - (v.at(-1) === w.at(-1) ? 1 : 0);
    if (score < bestScore) {
      best = v;
      bestScore = score;
      tie = false;
    } else if (score === bestScore) tie = true;
  }
  return best && !tie ? best : w;
}

/** Everyday phrasings → the wording the rules below understand. Applied in order. */
const PHRASES = [
  [/\b(could|can|would|will) you( please)?\b|\bplease\b|\bi (want|need|would like|wanna)( (you|it|him|her|them))?( to)?\b|\bid like( (you|it))?( to)?\b|\bi think\b|\bmaybe\b|\blets\b|\bgo ahead and\b|\btry (to|and)\b|\bmake sure (to |that )?\b|\bkind of\b|\bsort of\b|\bjust\b|\bthanks?( you)?\b|\bok(ay)?\b|\bhey\b/g, " "],
  [/\b(all (four |4 )?limbs|the limbs|limbs)\b/g, "arms and legs"],
  [/\b(hike|heighten|elevate|put|bring|hold|pick|lift) up\b|\bheighten\b|\belevate\b/g, "raise"],
  [/\b(put|bring|let|move|hang) down\b/g, "lower"],
  [/\bspeed (it |things |this )?up\b|\bhurry( it)?( up)?\b|\bquicken\b|\bpick up the pace\b/g, "faster"],
  [/\bslow (it |things |this )?down\b|\bin slow ?mo(tion)?\b/g, "slower"],
  [/\b(crouch|squat|duck)( down)?( more| lower)?\b|\b(get|go|sit) lower\b|\blower (the )?stance\b|\bbend down\b/g, "bend the knees"],
  [/\b(wider stance|widen (the |his |her )?stance|(feet|legs) (further )?apart|spread (the |his |her )?(feet|legs)( apart| out)?)\b/g, "spread the legs"],
  [/\b(narrower stance|(feet|legs) (closer )?together)\b/g, "bring the legs in"],
  [/\bstretch (the |his |her )?arms( out)?\b|\barms out\b/g, "spread the arms"],
  [/\b(kick|step) higher\b/g, "raise the legs"],
  [/\b(bigger|longer|wider) (steps|strides?)\b/g, "exaggerate the legs"],
  [/\b(smaller|shorter) (steps|strides?)\b/g, "tone down the legs"],
  [/\b(swing|pump) (the |his |her )?arms more\b|\bmore arm swing\b/g, "exaggerate the arms"],
  [/\bstand tall(er)?\b|\bchest out\b/g, "stand straighter"],
  [/\b(spin around|about face|face (the )?other way|face backwards|turn back)\b/g, "turn around"],
  [/\bhead up\b|\bchin up\b/g, "look up"],
  [/\bhead down\b|\bchin down\b/g, "look down"],
  [/\bplay (it )?in reverse\b/g, "reverse"],
  [/\b(everything|all of it|all|whole body|full body|entire body) but( not)?\b/g, "$1 except"],
  [/\bbut not\b/g, "except"],
];

function clean(text) {
  let t = ` ${String(text || "").toLowerCase()} `;
  t = t.replace(/[^\w\s°º%.,;!?&'’‘`“”"-]/g, " ");
  t = t.replace(/[°º]/g, " degrees ").replace(/[’‘`']/g, "").replace(/[“”"]/g, " ").replace(/\s+/g, " ");
  t = t.replace(/\b(slow)[- ](mo|motion)\b/g, "slowmo").replace(/(\d)\s*x\b/g, "$1x");
  t = t.replace(/\b(a |one )?half (a |of a )?(second|sec)s?\b/g, "0.5 seconds")
    .replace(/\ba quarter (of a )?(second|sec)\b/g, "0.25 seconds")
    .replace(/\ba couple (of )?seconds\b/g, "2 seconds")
    .replace(/\b(a|one) (second|sec)\b/g, "1 second");
  t = t.replace(new RegExp(`\\b(${Object.keys(TENS).join("|")})[ -](${Object.keys(UNITS).slice(1, 10).join("|")})\\b`, "g"), (_, a, b) => String(TENS[a] + UNITS[b]));
  t = t.replace(new RegExp(`\\b(${Object.keys(TENS).join("|")})\\b`, "g"), (w) => String(TENS[w]));
  t = t.replace(/\b(a |one )?hundred\b/g, "100");
  t = t.replace(new RegExp(`\\b(${Object.keys(UNITS).join("|")})\\b`, "g"), (w) => String(UNITS[w]));
  t = t.replace(/[a-z]+/g, correct);
  t = t.replace(/\b(its|it is|thats|that is|theyre|they are|is|are|looks?|seems?|feels?) (way |a bit |a little |slightly |much |far )?too\b/g, " too");
  for (const [re, to] of PHRASES) t = t.replace(re, to);
  t = t.replace(/\bleft (and|&|to|or) right\b|\bright (and|&|to|or) left\b/g, "leftright");
  return t.replace(/\s+/g, " ").trim().replace(/(^|[,;.!?] ?)(and|so|now|then|but|also|actually|wait|hmm|oh|um|well)( |$)/g, "$1").trim();
}

// ---- amounts ---------------------------------------------------------------------------------

const firstNum = (c, re) => {
  const m = c.match(re);
  return m ? parseFloat(m[1]) : null;
};
const degreesIn = (c) => firstNum(c, /(-?\d+(?:\.\d+)?)\s*(?:degrees?|degs?|deg)\b/) ?? firstNum(c, /\bby (\d+(?:\.\d+)?)(?!\s*(?:%|percent|x\b|times|s\b|secs?\b|seconds?|ms\b|cm|mm|m\b))/);
const percentIn = (c) => firstNum(c, /(\d+(?:\.\d+)?)\s*(?:%|percent)/);
function secondsIn(c) {
  const m = c.match(/(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?)\b/);
  if (!m) return null;
  return /^m/.test(m[2]) ? parseFloat(m[1]) / 1000 : parseFloat(m[1]);
}
function metresIn(c) {
  const m = c.match(/(\d+(?:\.\d+)?)\s*(cm|centimet\w*|mm|millimet\w*|m|met(?:er|re)s?)\b/);
  if (!m) return null;
  const v = parseFloat(m[1]);
  return /^c/.test(m[2]) ? v / 100 : /^mm|^mil/.test(m[2]) ? v / 1000 : v;
}
function intensity(c) {
  if (/\b(slightly|a (little )?bit|a touch|a tad|a little|subtly|somewhat|gently|marginally)\b/.test(c)) return SMALL;
  if (/\b(a lot|lots|much|way|really|very|heavily|significantly|dramatically|hugely|far|massively|loads)\b/.test(c)) return LARGE;
  return 1;
}
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

// ---- body parts ------------------------------------------------------------------------------

const GROUPS = [
  ["forearms", /\b(elbows?|forearms?|lower arms?)\b/],
  ["hands", /\b(hands?|wrists?|fists?)\b/],
  ["knees", /\b(knees?|shins?|lower legs?|calf|calves)\b/],
  ["feet", /\b(feet|foot|ankles?|toes?)\b/],
  ["arms", /\b(arms?|upper arms?|shoulders?)\b/],
  ["legs", /\b(legs?|thighs?)\b/],
  ["head", /\b(head|chin)\b/],
  ["neck", /\bneck\b/],
  ["spine", /\b(spine|torso|chest|upper body|waist|trunk|(the|his|her|my|their|lower|upper) back)\b/],
  ["all", /\b(whole body|full body|entire body|everything|all of it|body|character|figure|mannequin|him|her|them|it)\b/],
];
const LIMBS = ["forearms", "hands", "knees", "feet", "arms", "legs"];
const PAIRED = { forearms: "forearm", hands: "hand", knees: "knee", feet: "foot", arms: "arm", legs: "leg" };
const NAMES = { head: "head", neck: "neck", spine: "upper body", all: "whole body" };

function findGroup(c) {
  for (const [key, re] of GROUPS) if (re.test(c)) return key;
  return null;
}
function sidesOf(c) {
  const l = /\bleft\b/.test(c);
  const r = /\bright\b/.test(c);
  return l && !r ? ["Left"] : r && !l ? ["Right"] : ["Left", "Right"];
}
function partLabel(key, sides) {
  if (PAIRED[key]) return sides.length === 2 ? `both ${key}` : `the ${sides[0].toLowerCase()} ${PAIRED[key]}`;
  return `the ${NAMES[key] || key}`;
}
const BONES = {
  aim: { arms: ["Arm"], forearms: ["ForeArm"], hands: ["Hand"], legs: ["UpLeg"], knees: ["Leg"], feet: ["Foot"] },
  bend: { arms: ["ForeArm"], forearms: ["ForeArm"], legs: ["Leg"], knees: ["Leg"] },
  amplify: { arms: ["Shoulder", "Arm", "ForeArm", "Hand"], forearms: ["ForeArm", "Hand"], hands: ["Hand"], legs: ["UpLeg", "Leg", "Foot"],
    knees: ["Leg"], feet: ["Foot", "ToeBase"] },
};
const CENTRE = { head: ["Neck", "Head"], neck: ["Neck"], spine: ["Spine", "Spine1", "Spine2"] };
function bonesFor(purpose, key, sides) {
  if (key === "all" || !key) return null;
  if (CENTRE[key]) return CENTRE[key];
  const parts = BONES[purpose]?.[key];
  return parts ? sides.flatMap((s) => parts.map((p) => s + p)) : null;
}

// ---- complaints, moods, op helpers -----------------------------------------------------------

/** "the arms are too low" → "raise the arms", "it's too fast" → "slower". */
const COMPLAINTS = [
  [/\btoo (low|down)\b|\bnot (high|raised|up) enough\b/, (c) => (/\b(head|chin|face)\b/.test(c) ? "look up" : "raise")],
  [/\btoo (high|up)\b|\bnot (low|down) enough\b/, (c) => (/\b(head|chin|face)\b/.test(c) ? "look down" : "lower")],
  [/\btoo (far )?(forward|in front)\b/, () => "back"],
  [/\btoo (far )?back\b/, () => "forward"],
  [/\btoo (wide|far apart|spread( out)?|open)\b/, () => "bring in"],
  [/\btoo (close( together)?|narrow|together|tight|closed)\b/, () => "spread out"],
  [/\btoo (bent|bendy|curled|crouched)\b|\bbent too much\b/, () => "straighten"],
  [/\btoo (straight|locked)\b|\bnot bent enough\b/, () => "bend"],
  [/\btoo (fast|quick|rushed|speedy|hectic)\b/, () => "slower"],
  [/\btoo (slow|sluggish|draggy)\b|\bdrags\b/, () => "faster"],
  [/\btoo (jittery|shaky|jerky|noisy|twitchy|wobbly|glitchy)\b/, () => "smoother"],
  [/\btoo (smooth|floaty|soft|mushy|blurry|smoothed)\b/, () => "more detail"],
  [/\btoo (hunched|slouchy|slumped|bent over)\b/, () => "stand straighter"],
  [/\btoo (much|big|exaggerated|dramatic|intense|extreme|wild|over the top|energetic|bouncy)\b|\bover the top\b/, () => "tone down"],
  [/\btoo (subtle|small|stiff|robotic|boring|flat|weak|little|tame|lifeless)\b|\bnot (enough|dramatic enough|big enough)\b/, () => "exaggerate"],
  [/\btoo long\b/, () => "shorter"],
  [/\btoo short\b/, () => "longer"],
];
function rephraseComplaint(c) {
  for (const [re, fix] of COMPLAINTS) if (re.test(c)) return c.replace(re, fix(c));
  return c;
}

/** Moods and styles, each a few ordinary instructions. */
const MOODS = [
  { name: "Tired", re: /\b(tired|exhausted|sleepy|weary|worn out|fatigued)\b/, steps: ["lean forward 8 degrees", "look down 12 degrees", "tone down 25%", "0.85x speed"] },
  { name: "Sad", re: /\b(sad|depressed|gloomy|unhappy|upset|dejected)\b/, steps: ["look down 18 degrees", "lean forward 6 degrees", "tone down 25%", "0.85x speed"] },
  { name: "Happy", re: /\b(happy|cheerful|joyful|excited|upbeat|playful|bouncy)\b/, steps: ["exaggerate 30%", "1.15x speed", "look up 5 degrees"] },
  { name: "Confident", re: /\b(confident|proud|heroic|bold|powerful|strong)\b(?! (smoothing|filter))/, steps: ["stand straighter", "look up 8 degrees", "exaggerate 15%"] },
  { name: "Sneaky", re: /\b(sneaky|stealthy|sneak|sneaking|creep|creeping|tiptoe\w*)\b/, steps: ["bend the knees 20 degrees", "lean forward 12 degrees", "0.8x speed", "tone down 20%"] },
  { name: "Angry", re: /\b(angry|aggressive|furious|fierce|mad|rage)\b/, steps: ["exaggerate 35%", "1.1x speed", "lean forward 6 degrees", "look down 5 degrees"] },
  { name: "Relaxed", re: /\b(relaxed|casual|chill|laid back|lazy|calmer overall)\b/, steps: ["tone down 20%", "0.9x speed"] },
  { name: "Zombie", re: /\b(zombie|undead|sleepwalk\w*)\b/, steps: ["raise the arms forward 70 degrees", "tilt the head left 15 degrees", "0.7x speed", "lean forward 5 degrees"] },
  { name: "Elderly", re: /\b(old|elderly|frail|aged|grandpa|grandma)\b/, steps: ["lean forward 15 degrees", "bend the knees 10 degrees", "0.75x speed", "tone down 30%"] },
  { name: "Heavy", re: /\b(heavy|weighty|lumbering|clumsy)\b/, steps: ["0.85x speed", "bend the knees 8 degrees", "tone down 10%"] },
];

function speedOp(f, label) {
  f = round(Math.max(0.05, Math.min(20, f)), 3);
  return { type: "speed", factor: f, label: label || (f >= 1 ? `${round(f)}× speed (faster)` : `${round(f)}× speed (slower)`) };
}

/** Reword an op's label after its amount changed (the amount is the first number in it). */
function withAmount(op, key, value, shown = value) {
  const old = op[key];
  const txt = (v) => String(round(Math.abs(v), 1));
  const label = op.label.includes(txt(old)) ? op.label.replace(txt(old), txt(shown)) : op.label;
  return { ...op, [key]: value, label };
}

/** The same op with its effect scaled (m > 1 = stronger). Ops with no amount come back unchanged. */
function scaleOp(op, m) {
  switch (op.type) {
    case "aim": case "rotate": case "turn":
      return withAmount(op, "degrees", round(op.degrees * m, 1));
    case "bend":
      return op.degrees <= -180 ? op : withAmount(op, "degrees", round(op.degrees * m, 1));
    case "loop": case "hold": case "trim":
      return withAmount(op, "seconds", round(op.seconds * m));
    case "shift":
      return withAmount(op, "metres", round(op.metres * m, 3), op.metres * m * 100);
    case "relax":
      return { ...op, amount: round(Math.min(1, op.amount * m)) };
    case "speed": {
      const sp = speedOp(op.factor ** m);
      return { ...op, factor: sp.factor, label: /\d+(\.\d+)?× speed \((faster|slower)\)/.test(op.label) ? op.label.replace(/\d+(\.\d+)?× speed \((faster|slower)\)/, sp.label) : sp.label };
    }
    case "amplify": {
      const f = round(Math.max(0, 1 + (op.factor - 1) * m), 3);
      const label = op.label.replace(/^(Exaggerated|Toned down)/, f >= 1 ? "Exaggerated" : "Toned down").replace(/by \d+(\.\d+)?%/, `by ${Math.round(Math.abs(f - 1) * 100)}%`);
      return { ...op, factor: f, label };
    }
    default:
      return op;
  }
}

const OPPOSITE_WORDS = [["up", "down"], ["raise", "lower"], ["forward", "back"], ["out", "in"], ["spread", "bring"], ["bend", "straighten"],
  ["left", "right"], ["faster", "slower"], ["exaggerate", "tone down"], ["start", "end"], ["higher", "lower"]];

/** The op that undoes the direction of `op` ("the other way"). */
function oppositeOp(op) {
  if (op.src?.text) {
    const map = new Map();
    for (const [a, b] of OPPOSITE_WORDS) {
      map.set(a, b);
      map.set(b, a);
    }
    const flipped = op.src.text.replace(/\b(tone down|up|down|raise|lower|forward|back|out|in|spread|bring|bend|straighten|left|right|faster|slower|exaggerate|start|end|higher)\b/g, (w) => map.get(w));
    const r = parseOne(flipped);
    if (r?.[0]?.op && r[0].op.type === op.type) return withRange(sameAmount({ ...r[0].op, src: { ...op.src, text: flipped } }, { ...op, range: null }), op.range);
  }
  switch (op.type) {
    case "speed": return speedOp(1 / op.factor);
    case "amplify": return scaleOp(op, -1);
    case "turn": case "rotate": return { ...op, degrees: -op.degrees, label: op.label.replace(/\b(left|right|up|down|forward|back)\b/, (w) => ({ left: "right", right: "left", up: "down", down: "up", forward: "back", back: "forward" })[w]) };
    case "shift": return { ...op, metres: -op.metres, label: op.label.replace(/\b(up|down)\b/, (w) => (w === "up" ? "down" : "up")) };
    default: return null;
  }
}

/** `op` given the same amount as `prev` (so "make it 40", then "and the left leg" raises it 40° too). */
function sameAmount(op, prev) {
  if (prev.range && !op.range && POSE_OPS.has(op.type)) op = withRange(op, prev.range);
  if (op.type !== prev.type) return op;
  if (op.degrees !== undefined && prev.degrees !== undefined && prev.degrees > -180 && op.degrees > -180) return withAmount(op, "degrees", Math.sign(op.degrees || 1) * Math.abs(prev.degrees));
  if (op.type === "amplify") return scaleOp(op, (prev.factor - 1) / (op.factor - 1 || 1));
  return op;
}

/** The instruction `text` re-aimed at another body part ("raise the left arm" → "raise the right arm"). */
function retarget(text, group, sides) {
  let t = text;
  for (const [key, re] of GROUPS) if (key !== "all") t = t.replace(new RegExp(re.source, "g"), " ");
  t = t.replace(/\b(left|right|leftright|both|the other|other|opposite)\b/g, " ").replace(/\b(the|his|her|my|their)\s+(?=\s|$)/g, " ");
  const word = PAIRED[group] ? (sides.length === 2 ? `both ${group}` : `${sides[0].toLowerCase()} ${PAIRED[group]}`) : group === "spine" ? "upper body" : group;
  return `${t.replace(/\s+/g, " ").trim()} the ${word}`;
}

// ---- one instruction -------------------------------------------------------------------------

const VERBS = /^(raise|lift|lower|drop|bend|straighten|exaggerate|amplify|tone|lean|turn|rotate|tilt|look|spread|move|push|pull|bring|put|swing|make|cut|trim|hold|pause|extend|tuck|open|close)\b/;

/** Parse one instruction; returns a list of results ({op}, {setting}, {action}) or null. */
function parseOne(c, ctx = {}) {
  c = rephraseComplaint(c);
  // "exaggerate everything except the legs": the part after "except" is left out.
  let except = null;
  const ex = c.match(/\b(except( for)?|apart from|other than|besides|excluding|not including)\b(.+)$/);
  if (ex && findGroup(ex[3]) && findGroup(ex[3]) !== "all") {
    except = { group: findGroup(ex[3]), sides: sidesOf(ex[3]) };
    c = c.slice(0, ex.index).trim();
  }
  const group = findGroup(c);
  const limb = LIMBS.includes(group);
  const k = intensity(c);
  const op = (o) => [{ op: o }];

  // Undo / reset
  if (/\b(reset|start over|clear (all|everything|(the )?tweaks|(the )?edits|(the )?changes)|undo (all|everything)|remove (all|every|the) (tweaks|edits|changes)|back to (the )?original)\b/.test(c)) return [{ action: "reset" }];
  if (/^(please )?(undo|undo (that|it|last( one)?)|go back|revert( that)?)$/.test(c)) return [{ action: "undo" }];

  // Moods and styles: several tweaks at once ("make it look tired", "walk like a zombie").
  for (const mood of MOODS) {
    if (!mood.re.test(c)) continue;
    const ops = mood.steps.map((step) => parseOne(step)?.[0]?.op).filter(Boolean);
    const scale = k === 1 ? null : k;
    return ops.map((o) => ({ op: { ...(scale ? scaleOp(o, scale) : o), label: `${mood.name}: ${(scale ? scaleOp(o, scale) : o).label.replace(/^./, (ch) => ch.toLowerCase())}`, mood: mood.name } }));
  }

  // Target length: "make it 3 seconds long", "fit it into 2 seconds".
  const target = secondsIn(c);
  if (target && ctx.duration && /\b(long|last|lasts|duration|in total|total|fit|squeeze|stretch)\b/.test(c) && !/\b(hold|pause|freeze|cut|trim|loop|blend)\b/.test(c)) {
    return op(speedOp(ctx.duration / target, `Plays in ${round(target)} s`));
  }

  // Whole-clip operations
  if (/\b(mirror|mirrored|flip|flipped|swap (the )?(sides|leftright)|leftright|other side|opposite side)\b/.test(c) && !limb) {
    return op({ type: "mirror", label: "Mirrored (left ↔ right)" });
  }
  if (/\b(reverse|reversed|backwards|rewind|play (it )?backwards?)\b/.test(c) && !limb) return op({ type: "reverse", label: "Plays backwards" });
  if (/\b(loop|looping|loopable|loops|seamless|cycle)\b/.test(c)) {
    const s = round(secondsIn(c) ?? 0.3 * k);
    return op({ type: "loop", seconds: s, label: `Seamless loop (${s} s blend)` });
  }
  if (/\b(hold|pause|freeze|wait|linger)\b/.test(c) && !limb) {
    const where = /\b(start|beginning|first|before|begin)\b/.test(c) ? "start" : "end";
    const s = round(secondsIn(c) ?? (/\bseconds?\b/.test(c) ? 1 : 0.5));
    return op({ type: "hold", where, seconds: s, label: `Holds the ${where === "start" ? "first" : "last"} pose for ${s} s` });
  }
  if (/\b(cut|trim|remove|drop|chop|delete|lose|skip|shorten)\b/.test(c) && /\b(first|last|start|end|beginning|ending)\b/.test(c) && !limb) {
    const where = /\b(last|end|ending)\b/.test(c) ? "end" : "start";
    const s = round(secondsIn(c) ?? (/\bseconds?\b/.test(c) ? 1 : 0.5));
    return op({ type: "trim", where, seconds: s, label: `Cut ${s} s off the ${where}` });
  }

  // Settings
  // Blending with a stock animation: "make it sitting", "lie down", "while walking", "stand up".
  {
    if (/\b(stand(ing)? (back )?up|get(s|ting)? up|no (stock|base|blend)\w*|(remove|drop|turn off|undo) (the )?(stock|base|blend\w*|sitting|lying|kneeling)( (pose|animation))?|stop (sitting|lying|kneeling|blending)|unblend\w*|whole body from (the )?video)\b/.test(c)) {
      return [{ setting: { blend: null } }];
    }
    let key = null;
    if (/\bkneel\w*\b/.test(c)) key = /\b(one|1|single) knee\b/.test(c) ? "kneelOne" : "kneel";
    else if (/\b(lie|lying|laying|lay) (down|flat)\b|\b(lying|laying) (on|face)\b|\bon (his|her|their|the|its) (back|side|front|stomach)\b|\bface ?down\b/.test(c)) {
      key = /\b(face ?down|front|stomach)\b/.test(c) ? "lieFront" : /\bside\b/.test(c) ? "lieSide" : "lieBack";
    } else if (/\b(sit|sitting|seated|sat)( down)?\b|\b(on|in) a chair\b|\bcross ?legged\b/.test(c) && !/\b(sit|get) (up|lower)\b/.test(c)) {
      key = /\bcross ?legged\b/.test(c) ? "sitFloor" : /\b(legs (out|stretched)|on the floor|on the ground)\b/.test(c) ? "sitLegsOut" : "sitChair";
    } else if (/\b(while|and|keep|start|make (it|him|her|them)) (walking|running|sprinting|sneaking)\b|\blegs (walk|run)\w*\b/.test(c)) {
      key = /\bsprint/.test(c) ? "sprint" : /\brun/.test(c) ? "run" : /\bsneak/.test(c) ? "sneak" : "walk";
    } else if (/\b(blend|combine|mix|layer|put)\w*\b.*\b(with|on|onto|over|under)\b/.test(c)) {
      // "blend it with the arms crossed pose": any stock animation named in the request.
      const words = (d) => d.label.toLowerCase().match(/[a-z]+/g).filter((w) => w.length > 2 && !STOP.has(w));
      const hit = Object.entries(STOCK).sort((a, b) => words(b[1]).length - words(a[1]).length)
        .find(([, d]) => words(d).length && words(d).every((w) => new RegExp(`\\b${w.slice(0, 4)}`).test(c)));
      if (hit) key = hit[0];
    }
    if (key) return [{ setting: { blend: { stock: key } } }];
  }
  // Human joint limits: "keep the joints realistic", "no impossible poses", "stop the knees bending
  // backwards", "turn off the joint limits", "allow impossible poses".
  {
    const talk = /\b(joint limits?|limits? (on|for) (the )?joints|human(ly)? (possible|limits?|joints?|range)|(realistic|human ?like|humanlike|natural|anatomical\w*) (joints?|poses?|limbs?|bends?|range|angles?)|joints? (\w+ )?(realistic\w*|human\w*|natural|anatomical\w*)|impossible (poses?|bends?|angles?|joints?|positions?|twists?)|(bend\w*|bent|twist\w*|go\w*) (the )?wrong way|bend\w* backwards?|hyperextend\w*|rubber ?(joints?|limbs?|arms?|legs?)|unlimited joints?|joints? (that )?(bend|twist|go|move) (too far|anywhere|freely))\b/.test(c);
    if (talk) {
      const against = /\b(no|stop|avoid|prevent|never|dont allow|do not allow|dont let|do not let)\b.*\b(impossible|wrong way|backwards?|hyperextend\w*|too far)\b/.test(c);
      const allow = !against && /\b(allow\w*|let|permit|turn off|switch off|disable|remove|no|without|off|unlimited|rubber|freely|anywhere|dont limit|do not limit|ignore)\b/.test(c);
      return [{ setting: { humanLimits: !allow } }];
    }
  }
  // Clean-up locks: "keep the shoulders level", "lock the head", "unlock the hips", "stop the feet sliding".
  {
    const keepLocked = /\b(dont|do not|never|stop|no) (let|allow)\w*\b/.test(c);
    const off = !keepLocked && /\b(unlock\w*|unlevel\w*|free|release|let (the |it |them )?\w* ?(tilt|roll|slide|move|lean)|allow\w* (\w+ )?(tilt|roll|slid)\w*|natural (tilt|sway)|dont (keep|lock|level)|do not (keep|lock|level)|stop (keeping|locking|levell?ing)|turn off|switch off|disable|no (more )?(lock|level)\w*)\b|\boff\b/.test(c);
    const feet = /\b(feet|foot)\b/.test(c) && /\b(slid\w*|slip\w*|skat\w*|glid\w*|lock\w*|plant\w*|stick\w*|pin\w*|moonwalk\w*|float\w*)\b/.test(c);
    if (feet || /\b(foot ?lock|no (foot )?(sliding|skating)|foot (sliding|skating))\b/.test(c)) {
      const slideWanted = !keepLocked && /\blet (the )?(feet|foot) slide\b/.test(c);
      return [{ setting: { footLock: !(off || slideWanted) } }];
    }
    const lockWord = /\b(unlock\w*|level\w*|lock\w*|horizontal|flat|even|square|straight|stop (\w+ )*(tilt|roll|wobbl|lean)\w*|no (tilt|roll)\w*|tilt\w*|roll\w*|wobbl\w*)\b/.test(c);
    if (lockWord) {
      const which = {};
      if (/\b(hips?|pelvis|waist)\b/.test(c)) which.levelHips = true;
      if (/\b(shoulders?|upper body|chest|torso|spine)\b/.test(c)) which.levelShoulders = true;
      if (/\b(head|neck)\b/.test(c)) which.levelHead = true;
      if (/\b(everything|all of them|all three|whole body|body)\b/.test(c) && !Object.keys(which).length) Object.assign(which, { levelHips: true, levelShoulders: true, levelHead: true });
      // "tilt the head" or "roll the shoulders" without level/lock words is a pose tweak, not a lock.
      const explicit = /\b(level\w*|lock\w*|unlock\w*|horizontal|flat|even|square|stop|no|dont|keep|stay|stays|let|allow\w*|natural)\b/.test(c);
      if (Object.keys(which).length && explicit) {
        for (const k of Object.keys(which)) which[k] = !off;
        return [{ setting: which }];
      }
    }
  }
  if (/\b(dont guess|do not guess|no guessing|only (animate|move|show) what|keep (the )?(hidden|unseen|missing|invisible|offscreen) (parts |limbs |bits )?still|freeze (the )?(hidden|unseen|missing) (parts|limbs))\b/.test(c)) {
    return [{ setting: { visibleOnly: true } }];
  }
  if (/\b(guess|estimate|fill in|make up|invent|animate)\b.*\b(hidden|unseen|missing|invisible|offscreen|out of (view|frame)|cut off)\b/.test(c)) {
    return [{ setting: { visibleOnly: false } }];
  }
  if (/\b(no smoothing|raw|unsmoothed|turn off (the )?smoothing|without smoothing)\b/.test(c)) return [{ setting: { smoothing: { value: 0 } } }];
  if (/\b(max(imum)? smoothing|smoothest|as smooth as possible)\b/.test(c)) return [{ setting: { smoothing: { value: 1 } } }];
  if (/\b(less smooth(ing)?|more detail(ed)?|sharper|crisper|snappier|keep (the |more )?detail|less smoothed)\b/.test(c)) return [{ setting: { smoothing: { delta: -0.2 * k } } }];
  if (/\b(smooth|smoother|smoothing|smoothed|jitter|jittery|jitters|shaky|shake|shaking|noise|noisy|wobbl\w*|twitch\w*|steady|steadier|stable|stabili[sz]e|clean (it )?up|cleaner)\b/.test(c)) {
    return [{ setting: { smoothing: { delta: 0.2 * k } } }];
  }
  if (/\b(in place|on the spot|stationary|treadmill|stay (still|put)|no root motion|without root motion|remove (the )?(root motion|travel)|dont (move|travel)|stop (moving|travel+ing) around)\b/.test(c)) return [{ setting: { root: "inplace" } }];
  if (/\b(follow (the )?(movement|motion)|root motion|travel|move around|keep (the )?(movement|travel)|track (the )?movement)\b/.test(c)) return [{ setting: { root: "track" } }];

  if (!limb && !group && /\b(shorter|quicker overall)\b/.test(c) && !/\b(steps?|strides?)\b/.test(c)) return op(speedOp(1 + 0.25 * k));
  if (!limb && !group && /\b(longer|drag (it )?out)\b/.test(c) && !/\b(steps?|strides?|hold|pause)\b/.test(c)) return op(speedOp(1 / (1 + 0.25 * k)));

  // Speed
  if (!limb && /\b(fast|faster|quick|quicker|slow|slower|slowmo|speed|tempo|pace|\d+(\.\d+)?x|times (as )?(fast|slow))\b/.test(c)) {
    const slower = /\b(slow|slower|slowmo|down)\b/.test(c);
    const pct = percentIn(c);
    const times = firstNum(c, /(\d+(?:\.\d+)?)\s*(?:x|times)\b/);
    let f;
    if (/\b(half speed|half as fast|half the speed|slowmo|by half|in half)\b/.test(c)) f = 0.5;
    else if (/\b(double speed|twice as fast|double the speed|double)\b/.test(c)) f = 2;
    else if (/\btwice as slow\b/.test(c)) f = 0.5;
    else if (times) f = slower ? 1 / times : times;
    else if (pct !== null && /\b(at|to)\b.*%|%\s*(speed|pace)|percent (speed|pace)/.test(c)) f = pct / 100;
    else if (pct !== null) f = slower ? Math.max(0.1, 1 - pct / 100) : 1 + pct / 100;
    else f = slower ? Math.max(0.4, 1 - 0.25 * k) : 1 + 0.25 * k;
    return op(speedOp(f));
  }

  // Move the whole character up/down by a distance
  const metres = metresIn(c);
  if (metres !== null && (!group || group === "all")) {
    const down = /\b(down|lower|sink)\b/.test(c);
    return op({ type: "shift", axis: "y", metres: down ? -metres : metres, label: `Moved ${down ? "down" : "up"} ${round(metres * 100, 1)} cm` });
  }

  // Head
  if (group === "head" || group === "neck" || /\b(look|looks|looking|nod)\b/.test(c)) {
    const deg = degreesIn(c) ?? 15 * k;
    const bones = group === "neck" ? ["Neck"] : ["Neck", "Head"];
    const sideways = /\b(tilt|tip|lean|cock)\b/.test(c);
    if (/\b(up|upward|upwards|raise|lift|higher|chin up)\b/.test(c)) return op({ type: "rotate", bones, axis: "x", degrees: -deg, spread: true, label: `Head tilted up ${round(deg, 1)}°` });
    if (/\b(down|downward|lower|drop|bow|nod)\b/.test(c)) return op({ type: "rotate", bones, axis: "x", degrees: deg, spread: true, label: `Head tilted down ${round(deg, 1)}°` });
    if (/\bleft\b/.test(c)) return op(sideways ? { type: "rotate", bones, axis: "z", degrees: -deg, spread: true, label: `Head tilted left ${round(deg, 1)}°` }
      : { type: "rotate", bones, axis: "y", degrees: deg, spread: true, label: `Head turned left ${round(deg, 1)}°` });
    if (/\bright\b/.test(c)) return op(sideways ? { type: "rotate", bones, axis: "z", degrees: deg, spread: true, label: `Head tilted right ${round(deg, 1)}°` }
      : { type: "rotate", bones, axis: "y", degrees: -deg, spread: true, label: `Head turned right ${round(deg, 1)}°` });
    if (/\b(still|steady|stable|less|calm|calmer)\b/.test(c)) return op({ type: "amplify", bones, factor: 0.5, label: "Steadier head" });
  }

  // Turn the whole character
  if ((!group || group === "all") && /\b(turn|rotate|spin|face|facing)\b/.test(c)) {
    let deg = degreesIn(c);
    if (deg === null) deg = /\b(around|round|back|180)\b/.test(c) ? 180 : 90;
    const right = /\bright\b/.test(c);
    const d = right ? -Math.abs(deg) : Math.abs(deg);
    return op({ type: "turn", degrees: d, label: deg === 180 ? "Turned around (180°)" : `Turned ${right ? "right" : "left"} ${round(Math.abs(deg), 1)}°` });
  }

  // Posture
  if (/\b(stand (up )?straight(er)?|straighten (up|(the |his |her |my )?(back|spine|posture))|less (hunched|slouched|slouchy|bent over)|upright|better posture|dont slouch|stop slouching)\b/.test(c)) {
    const a = Math.min(1, 0.5 * k);
    return op({ type: "relax", bones: CENTRE.spine, amount: a, label: "Straighter posture" });
  }
  if (/\b(lean|leans|leaning|bend over|hunch|hunched|slouch|slouched)\b/.test(c) || (group === "spine" && /\b(tilt|bend)\b/.test(c))) {
    const deg = degreesIn(c) ?? 10 * k;
    const bones = CENTRE.spine;
    if (/\bleft\b/.test(c)) return op({ type: "rotate", bones, axis: "z", degrees: -deg, spread: true, label: `Leans left ${round(deg, 1)}°` });
    if (/\bright\b/.test(c)) return op({ type: "rotate", bones, axis: "z", degrees: deg, spread: true, label: `Leans right ${round(deg, 1)}°` });
    if (/\b(back|backward|backwards)\b/.test(c)) return op({ type: "rotate", bones, axis: "x", degrees: -deg, spread: true, label: `Leans back ${round(deg, 1)}°` });
    return op({ type: "rotate", bones, axis: "x", degrees: deg, spread: true, label: `Leans forward ${round(deg, 1)}°` });
  }

  // Exaggerate / tone down
  const more = /\b(exaggerat\w*|amplif\w*|bigger|larger|more (energy|energetic|dramatic|intense|expressive|movement|motion|extreme|dynamic|powerful|animated|swing)|stronger|livelier|punchier|energetic|dramatic|intense|expressive|bolder|wilder)\b/.test(c);
  const less = /\b(tone (it |them |\w+ )?down|toned down|subtle|subtler|calm|calmer|dampen\w*|reduce|smaller|less (energy|energetic|dramatic|intense|expressive|movement|motion|extreme|swing)|softer|gentler|weaker|relaxed|more subtle|mute|muted)\b/.test(c);
  if (more || less) {
    const pct = percentIn(c);
    let f;
    if (/\b(twice as (big|much|large)|double)\b/.test(c)) f = 2;
    else if (/\bhalf as (big|much)\b|\bby half\b/.test(c)) f = 0.5;
    else if (pct !== null) f = less ? Math.max(0, 1 - pct / 100) : 1 + pct / 100;
    else f = less ? Math.max(0.1, 1 - 0.3 * k) : 1 + 0.3 * k;
    f = round(f, 3);
    const sides = sidesOf(c);
    const key = group || "all";
    const pctTxt = `${Math.round(Math.abs(f - 1) * 100)}%`;
    let bones = bonesFor("amplify", key, sides);
    let but = "";
    if (except) {
      const out = new Set(bonesFor("amplify", except.group, except.sides) || []);
      bones = (bones || BONE_NAMES).filter((b) => !out.has(b) && b !== "Hips");
      but = ` except ${partLabel(except.group, except.sides)}`;
    }
    return op({ type: "amplify", bones, factor: f,
      label: `${f >= 1 ? "Exaggerated" : "Toned down"} the movement${key === "all" ? "" : ` of ${partLabel(key, sides)}`}${but} by ${pctTxt}` });
  }

  // Bend / straighten elbows and knees
  if (/\b(bend|bent|bends|straighten|straight|straighter|lock|locked|flex|unbend|extend|extended|deeper)\b/.test(c) && ["arms", "forearms", "legs", "knees"].includes(group)) {
    const sides = sidesOf(c);
    const bones = bonesFor("bend", group, sides);
    const joint = ["arms", "forearms"].includes(group) ? (sides.length === 2 ? "both elbows" : `the ${sides[0].toLowerCase()} elbow`)
      : (sides.length === 2 ? "both knees" : `the ${sides[0].toLowerCase()} knee`);
    if (/\b(straighten|straight|straighter|lock|locked|unbend|extend|extended|less bent|less bend)\b/.test(c)) {
      if (/\b(fully|completely|all the way|totally|lock|locked|perfectly)\b/.test(c)) return op({ type: "bend", bones, degrees: -180, label: `Straightened ${joint} fully` });
      const deg = degreesIn(c) ?? 15 * k;
      return op({ type: "bend", bones, degrees: -deg, label: `Straightened ${joint} by ${round(deg, 1)}°` });
    }
    const deg = degreesIn(c) ?? 15 * k;
    return op({ type: "bend", bones, degrees: deg, label: `Bent ${joint} ${round(deg, 1)}° more` });
  }

  // Swing limbs toward a direction
  if (limb) {
    let dir = null;
    if (/\b(forward|forwards|in front|front|ahead)\b/.test(c)) dir = "forward";
    else if (/\b(raise|raised|lift|lifted|higher|up|upward|upwards|above)\b/.test(c)) dir = "up";
    else if (/\b(lower|lowered|drop|dropped|down|downward|downwards|hang)\b/.test(c)) dir = "down";
    else if (/\b(back|backward|backwards|behind)\b/.test(c)) dir = "back";
    else if (/\b(spread|wider|wide|apart|out|outward|outwards|open|to the sides?|away from (the )?body)\b/.test(c)) dir = "out";
    else if (/\b(closer|together|narrower|narrow|in|inward|inwards|tuck|tucked|close|closed)\b/.test(c)) dir = "in";
    if (dir) {
      const sides = sidesOf(c);
      const deg = degreesIn(c) ?? 15 * k;
      const what = partLabel(group, sides);
      const verb = { up: `Raised ${what}`, down: `Lowered ${what}`, forward: `Moved ${what} forward`, back: `Moved ${what} back`,
        out: `Spread ${what} out`, in: `Brought ${what} in` }[dir];
      return op({ type: "aim", bones: bonesFor("aim", group, sides), dir, degrees: deg, label: `${verb} ${round(deg, 1)}°` });
    }
  }
  return null;
}

// ---- time windows ----------------------------------------------------------------------------

/** Ops that can be limited to part of the clip (same list as WINDOWED in edits.js). */
const POSE_OPS = new Set(["aim", "bend", "rotate", "relax", "amplify", "shift"]);
const NUM = "(\\d+(?:\\.\\d+)?)";
const SEC = "\\s*(?:seconds?|secs?|s)\\b";
const fmtS = (v) => String(round(v, 2));

/** A time window named in an instruction ("in the first second", "at the end", "between 1 and 2 s").
 *  dur = the clip's current length (needed for windows counted from the end). Returns
 *  { from, to, rest } with the time words taken out, or null. */
function timeWindow(c, dur) {
  const D = dur > 0 ? dur : null;
  const edge = D ? Math.min(1, D * 0.3) : 1;
  const tests = [
    [new RegExp(`\\b(?:between|from) ${NUM}(?:${SEC})? (?:and|to|-|until|till) ${NUM}(?:${SEC})?`), (m) => [+m[1], +m[2]]],
    [new RegExp(`\\b(?:(?:in|for|during|over|across|through) )?(?:the )?(?:very )?first (?:${NUM}${SEC}|(second|half|third|quarter|bit|part|moment|few seconds))`),
      (m) => [0, m[1] ? +m[1] : { second: 1, half: D && D / 2, third: D && D / 3, quarter: D && D / 4, "few seconds": 2 }[m[2]] ?? edge]],
    [new RegExp(`\\b(?:(?:in|for|during|over|across|through) )?(?:the )?(?:very )?(?:last|final) (?:${NUM}${SEC}|(second|half|third|quarter|bit|part|moment|few seconds))`),
      (m) => D && [D - (m[1] ? +m[1] : { second: 1, half: D / 2, third: D / 3, quarter: D / 4, "few seconds": 2 }[m[2]] ?? edge), D]],
    [/\b(?:(?:in|for|during) )?(?:the )?second half\b/, () => D && [D / 2, D]],
    [/\b(?:at|near|towards?|by) the (?:very )?(?:start|beginning)\b|\bat first\b|\bearly on\b/, () => [0, edge]],
    [/\b(?:at|near|towards?|by) the (?:very )?(?:end|finish)\b|\bat the last moment\b/, () => D && [D - edge, D]],
    [/\b(?:in the middle|halfway( through)?|midway( through)?|mid ?way)\b/, () => D && [D / 3, (2 * D) / 3]],
    [new RegExp(`\\b(?:after|from) ${NUM}${SEC}(?: on(?:wards?)?)?`), (m) => [+m[1], D ?? +m[1] + 3600]],
    [new RegExp(`\\b(?:before|until|till|up to) ${NUM}${SEC}`), (m) => [0, +m[1]]],
    [new RegExp(`\\b(?:at|around|about) ${NUM}${SEC}(?: in)?`), (m) => [+m[1] - 0.3, +m[1] + 0.3]],
  ];
  for (const [re, f] of tests) {
    const m = c.match(re);
    if (!m) continue;
    const w = f(m);
    if (!w || !(w[1] > w[0])) return null;
    const from = round(Math.max(0, w[0]));
    const to = round(D ? Math.min(D, w[1]) : w[1]);
    if (!(to > from)) return null;
    return { from, to, rest: c.replace(re, " ").replace(/\s+/g, " ").trim() };
  }
  return null;
}

/** op limited to a window (any earlier window and its note in the label are replaced). */
function withRange(op, range) {
  const label = op.label.replace(/ \(\d+(\.\d+)?–\d+(\.\d+)? s\)$/, "");
  if (!range) {
    const { range: _r, ...rest } = op;
    return { ...rest, label };
  }
  return { ...op, range: { from: range.from, to: range.to }, label: `${label} (${fmtS(range.from)}–${fmtS(range.to)} s)` };
}

/** parseOne, but a time window in the text limits the pose tweaks to that part of the clip. */
function parseTimed(part, ctx, dur) {
  const tw = timeWindow(part, dur);
  if (tw && tw.rest) {
    const r = parseOne(tw.rest, ctx);
    if (r && r.some((x) => x.op && POSE_OPS.has(x.op.type))) {
      return { r: r.filter((x) => !x.op || POSE_OPS.has(x.op.type)).map((x) => (x.op ? { ...x, op: withRange(x.op, tw) } : x)), src: tw.rest };
    }
  }
  const r = parseOne(part, ctx);
  return r ? { r, src: part } : null;
}

/** The clip's length after some ops (seconds), from its length before them. */
function lengthAfter(dur, ops) {
  let d = dur;
  for (const o of ops) {
    if (o.type === "speed") d /= o.factor || 1;
    else if (o.type === "hold") d += o.seconds || 0;
    else if (o.type === "trim") d = Math.max(0, d - (o.seconds || 0));
  }
  return d;
}

// ---- references to earlier tweaks ------------------------------------------------------------

/** Words that name a kind of tweak ("the lean", "the speed", "the knee bend"). */
const REFS = [
  [/\blean\w*\b/, (e) => /^Lean|: leans?\b/i.test(e.label)],
  [/\b(head (tilt|turn)|head|look\w*|nod)\b/, (e) => /\bhead\b/i.test(e.label)],
  [/\b(turn|rotation|spin)\b/, (e) => e.type === "turn"],
  [/\b(speed|tempo|pace|slowmo|slow ?down|speed ?up)\b/, (e) => e.type === "speed"],
  [/\bloop\w*\b/, (e) => e.type === "loop"],
  [/\b(hold|pause|freeze)\b/, (e) => e.type === "hold"],
  [/\b(trim|cut)\b/, (e) => e.type === "trim"],
  [/\b(exaggerat\w*|amplif\w*|toned? down|energy)\b/, (e) => e.type === "amplify"],
  [/\b(bend|bent)\b/, (e) => e.type === "bend"],
  [/\b(raise|lift)\b/, (e) => e.type === "aim" && e.dir === "up"],
  [/\b(lowering|drop)\b/, (e) => e.type === "aim" && e.dir === "down"],
  [/\bspread\b/, (e) => e.type === "aim" && e.dir === "out"],
  [/\b(posture|straighter)\b/, (e) => e.type === "relax"],
  [/\b(shift|height)\b/, (e) => e.type === "shift"],
];

/** Index of the tweak a phrase refers to (by kind and/or body part; the latest match), or -1. */
function refIndex(c, edits) {
  let cands = edits.map((_, i) => i);
  let used = false;
  for (const [re, match] of REFS) {
    if (!re.test(c)) continue;
    cands = cands.filter((i) => match(edits[i]));
    used = true;
    break;
  }
  const g = findGroup(c.replace(/\b(it|them|her|him)\b/g, ""));
  if (g && g !== "all") {
    const sides = /\b(left|right)\b/.test(c) ? sidesOf(c).join() : null;
    const byPart = cands.filter((i) => edits[i].src?.group === g && (!sides || edits[i].src.sides.join() === sides));
    if (byPart.length || !used) cands = byPart;
    used = true;
  }
  return used && cands.length ? cands[cands.length - 1] : -1;
}

/** prev with its amount set from a number and unit ("30 degrees", "1.5x", "2 seconds"), or null. */
function amountOp(prev, v, unit) {
  let next = null;
  if (["aim", "bend", "rotate", "turn"].includes(prev.type) && !/^(%|percent|x|times|s|sec|cm)/.test(unit)) {
    next = withAmount(prev, "degrees", Math.sign(prev.degrees || 1) * v);
  } else if (["loop", "hold", "trim"].includes(prev.type) && !/^(degree|%|percent|x|times|cm)/.test(unit)) {
    next = withAmount(prev, "seconds", v);
  } else if (prev.type === "speed" && !/^(degree|s|sec|cm)/.test(unit)) {
    const f = /^(%|percent)/.test(unit) ? v / 100 : v;
    next = speedOp(prev.factor < 1 && f > 1 && !/^(x|times)/.test(unit) ? 1 / f : f);
  } else if (prev.type === "amplify" && !/^(degree|s|sec|cm|x|times)/.test(unit)) {
    next = scaleOp(prev, (v / 100) / Math.abs(prev.factor - 1 || 1));
  } else if (prev.type === "shift" && !/^(degree|%|percent|x|times|s|sec)/.test(unit)) {
    next = withAmount(prev, "metres", Math.sign(prev.metres || 1) * v / 100, v);
  }
  return next && prev.range ? withRange(next, prev.range) : next;
}

// ---- which person (takes with two people) -----------------------------------------------------

/** Tweaks that change one person's pose; the others (timing, mirror) always apply to everyone. */
export const PERSON_OPS = new Set([...["aim", "bend", "rotate", "relax", "amplify", "shift"], "turn"]);
const WHO_WORD = "(?:person|actor|dancer|performer|character|figure)";
const LEAD = "\\b(?:(?:make|have|let|get|tell) )?(?:(?:for|on|of|with|to|by|at) )?";
const PERSON_RULES = [
  [new RegExp(`${LEAD}(?:the )?${WHO_WORD} ([12])s?\\b`), (m) => +m[1] - 1],
  [new RegExp(`${LEAD}the (first|1st|second|2nd) ${WHO_WORD}s?\\b`), (m) => (/^(first|1st)$/.test(m[1]) ? 0 : 1)],
  [new RegExp(`${LEAD}the (?:${WHO_WORD}|guy|girl|man|woman|1) on the (left|right)s?\\b`), (m) => (m[1] === "left" ? 0 : 1)],
  [new RegExp(`${LEAD}the (left|right) ${WHO_WORD}s?\\b`), (m) => (m[1] === "left" ? 0 : 1)],
  [new RegExp(`${LEAD}the other ${WHO_WORD}s?\\b`), () => "other"],
  [new RegExp(`${LEAD}(?:both (?:of them|people|persons|actors|dancers|performers|characters)|(?:the )?2 of them|them both|everyone|everybody|all of them|each of them|each ${WHO_WORD}|every ${WHO_WORD}|all people)\\b`), () => null],
  [/^(?:(?:for|to|on) )?both(?= too$| instead$| as well$|$)/, () => null],
];

/** A person named in a clause: { who: 0 | 1 | null (everyone) | "other", rest: the clause without it }. */
function personTarget(c) {
  for (const [re, who] of PERSON_RULES) {
    const m = c.match(re);
    if (m) return { who: who(m), rest: c.replace(m[0], " ").replace(/\s+/g, " ").trim() };
  }
  return null;
}

/** "Person 2" / "Both" (who = null or undefined). */
export function personName(who) {
  return who === null || who === undefined ? "both people" : `person ${who + 1}`;
}

// ---- whole prompt ----------------------------------------------------------------------------

const HELP = "You can describe changes in your own words, for example: “raise the arms 20°”, “bend the knees more”, “lean forward a bit”, " +
  "“look left”, “the arms are too low”, “it's too fast”, “make it look tired”, “walk like a zombie”, “make it 3 seconds long”, " +
  "“make it loop”, “mirror it”, “less jitter”, “keep the shoulders level”, “stop the feet sliding”, “make it sitting” (stock legs, your upper body), “lie down”, “while walking”, “stand up”. Follow up with “more”, “a bit less”, “the other way”, “now the left arm”, " +
  "“same for the legs”, “make it 30 degrees”, “remove the loop” or “undo”.";

/** Phrases used to suggest something close when a request isn't understood. */
const SUGGESTIONS = [...EXAMPLES, "raise the left arm", "keep the hips level", "lock the head level", "stop the feet sliding", "lower the arms", "spread the legs", "straighten the elbows", "look up",
  "tilt the head left", "turn left 45 degrees", "stand up straighter", "make it look tired", "make it look happy", "walk like a zombie",
  "make it 2 seconds long", "cut the first second", "play it backwards", "keep it in place", "follow the movement", "more detail",
  "tone down the arms", "speed it up", "bend the elbows", "move it down 5 cm", "guess the hidden parts"];
const STOP = new Set("the a an it to of and is be by for on in my his her their this that with please make do".split(" "));
function suggest(c) {
  const words = new Set(c.split(" ").filter((w) => !STOP.has(w)));
  if (!words.size) return null;
  let best = null;
  let score = 0;
  for (const sug of SUGGESTIONS) {
    const sw = sug.split(" ").filter((w) => !STOP.has(w));
    const common = sw.filter((w) => words.has(w) || [...words].some((x) => x.length > 4 && w.startsWith(x.slice(0, 5)))).length;
    const sc = common / Math.max(sw.length, words.size);
    if (sc > score) {
      score = sc;
      best = sug;
    }
  }
  return score >= 0.25 ? best : null;
}

/** Body part named by an op (from its source phrase), for "it", "the other one", "now the legs". */
const partOf = (op) => (op?.src?.group && op.src.group !== "all" ? op.src : null);

/** Which edits a removal request is about ("remove the loop", "undo the mirror", "delete the second tweak"). */
const REMOVE_VERB = /\b(remove|delete|get rid of|undo|cancel|scrap|ditch|take (away|off|out)|lose the|unmirror|unloop|unreverse)\b/;
const NEGATE = /^(dont|do not|stop|no|no more|without|not)\b/;
const REMOVE_KINDS = [
  [/\b(loop\w*|unloop)\b/, (e) => e.type === "loop"],
  [/\b(mirror\w*|flip\w*|unmirror)\b/, (e) => e.type === "mirror"],
  [/\b(revers\w*|backwards?|unreverse)\b/, (e) => e.type === "reverse"],
  [/\b(speed( change| up)?|slow\w*|fast\w*|slowmo|tempo|faster|slower)\b/, (e) => e.type === "speed"],
  [/\b(hold|pause|freeze)\b/, (e) => e.type === "hold"],
  [/\b(trim|cut)\b/, (e) => e.type === "trim"],
  [/\b(lean\w*)\b/, (e) => /^Lean/.test(e.label)],
  [/\b(turn|rotation|spin)\b/, (e) => e.type === "turn"],
  [/\b(head|look)\b/, (e) => /^Head|head/i.test(e.label)],
  [/\b(exaggerat\w*|amplif\w*|toned? down)\b/, (e) => e.type === "amplify"],
  [/\b(mood|tired|sad|happy|confident|sneaky|angry|relaxed|zombie|elderly|heavy)\b/, (e, c) => !!e.mood && (/\bmood\b/.test(c) || c.includes(e.mood.toLowerCase()))],
];
const ORDINALS = { first: 0, "1st": 0, second: 1, "2nd": 1, third: 2, "3rd": 2, fourth: 3, "4th": 3, fifth: 4, "5th": 4 };
function removalTargets(c, edits) {
  const verb = REMOVE_VERB.test(c);
  const neg = NEGATE.test(c);
  if (!verb && !neg) return null;
  // "dont let the head tilt", "stop the feet sliding": clean-up locks, not removals.
  if (!verb && /\b(level\w*|lock\w*|tilt\w*|roll\w*|wobbl\w*|slid\w*|skat\w*|glid\w*)\b/.test(c)) return null;
  // "stop the knees bending backwards", "no impossible poses": joint limits, not removals.
  if (!verb && /\b(bend\w*|bent|twist\w*|joints?|impossible|hyperextend\w*|wrong way)\b/.test(c)) return null;
  const lastN = c.match(/\b(?:last|latest|previous) (\d+) (?:tweaks?|edits?|changes?|ones?)\b/);
  if (verb && lastN) {
    const n = Math.min(edits.length, +lastN[1]);
    return { indices: edits.map((_, i) => i).slice(edits.length - n), what: `last ${lastN[1]}` };
  }
  const idx = c.match(/\b(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th|last|latest|previous|newest) (tweak|edit|change|one)\b|\b(tweak|edit|change) (?:number |no |#)?(\d+)\b/);
  if (verb && idx) {
    const i = idx[4] ? +idx[4] - 1 : idx[1] in ORDINALS ? ORDINALS[idx[1]] : edits.length - 1;
    return { indices: i >= 0 && i < edits.length ? [i] : [], what: "that tweak" };
  }
  for (const [re, match] of REMOVE_KINDS) {
    const m = c.match(re);
    if (!m) continue;
    // "cut the first second" is a new trim, not a removal; "stop slouching" is posture.
    if (/\b(first|last|start|end|beginning)\b.*\b(seconds?|ms)\b/.test(c) && !verb) return null;
    return { indices: edits.map((e, i) => (match(e, c) ? i : -1)).filter((i) => i >= 0), what: `the ${m[1].replace(/^un/, "")}` };
  }
  if (!verb) return null;
  // Anything else named in a tweak's description ("remove the knee bend").
  const words = c.replace(REMOVE_VERB, " ").split(" ").filter((w) => w.length > 3 && !STOP.has(w) && !/^(tweaks?|edits?|changes?|that|those)$/.test(w));
  if (!words.length) return null;
  const hit = edits.map((e, i) => (words.some((w) => e.label.toLowerCase().includes(w.slice(0, Math.max(4, w.length - 1)))) ? i : -1)).filter((i) => i >= 0);
  return hit.length ? { indices: hit, what: words.join(" ") } : null;
}

/**
 * Parse a prompt into tweaks, in the context of the tweaks already applied.
 * @param {string} text
 * @param {{ edits?: object[], duration?: number, people?: number, person?: number|null }} [ctx]
 *   current tweaks; the clip's length in seconds; how many people the take follows and which one
 *   tweaks are for (null/undefined = everyone). With two people, pose tweaks get `who` (the person
 *   named in the prompt, else the one inherited from the tweak they follow up, else ctx.person) and
 *   out.person says who the prompt last named (the editor selects them).
 * @returns {{ ops: object[], edits: object[], editsChanged: boolean, done: string[], notes: string[],
 *   settings: { smoothing?: {value?, delta?}, root?, visibleOnly?, levelHips?, levelShoulders?, levelHead?, footLock?, humanLimits?, blend?: {stock, parts}|null }, action: null|"undo"|"reset", unknown: string[] }}
 *   ops = new tweaks added; edits = the full tweak list after this prompt (removals and changes included).
 */
export function parsePrompt(text, ctx = {}) {
  const t = clean(text);
  const edits = (ctx.edits || []).slice();
  const out = { ops: [], edits, editsChanged: false, done: [], notes: [], settings: {}, action: null, unknown: [] };
  if (!t) return out;
  const multi = (ctx.people || 1) > 1;
  const defaultWho = multi && Number.isInteger(ctx.person) ? ctx.person : null;
  let clauseWho; // the person named in this prompt so far (undefined: nobody named)
  const last = () => edits[edits.length - 1] || null;
  const lastPart = () => [...edits].reverse().map(partOf).find(Boolean) || null;
  /** Who a new tweak is for: named in the prompt > inherited (op.who) > the selected person. */
  const assignWho = (op) => {
    const w = !multi || !PERSON_OPS.has(op.type) ? null : clauseWho !== undefined ? clauseWho : op.who !== undefined ? op.who : defaultWho;
    const { who: _w, ...rest } = op;
    return w === null || w === undefined ? rest : { ...rest, who: w };
  };
  const add = (op, srcText) => {
    const group = findGroup(srcText);
    const tagged = assignWho({ ...op, src: op.src || { text: srcText, group: group || "all", sides: sidesOf(srcText) } });
    out.ops.push(tagged);
    edits.push(tagged);
    out.done.push(describeEdit(tagged));
    out.editsChanged = true;
  };
  const replaceAt = (i, op, verb = "Changed") => {
    const prev = edits[i];
    edits[i] = { ...op, src: op.src || prev.src };
    // Changing a tweak keeps the person it's for (unless op names one; null = everyone).
    if (op.who === undefined && prev.who !== undefined) edits[i].who = prev.who;
    if (edits[i].who === null || !PERSON_OPS.has(edits[i].type)) delete edits[i].who;
    const j = out.ops.indexOf(prev);
    if (j >= 0) out.ops[j] = edits[i];
    out.done.push(`${verb}: ${describeEdit(edits[i])}`);
    out.editsChanged = true;
  };
  const replaceLast = (op, verb) => replaceAt(edits.length - 1, op, verb);

  /** Scale tweak i (or the whole mood it belongs to) by m. */
  const scaleAt = (at, m, verb, what) => {
    const prev = edits[at];
    let from = at;
    let to = at;
    if (prev.mood) {
      while (from > 0 && edits[from - 1].mood === prev.mood) from--;
      while (to < edits.length - 1 && edits[to + 1].mood === prev.mood) to++;
    }
    const changed = [];
    for (let i = from; i <= to; i++) {
      const next = scaleOp(edits[i], m);
      if (next === edits[i]) continue;
      const j = out.ops.indexOf(edits[i]);
      edits[i] = { ...next, src: edits[i].src };
      if (j >= 0) out.ops[j] = edits[i];
      changed.push(describeEdit(edits[i]));
    }
    if (!changed.length) out.notes.push(`“${prev.label}” has no amount to ${what}.`);
    else {
      out.done.push(prev.mood ? `${verb}: ${prev.mood.toLowerCase()} look` : `${verb}: ${changed[0]}`);
      out.editsChanged = true;
    }
  };
  const scaleLast = (m, verb, what) => scaleAt(edits.length - 1, m, verb, what);
  const curDur = () => lengthAfter(ctx.duration || 0, out.ops);

  /** Questions about the current state ("what have I changed?", "how long is it?"). */
  function question(c) {
    if (/^(what|which) (tweaks?|edits?|changes?)\b|^(list|show)( me)?( (all|the|my))? (tweaks?|edits?|changes?)\b|^what (have i|did (i|you)|has been) (changed?|done|do)\b|^what did you (do|change)\b|^(where am i|status|summary)$/.test(c)) {
      out.notes.push(edits.length ? `${edits.length === 1 ? "1 tweak" : `${edits.length} tweaks`} so far: ${edits.map((e, i) => `${i + 1}. ${describeEdit(e)}`).join("; ")}.` : "No tweaks yet: it's the clip as captured.");
      return true;
    }
    if (/^how long( is (it|this|the (clip|animation|take|loop)))?( now)?$|^(what is|whats) the (length|duration)( now)?$/.test(c)) {
      out.notes.push(ctx.duration ? `It's about ${round(curDur(), 1)} s long.` : "The clip's length isn't known yet.");
      return true;
    }
    if (/^how fast( is (it|this))?( now)?$|^(what is|whats) the (speed|tempo|pace)( now)?$/.test(c)) {
      const f = edits.filter((e) => e.type === "speed").reduce((a, e) => a * e.factor, 1);
      out.notes.push(Math.abs(f - 1) < 0.01 ? "It plays at the speed it was captured." : `It plays at ${round(f)}× the captured speed (${f > 1 ? "faster" : "slower"}).`);
      return true;
    }
    return false;
  }

  /** "keep only the loop", "remove everything except the mirror". */
  function keepOnly(c) {
    const m = c.match(/^(?:only keep|keep only|just keep|remove (?:everything|all(?: tweaks)?|the rest) except|undo (?:everything|all) except|clear (?:everything|all) except|delete (?:everything|all) except) (.+)$/);
    if (!m) return false;
    let keep = -1;
    for (const [re, match] of REMOVE_KINDS) if (re.test(m[1])) keep = -2, edits.forEach((e, i) => match(e, m[1]) && (keep = Math.max(keep, i)));
    if (keep === -1) keep = refIndex(m[1], edits);
    const kept = edits.filter((e, i) => (keep === -2 ? false : i === keep) || (keep >= 0 && edits[keep].mood && e.mood === edits[keep].mood));
    if (!kept.length) {
      out.notes.push(`There's no ${m[1].replace(/^the /, "")} tweak to keep.`);
      return true;
    }
    const removed = edits.filter((e) => !kept.includes(e));
    edits.splice(0, edits.length, ...kept);
    for (const r of removed) {
      const j = out.ops.indexOf(r);
      if (j >= 0) out.ops.splice(j, 1);
    }
    out.done.push(removed.length ? `Kept ${kept.map((e) => `“${e.label}”`).join(", ")}; removed ${removed.length} other${removed.length > 1 ? "s" : ""}` : "Nothing else to remove");
    out.editsChanged = removed.length > 0;
    return true;
  }

  /** A follow-up aimed at an earlier tweak by name ("more lean", "make the lean 20 degrees",
   *  "flip the head turn", "the lean is too much"). Returns true when handled. */
  function named(c) {
    if (!edits.length || /\b(move\w*|movement|motion|swing\w*|jitter\w*|smooth\w*|detail)\b/.test(c)) return false;
    const opposite = /\b(the )?(other|opposite) (way|direction)\b|\bflip\b|\bwrong way\b/.test(c);
    const verbStart = VERBS.test(c) && !/^(make|set|change|put|turn) /.test(c);
    const verbOnly = /^\w+ (a (bit|little|lot|tad) |much |slightly |even )?(more|less|further)$/.test(c);
    if (verbStart && !opposite && !verbOnly) return false;
    const i = refIndex(c, edits);
    if (i < 0) return false;
    const target = edits[i];
    const k = intensity(c.replace(/\btoo much\b/, "too"));
    if (opposite) {
      const opp = oppositeOp(target);
      if (opp) replaceAt(i, opp, "Flipped");
      else out.notes.push(`“${target.label}” doesn't have another direction.`);
      return true;
    }
    const amt = c.match(/\b(?:make|set|change|put|to|at)\b(?:.*?)\b(\d+(?:\.\d+)?)\s*(degrees?|%|percent|x|times|seconds?|secs?|s|cm)?(?:\s+instead)?$/);
    if (amt) {
      const next = amountOp(target, parseFloat(amt[1]), amt[2] || "");
      if (next) replaceAt(i, next);
      else out.notes.push(`“${target.label}” can't be set to ${amt[1]}${amt[2] ? ` ${amt[2]}` : ""}.`);
      return true;
    }
    if (/\btoo (much|far|strong|big|extreme|intense|exaggerated)\b|\bover ?done\b|\bover the top\b|\b(less|weaker|smaller|subtler|softer|gentler|reduce|decrease|tone (it |that )?down)\b/.test(c)) {
      scaleAt(i, k === SMALL ? 0.75 : k === LARGE ? 0.25 : 0.5, "Less", "reduce");
      return true;
    }
    if (/\b(not enough|too (little|subtle|weak|small))\b|\b(more|stronger|bigger|further|increase|intensify|deeper|harder)\b/.test(c)) {
      scaleAt(i, k === SMALL ? 1.25 : k === LARGE ? 2 : 1.5, "More", "increase");
      return true;
    }
    return false;
  }

  /** Follow-ups that only make sense after an earlier tweak. Returns true when handled. */
  function followUp(c) {
    if (/^(help|what can (i|you) (say|do|type|ask)|how does (this|it) work|examples?|ideas|what do i (say|type))\??$/.test(c)) {
      out.notes.push(HELP);
      return true;
    }
    if (question(c) || keepOnly(c)) return true;
    const rm = removalTargets(c, edits);
    if (rm) {
      if (!rm.indices.length) {
        out.notes.push(`There's no ${rm.what.replace(/^the /, "")} tweak to remove.`);
        return true;
      }
      const removed = rm.indices.map((i) => edits[i]);
      for (const i of [...rm.indices].sort((a, b) => b - a)) edits.splice(i, 1);
      for (const r of removed) {
        const j = out.ops.indexOf(r);
        if (j >= 0) out.ops.splice(j, 1);
      }
      out.done.push(`Removed ${removed.map((r) => `“${r.label}”`).join(", ")}`);
      out.editsChanged = true;
      return true;
    }
    if (/^(no|nope|yes|yeah|yep|nice|great|good|cool|perfect|awesome|thats it|that|it|actually|wait|hmm|oh|well|um|right|so|and|then|now|also|ok)$/.test(c)) return true; // chatter
    const prev = last();
    if (!prev) {
      if (/^(more|less|again|once more|the other (way|1|side)|opposite|a (bit|little|lot) (more|less))$/.test(c)) {
        out.notes.push("There's no tweak yet to change. Start with something like “raise the arms 20°” or “make it loop”.");
        return true;
      }
      return false;
    }
    // "only at the start", "just in the first second": limit the last tweak to that window.
    const tw = timeWindow(c, curDur());
    if (tw && /^((only|just|but|do (it|that)|apply (it|that)|make (it|that)|that|it|this|keep (it|that))( only| just)?)?$/.test(tw.rest)) {
      if (POSE_OPS.has(prev.type)) replaceLast(withRange(prev, tw), "Limited");
      else out.notes.push(`“${prev.label}” applies to the whole clip; only pose tweaks can be limited to part of it.`);
      return true;
    }
    if (/^(everywhere|the whole (time|clip|thing)|all the way through|throughout|for the whole (clip|thing|time))$/.test(c) && prev.range) {
      replaceLast(withRange(prev, null), "Whole clip");
      return true;
    }
    if (named(c)) return true;
    const k = intensity(c);
    // "more", "a bit more", "even more", "further", "too little"
    if (/^(more|even more|much more|a (lot|bit|little|tad|touch) more|some more|slightly more|more (please|of that|of it)|further|keep going|stronger|go further|not enough|too little|bigger|increase (it|that))$/.test(c)) {
      scaleLast(k === SMALL ? 1.25 : k === LARGE ? 2 : 1.5, "More", "increase");
      return true;
    }
    // "less", "a bit less", "too much", "not so much", "halfway"
    if (/^(less|much less|a (lot|bit|little|tad|touch) less|slightly less|less (please|of that)|not (so|as|that) much|too much|too far|overdone|halfway|half (that|as much)|smaller|softer|dial (it|that) back|tone (it|that) down|reduce (it|that)|weaker)$/.test(c)) {
      scaleLast(k === SMALL ? 0.75 : /\b(much|a lot) less\b/.test(c) ? 0.25 : 0.5, "Less", "reduce");
      return true;
    }
    // "again", "do that again", "once more", "repeat"
    if (/^(again|once more|1 more time|do (that|it) again|repeat( (that|it))?|same again|and again)$/.test(c)) {
      add({ ...prev, who: prev.who ?? null }, prev.src?.text || "");
      return true;
    }
    // "the other way", "opposite", "no, the other direction"
    if (/^(no )?(the )?(other|opposite) (way|direction)( instead)?$|^(no )?(the )?opposite( instead)?$|^reverse that$|^wrong way$/.test(c)) {
      const opp = oppositeOp(prev);
      if (opp) replaceLast(opp, "Flipped");
      else out.notes.push(`“${prev.label}” doesn't have another direction.`);
      return true;
    }
    // "make it 30 degrees", "actually 45", "30% instead", "2 seconds instead"
    const amt = c.match(/^(?:(?:no|actually|i meant|make (?:it|that)|try|use|change (?:it|that) to|set (?:it|that) to|instead)\s+)*(\d+(?:\.\d+)?)\s*(degrees?|%|percent|x|times|seconds?|secs?|s|cm)?(?:\s+instead)?$/);
    if (amt) {
      const next = amountOp(prev, parseFloat(amt[1]), amt[2] || "");
      if (next) replaceLast(next);
      else out.notes.push(`“${prev.label}” can't be set to ${amt[0]}.`);
      return true;
    }
    // "the other arm too", "now the other side", "the other one instead"
    const lp = partOf(prev);
    if (lp && PAIRED[lp.group] && /\b(other|opposite) (side|1|arm|leg|hand|knee|foot|elbow|forearm)s?\b|^(the )?other( 1)?( too| as well| instead)?$|\bboth (sides|of them)\b/.test(c)) {
      const sides = /\bboth\b/.test(c) ? ["Left", "Right"] : lp.sides.length === 2 ? lp.sides : [lp.sides[0] === "Left" ? "Right" : "Left"];
      const text2 = retarget(prev.src.text, lp.group, sides);
      const r = parseOne(text2);
      if (r?.[0]?.op) {
        const op2 = sameAmount(r[0].op, prev);
        if (/\binstead\b/.test(c)) replaceLast({ ...op2, src: { text: text2, group: lp.group, sides } });
        else add({ ...op2, who: prev.who ?? null }, text2);
        return true;
      }
    }
    return false;
  }

  /** "now the legs", "same for the left arm", "the knees too": the last tweak on another part. */
  function sameFor(c) {
    const prev = last();
    if (!prev?.src?.text || prev.mood) return false;
    const m = c.match(/^(?:now |and |then )?(?:do )?(?:the )?same(?: thing)? (?:for|with|to|on) (.+)$|^(?:now |and )?(.+?) (?:too|as well|also)$|^now (.+)$|^(?:and |what about |how about )(.+?)\??$/);
    // A bare body part ("the left leg") after a tweak means: the same for that part.
    let bare = c;
    for (const [key, re] of GROUPS) if (key !== "all") bare = bare.replace(new RegExp(re.source, "g"), " ");
    const onlyPart = bare.replace(/\b(the|his|her|my|their|left|right|both|one|1|side)\b/g, " ").trim() === "";
    if (!m && !onlyPart) return false;
    const rest = m ? m[1] || m[2] || m[3] || m[4] : c;
    const group = findGroup(rest);
    const hasSide = /\b(left|right|both)\b/.test(rest);
    if ((!group || group === "all") && !hasSide) return false;
    const g = group && group !== "all" ? group : partOf(prev)?.group;
    if (!g) return false;
    const text2 = retarget(prev.src.text, g, sidesOf(rest));
    const r = parseOne(text2, ctx);
    if (!r?.length || r.some((x) => x.op?.mood)) return false;
    for (const x of r) if (x.op) add({ ...sameAmount(x.op, prev), who: prev.who ?? null }, text2);
    return r.some((x) => x.op);
  }

  /** "bend it", "lower them a bit", "now straighten": an instruction about the part named last. */
  function withLastPart(c) {
    const lp = lastPart();
    if (!lp || !VERBS.test(c.replace(/^(now|then|and) /, ""))) return null;
    const named = findGroup(c.replace(/\b(it|them|those|that|these)\b/g, ""));
    if (named && named !== "all") return null;
    const word = PAIRED[lp.group] ? (lp.sides.length === 2 ? `both ${lp.group}` : `${lp.sides[0].toLowerCase()} ${PAIRED[lp.group]}`) : lp.group === "spine" ? "upper body" : lp.group;
    const text2 = /\b(it|them|those|these)\b/.test(c) ? c.replace(/\b(it|them|those|these)\b/, `the ${word}`) : `${c} the ${word}`;
    const r = parseOne(text2, ctx);
    const from = [...edits].reverse().find((e) => partOf(e));
    return r ? { r: r.map((x) => (x.op ? { ...x, op: { ...x.op, who: from?.who ?? null } } : x)), text: text2 } : null;
  }

  /** A clause that's only a person ("person 2", "same for person 2", "both of them instead"). */
  function personOnly(who, rest) {
    if (!multi) return;
    const prev = last();
    const copy = /\b(too|also|as well|same|and|what about|how about)\b/.test(rest);
    const move = /\b(instead|only|just)\b/.test(rest) || (who === null && /\b(too|also|as well)\b|^$/.test(rest) && prev && prev.who !== undefined);
    if (prev && PERSON_OPS.has(prev.type) && (copy || move) && (prev.who ?? null) !== who) {
      if (move || who === null) replaceAt(edits.length - 1, { ...prev, who }, "Now for " + personName(who));
      else add({ ...prev, who }, prev.src?.text || "");
      return;
    }
    out.notes.push(`Tweaks now go to ${personName(who)}: say what to change, e.g. “raise the arms”.`);
  }

  const clauses = t.split(/\s*(?:[,;!?\n]|\.(?=\s|$)|\band then\b|\bthen\b|\balso\b|\bplus\b|\bafter that\b|\bbut\b)\s*/).map((x) => x.trim()).filter(Boolean);
  for (let clause of clauses) {
    // "person 2 raise the arms", "lean forward for the first person", "both of them": who it's for.
    const tg = personTarget(clause);
    if (tg) {
      const who = tg.who === "other" ? (defaultWho === 1 ? 0 : 1) : tg.who;
      clause = tg.rest;
      if (!multi) {
        if (who) out.notes.push("This take follows one person, so tweaks apply to them.");
      } else {
        clauseWho = who;
        out.person = who;
      }
      if (multi && REMOVE_VERB.test(clause)) {
        // "remove person 2's tweaks", "delete the lean on person 1".
        const mine = edits.map((e, i) => ((e.who ?? null) === who ? i : -1)).filter((i) => i >= 0);
        const rm = removalTargets(clause, mine.map((i) => edits[i]));
        const idx = rm && rm.indices.length ? rm.indices.map((k) => mine[k]) : /\b(tweaks?|edits?|changes?|everything|all)\b|^\W*\w+\W*$/.test(clause.replace(REMOVE_VERB, "").trim() || "all") ? mine : [];
        if (!idx.length) out.notes.push(`There's no tweak for ${personName(who)} to remove.`);
        else {
          const removed = idx.map((i) => edits[i]);
          for (const i of [...idx].sort((x, y) => y - x)) edits.splice(i, 1);
          for (const r of removed) {
            const j = out.ops.indexOf(r);
            if (j >= 0) out.ops.splice(j, 1);
          }
          out.done.push(`Removed ${removed.map((r) => `“${describeEdit(r)}”`).join(", ")}`);
          out.editsChanged = true;
        }
        continue;
      }
      if (!clause || /^((now|and|then|what about|how about|do|the|same|thing|for|with|to|too|also|as well|instead|only|just|it|that|this|again)\b\s*)*$/.test(clause)) {
        personOnly(who, clause);
        continue;
      }
    }
    if (followUp(clause)) continue;
    // "raise the arms and legs", "make it loop and mirror it": split on "and"; a part without its
    // own verb borrows the previous part's verb ("legs" → "raise legs"). If that doesn't work out,
    // read the clause as one instruction.
    let parts = clause.split(/\s+(?:and|&)\s+/).map((x) => x.trim()).filter(Boolean);
    // "raise the arms and legs 10 degrees": the amount applies to every part.
    const amount = clause.match(/-?\d+(?:\.\d+)?\s*(?:degrees?|degs?|%|percent)/);
    if (amount && parts.length > 1) parts = parts.map((x) => (/\d/.test(x) ? x : `${x} ${amount[0]}`));
    // "raise the arms and lean forward at the end": the time window applies to every part.
    const span = parts.length > 1 ? timeWindow(parts[parts.length - 1], curDur()) : null;
    if (span) {
      const phrase = parts[parts.length - 1].replace(span.rest, "").trim();
      if (phrase) parts = parts.map((x, i) => (i < parts.length - 1 && !timeWindow(x, curDur()) ? `${x} ${phrase}` : x));
    }
    let results = [];
    const missed = [];
    let verb = "";
    for (const part of parts) {
      const pctx = { ...ctx, duration: curDur() };
      let p1 = parseTimed(part, pctx, pctx.duration);
      if (!p1 && verb) p1 = parseTimed(`${verb} ${part}`, pctx, pctx.duration);
      let r = p1?.r || null;
      let src = p1?.src || part;
      if (!r && parts.length > 1 && followUp(part)) {
        r = [];
      }
      if (!r && sameFor(part)) r = [];
      if (!r) {
        const w = withLastPart(part);
        if (w) {
          r = w.r;
          src = w.text;
        }
      }
      if (r) results.push(...r.map((x) => ({ ...x, src })));
      else missed.push(part);
      const v = part.match(VERBS);
      if (v) verb = v[1];
    }
    // "arms and legs up 10 degrees": earlier parts borrow the words after the last part's body part.
    if (missed.length && parts.length > 1) {
      let tail = parts[parts.length - 1];
      for (const [key, re] of GROUPS) if (key !== "all") tail = tail.replace(new RegExp(re.source, "g"), " ");
      tail = tail.replace(/\b(the|his|her|my|their)\b/g, " ").replace(/\s+/g, " ").trim();
      const retry = missed.map((m) => parseTimed(`${m} ${tail}`, ctx, curDur()));
      if (tail && retry.every(Boolean)) {
        retry.forEach((p2) => results.unshift(...p2.r.map((x) => ({ ...x, src: p2.src }))));
        missed.length = 0;
      }
    }
    if (missed.length && parts.length > 1) {
      const whole = parseTimed(clause, ctx, curDur());
      if (whole) {
        results = whole.r.map((x) => ({ ...x, src: whole.src }));
        missed.length = 0;
      }
    }
    out.unknown.push(...missed);
    for (const r of results) {
      if (r.op) add(r.op, r.src);
      if (r.action) out.action = r.action;
      if (r.setting?.root) out.settings.root = r.setting.root;
      if (r.setting?.visibleOnly !== undefined) out.settings.visibleOnly = r.setting.visibleOnly;
      for (const k of ["levelHips", "levelShoulders", "levelHead", "footLock", "humanLimits"]) if (r.setting?.[k] !== undefined) out.settings[k] = r.setting[k];
      if (r.setting && "blend" in r.setting) {
        out.settings.blend = r.setting.blend ? defaultBlend(r.setting.blend.stock) : null;
        const w = clauseWho !== undefined ? clauseWho : defaultWho;
        if (out.settings.blend && multi && w !== null && w !== undefined) out.settings.blend.who = w;
      }
      if (r.setting?.smoothing) {
        const sm = r.setting.smoothing;
        const prev = out.settings.smoothing;
        out.settings.smoothing = sm.value !== undefined ? { value: sm.value } : prev?.value !== undefined ? { value: prev.value + sm.delta } : { delta: (prev?.delta || 0) + sm.delta };
      }
    }
    for (const m of missed) {
      const g = findGroup(m);
      if (g && g !== "all") {
        const what = PAIRED[g] ? `the ${g}` : `the ${NAMES[g] || g}`;
        out.notes.push(g === "head" || g === "neck" ? "What should the head do? Try “look up”, “look left 20°”, “tilt the head right” or “keep the head steadier”."
          : g === "spine" ? "What should the upper body do? Try “lean forward”, “lean left 10°” or “stand up straighter”."
            : `What should ${what} do? Try “raise ${what}”, “lower ${what}”, “bend ${what}” or “exaggerate ${what}”.`);
      } else {
        const s2 = suggest(m);
        if (s2) out.notes.push(`Did you mean “${s2}”?`);
      }
    }
  }
  return out;
}

/** Text for an edit in the list of applied tweaks ("Person 2: Raised the arms 20°"). */
export function describeEdit(op) {
  const text = op?.label || op?.type || "Tweak";
  return Number.isInteger(op?.who) ? `Person ${op.who + 1}: ${text}` : text;
}
