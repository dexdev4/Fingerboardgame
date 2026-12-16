// How each character moves: pure data, read by clips.js (the motion) and animator.js (the
// springs). One set of procedural clips drives the whole cast; a profile bends it into a
// personality through posture, timing and size of every motion, and names its signature move.
//
// Units: angles in degrees; lengths marked "×leg" are fractions of the character's own leg
// length (thigh + shin), so the same numbers fit a short count and a tall werewolf; times in
// seconds. Signs: pitch + = forward/down (a nod), yaw + = toward the character's left, roll + =
// leaning to the character's right. Arm angles: `out` away from the side, `fwd` swung forward,
// `elbow` bend, `in` which way the forearm folds (0 = forward, 90 = across the body), `hang` how
// much the arm obeys gravity (1) rather than following the chest (0).

/** The neutral puppet: every profile is this with some numbers changed. */
const BASE = {
  /** Speed of the one-shot clips (reactions): above 1 is snappier, below 1 heavier. */
  tempo: 1,
  posture: {
    pelvis: 0,        // pelvis pitch
    spine: 3,         // forward bend spread over the three spine bones
    chest: -2,        // extra bend of the top spine bone (− = chest out)
    neck: 4,          // neck pitch (+ = craned forward)
    head: -3,         // head pitch (− = chin up)
    tilt: 0,          // head roll
    turn: 0,          // head yaw
    shrug: 0,         // shoulders raised
    slump: 0,         // shoulders rolled forward
    crouch: 0.012,    // ×leg: how far the hips sit below fully straight legs
    stance: 1.15,     // feet apart, × the hip joints' spacing
    toeOut: 9,        // each foot turned out
    kneeOut: 0,       // knees turned out further than the toes
    lead: 0.02,       // ×leg: the left foot stands this far ahead of the right
    arms: { out: 9, fwd: 3, elbow: 16, in: 35, hang: 0.9 },
    hand: [0, 0, -6], // wrist: twist, sideways, curl (− = palm side)
  },
  /** The trunk the arms must stay clear of, × the shoulder half-width (spine to arm joint). */
  body: { width: 1.0, depth: 0.8, forward: 0 },
  idle: {
    period: 12,       // the loop; everything below repeats a whole number of times in it
    breaths: 4,       // breaths per loop
    breath: 1.6,      // chest swell
    shift: 0.55,      // how far the hips ride over the standing leg (× half the stance)
    hipDrop: 3.5,     // the free hip sags
    look: 14,         // head turns while glancing about
    nod: 3,           // head pitch drift
    tiltSwing: 3,     // head roll drift
    armSway: 3,       // arms drifting with the weight shifts
    fidget: 4,        // wrists
    accent: "none",   // a small character moment once per loop: none | rattle | preen | sniff
  },
  walk: {
    period: 1.04,     // two steps
    step: 0.78,       // ×leg: length of one step
    duty: 0.62,       // part of the cycle each foot spends on the ground
    strike: 20,       // toes-up angle at heel strike (negative: lands toes first)
    toeOff: 52,       // heel-up angle as the foot leaves
    swingPitch: 22,   // toes hanging down in the first half of the swing
    lift: 0.07,       // ×leg: extra height of the swinging foot
    liftPeak: 0.42,   // where in the swing it is highest
    circ: 0,          // ×leg: the swinging foot arcs outward (wide thighs)
    stance: 0.75,     // step width, × hip spacing
    toeOut: 8,
    kneeOut: 0,
    back: 0.04,       // ×leg: the feet work this far behind the hips (leaning into it)
    drop: 0.012,      // ×leg: hips below standing height at their highest (as the legs pass)
    bounce: 0,        // ×leg: extra dip on top of what the step length needs
    down: 0.06,       // phase after each contact where the hips are lowest
    asym: 0.12,       // left and right steps differ by this much
    sway: 0.035,      // ×leg: hips shifting over the standing foot
    yaw: 7,           // pelvis turning with the stride
    roll: 3.5,        // the swinging side's hip drops
    rock: 0,          // the whole body tips over the standing foot (a waddle)
    lean: 4,          // forward lean (pelvis and spine)
    twist: 7,         // shoulders turning against the pelvis
    nod: 2,           // the spine giving at each step
    surge: 0.008,     // ×leg: hips speeding up and slowing down
    arms: { swing: 24, back: 0.9, out: 0, outSwing: 2, elbow: 0, flex: 12, lag: 0.05, drag: 0.07, flop: 14, shoulder: 0.25, bounce: 2, hang: 0.9 },
    head: { steady: 0.7, nod: 2.5, lag: 0.08, wobble: 0 },
  },
  run: {
    period: 0.66,
    step: 1.2,
    duty: 0.36,
    flight: 0.06,     // ×leg: how high the body rises between steps
    strike: 8,
    toeOff: 58,
    swingPitch: 40,
    lift: 0.24,
    liftPeak: 0.36,
    circ: 0,
    stance: 0.5,
    toeOut: 4,
    kneeOut: 0,
    back: 0.15,
    drop: 0.02,
    bounce: 0,
    down: 0.19,
    asym: 0.08,
    sway: 0.02,
    yaw: 10,
    roll: 4,
    rock: 0,
    lean: 13,
    twist: 12,
    nod: 3,
    surge: 0.012,
    arms: { swing: 42, back: 1.0, out: 4, outSwing: 4, elbow: 68, flex: 26, lag: 0.04, drag: 0.06, flop: 16, shoulder: 0.3, bounce: 4, hang: 0.7 },
    head: { steady: 0.8, nod: 3, lag: 0.07, wobble: 0 },
  },
  sneak: {
    period: 1.7,
    step: 0.6,
    duty: 0.68,
    strike: -22,
    toeOff: 40,
    swingPitch: 38,
    lift: 0.2,
    liftPeak: 0.5,
    circ: 0,
    stance: 0.85,
    toeOut: 12,
    kneeOut: 8,
    back: -0.02,
    drop: 0.15,
    bounce: 0.015,
    down: 0.1,
    asym: 0.1,
    sway: 0.06,
    yaw: 9,
    roll: 3,
    rock: 0,
    lean: 16,
    twist: 9,
    nod: 4,
    surge: 0.03,
    arms: { swing: 9, back: 1, out: 0, outSwing: 0, elbow: 0, flex: 12, lag: 0.1, drag: 0.1, flop: 26, shoulder: 0.2, bounce: 3, hang: 0.55, pose: { out: 14, fwd: 14, elbow: 116, in: 22 }, hand: -55 },
    head: { steady: 0.3, nod: 4, lag: 0.1, wobble: 0, scan: 16 },
  },
  /** arms: how far the arms are raised out to the sides at the top (90 = level). */
  jump: { wind: 0.17, push: 0.09, hold: 0.14, crouch: 0.2, bend: 26, arms: 102 },
  /** arms: how far out the arms are held (about level, below the head); flail: how far they paddle. */
  fall: { period: 0.9, tuck: 0.14, arms: 72, flail: 25 },
  land: { time: 0.8, squash: 0.24, bend: 26 },
  hurt: { time: 0.85, back: 22, twist: 14 },
  /** style: v (arms thrown up in a V) | clap (small claps and a stiff bow) | shake (fists shaken at the shoulders). */
  cheer: { time: 1.6, arms: 142, hop: 0.05, style: "v" },
  /** The signature move: wave | hatTip | capeSwirl | howl (see clips.js). */
  signature: "wave",
  /**
   * Secondary motion for the bones beyond the 22-bone rig, first match wins (regular
   * expressions on the bone's name, case-insensitive). stiffness = how fast it springs back
   * (rad/s), damping = 1 stops without ringing, drag = how far it trails through the air (radians
   * per m/s of travel), gravity = how much it sags (part of its length: 0.3 is about 17°), limit =
   * the widest angle from its rest direction. `dir` (optional) is the bone's rest direction in
   * its parent's frame when the model does not say (see animator.js). A rule with `jaw` drives
   * that bone from the clips' jaw channel instead (degrees when fully open).
   */
  springs: [
    { match: "jaw", jaw: 22 },
    { match: "cape|cloak|coat|robe|skirt|scarf", stiffness: 9, damping: 0.45, drag: 0.22, gravity: 0.3, limit: 70, dir: [0, -1, -0.12] },
    { match: "tail", stiffness: 13, damping: 0.4, drag: 0.12, gravity: 0.15, limit: 60 },
    { match: "ear", stiffness: 26, damping: 0.4, drag: 0.05, gravity: 0, limit: 35 },
    { match: "hat|tip|feather|straw|tuft|hair", stiffness: 18, damping: 0.3, drag: 0.07, gravity: 0.03, limit: 40 },
    { match: "crow|bird|pip|bat|lantern", stiffness: 16, damping: 0.5, drag: 0.03, gravity: 0, limit: 25 },
  ],
  /** Any other extra bone. */
  spring: { stiffness: 16, damping: 0.45, drag: 0.08, gravity: 0.05, limit: 45 },
};

const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
function merge(base, over) {
  const out = {};
  for (const k of Object.keys(base)) out[k] = isObject(base[k]) ? merge(base[k], over?.[k] || {}) : over?.[k] !== undefined ? over[k] : base[k];
  for (const k of Object.keys(over || {})) if (!(k in out)) out[k] = over[k];
  return out;
}

/** Character key → profile. Keys: hero, vampire, werewolf, dummy. */
export const PROFILES = {
  /** The test puppet: plain, balanced motion. */
  dummy: merge(BASE, { key: "dummy" }),

  /**
   * The lanky skeleton scarecrow: loose-jointed and rattly. Long loping strides with a springy
   * bounce, a real flight phase when he runs, arms that dangle and arrive late, a head that
   * bobbles on its neck and tilts at things. Cheers with a lanky V. Signature: doffs his hat
   * with a sweep and a bow, then his bones rattle in a shiver.
   */
  hero: merge(BASE, {
    key: "hero",
    tempo: 1.05,
    posture: {
      pelvis: -3, spine: 7, chest: 2, neck: 9, head: -6, tilt: 7, turn: -4, shrug: 2, slump: 6, crouch: 0.03, stance: 1.0, toeOut: 16, kneeOut: 4, lead: 0.05,
      arms: { out: 5, fwd: 6, elbow: 10, in: 25, hang: 1 },
      hand: [0, 0, -14],
    },
    body: { width: 0.95, depth: 0.7, forward: 0 },
    idle: { period: 11, breaths: 3, breath: 1.2, shift: 0.8, hipDrop: 6, look: 22, nod: 5, tiltSwing: 9, armSway: 7, fidget: 9, accent: "rattle" },
    walk: {
      period: 1.16, step: 0.97, duty: 0.6, strike: 26, toeOff: 58, swingPitch: 34, lift: 0.11, liftPeak: 0.4, stance: 0.55, toeOut: 14, kneeOut: 3, back: 0.03,
      drop: 0.008, bounce: 0, down: 0.085, asym: 0.25, sway: 0.03, yaw: 11, roll: 5, lean: 5, twist: 11, nod: 3.5, surge: 0.014,
      arms: { swing: 25, back: 1.25, out: 2, outSwing: 5, elbow: 8, flex: 30, lag: 0.12, drag: 0.13, flop: 34, shoulder: 0.3, bounce: 4, hang: 1 },
      head: { steady: 0.5, nod: 4, lag: 0.13, wobble: 5 },
    },
    run: {
      period: 0.7, step: 1.45, duty: 0.3, flight: 0.15, strike: 10, toeOff: 62, swingPitch: 46, lift: 0.3, liftPeak: 0.34, stance: 0.4, toeOut: 8, back: 0.16,
      drop: 0.01, bounce: 0.01, down: 0.17, asym: 0.2, sway: 0.02, yaw: 13, roll: 5, lean: 17, twist: 15, nod: 4, surge: 0.015,
      arms: { swing: 48, back: 1.2, out: 12, outSwing: 10, elbow: 66, flex: 36, lag: 0.11, drag: 0.12, flop: 38, shoulder: 0.3, bounce: 7, hang: 0.85 },
      head: { steady: 0.6, nod: 5, lag: 0.12, wobble: 7 },
    },
    sneak: {
      period: 1.8, step: 0.78, lift: 0.3, drop: 0.18, lean: 20, toeOut: 16, kneeOut: 14, sway: 0.07,
      arms: { swing: 12, flex: 16, lag: 0.13, drag: 0.14, flop: 34, hang: 0.5, pose: { out: 16, fwd: 18, elbow: 124, in: 20 }, hand: -62 },
      head: { steady: 0.2, nod: 5, lag: 0.13, wobble: 3, scan: 22 },
    },
    jump: { wind: 0.16, push: 0.085, hold: 0.14, crouch: 0.24, bend: 30, arms: 106 },
    fall: { period: 0.8, tuck: 0.12, arms: 74, flail: 30 },
    land: { time: 0.86, squash: 0.28, bend: 30 },
    hurt: { time: 0.9, back: 26, twist: 18 },
    cheer: { time: 1.6, arms: 150, hop: 0.07 },
    signature: "hatTip",
    springs: [
      { match: "jaw", jaw: 26 },
      { match: "hat|tip", stiffness: 14, damping: 0.22, drag: 0.08, gravity: 0.04, limit: 50 },
      { match: "straw|tuft|scarf|rag|patch", stiffness: 11, damping: 0.25, drag: 0.16, gravity: 0.15, limit: 60 },
      { match: "crow|pip|bird", stiffness: 20, damping: 0.5, drag: 0.03, gravity: 0, limit: 22 },
      { match: "coat|tail|cloak", stiffness: 9, damping: 0.3, drag: 0.2, gravity: 0.25, limit: 70 },
    ],
    spring: { stiffness: 14, damping: 0.3, drag: 0.1, gravity: 0.08, limit: 50 },
  }),

  /**
   * The short, round, pompous count: chest out, chin up, quick little steps with the whole body
   * rocking from foot to foot, elbows out and hands held up by the chest; runs in a frantic
   * patter, leaning back with the knees high and the arms flapping out like a penguin's.
   * Cheers like a head waiter: quick little claps, then a stiff bow. Signature: swirls his
   * cape across his face with a dramatic lean back.
   */
  vampire: merge(BASE, {
    key: "vampire",
    tempo: 1.2,
    posture: {
      pelvis: -3, spine: -6, chest: -8, neck: 4, head: -3, tilt: -3, turn: 3, shrug: 5, slump: -6, crouch: 0.02, stance: 1.5, toeOut: 24, kneeOut: 4, lead: -0.04,
      arms: { out: 30, fwd: 14, elbow: 112, in: 62, hang: 0.25 },
      hand: [10, 0, -24],
    },
    body: { width: 1.75, depth: 1.5, forward: 0.25 },
    idle: { period: 10, breaths: 4, breath: 2.4, shift: 0.35, hipDrop: 2, look: 16, nod: 2, tiltSwing: 3, armSway: 2, fidget: 7, accent: "preen" },
    walk: {
      period: 0.6, step: 0.72, duty: 0.6, strike: 14, toeOff: 36, swingPitch: 12, lift: 0.1, liftPeak: 0.45, circ: 0.07, stance: 1.35, toeOut: 24, kneeOut: 4, back: 0,
      drop: 0.03, bounce: 0.008, down: 0.08, asym: 0.08, sway: 0.1, yaw: 9, roll: 0, rock: 17, lean: -3, twist: 5, nod: 1.5, surge: 0.006,
      arms: { swing: 9, back: 1, out: 4, outSwing: 5, elbow: 0, flex: 8, lag: 0.07, drag: 0.08, flop: 10, shoulder: 0.5, bounce: 5, hang: 0.25 },
      head: { steady: 0.85, nod: 1.5, lag: 0.06, wobble: 0 },
    },
    run: {
      period: 0.3, step: 0.85, duty: 0.42, flight: 0.035, strike: 6, toeOff: 40, swingPitch: 24, lift: 0.3, liftPeak: 0.4, circ: 0.06, stance: 1.2, toeOut: 20, kneeOut: 4, back: 0.04,
      drop: 0.04, bounce: 0.004, down: 0.2, asym: 0.08, sway: 0.07, yaw: 9, roll: 0, rock: 9, lean: -6, twist: 7, nod: 2, surge: 0.006,
      arms: { swing: 12, back: 1, out: 30, outSwing: 16, elbow: -30, flex: 10, lag: 0.06, drag: 0.07, flop: 22, shoulder: 0.5, bounce: 9, hang: 0.25 },
      head: { steady: 0.9, nod: 2, lag: 0.06, wobble: 0 },
    },
    sneak: {
      period: 1.25, step: 0.62, lift: 0.26, drop: 0.12, lean: 20, stance: 1.3, toeOut: 22, kneeOut: 6, sway: 0.1, circ: 0.05,
      arms: { swing: 6, flex: 8, lag: 0.08, drag: 0.08, flop: 18, hang: 0.3, pose: { out: 30, fwd: 16, elbow: 124, in: 46 }, hand: -50 },
      head: { steady: 0.5, nod: 3, lag: 0.08, wobble: 0, scan: 20 },
    },
    jump: { wind: 0.14, push: 0.08, hold: 0.12, crouch: 0.2, bend: 16, arms: 100 },
    fall: { period: 0.6, tuck: 0.2, arms: 72, flail: 28 },
    land: { time: 0.78, squash: 0.2, bend: 14 },
    hurt: { time: 0.85, back: 18, twist: 10 },
    cheer: { time: 1.7, arms: 132, hop: 0.06, style: "clap" },
    signature: "capeSwirl",
    springs: [
      { match: "jaw", jaw: 16 },
      { match: "cape|cloak", stiffness: 7.5, damping: 0.4, drag: 0.28, gravity: 0.35, limit: 75, dir: [0, -1, -0.12] },
      { match: "collar", stiffness: 30, damping: 0.5, drag: 0.02, gravity: 0, limit: 14 },
      { match: "coat|tail", stiffness: 12, damping: 0.4, drag: 0.15, gravity: 0.25, limit: 55 },
      { match: "medal|chain|hair|ear", stiffness: 20, damping: 0.35, drag: 0.06, gravity: 0.15, limit: 35 },
    ],
  }),

  /**
   * The tall, heavy, gentle giant: hunched shoulders, head low and forward, slow steps that
   * sink deep and rise late, a slight forward lean, big hands swinging low. Cheers shyly: both
   * fists shaken at the shoulders with a heavy bounce, head ducked. Signature: throws his head
   * back and howls with the chest lifted and the fists drawn in.
   */
  werewolf: merge(BASE, {
    key: "werewolf",
    tempo: 0.78,
    posture: {
      pelvis: 5, spine: 15, chest: 9, neck: 17, head: -13, tilt: 2, turn: 0, shrug: 10, slump: 16, crouch: 0.05, stance: 1.35, toeOut: 13, kneeOut: 5, lead: 0.03,
      arms: { out: 13, fwd: 3, elbow: 24, in: 48, hang: 1 },
      hand: [0, 0, -20],
    },
    body: { width: 1.5, depth: 1.35, forward: 0.2 },
    idle: { period: 14, breaths: 4, breath: 2.8, shift: 0.5, hipDrop: 3, look: 10, nod: 4, tiltSwing: 3, armSway: 4, fidget: 3, accent: "sniff" },
    walk: {
      period: 1.42, step: 0.7, duty: 0.66, strike: 16, toeOff: 44, swingPitch: 18, lift: 0.08, liftPeak: 0.45, circ: 0.035, stance: 1.05, toeOut: 12, kneeOut: 5, back: 0.07,
      drop: 0.05, bounce: 0.02, down: 0.11, asym: 0.1, sway: 0.06, yaw: 8, roll: 4, rock: 2.5, lean: 9, twist: 9, nod: 5, surge: 0.014,
      arms: { swing: 22, back: 1.1, out: 3, outSwing: 4, elbow: 0, flex: 16, lag: 0.09, drag: 0.1, flop: 20, shoulder: 0.45, bounce: 7, hang: 1 },
      head: { steady: 0.6, nod: 5, lag: 0.11, wobble: 0 },
    },
    run: {
      period: 0.86, step: 1.15, duty: 0.42, flight: 0.05, strike: 6, toeOff: 52, swingPitch: 34, lift: 0.2, liftPeak: 0.38, circ: 0.03, stance: 0.9, toeOut: 8, kneeOut: 4, back: 0.17,
      drop: 0.07, bounce: 0.02, down: 0.21, asym: 0.1, sway: 0.04, yaw: 10, roll: 4, rock: 2, lean: 22, twist: 13, nod: 6, surge: 0.016,
      arms: { swing: 34, back: 1.1, out: 8, outSwing: 6, elbow: 46, flex: 28, lag: 0.08, drag: 0.09, flop: 22, shoulder: 0.5, bounce: 9, hang: 0.9 },
      head: { steady: 0.7, nod: 6, lag: 0.1, wobble: 0 },
    },
    sneak: {
      period: 2.1, step: 0.55, lift: 0.16, drop: 0.18, lean: 12, stance: 1.1, toeOut: 14, kneeOut: 10, sway: 0.08,
      arms: { swing: 8, flex: 10, lag: 0.1, drag: 0.1, flop: 24, hang: 0.6, pose: { out: 20, fwd: 16, elbow: 112, in: 26 }, hand: -50 },
      head: { steady: 0.3, nod: 5, lag: 0.11, wobble: 0, scan: 12 },
    },
    jump: { wind: 0.24, push: 0.11, hold: 0.16, crouch: 0.24, bend: 24, arms: 100 },
    fall: { period: 1.1, tuck: 0.12, arms: 68, flail: 22 },
    land: { time: 0.9, squash: 0.3, bend: 22 },
    hurt: { time: 0.9, back: 16, twist: 12 },
    cheer: { time: 1.8, arms: 134, hop: 0.03, style: "shake" },
    signature: "howl",
    springs: [
      { match: "jaw", jaw: 32 },
      { match: "ear", stiffness: 24, damping: 0.4, drag: 0.05, gravity: 0, limit: 32 },
      { match: "tail", stiffness: 10, damping: 0.35, drag: 0.14, gravity: 0.2, limit: 65 },
      { match: "robe|hood|sleeve|rope|cord", stiffness: 9, damping: 0.5, drag: 0.2, gravity: 0.35, limit: 55, dir: [0, -1, 0] },
    ],
    spring: { stiffness: 13, damping: 0.5, drag: 0.09, gravity: 0.1, limit: 45 },
  }),
};

/** The profile for a cast key (the game's names map onto the three personalities). */
export function profileFor(key) {
  const alias = { rattlecrow: "hero", count: "vampire", bramble: "werewolf" };
  return PROFILES[alias[key] || key] || PROFILES.dummy;
}
