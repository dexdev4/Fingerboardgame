// Weapons as data (design.md §7). A weapon has tags and per-hit numbers; a foe has tags; a rule
// { weaponTag, foeTag, effect } decides the special outcomes. Only WEAPON_RULES can lay a foe to
// rest in one hit: there is no special case in the code.
//
//   WEAPONS.staff   the Lamp-pole: Jab 1, Sweep 1, Crook 2 (knockdown), Pin 1, Strike 2
//   WEAPONS.irons   the Lych-irons: the same frames, plus "cold-iron" and "lays-to-rest"
//   HIT             hit indices: JAB, SWEEP, CROOK, PIN, STRIKE
//   hitOutcome(weapon, hitIndex, foeDef, ctx, out)   one landed hit's result, written into `out`
//
// Pure: imports only play/ data, runs in node.

/** Indices into a weapon's `hits`. */
export const HIT = { JAB: 0, SWEEP: 1, CROOK: 2, PIN: 3, STRIKE: 4 };

/** The staff's hits; the irons share them (the moves don't change, design §7). */
const STAFF_HITS = [
  // reach: [from, to] m ahead of his root. flinch: frames on a foe that flinches with the hit's own length.
  { name: "jab", rot: 1, knockback: 0.25, flinch: 15, knockdown: false, reach: [0.45, 1.35] },
  { name: "sweep", rot: 1, knockback: 0.35, flinch: 18, knockdown: false, reach: [0.30, 1.45] },
  { name: "crook", rot: 2, knockback: 0.80, flinch: 0, knockdown: true, reach: [0.40, 1.30] },
  // Pin: a downed foe only; its down time shortens by downCut frames (0.6 s).
  { name: "pin", rot: 1, knockback: 0, flinch: 0, knockdown: false, reach: [0.2, 1.0], downCut: 36 },
  // Strike a Light from the post: radius and blindness come from NUMBERS.strike.
  { name: "strike", rot: 2, knockback: 0, flinch: 0, knockdown: false, reach: [0, 0] },
];

/** Weapons by key. `look` is what the view shows (the irons prop on the staff's foot end). */
export const WEAPONS = {
  staff: { key: "staff", name: "Lamp-pole", tags: ["blunt", "reach", "hook", "plant"], hits: STAFF_HITS, look: null },
  irons: {
    key: "irons", name: "Lych-irons",
    tags: ["blunt", "reach", "hook", "plant", "cold-iron", "lays-to-rest"],
    hits: STAFF_HITS, look: "irons",
  },
};

/** Special outcomes: a weapon with `weaponTag` against a foe with `foeTag` has `effect`. */
export const WEAPON_RULES = [{ weaponTag: "lays-to-rest", foeTag: "unburied", effect: "layToRest" }];

/**
 * The weapon for a key; unknown keys get the staff.
 * @param {string} key
 */
export function weaponFor(key) {
  return Object.prototype.hasOwnProperty.call(WEAPONS, key) ? WEAPONS[key] : WEAPONS.staff;
}

function hasTag(tags, tag) {
  for (let i = 0; i < tags.length; i++) if (tags[i] === tag) return true;
  return false;
}

/**
 * Does any rule give this weapon `effect` against this foe?
 * @param {{tags:string[]}} weapon
 * @param {{tags:string[]}} foeDef
 * @param {string} effect
 */
export function ruleApplies(weapon, foeDef, effect) {
  for (let i = 0; i < WEAPON_RULES.length; i++) {
    const r = WEAPON_RULES[i];
    if (r.effect === effect && hasTag(weapon.tags, r.weaponTag) && hasTag(foeDef.tags, r.foeTag)) return true;
  }
  return false;
}

/**
 * Fills `out` (reused) with { rot, knockback, flinch, stagger, knockdown, layToRest, crit } for one
 * landed hit.
 *   ctx.crit        a crit (the 10% roll, or the parry's next hit)
 *   ctx.ambush      the foe was unaware: a guaranteed crit that knocks down
 *   ctx.parried     the foe is open (staggered by a parry or a stumble, or recovering from a
 *                   whiffed overhead): a heavy foe (Thresher) can be knocked down only then
 *   ctx.downed      the foe is lying down (a Pin)
 *   ctx.armoured    the foe is in its attack's armour or an armoured get-up: no flinch, no knockdown
 *   ctx.recovering  the foe is in its own attack's recovery: committed, so no flinch (a knockdown
 *                   still lands)
 *   ctx.poised      the foe flinched within FOE_TIMERS.poise: no flinch, and no knockdown unless open
 *   ctx.staggered   the foe is staggering: a flinch would cut its stagger short, so there is none
 * Rot is ×2 on a crit or ambush. A Jab or Sweep crit knocks down too. A heavy foe that would be
 * knocked down while not open staggers (`foeDef.frames.staggerCrook`) instead. Knockback moves the
 * foe only when the hit interrupts it (flinch, stagger or knockdown): armour, a heavy body and
 * poise hold their ground.
 * @returns {object} out
 */
export function hitOutcome(weapon, hitIndex, foeDef, ctx, out) {
  const hit = weapon.hits[hitIndex];
  const crit = !!(ctx.crit || ctx.ambush);
  out.crit = crit;
  out.rot = hit.rot * (crit ? 2 : 1);
  out.knockback = 0;
  out.flinch = 0;
  out.stagger = 0;
  out.knockdown = false;
  out.layToRest = ruleApplies(weapon, foeDef, "layToRest");
  if (hitIndex === HIT.STRIKE || ctx.downed) return out; // the burst and the pin: the caller handles the rest
  let down = hit.knockdown || ctx.ambush || (crit && (hitIndex === HIT.JAB || hitIndex === HIT.SWEEP));
  if (ctx.armoured || (ctx.poised && !ctx.parried)) down = false;
  if (down && foeDef.heavy && !ctx.parried) {
    down = false;
    out.stagger = foeDef.frames.staggerCrook || 0;
  }
  out.knockdown = down;
  if (!down && !out.stagger && !ctx.armoured && !ctx.recovering && !ctx.poised && !ctx.staggered && foeDef.flinches) {
    out.flinch = foeDef.flinchFrames || hit.flinch;
  }
  if (down || out.stagger || out.flinch) out.knockback = hit.knockback;
  return out;
}
