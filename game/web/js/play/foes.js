// The Unburied as data (design.md §8): per variant its tags, body half-width, speeds, lane,
// senses, rot (staff damage to lay it to rest), how hits move it, its attacks and how it picks
// one. "Hard to kill" lives here and in play/frames.js (rot, flinch, crook, down, getUp, the
// armour windows); the brain (play/brain.js) has no special cases per variant.
//
//   FOES.<key> = { key, name, tags, halfWidth, speed: { patrol, chase }, lane, sight, hearing, rot,
//                  flinches, flinchFrames, heavy, frames, attacks: [...], pick(foe, d, hero) }
//   attack     = { key, kind: "hit" | "grab" | "glean" | "drag", reach, ideal (approach distance),
//                  damage, knockback, knockdown, parry: "stagger" | "trip" | "none", frames,
//                  opening? (a whiff leaves it open to a knockdown), lunge?, scuttle?, range?, hop?, hits }
//   prefer     attack indices a hunter approaches for, in order (first off cooldown); standOff (m)
//              while they all cool
//   pick(foe, d, hero) → the index of the attack to start now (d = |dx|, he is in front), or −1
//
// Pure: imports only play/ data, runs in node.

import { FOE_FRAMES } from "./frames.js";

/** Attack indices shared by every variant: the drag off a post is always the last one. */
export const DRAG = 2;

const drag = (frames) => ({
  key: "drag", kind: "drag", reach: 0.6, damage: 0.10, knockback: 0, knockdown: true, parry: "none",
  frames: frames.drag, hits: 1,
});

/** Laid-Out: grabs when he is 1.1–1.3 m away and has dodged twice in a row, else swipes. */
function pickLaidOut(foe, d, hero) {
  const a = this.attacks;
  if (hero.dodgeStreak >= 2 && d >= 1.1 && d <= a[1].reach && foe.cool[1] <= 0) return 1;
  if (d <= a[0].reach && foe.cool[0] <= 0) return 0;
  return -1;
}

/** Thresher: the overhead at 0.9 m and out (to its reach), the shove closer in. */
function pickThresher(foe, d) {
  const a = this.attacks;
  if (d >= 0.9 && d <= a[0].reach && foe.cool[0] <= 0) return 0;
  if (d < 0.9 && foe.cool[1] <= 0) return 1;
  return -1;
}

/** Gleaner: the Glean from 1.8–2.6 m, the Rake in reach. */
function pickGleaner(foe, d) {
  const a = this.attacks;
  if (d >= a[1].range[0] && d <= a[1].range[1] && foe.cool[1] <= 0) return 1;
  if (d <= a[0].reach && foe.cool[0] <= 0) return 0;
  return -1;
}

const LF = FOE_FRAMES.laidout, TF = FOE_FRAMES.thresher, GF = FOE_FRAMES.gleaner;

/** The three variants. */
export const FOES = {
  laidout: {
    key: "laidout", name: "Laid-Out", tags: ["unburied"],
    halfWidth: 0.22, speed: { patrol: 0.55, chase: 1.60, search: 0.9 }, lane: "far",
    sight: 1, hearing: 1, rot: 20,
    flinches: true, flinchFrames: 0, heavy: false,
    frames: LF,
    attacks: [
      { key: "swipe", kind: "hit", reach: 1.10, ideal: 0.95, damage: 0.25, knockback: 0.35, knockdown: false, parry: "stagger", frames: LF.swipe, hits: 1 },
      { key: "grab", kind: "grab", reach: 1.30, ideal: 1.2, lunge: 0.5, damage: 0.10, knockback: 0, knockdown: false, parry: "trip", frames: LF.grab, hits: 1 },
      drag(LF),
    ],
    prefer: [0], standOff: 1.6,
    pick: pickLaidOut,
  },
  thresher: {
    key: "thresher", name: "Thresher", tags: ["unburied"],
    halfWidth: 0.35, speed: { patrol: 0.45, chase: 1.30, search: 0.9 }, lane: "far",
    sight: 0.8, hearing: 1, rot: 32,
    flinches: false, flinchFrames: 0, heavy: true,
    frames: TF,
    attacks: [
      { key: "overhead", kind: "hit", reach: 1.20, ideal: 1.05, opening: true, damage: 0.45, knockback: 0.5, knockdown: true, parry: "none", frames: TF.overhead, hits: 1 },
      { key: "shove", kind: "hit", reach: 1.00, ideal: 0.7, damage: 0.15, knockback: 1.6, knockdown: false, parry: "stagger", frames: TF.shove, hits: 1 },
      drag(TF),
    ],
    prefer: [0, 1], standOff: 1.6,
    pick: pickThresher,
  },
  gleaner: {
    key: "gleaner", name: "Gleaner", tags: ["unburied"],
    halfWidth: 0.40, speed: { patrol: 0.80, chase: 2.60, search: 0.9 }, lane: "near",
    sight: 0.6, hearing: 1.5, rot: 12,
    flinches: true, flinchFrames: 21, heavy: false,
    frames: GF,
    attacks: [
      { key: "rake", kind: "hit", reach: 1.00, ideal: 0.85, damage: 0.12, knockback: 0.2, knockdown: false, parry: "stagger", frames: GF.rake, hits: 2 },
      { key: "glean", kind: "glean", reach: 1.00, ideal: 1.9, scuttle: 1.0, range: [1.8, 2.6], hop: 1.2, damage: 0.20, knockback: 0.3, knockdown: false, parry: "trip", frames: GF.glean, hits: 1 },
      drag(GF),
    ],
    prefer: [1, 0], standOff: 1.6,
    pick: pickGleaner,
  },
};

/** The variant keys. */
export const FOE_KEYS = Object.keys(FOES);
