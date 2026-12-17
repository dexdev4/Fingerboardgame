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
//
// The zombies' profiles (laidout, thresher, gleaner) are this base with undead.js's `UNDEAD`
// overrides laid on it; `profileFor` finds them by the enemy's key (chars/enemies.js).

import { UNDEAD } from "./undead.js";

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
    act: {},          // acting channels held at rest (clips.js ACT), e.g. { hold: 1 }: a prop gripped as the model's info says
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
    accent: "none",   // a small character moment once per loop: none | rattle | preen | sniff | crossbar | dab | count
    clasp: null,      // [x ×shoulder half-width, y ×torso, z ×shoulder half-width]: both hands clasped there in the chest's frame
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
    // Optional, any gait:
    //   hold   one hand held somewhere throughout: { arm (0 left, 1 right), at, head, hips, out,
    //          fwd, elbow, in, hang, hand, bob } (`at` in crown units in the head's frame when head
    //          is set, else shoulder half-widths across and forward and torsos up, in the chest's
    //          frame from the chest joint, or the hips' frame from the hips joint when hips is set)
    //   act    acting channels held through the gait, e.g. { hitch: 1 }
    //   glide  instead of stepping, glide at this speed (m/s), feet dangling `hover` ×leg up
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
  /**
   * arms: how far the arms are raised out to the sides at the top (90 = level); backL: how far
   * (degrees) the left arm swings back in the wind-up (the right arm swings back 40).
   */
  jump: { wind: 0.17, push: 0.09, hold: 0.14, crouch: 0.2, bend: 26, arms: 102, backL: 56 },
  /** arms: how far out the arms are held (about level, below the head); flail: how far they paddle. */
  fall: { period: 0.9, tuck: 0.14, arms: 72, flail: 25 },
  land: { time: 0.8, squash: 0.24, bend: 26 },
  /**
   * pop: the head pops this far (m) off the neck (and spins `spin` degrees under it); sink: the
   * head sinks this far into the collar; rock: rocks back on the heels this far (degrees) and
   * wobbles upright; cover: [y ×torso, z ×shoulder half-width] both hands clapped over a point
   * on the chest (Woolgather's bell).
   */
  hurt: { time: 0.85, back: 22, twist: 14, pop: 0, spin: 0, sink: 0, rock: 0, cover: null },
  /** style: v (arms thrown up in a V) | clap (small claps and a stiff bow) | shake (fists shaken at the shoulders). */
  cheer: { time: 1.6, arms: 142, hop: 0.05, style: "v" },
  /** The signature move: wave | hatTip | capeSwirl | howl | strike | fullHeight | lull (see clips.js). */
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
  /** Options for moves.js's clips (Stook's staff and hiding moves); null: none are made. */
  moves: null,
  /** Options for undead.js's clips (the zombies'); null: none are made. */
  undead: null,
  /**
   * Carry layers by name (clips.js makeClips documents a spec: `over`, `ride`, `arms`, `act`,
   * `jolt`): what the arms hold over the clips they list, eased in and out by animator.carry().
   */
  carry: {},
};

const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
/**
 * `base` with `over` laid on it: plain objects merge key by key, anything else (arrays too)
 * replaces, and keys only `over` has are added. Profiles are BASE merged with their changes.
 * @param {object} base
 * @param {object} [over]
 * @returns {object} a new object (base and over are left as they are)
 */
export function mergeProfile(base, over) {
  const out = {};
  for (const k of Object.keys(base)) out[k] = isObject(base[k]) ? mergeProfile(base[k], over?.[k] || {}) : over?.[k] !== undefined ? over[k] : base[k];
  for (const k of Object.keys(over || {})) if (!(k in out)) out[k] = over[k];
  return out;
}
const merge = mergeProfile;

/** The enemy keys (chars/enemies.js `profile`); each gets a profile even before undead.js tunes it. */
const ENEMY_KEYS = ["laidout", "thresher", "gleaner"];

/** Character key → profile. Keys: dummy, hero, vampire, werewolf, and the zombies' (laidout, thresher, gleaner). */
export const PROFILES = {
  /** The test puppet: plain, balanced motion. */
  dummy: merge(BASE, { key: "dummy" }),

  /**
   * Stook, the scarecrow lamplighter (character bible 3.1): he hangs forward from the nape like a
   * bent nail (the model's info.posture: chest 18, neck 20, head −30; the head is lifted 5° more
   * here, as the skull's face reads lower than its bone: the gaze nearly level), soft knees, the arms
   * trailing behind. Idle: not breathing, only the flame and the pips move, and now and then the
   * arms float up into the crossbar. Walk: a stork walk, the chest level, high knees, the arms
   * swinging only behind vertical, the head pecking. Run: pitched 35° forward, one hand clapping
   * the hat on, the other arm trailing. Hurt: the skull pops off and spins under the hat. Cheers
   * with a lanky V. Signature: Stand Post into Strike a Light (the old hat-tip stays available).
   */
  hero: merge(BASE, {
    key: "hero",
    tempo: 1.05,
    posture: {
      pelvis: 0, spine: 0, chest: 18, neck: 20, head: -35, tilt: 5, turn: -3, shrug: 8, slump: 4, crouch: 0.009, stance: 1.0, toeOut: 16, kneeOut: 4, lead: 0.05,
      arms: { out: 5, fwd: -10, elbow: 10, in: 25, hang: 1 },
      hand: [0, 0, -14],
    },
    body: { width: 0.95, depth: 0.7, forward: 0 },
    idle: { period: 8.5, breaths: 2, breath: 0.15, shift: 0.5, hipDrop: 3, look: 8, nod: 2, tiltSwing: 4, armSway: 2, fidget: 4, accent: "crossbar" },
    walk: {
      period: 1.16, step: 0.97, duty: 0.6, strike: 26, toeOff: 58, swingPitch: 34, lift: 0.14, liftPeak: 0.4, stance: 0.55, toeOut: 14, kneeOut: 3, back: 0.03,
      drop: 0.008, bounce: 0, down: 0.085, asym: 0.2, sway: 0.03, yaw: 5, roll: 3, lean: 3, twist: 2, nod: 1.5, surge: 0.01,
      // Empty sleeves on a washing line: they swing behind vertical only, 17° to 40° back, and
      // the chest hardly turns, so the near sleeve never crosses the rib cage's window in profile
      // (the bible's flame test: tests/browser/e2e.mjs, anim-test &glow=1 at 64 px/m).
      arms: { swing: 7, back: 2.3, outSwing: 3, flex: 22, lag: 0.14, drag: 0.14, flop: 30, shoulder: 0.3, bounce: 3, hang: 1, pose: { out: 7, fwd: -24, elbow: 16, in: 25 } },
      head: { steady: 0.6, nod: 8, lag: 0.16, wobble: 3 },
    },
    run: {
      period: 0.7, step: 1.45, duty: 0.3, flight: 0.15, strike: 10, toeOff: 62, swingPitch: 46, lift: 0.3, liftPeak: 0.34, stance: 0.4, toeOut: 8, back: 0.16,
      drop: 0.01, bounce: 0.01, down: 0.17, asym: 0.2, sway: 0.02, yaw: 11, roll: 4, lean: 36, twist: 12, nod: 4, surge: 0.015,
      // Pitched about 33° (hips to neck), the free arm trailing: 46° back to 13° forward.
      arms: { swing: 16, back: 1.4, outSwing: 6, flex: 30, lag: 0.11, drag: 0.12, flop: 38, shoulder: 0.3, bounce: 7, hang: 1, pose: { out: 22, fwd: -28, elbow: 36, in: 20 } },
      head: { steady: 0.6, nod: 5, lag: 0.12, wobble: 5 },
      // The right hand clapping the hat on: it grips the crown's right side with the fingers
      // curled over the top, the elbow out to the side and a little down (pole), so the forearm
      // lies along the brim instead of through the crown. (The hat follows the skull while he
      // runs, acting.js, so the hand stays put on it.)
      // Taking hold of the hat and letting go, the hand goes round by his side (via: out from the
      // shoulder at about its height and behind the face, in reaches from the arm joint, chest
      // frame), never across his face (clips.js, blendPose).
      hold: { arm: 1, head: true, at: [-1.0, 1.45, 0.05], pole: [-1, -0.4, 0.3], out: 85, fwd: 25, elbow: 120, in: 70, hang: 0.4, hand: [70, 0, 60], via: { at: [0.9, 0.2, 0.1], pole: [0, -1, -0.5] } },
    },
    sneak: {
      period: 1.8, step: 0.78, lift: 0.3, drop: 0.18, lean: 20, toeOut: 16, kneeOut: 14, sway: 0.07,
      arms: { swing: 12, flex: 16, lag: 0.13, drag: 0.14, flop: 34, hang: 0.5, pose: { out: 16, fwd: 18, elbow: 124, in: 20 }, hand: -62 },
      head: { steady: 0.2, nod: 5, lag: 0.13, wobble: 3, scan: 22 },
    },
    // The left arm's wind-up swing back is short (backL), so it stays clear of the slung staff.
    jump: { wind: 0.16, push: 0.085, hold: 0.14, crouch: 0.24, bend: 30, arms: 106, backL: 36 },
    fall: { period: 0.8, tuck: 0.12, arms: 74, flail: 30 },
    land: { time: 0.86, squash: 0.28, bend: 30 },
    hurt: { time: 0.9, back: 26, twist: 18, pop: 0.12, spin: 360 },
    cheer: { time: 1.6, arms: 150, hop: 0.07 },
    // Stook's moves (chars/moves.js): the staff, the hide, the hits and the lamp work. Their
    // timings are the sim's (play/frames.js HERO_FRAMES), whatever the tempo. The rebuilt Strike a
    // Light replaces the built-in signature (the name stays "strike" for the gallery's title).
    moves: { tempo: 1 },
    signature: "strike",
    // What his arms hold over the built-in clips (animator.carry, chosen by the play screen):
    carry: {
      // The staff drawn: both hands where the guard (moves.js, STAFF.guard) puts them, the reach
      // points and the aimed hands as the guard solves them on his rig (hips frame, from the hips
      // joint), so the fists hold the grips over a walk, a sneak or a jump. In the air and the
      // flinches the points ride the chest, and a hit jolts the staff 15° up and 5 cm back.
      staff: {
        over: ["idle", "walk", "sneak", "jump", "fall", "land", "hurt", "hit", "dodge"],
        ride: ["jump", "fall", "land", "hurt", "hit", "dodge"],
        arms: {
          left: { at: [-0.036, 0.195, 0.531], frame: "hips", pole: [1, -0.6, -0.2], hang: 0, hand: [-48, 130.5, -58.8] },
          right: { at: [-0.271, -0.026, 0.14], frame: "hips", pole: [-0.3, -0.6, -1], hang: 0, hand: [2.4, 48.8, -85.1] },
        },
        act: { draw: 1, grip: 1, hold: 0 },
        jolt: { tip: 15, back: 0.05 },
      },
      // The staff in his right hand alone (knocked down, rolling, grabbed): the clips own the arms.
      held: { over: ["knocked", "roll", "grabbed", "shake"], act: { draw: 1, grip: 0 } },
      // The flame cupped: the left mitt over it, 6 cm in front and a little up and to his left,
      // so a sliver of the shrunken flame shows past its edge (design §4.1: it dims, it does not
      // vanish). The right arm trails low and back for balance, clear of the cage's side, where
      // the light shows in profile.
      cup: {
        over: ["idle", "walk", "sneak"],
        arms: {
          left: { anchor: "flame", at: [0.03, 0.04, 0.06], atW: 1, pole: [1, -0.4, -0.6], hang: 0 },
          right: { out: 20, fwd: -30, elbow: 60, in: 10, hang: 0.3 },
        },
        act: { cup: 1 },
      },
    },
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
   * Pomp, the Acting Count (character bible 3.2): leaning back (info.posture: Spine −4, Spine1 −4,
   * head −10; `spine` is shared by three bones and `chest` adds to the top one, so −12 and +4), arms out 35 with the hands at the shelf and the ladle held upright like a sceptre
   * (act.hold), feet parallel and a little pigeon-toed. Walk: a quick, dainty shuffle, 4.5 small
   * steps a second, the body dead level. Run: he cannot, so the suit carries him: a glide, bolt
   * upright, the clogs dangling toe-down and the cape flared. Hurt: the turtle (the head sinks,
   * rocks back on his heels and wobbles upright). Cheers like a head waiter: quick little claps,
   * then a stiff bow. Signature: Full Height (the cape swirl stays available).
   */
  vampire: merge(BASE, {
    key: "vampire",
    tempo: 1.2,
    posture: {
      pelvis: 0, spine: -12, chest: 4, neck: 2, head: -10, tilt: -3, turn: 3, shrug: 4, slump: -4, crouch: 0.02, stance: 1.2, toeOut: -5, kneeOut: 0, lead: 0,
      arms: { out: 35, fwd: 14, elbow: 112, in: 62, hang: 0.25 },
      hand: [10, 0, -24],
      act: { hold: 1 },
    },
    body: { width: 1.75, depth: 1.5, forward: 0.25 },
    idle: { period: 10, breaths: 4, breath: 2.0, shift: 0.3, hipDrop: 1.5, look: 14, nod: 2, tiltSwing: 3, armSway: 1.5, fidget: 5, accent: "dab" },
    walk: {
      period: 0.444, step: 0.55, duty: 0.6, strike: 6, toeOff: 24, swingPitch: 10, lift: 0.07, liftPeak: 0.45, circ: 0.02, stance: 1.0, toeOut: -5, kneeOut: 0, back: 0,
      drop: 0.03, bounce: 0, down: 0.08, asym: 0.04, sway: 0.03, yaw: 3, roll: 0, rock: 1.5, lean: 0, twist: 2, nod: 0.5, surge: 0.004,
      arms: { swing: 5, back: 1, out: 0, outSwing: 2, elbow: 0, flex: 4, lag: 0.07, drag: 0.08, flop: 6, shoulder: 0.3, bounce: 2, hang: 0.25 },
      head: { steady: 0.95, nod: 0.5, lag: 0.06, wobble: 0 },
    },
    run: {
      period: 1.3, swingPitch: 48, stance: 0.9, toeOut: -5, kneeOut: 0, back: 0, lean: -1,
      glide: 2.6, hover: 0.2,
      arms: { swing: 6, out: 10, elbow: -20, flop: 12 },
      head: { steady: 0.95 },
      act: { air: 1 },
    },
    sneak: {
      period: 1.25, step: 0.62, lift: 0.26, drop: 0.12, lean: 20, stance: 1.3, toeOut: 22, kneeOut: 6, sway: 0.1, circ: 0.05,
      arms: { swing: 6, flex: 8, lag: 0.08, drag: 0.08, flop: 18, hang: 0.3, pose: { out: 30, fwd: 16, elbow: 124, in: 46 }, hand: -50 },
      head: { steady: 0.5, nod: 3, lag: 0.08, wobble: 0, scan: 20 },
    },
    // No crouch: he bobs up like a balloon.
    jump: { wind: 0.12, push: 0.1, hold: 0.16, crouch: 0.05, bend: 6, arms: 80 },
    fall: { period: 1.1, tuck: 0.12, arms: 60, flail: 14 },
    land: { time: 0.78, squash: 0.16, bend: 10 },
    hurt: { time: 1.1, back: 6, twist: 4, sink: 0.04, rock: 20 },
    cheer: { time: 1.7, arms: 132, hop: 0.06, style: "clap" },
    signature: "fullHeight",
    springs: [
      { match: "jaw", jaw: 16 },
      { match: "cape|cloak", stiffness: 7.5, damping: 0.4, drag: 0.28, gravity: 0.35, limit: 75, dir: [0, -1, -0.12] },
      { match: "collar", stiffness: 30, damping: 0.5, drag: 0.02, gravity: 0, limit: 14 },
      { match: "coat|tail", stiffness: 12, damping: 0.4, drag: 0.15, gravity: 0.25, limit: 55 },
      { match: "medal|chain|hair|ear", stiffness: 20, damping: 0.35, drag: 0.06, gravity: 0.15, limit: 35 },
    ],
  }),

  /**
   * Old Woolgather (character bible 3.3): hunched, the muzzle thrust out, peering from under the
   * brow (info.posture: the spine 3 + 3 + 3 and no pelvis tilt, neck 10, head −5, arms out 14, elbows 15, paws out
   * 10). Idle: mitts clasped on the belly shelf to keep the bell quiet, counting the bells. Walk:
   * a heavy rolling waddle, two of his steps to Stook's three. Run: the frock hitched up in one
   * mitten, loping pitched 30° forward. Hurt: both mitts clapped over the bell. Cheers: both
   * fists shaken up beside his head with a heavy bounce, the head up, the bells clattering. Signature: the Lull (the howl
   * stays available).
   */
  werewolf: merge(BASE, {
    key: "werewolf",
    tempo: 0.78,
    posture: {
      pelvis: 0, spine: 9, chest: 0, neck: 10, head: -5, tilt: 2, turn: 0, shrug: 8, slump: 12, crouch: 0.004, stance: 1.3, toeOut: 10, kneeOut: 4, lead: 0.03,
      arms: { out: 14, fwd: 3, elbow: 15, in: 48, hang: 1 },
      hand: [0, 0, -20],
    },
    body: { width: 1.5, depth: 1.35, forward: 0.2 },
    idle: { period: 14, breaths: 4, breath: 2.4, shift: 0.45, hipDrop: 3, look: 10, nod: 3, tiltSwing: 3, armSway: 1, fidget: 2, accent: "count", clasp: [0.12, -0.36, 1.0] },
    walk: {
      period: 1.74, step: 1.1, duty: 0.6, strike: 16, toeOff: 44, swingPitch: 18, lift: 0.08, liftPeak: 0.45, circ: 0.035, stance: 1.05, toeOut: 14, kneeOut: 5, back: 0.09,
      drop: 0.05, bounce: 0.025, down: 0.11, asym: 0.1, sway: 0.07, yaw: 8, roll: 5, rock: 4, lean: 6, twist: 9, nod: 5, surge: 0.014,
      arms: { swing: 22, back: 1.1, out: 3, outSwing: 4, elbow: 0, flex: 16, lag: 0.09, drag: 0.1, flop: 20, shoulder: 0.45, bounce: 7, hang: 1 },
      head: { steady: 0.6, nod: 5, lag: 0.11, wobble: 0 },
    },
    run: {
      period: 0.86, step: 1.15, duty: 0.42, flight: 0.05, strike: 6, toeOff: 52, swingPitch: 34, lift: 0.2, liftPeak: 0.38, circ: 0.03, stance: 0.9, toeOut: 8, kneeOut: 4, back: 0.17,
      drop: 0.07, bounce: 0.02, down: 0.21, asym: 0.1, sway: 0.04, yaw: 10, roll: 4, rock: 2, lean: 21, twist: 13, nod: 6, surge: 0.016,
      arms: { swing: 34, back: 1.1, out: 8, outSwing: 6, elbow: 46, flex: 28, lag: 0.08, drag: 0.09, flop: 22, shoulder: 0.5, bounce: 9, hang: 0.9 },
      head: { steady: 0.7, nod: 6, lag: 0.1, wobble: 0 },
      // The front of the frock hitched up in the left mitt, like crossing a puddle: the fist low
      // in front of the belt in the hips' frame (it stays with the pelvis while the chest
      // twists); the acting layer gathers the panel up into it.
      hold: { arm: 0, hips: true, at: [0.32, -0.54, 1.9], out: 25, fwd: 40, elbow: 80, in: 60, hang: 0, hand: [0, 0, -50], bob: 0 },
      act: { hitch: 1 },
    },
    sneak: {
      period: 2.1, step: 0.55, lift: 0.16, drop: 0.18, lean: 12, stance: 1.1, toeOut: 14, kneeOut: 10, sway: 0.08,
      arms: { swing: 8, flex: 10, lag: 0.1, drag: 0.1, flop: 24, hang: 0.6, pose: { out: 20, fwd: 16, elbow: 112, in: 26 }, hand: -50 },
      head: { steady: 0.3, nod: 5, lag: 0.11, wobble: 0, scan: 12 },
    },
    // Arms low and out in the air (never a T), so the frock's bell shape leads the silhouette.
    jump: { wind: 0.24, push: 0.11, hold: 0.16, crouch: 0.24, bend: 24, arms: 58 },
    fall: { period: 1.1, tuck: 0.12, arms: 46, flail: 16 },
    land: { time: 0.9, squash: 0.3, bend: 22 },
    hurt: { time: 0.9, back: 16, twist: 12, cover: [0.07, 1.1] },
    cheer: { time: 1.8, arms: 134, hop: 0.03, style: "shake" },
    signature: "lull",
    springs: [
      { match: "jaw", jaw: 32 },
      { match: "ear", stiffness: 24, damping: 0.4, drag: 0.05, gravity: 0, limit: 32 },
      { match: "tail", stiffness: 10, damping: 0.35, drag: 0.14, gravity: 0.2, limit: 65 },
      { match: "robe|hood|sleeve|rope|cord", stiffness: 9, damping: 0.5, drag: 0.2, gravity: 0.35, limit: 55, dir: [0, -1, 0] },
    ],
    spring: { stiffness: 13, damping: 0.5, drag: 0.09, gravity: 0.1, limit: 45 },
  }),
};

// The zombies: the base with undead.js's overrides (the three enemy keys always, any other key
// UNDEAD names too).
for (const k of new Set([...ENEMY_KEYS, ...Object.keys(UNDEAD)])) PROFILES[k] = merge(BASE, { ...UNDEAD[k], key: k });

/** The game's names for the profiles: the cast onto the three personalities, the enemies onto theirs. */
const ALIAS = { stook: "hero", pomp: "vampire", woolgather: "werewolf", laidout: "laidout", thresher: "thresher", gleaner: "gleaner" };

/** The profile for a cast or enemy key (the dummy's for anything else). */
export function profileFor(key) {
  return PROFILES[ALIAS[key] || key] || PROFILES.dummy;
}
