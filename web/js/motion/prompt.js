// Text prompts → animation tweaks. Runs on the device (no AI service, no network): a phrase parser
// that understands everyday instructions such as
//   "raise the arms 20 degrees and make it loop"
//   "slow it down by half, then mirror it"
//   "bend the knees a bit more, lean forward 10°, less jitter"
// Each instruction becomes an edit op (see edits.js) or a settings change (smoothing, movement).
// Several instructions can be chained with commas, "and", "then".

const SMALL = 0.5;
const LARGE = 2;

/** Example prompts shown as suggestions in the editor. */
export const EXAMPLES = [
  "raise the arms 20 degrees",
  "make it loop",
  "slow it down by half",
  "exaggerate the movement",
  "bend the knees more",
  "mirror it",
  "lean forward a bit",
  "less jitter",
  "turn around",
  "hold the last pose for 1 second",
];

// ---- text clean-up ---------------------------------------------------------------------------

const UNITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

function clean(text) {
  let t = ` ${String(text || "").toLowerCase()} `;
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
  t = t.replace(/\bleft (and|&|to|or) right\b|\bright (and|&|to|or) left\b/g, "leftright");
  return t.replace(/\s+/g, " ").trim();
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

// ---- one instruction -------------------------------------------------------------------------

const VERBS = /^(raise|lift|lower|drop|bend|straighten|exaggerate|amplify|tone|lean|turn|rotate|tilt|look|spread|move|push|pull|bring|put|swing|make|cut|trim|hold|pause|extend|tuck|open|close)\b/;

/** Parse one instruction; returns a list of results ({op}, {setting}, {action}) or null. */
function parseOne(c) {
  const group = findGroup(c);
  const limb = LIMBS.includes(group);
  const k = intensity(c);
  const op = (o) => [{ op: o }];

  // Undo / reset
  if (/\b(reset|start over|clear (all|everything|(the )?tweaks|(the )?edits|(the )?changes)|undo (all|everything)|remove (all|every|the) (tweaks|edits|changes)|back to (the )?original)\b/.test(c)) return [{ action: "reset" }];
  if (/^(please )?(undo|undo (that|it|last( one)?)|go back|revert( that)?)$/.test(c)) return [{ action: "undo" }];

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
    f = round(f, 3);
    return op({ type: "speed", factor: f, label: f >= 1 ? `${round(f)}× speed (faster)` : `${round(f)}× speed (slower)` });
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
    if (/\b(up|upward|raise|lift|chin up)\b/.test(c)) return op({ type: "rotate", bones, axis: "x", degrees: -deg, spread: true, label: `Head tilted up ${round(deg, 1)}°` });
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
    return op({ type: "amplify", bones: bonesFor("amplify", key, sides), factor: f,
      label: `${f >= 1 ? "Exaggerated" : "Toned down"} the movement${key === "all" ? "" : ` of ${partLabel(key, sides)}`} by ${pctTxt}` });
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

// ---- whole prompt ----------------------------------------------------------------------------

/**
 * Parse a prompt into tweaks.
 * @returns {{ ops: object[], settings: { smoothing?: {value?, delta?}, root?, visibleOnly? }, action: null|"undo"|"reset", unknown: string[] }}
 */
export function parsePrompt(text) {
  const t = clean(text);
  const out = { ops: [], settings: {}, action: null, unknown: [] };
  if (!t) return out;
  const clauses = t.split(/\s*(?:[,;!?\n]|\.(?=\s|$)|\band then\b|\bthen\b|\balso\b|\bplus\b|\bafter that\b)\s*/).map((s) => s.trim()).filter(Boolean);
  for (const clause of clauses) {
    // "raise the arms and legs", "make it loop and mirror it": split on "and"; a part without its
    // own verb borrows the previous part's verb ("legs" → "raise legs"). If that doesn't work out,
    // read the clause as one instruction.
    let parts = clause.split(/\s+(?:and|&)\s+/).map((s) => s.trim()).filter(Boolean);
    // "raise the arms and legs 10 degrees": the amount applies to every part.
    const amount = clause.match(/-?\d+(?:\.\d+)?\s*(?:degrees?|degs?|%|percent)/);
    if (amount && parts.length > 1) parts = parts.map((p) => (/\d/.test(p) ? p : `${p} ${amount[0]}`));
    let results = [];
    const missed = [];
    let verb = "";
    for (const p of parts) {
      let r = parseOne(p);
      if (!r && verb) r = parseOne(`${verb} ${p}`);
      if (r) results.push(...r);
      else missed.push(p);
      const v = p.match(VERBS);
      if (v) verb = v[1];
    }
    if (missed.length && parts.length > 1) {
      const whole = parseOne(clause);
      if (whole) {
        results = whole;
        missed.length = 0;
      }
    }
    out.unknown.push(...missed);
    for (const r of results) {
      if (r.op) out.ops.push(r.op);
      if (r.action) out.action = r.action;
      if (r.setting?.root) out.settings.root = r.setting.root;
      if (r.setting?.visibleOnly !== undefined) out.settings.visibleOnly = r.setting.visibleOnly;
      if (r.setting?.smoothing) {
        const s = r.setting.smoothing;
        const prev = out.settings.smoothing;
        out.settings.smoothing = s.value !== undefined ? { value: s.value } : prev?.value !== undefined ? { value: prev.value + s.delta } : { delta: (prev?.delta || 0) + s.delta };
      }
    }
  }
  return out;
}

/** Text for an edit in the list of applied tweaks. */
export function describeEdit(op) {
  return op?.label || op?.type || "Tweak";
}
