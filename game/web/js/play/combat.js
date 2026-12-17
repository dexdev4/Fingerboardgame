// Hits both ways (design.md §4.2–4.5, §8.2). The hero's swing is an interval along x on its active
// frames; a foe is struck when its body overlaps it, at most once per swing. A foe's attack hits him
// on its active frames when he is within its reach on the side it faces, unless i-frames or the
// parry's catch window (on the attack's first active frame) say otherwise. No hit crosses a
// closed barrier. Luck (crits, the stumble rolls in the brain) comes from the sim's seeded rng.
//
//   overlap(a0, a1, b0, b1)                   do two intervals overlap?
//   swingInterval(hero, weapon, out)          the swing's [from, to] in x (false when not active)
//   resolveHeroHits(sim)                      landed hits → foes (rot, flinch, knockdown, lay to rest),
//                                             hit stop (hero.frozen, foe.frozen), noise
//   resolveFoeHits(sim)                       foe active frames → hero (parry, i-frames, grab, glean,
//                                             last ember)
//
// Pure, allocation-free per step, runs in node.

import { HERO_TIMERS as HT, FOE_TIMERS as FT } from "./frames.js";
import { HIT, hitOutcome } from "./weapons.js";
import { ACT, ALERT, alarm, barrierBetween, isArmoured, knockDown, layToRest, react } from "./brain.js";
import { HSTATE, damageHero, grabHero, heroInvulnerable, heroParried, heroParrying, heroSwing, hitHero, knockHero } from "./hero.js";

/** Do [a0, a1] and [b0, b1] overlap? */
export function overlap(a0, a1, b0, b1) {
  return a0 <= b1 && b0 <= a1;
}

/**
 * The hero's swing along x this step, written into `out` (a Float64Array(2)): [from, to].
 * @returns {boolean} false when no swing is active
 */
export function swingInterval(hero, weapon, out) {
  const hit = heroSwing(hero);
  if (hit < 0) return false;
  const r = weapon.hits[hit].reach;
  if (hero.facing > 0) {
    out[0] = hero.x + r[0];
    out[1] = hero.x + r[1];
  } else {
    out[0] = hero.x - r[1];
    out[1] = hero.x - r[0];
  }
  return true;
}

const iv = new Float64Array(2);
const ctx = { crit: false, ambush: false, parried: false, downed: false, armoured: false, recovering: false, poised: false, staggered: false };
const outcome = { rot: 0, knockback: 0, flinch: 0, stagger: 0, knockdown: false, layToRest: false, crit: false };

/** One landed hit of the hero's on a foe. */
function landHit(sim, foe, hit) {
  const hero = sim.hero, N = sim.numbers;
  ctx.crit = hero.critT > 0 || sim.rng.next() < N.luck.crit;
  if (hero.critT > 0) hero.critT = 0; // the parry's crit is spent
  ctx.ambush = !foe.struck && (foe.alert === ALERT.UNAWARE || foe.act === ACT.SLEEP);
  ctx.parried = foe.open;
  ctx.downed = hit === HIT.PIN;
  ctx.armoured = isArmoured(foe);
  ctx.recovering = foe.act === ACT.RECOVER || foe.act === ACT.GNAW;
  ctx.poised = foe.poiseT > 0;
  ctx.staggered = foe.act === ACT.STAGGER;
  hitOutcome(sim.weapon, hit, foe.def, ctx, outcome);
  foe.struck = true;
  foe.rot -= outcome.rot;
  const stop = hit === HIT.CROOK ? HT.hitStopCrook : HT.hitStop;
  if (hero.frozen < stop) hero.frozen = stop;
  foe.frozen = stop;
  hero.swingLanded = true;
  sim.emit("hit", foe.x, foe.index, outcome.rot);
  alarm(foe, sim);
  if (outcome.layToRest || foe.rot <= 0) {
    layToRest(foe);
    sim.emit("layToRest", foe.x, foe.index, 0);
  } else if (hit === HIT.PIN) {
    foe.downT -= sim.weapon.hits[HIT.PIN].downCut;
  } else if (outcome.knockdown) {
    knockDown(foe);
    sim.emit("knockdown", foe.x, foe.index, 0);
    sim.noise(foe.x, N.noise.knockdown, true, -1);
  } else if (outcome.stagger) {
    react(foe, ACT.STAGGER, outcome.stagger);
  } else if (outcome.flinch) {
    react(foe, ACT.FLINCH, outcome.flinch);
    foe.poiseT = FT.poise;
  }
  if (outcome.knockback > 0) {
    foe.push = outcome.knockback;
    foe.pushDir = hero.facing;
  }
}

/**
 * The hero's landed hits this step: each swing strikes each foe at most once; a Pin strikes only
 * a downed foe and the other hits only standing ones. A landed swing is a 9 m loud noise.
 */
export function resolveHeroHits(sim) {
  const hero = sim.hero;
  if (hero.frozen > 0 && hero.swingLanded) return;
  if (!swingInterval(hero, sim.weapon, iv)) return;
  const hit = heroSwing(hero), pin = hit === HIT.PIN;
  const foes = sim.foes;
  let landed = false;
  for (let i = 0; i < foes.length; i++) {
    const f = foes[i];
    if (!f.active || f.dead || f.collapsing) continue;
    const bit = 1 << i;
    if (hero.swingHits & bit) continue;
    const downed = f.act === ACT.FALL || f.act === ACT.DOWN;
    if (pin !== downed) continue;
    const hw = f.def.halfWidth;
    if (!overlap(iv[0], iv[1], f.x - hw, f.x + hw)) continue;
    if (barrierBetween(sim, hero.x, f.x)) continue;
    hero.swingHits |= bit;
    landHit(sim, f, hit);
    landed = true;
  }
  if (landed) sim.noise(hero.x + hero.facing, sim.numbers.noise.hit, true, -1);
}

/** Is the hero within this attack's reach, on the side the foe faces? */
function inReach(foe, hero, reach) {
  const dx = hero.x - foe.x;
  return dx * foe.facing >= -0.05 && dx * foe.facing <= reach;
}

/** A foe's attack connected. */
function connect(sim, foe, atk) {
  const hero = sim.hero, N = sim.numbers;
  const dir = foe.facing;
  foe.landed = true;
  sim.emit("hurt", hero.x, foe.index, atk.damage);
  if (atk.kind === "grab") {
    if (damageHero(hero, sim, N.health.grabContact, foe.index)) return;
    grabHero(hero, sim, foe.index);
    react(foe, ACT.GRAB_HOLD, 0);
    foe.attack = 1;
    sim.emit("grab", hero.x, foe.index, 0);
    return;
  }
  if (damageHero(hero, sim, atk.damage, foe.index)) return;
  if (atk.kind === "glean") sim.emit("glean", hero.x, foe.index, atk.damage);
  if (hero.state === HSTATE.KNOCKED || hero.state === HSTATE.GRABBED) {
    // Already down or held: the flame goes, the fall goes on.
    hero.iframes = Math.max(hero.iframes, HT.hitIframes);
    return;
  }
  if (atk.knockdown) knockHero(hero, sim, dir, atk.knockback || N.hero.knockedSlide);
  else hitHero(hero, sim, dir, atk.knockback);
}

/**
 * Foe attacks this step. On an attack's first active frame a parry in its catch window (facing
 * the attacker, within reach + 0.3) staggers it 72 f (a grab or Glean trips it) and makes his next
 * hit a crit; the overhead cannot be parried. Otherwise each hit of the attack lands once when he
 * is in reach and not invulnerable.
 */
export function resolveFoeHits(sim) {
  const hero = sim.hero, foes = sim.foes, N = sim.numbers;
  for (let i = 0; i < foes.length; i++) {
    const f = foes[i];
    if (!f.active || f.act !== ACT.ACTIVE || f.frozen > 0) continue;
    const atk = f.def.attacks[f.attack], af = atk.frames;
    for (let k = 0; k < atk.hits; k++) {
      const start = k * (af.second || 0), end = start + af.active - 1;
      if (f.t < start || f.t > end) continue;
      const bit = 1 << k;
      if (f.hitMask & bit) continue;
      if (k === 0 && f.t === start && heroParrying(hero) && atk.parry !== "none") {
        const dx = f.x - hero.x;
        if (dx * hero.facing >= -0.1 && Math.abs(dx) <= atk.reach + N.hero.parrySlack) {
          f.hitMask = 0xff;
          heroParried(hero);
          sim.emit("parry", hero.x, f.index, 0);
          if (atk.parry === "trip") {
            knockDown(f);
            sim.emit("knockdown", f.x, f.index, 0);
          } else {
            react(f, ACT.STAGGER, f.def.frames.stagger);
            f.open = true;
          }
          break;
        }
      }
      if (heroInvulnerable(hero)) continue;
      if (hero.state === HSTATE.HEAP || hero.state === HSTATE.DONE || sim.done) continue;
      if (!inReach(f, hero, atk.reach) || barrierBetween(sim, f.x, hero.x)) continue;
      f.hitMask |= bit;
      connect(sim, f, atk);
      if (!hero.present) return;
    }
  }
}
