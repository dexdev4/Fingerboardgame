// What a zombie notices (design.md §6.2–6.3): sight ahead only, its range from Stook's light and
// the zone's light, a detection meter that fills by distance, light, zone and motion, face to face
// (seen within `sense.face` in front: suspicious at once, hunting within 0.5 s), feel close
// behind, hearing, and decay. A posted Stook is not seen or heard (the hide rules in brain.js
// decide when he is found anyway); the frames he spends planting and climbing are seen as
// walking, and a zombie that sees them with its meter ≥ 0.6, or hunting, is marked saw-hide.
//
//   sightRange(lightEff, zone)              min(7, 1.5 + 4.5·L·zone)
//   fillRate(d, R, lightEff, zone, motion)  0.45·prox·L·zone·motion, prox = 1 + 2·(1 − d/R)
//   zoneAt(level, lamps, x, cupped)         the zone multiplier at x
//   perceive(foe, hero, sim, dt)            meter, contact, lastKnown, sawHide (once per step)
//   inLitLamp(lamps, x)                     inside a relit lamp's light? (a foe that gave him up at
//                                           its edge, `foe.shunned`, ignores him there)
//   hear(foe, x, radius, loud)              one noise on one foe
//
// Pure, allocation-free, runs in node.

import { NUMBERS } from "./rules.js";

/** Zone light inside a world lantern's pool and inside a relit lamp's light. */
export const LANTERN_ZONE = 1.3, LAMP_ZONE = 1.6;

/**
 * Sight range (m) for an effective light and a zone: min(7, 1.5 + 4.5·L·zone).
 * @param {number} lightEff  L × (0.6 + 0.4·health)
 * @param {number} zone
 */
export function sightRange(lightEff, zone, S = NUMBERS.sense) {
  return Math.min(S.maxRange, S.base + S.gain * lightEff * zone);
}

/**
 * Meter fill per second while seen: 0.45·prox·L·zone·motion with prox = 1 + 2·(1 − d/R); 0 out of range.
 */
export function fillRate(d, R, lightEff, zone, motion, S = NUMBERS.sense) {
  if (!(d <= R) || R <= 0) return 0;
  const prox = 1 + S.proxGain * (1 - d / R);
  return S.fill * prox * lightEff * zone * motion;
}

/**
 * The zone multiplier at x: the level's zone light, a lantern pool (1.3) or a relit lamp's light
 * (1.6) where brighter, × the cover factor while cupped inside cover.
 * @param {object} level
 * @param {{x:number, radius:number, lit:boolean}[]} lamps  the sim's lamps (lit state)
 */
export function zoneAt(level, lamps, x, cupped) {
  let z = 1;
  const zones = level.zones;
  if (zones) {
    for (let i = 0; i < zones.length; i++) {
      const q = zones[i];
      if (x >= q.from && x < q.to) {
        z = q.light;
        break;
      }
    }
  }
  const lanterns = level.lanterns;
  if (lanterns) {
    for (let i = 0; i < lanterns.length; i++) {
      const q = lanterns[i];
      if (Math.abs(x - q.x) <= q.radius && z < LANTERN_ZONE) z = LANTERN_ZONE;
    }
  }
  if (lamps) {
    for (let i = 0; i < lamps.length; i++) {
      const l = lamps[i];
      if (l.lit && Math.abs(x - l.x) <= l.radius && z < LAMP_ZONE) z = LAMP_ZONE;
    }
  }
  if (cupped) {
    const cover = level.cover;
    if (cover) {
      for (let i = 0; i < cover.length; i++) {
        const c = cover[i];
        if (x >= c.from && x <= c.to) z *= c.factor;
      }
    }
  }
  return z;
}

/** Is x inside a lit lamp's light? */
export function inLitLamp(lamps, x) {
  if (!lamps) return false;
  for (let i = 0; i < lamps.length; i++) {
    const l = lamps[i];
    if (l.lit && Math.abs(x - l.x) <= l.radius) return true;
  }
  return false;
}

/** The hero's effective light: L × (0.6 + 0.4·health). */
export function lightEff(hero, L = NUMBERS.light) {
  return hero.light * (L.healthBase + L.healthGain * hero.health);
}

/**
 * One step of a foe's senses. Writes foe.seen (in sight this step), foe.contact (sight, or a
 * hunter within 2 m), foe.meter, foe.lastKnown, foe.stimX, foe.quiet (s since the last stimulus)
 * and foe.sawHide. Blind, dead and collapsing foes perceive nothing; sleepers only hear.
 * @param {object} foe   a foe from brain.js createFoe
 * @param {object} hero  sim.hero
 * @param {object} sim   for numbers, level and lamps
 * @param {number} dt    s
 */
export function perceive(foe, hero, sim, dt) {
  const N = sim.numbers, S = N.sense;
  foe.seen = false;
  foe.contact = false;
  foe.quiet += dt;
  if (foe.blindT > 0 || foe.dead || foe.collapsing) return;
  let fill = 0;
  const dx = hero.x - foe.x, d = dx < 0 ? -dx : dx;
  let perceivable = hero.present && !hero.hidden;
  if (foe.shunned) {
    // It gave him up at a lamp's edge: he is out of its mind while he stays in the light.
    if (inLitLamp(sim.lamps, hero.x)) perceivable = false;
    else foe.shunned = false;
  }
  if (perceivable) {
    const ahead = dx * foe.facing > 0 || d < 0.05;
    if (ahead && foe.awake) {
      const le = lightEff(hero, N.light);
      const zone = zoneAt(sim.level, sim.lamps, hero.x, hero.cupped);
      const R = sightRange(le, zone, S) * foe.def.sight;
      if (d <= R) {
        fill += fillRate(d, R, le, zone, hero.motion, S);
        foe.seen = true;
        if (d <= S.face) {
          // Face to face: no creeping up on one that is looking at him.
          if (foe.meter < N.alert.suspicious) foe.meter = N.alert.suspicious;
          if (fill < S.faceRate) fill = S.faceRate;
        }
      }
    } else if (d <= S.feel && !ahead && foe.awake) {
      // Feel: close behind it. Sleepers only hear (they wake on a full meter, sense.sleepWake).
      fill += S.feelRate;
    }
  }
  if (fill > 0) {
    foe.meter = Math.min(1, foe.meter + fill * dt);
    foe.quiet = 0;
    foe.lastKnown = hero.x;
    foe.stimX = hero.x;
  }
  const hunting = foe.alert === 3; // ALERT.HUNTING
  foe.contact = foe.seen || (hunting && perceivable && d <= S.contact);
  if (hunting && foe.contact) {
    foe.meter = 1;
    foe.lastKnown = hero.x;
    foe.quiet = 0;
  }
  if (hero.exposed && foe.seen && (foe.meter >= N.hide.sawHideMeter || hunting)) foe.sawHide = true;
  if (foe.quiet > S.decayAfter && !foe.contact && foe.meter > 0) foe.meter = Math.max(0, foe.meter - S.decay * dt);
}

/**
 * A noise heard by one foe: adds k·(1 − d/r) to its meter within r = radius × its hearing
 * (k 0.25 small, 0.5 loud; small noises alone stop at 0.64). A loud noise also sets an
 * investigate point there (`foe.loud`, `foe.loudX`; the brain acts on it).
 * @returns {boolean} heard
 */
export function hear(foe, x, radius, loud, N = NUMBERS) {
  if (!foe.active || foe.dead || foe.collapsing || foe.blindT > 0) return false;
  const r = radius * foe.def.hearing;
  const dx = x - foe.x, d = dx < 0 ? -dx : dx;
  if (!(d < r)) return false;
  const k = loud ? N.noise.kLoud : N.noise.kSmall;
  const add = k * (1 - d / r);
  if (loud) foe.meter = Math.min(1, foe.meter + add);
  else if (foe.meter < N.noise.smallCap) foe.meter = Math.min(N.noise.smallCap, foe.meter + add);
  foe.quiet = 0;
  foe.stimX = x;
  if (loud) {
    foe.loud = true;
    foe.loudX = x;
  }
  return true;
}
