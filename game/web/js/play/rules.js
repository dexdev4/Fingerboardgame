// Every tunable number of the play logic (design.md §4–8) in one object, and the seeded luck.
// Frame counts live in play/frames.js; this file holds speeds, distances, light, noise, the
// detection maths, hiding, Strike a Light, health and luck. All luck goes through makeRng(seed)
// (mulberry32), so a seed replays a run exactly.
//
//   NUMBERS.hero     speeds (m/s), accelerations, jump, dodge and leap distances, reaches, strides
//   NUMBERS.light    L by state (what a zombie sees), and how health dims it
//   NUMBERS.noise    radii (m) of every noise, and how much a noise adds to a meter
//   NUMBERS.sense    sight range, fill, feel, decay, contact, sleepers
//   NUMBERS.alert    meter thresholds and the brain's timings (s) and distances (m)
//   NUMBERS.hide     the post: rise, bump band, saw-hide, sniff, regeneration
//   NUMBERS.strike   Strike a Light from the post
//   NUMBERS.health   flame lost or gained outside the attack table (foes.js)
//   NUMBERS.luck     crit, stumble, multipliers
//   NUMBERS.camera   the play camera's framing rules (read by ui/play.js)
//
// Pure: no imports, runs in node.

/**
 * The game's numbers. Treat as read-only; a test that wants other numbers passes its own copy
 * to createSim({ numbers }).
 */
export const NUMBERS = {
  hero: {
    walk: 1.37, run: 3.40, sneak: 0.71, drawn: 1.20, drawing: 0.9,
    accel: 8, brake: 12, airAccel: 4,
    jump: 6.4, gravity: 17,
    halfWidth: 0.15,
    /** Distance between footfalls (m): from the hero's gait periods at his gait speeds. */
    stride: { walk: 0.79, run: 1.19, sneak: 0.64 },
    dodge: 1.6, roll: 1.2, leap: 1.5,
    /** Knockback (m) he takes, slid over `slide` frames. */
    slide: 10, knockedSlide: 0.5,
    /** Hands reach: a dead lamp, a post to climb, the gate. */
    lampReach: 0.8, postReach: 0.6, gateReach: 0.8,
    /** Parry: the attacker must be on his facing side within its reach + this. */
    parrySlack: 0.3,
  },
  light: {
    idle: 1.0, walk: 1.0, run: 1.2, cupMove: 0.35, cupStill: 0.25, drawn: 1.0, exposed: 1.0, posted: 0.08, burst: 3.0,
    /** Effective light L × (base + gain·health): a guttering flame is harder to see. */
    healthBase: 0.6, healthGain: 0.4,
  },
  noise: {
    sneak: 1.2, climbPost: 1.5, draw: 2.0, pull: 2.5, thunk: 3.0, walk: 3.5, dodge: 4.0, miss: 4.0,
    land: 5.0, landCupped: 2.5, groan: 6.0, latch: 6.0, run: 7.0, knockdown: 8.0, hit: 9.0, strike: 14.0,
    /** A noise this big or bigger is loud. */
    loudFrom: 8,
    /** A noise adds k·(1 − d/r) to the meter; small noises alone stop at `smallCap`. */
    kSmall: 0.25, kLoud: 0.5, smallCap: 0.64,
  },
  sense: {
    maxRange: 7, base: 1.5, gain: 4.5,
    fill: 0.45, proxGain: 2,
    motion: { still: 0.5, sneak: 0.8, walk: 1.0, run: 1.5, attack: 1.5 },
    /** Within this far behind, a zombie notices at `feelRate`/s whatever the light. */
    feel: 1.0, feelRate: 0.5,
    /**
     * Face to face: seen within this far in front, it is at once suspicious and fills at least
     * `faceRate`/s (suspicious to hunting in 0.5 s), however dark or cupped he is.
     */
    face: 1.2, faceRate: 1.4,
    /** After this long with no stimulus the meter falls at `decay`/s. */
    decayAfter: 1.5, decay: 0.12,
    /** A hunter keeps contact while it sees him or he is this close. */
    contact: 2.0,
    /** A sleeper (Z3) hears noises but wakes only when its meter reaches this. */
    sleepWake: 1.0,
  },
  alert: {
    suspicious: 0.3, searching: 0.65, hunting: 1.0,
    /** A hunter without contact this long is lost; lost, it searches this long. */
    lostAfter: 4, lostSearch: 6,
    /** Searching: look around this long at the point; the walk there (m/s). */
    searchLook: 4, searchSpeed: 0.9,
    /** Suspicious: head cock and sniff, then steps toward the stimulus while the meter rises. */
    suspectTime: 2, suspectStep: 0.4, rising: 0.5,
    /** After a search or a loss the meter is left here, decaying. */
    after: 0.29,
    groanEvery: 3,
    /** Hunting at a lit lamp's edge: lost after this long. */
    edgeGiveUp: 6,
    /** Spacing: those without an attacker's place stand this far off. */
    holdBack: 2.5,
    /** Within this distance a hunter steps into the fighting lane. */
    engage: 3,
    /** Unaware patrollers look round every 8–12 s for 1.5 s; idle sway at the ends 2–4 s. */
    lookEvery: [8, 12], look: 1.5,
    /** Arrived at a point (m). */
    near: 0.15,
  },
  hide: {
    /** The collar on the hook throat raises his root this much (staff.js postFit checks it). */
    postRise: 0.17,
    /** A foe bumps the post when its lane is within `bump` of the post's depth (level.lane). */
    sawHideMeter: 0.6,
    sniffRange: 1.5, sniffChance: 0.25,
    regen: 0.03, regenCap: 0.6,
  },
  strike: {
    charge0: 0.25, chargeTime: 6,
    radius0: 2.5, radiusGain: 3.5,
    blind0: 2, blindGain: 2,
    knockdownWithin: 1.5,
    cost: 0.10, floor: 0.05,
    /** After the blindness a foe comes back searching at this meter. */
    after: 0.65,
  },
  health: {
    lampRegen: 0.5, ember: 0.05,
    grabContact: 0.10, grabTick: 0.08, grabThrow: 0.15, drag: 0.10,
  },
  luck: { crit: 0.10, stumble: 0.08, critMul: 2 },
  /**
   * The play camera. It leads `lead` m ahead of the way he faces, so on a phone he stands about a
   * third of the way in and a zombie 6 m ahead (its sight) is drawn left of the right thumb's buttons.
   */
  camera: { fov: 34, lead: 1.8, toward: 0.35, within: 7, keep: 0.6, endMargin: 6 },
};

/**
 * Seeded luck (mulberry32). next() returns a number in [0, 1) and allocates nothing.
 * @param {number} seed
 * @returns {{ next(): number, seed: number, state: number }}
 */
export function makeRng(seed = 1) {
  const rng = {
    seed: seed >>> 0,
    state: seed >>> 0,
    next() {
      let t = (rng.state = (rng.state + 0x6d2b79f5) >>> 0);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    /** Back to the start of the seed (or a new one). */
    reset(s = rng.seed) {
      rng.seed = s >>> 0;
      rng.state = s >>> 0;
    },
  };
  return rng;
}
