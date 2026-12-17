// Frame data for the play logic: the one source of every action's length, windows and marks,
// at 60 fps. The simulation (play/sim.js) counts frames against these tables, and the clips
// (chars/moves.js for Stook, chars/undead.js for the Unburied) read the same numbers, so a
// clip's marks land on the frames where the game does the thing (tests compare them to within
// 1/120 s). Numbers come from design.md §4 and §8; frames are counted from 0, windows are
// inclusive [from, to].
//
//   HERO_FRAMES.<action>   { total, marks: { name: frame }, windows: { name: [from, to] } }
//   HERO_TIMERS            frame counts that are not one action's length (buffer, i-frames, mash)
//   FOE_FRAMES.<variant>   attacks { telegraph, armour, active, recovery, cooldown, second? } and
//                          the states (flinch, stagger, fall, down, getUp, collapse, climbFence...)
//   FOE_TIMERS             frame counts shared by every variant (stumble, groans, look-arounds)
//
// Pure data: no imports, runs in node.

/** Frames per second of the fixed step. */
export const FPS = 60;
/** Frames to seconds. */
export const sec = (frames) => frames / FPS;

/**
 * Hero actions: { total, marks: {name: frame}, windows: {name: [from, to]} } (frames, inclusive).
 * Totals and marks are design.md §4's; clips in chars/moves.js are as long as `total`.
 */
export const HERO_FRAMES = {
  draw: { total: 33, marks: { grab: 11, free: 20, catch: 29 } },
  drawStrike: { total: 27, marks: { free: 12, catch: 24 } }, // then jab
  stow: { total: 36, marks: { lift: 10, over: 22, seat: 32 } },
  jab: { total: 26, windows: { active: [8, 11], chain: [15, 25], dodge: [12, 25] } },
  sweep: { total: 30, windows: { active: [9, 13], chain: [18, 29], dodge: [14, 29] } },
  crook: { total: 43, windows: { active: [14, 18], dodge: [26, 42] } },
  pin: { total: 30, windows: { active: [10, 12] } },
  dodge: { total: 27, windows: { iframes: [4, 18], attack: [22, 26] } },
  parry: { total: 27, windows: { catch: [2, 9], open: [10, 26] } },
  parried: { total: 18, windows: { attack: [6, 17] } }, // after a catch: the crook twists the arm aside
  plantStowed: { total: 39, marks: { turned: 12, thunk: 30 } },
  plantDrawn: { total: 24, marks: { turned: 10, thunk: 16 } },
  climb: { total: 33, marks: { feetOff: 12 } },
  climbPost: { total: 42, marks: { feetOff: 18, caught: 38 } }, // an existing empty post
  hook: { total: 15, marks: { caught: 4 } },
  drop: { total: 54, marks: { unhook: 6, ground: 21, pull: 33, seat: 50 } },
  dropDrawn: { total: 46, marks: { unhook: 6, ground: 21, pull: 30 } }, // the pull swings into the guard (16 f)
  dropPost: { total: 30, marks: { unhook: 6, ground: 24 } },
  pull: { total: 24, marks: { grip: 8, free: 16 } }, // his staff out of an empty post (after a drag-down)
  leap: { total: 33, marks: { unhook: 4, airborne: 8, free: 14, land: 30 } },
  postStrike: { total: 66, marks: { burst: 21, ground: 48 } },
  hit: { total: 27, windows: { stun: [0, 18] } },
  knocked: { total: 108, marks: { down: 30, rollFrom: 48, rise: 66 }, windows: { iframes: [66, 107] } }, // face down or on his side
  roll: { total: 24, windows: { iframes: [0, 20] } },
  shake: { total: 9 }, // the jolt the view replays on each mash press while grabbed
  lightLamp: { total: 96, marks: { dip: 30, lit: 66, snuff: 84 } },
  lift: { total: 150 }, // the gate latch (hold)
  heap: { total: 84, marks: { out: 6, folded: 60 } },
  relight: { total: 72, marks: { leap: 12, whole: 60 } },
};

/** Hero frame counts that are not the length of one action. */
export const HERO_TIMERS = {
  /** An action pressed while it cannot start waits this long. */
  buffer: 8,
  /** Hands held this long plants (shorter is a tap). */
  handsHold: 12,
  /** I-frames from a light hit, and from the last ember. */
  hitIframes: 36,
  emberIframes: 90,
  /** Hit stop per landed hit, and on the Crook. */
  hitStop: 3,
  hitStopCrook: 5,
  /** Parried: his next hit within this many frames is a crit. */
  critAfterParry: 72,
  /** Grabbed: thrown after this long; presses must come within `mashGap` of the last; a tick of flame lost every `grabTick`. */
  grabThrow: 150,
  mashGap: 30,
  mashPresses: 5,
  grabTick: 30,
  /** Lifting the gate: a latch clank every this many frames. */
  latch: 30,
  /** The climb raises the root over these frames (smoothstep). */
  climbRise: [12, 33],
  climbPostRise: [18, 38],
  /** The curtain after the heap, before the relight. */
  curtain: 72,
  /** Strike a Light's burst of light lasts this long (L 3.0). */
  burst: 30,
};

/**
 * Foe actions per variant. An attack: telegraph (frames before the first active frame), armour
 * (the telegraph frame from which hits stop interrupting; the active frames are armoured too),
 * active, second (Rake: the second hit starts this many frames into the active phase, lasting
 * `active` again), recovery, cooldown (frames after the recovery before the same attack again).
 * `drag` is the pull off a post (saw-hide, bump, sniff): a grab-like attack of 1.0 s.
 */
export const FOE_FRAMES = {
  laidout: {
    swipe: { telegraph: 33, armour: 18, active: 7, recovery: 48, cooldown: 72 },
    grab: { telegraph: 48, armour: 30, active: 12, recovery: 54, cooldown: 72 },
    drag: { telegraph: 24, armour: 0, active: 6, recovery: 30, cooldown: 0 },
    flinch: 15, stagger: 72, fall: 36, down: 150, getUp: 84, collapse: 90, climbFence: 120,
    wake: 72, turn: 18, sniff: 90,
  },
  thresher: {
    overhead: { telegraph: 54, armour: 0, active: 9, recovery: 72, cooldown: 60 },
    shove: { telegraph: 27, armour: 0, active: 6, recovery: 36, cooldown: 45 },
    drag: { telegraph: 24, armour: 0, active: 6, recovery: 30, cooldown: 0 },
    flinch: 0, stagger: 72, staggerCrook: 48, fall: 36, down: 150, getUp: 120, collapse: 90, climbFence: 150,
    wake: 72, turn: 24, sniff: 90,
  },
  gleaner: {
    rake: { telegraph: 24, armour: 12, active: 9, second: 18, recovery: 36, cooldown: 45 },
    glean: { telegraph: 30, armour: 20, active: 6, recovery: 42, gnaw: 42, cooldown: 90 },
    drag: { telegraph: 24, armour: 0, active: 6, recovery: 30, cooldown: 0 },
    flinch: 21, stagger: 72, fall: 36, down: 120, getUp: 48, collapse: 90, climbFence: 48,
    wake: 72, turn: 12, sniff: 90,
  },
};

/** Foe frame counts shared by every variant. */
export const FOE_TIMERS = {
  /** A stumble (8% per attack) whiffs the attack and leaves this opening. */
  stumble: 48,
  /** Shaken free of a grab, and hit by Strike a Light (outside 1.5 m). */
  staggerShake: 48,
  staggerStrike: 60,
  /**
   * Poise: after a flinch a foe shrugs off further flinches and knockdowns for this long, unless
   * it is open (parried, stumbled, a whiffed overhead) or recovering from its own attack. A string
   * thrown into a free zombie flinches it once; only an opening gives the knockdown.
   */
  poise: 45,
  /** A Glean that landed: it hops back over this many frames of its recovery. */
  hop: 12,
  /** The Glean's scuttle starts this many frames into its telegraph. */
  scuttleFrom: 6,
  /** The Grab's lunge covers its first frames of active. */
  lunge: 6,
};

/** Every hero action key (for tests and tools). */
export const HERO_ACTIONS = Object.keys(HERO_FRAMES);

/**
 * The length of a foe attack in frames: telegraph + active (+ second) + recovery.
 * @param {{telegraph:number, active:number, second?:number, recovery:number}} a
 */
export function attackTotal(a) {
  return a.telegraph + (a.second ? a.second + a.active : a.active) + a.recovery;
}
