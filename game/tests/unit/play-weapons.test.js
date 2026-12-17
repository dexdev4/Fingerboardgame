// Weapons as data (game/web/js/play/weapons.js, design.md §7): the staff's hits-to-kill per
// variant, the Lych-irons lay every Unburied to rest with one landed hit, unknown keys get the
// staff, and the special outcomes come only from WEAPON_RULES.

import assert from "node:assert/strict";
import { test } from "node:test";
import { HIT, WEAPONS, WEAPON_RULES, hitOutcome, ruleApplies, weaponFor } from "../../web/js/play/weapons.js";
import { FOES } from "../../web/js/play/foes.js";
import { NUMBERS } from "../../web/js/play/rules.js";
import { createSim } from "../../web/js/play/sim.js";
import { ACT } from "../../web/js/play/brain.js";
import { HSTATE, STAFF_AT } from "../../web/js/play/hero.js";

const plain = () => ({ crit: false, ambush: false, parried: false, downed: false, armoured: false, recovering: false, poised: false });
const out = () => ({});

/** Full strings (Jab, Sweep, Crook) of plain hits until the rot runs out. */
function stringsToKill(weapon, def) {
  let rot = def.rot, strings = 0;
  while (rot > 0) {
    strings++;
    for (const h of [HIT.JAB, HIT.SWEEP, HIT.CROOK]) rot -= hitOutcome(weapon, h, def, plain(), out()).rot;
  }
  return strings;
}

test("weapons: staff hits-to-kill (no pins, no crits)", () => {
  const staff = WEAPONS.staff;
  const r = (h) => hitOutcome(staff, h, FOES.laidout, plain(), out()).rot;
  assert.deepEqual([r(HIT.JAB), r(HIT.SWEEP), r(HIT.CROOK), r(HIT.PIN)], [1, 1, 2, 1], "Jab 1, Sweep 1, Crook 2, Pin 1");
  assert.equal(staff.hits[HIT.STRIKE].rot, 2);
  assert.equal(stringsToKill(staff, FOES.laidout), 5, "Laid-Out 20 rot: 5 strings of 4");
  assert.equal(stringsToKill(staff, FOES.thresher), 8, "Thresher 32: 8");
  assert.equal(stringsToKill(staff, FOES.gleaner), 3, "Gleaner 12: 3");
  // A crit or an ambush doubles the rot.
  const c = plain();
  c.crit = true;
  assert.equal(hitOutcome(staff, HIT.CROOK, FOES.laidout, c, out()).rot, 4);
  const a = plain();
  a.ambush = true;
  const o = hitOutcome(staff, HIT.JAB, FOES.laidout, a, out());
  assert.equal(o.rot, 2);
  assert.equal(o.knockdown, true, "an ambush knocks down");
});

test("weapons: the irons lay every Unburied to rest with one landed hit", () => {
  const irons = weaponFor("irons");
  assert.equal(irons, WEAPONS.irons);
  assert.equal(irons.hits, WEAPONS.staff.hits, "the moves don't change");
  for (const h of [HIT.JAB, HIT.SWEEP, HIT.CROOK, HIT.PIN, HIT.STRIKE]) {
    for (const key of Object.keys(FOES)) assert.equal(hitOutcome(irons, h, FOES[key], plain(), out()).layToRest, true, `${key}`);
  }
  // In the sim: one Jab lays each variant to rest.
  for (const key of Object.keys(FOES)) {
    const sim = createSim({ weapon: "irons", seed: 3 });
    sim.clearFoes();
    sim.teleport(0);
    sim.hero.staff = STAFF_AT.HAND;
    const i = sim.spawn(key, 0.9, { facing: -1, alert: "hunting" });
    const foe = sim.foes[i];
    sim.input.attack = true;
    let swings = 0;
    for (let s = 0; s < 40 && !foe.collapsing && !foe.dead; s++) {
      sim.step();
      sim.events.drain((e) => {
        if (e.type === "swing") swings++;
      });
    }
    assert.ok(foe.collapsing || foe.dead, `${key} laid to rest`);
    assert.equal(swings, 1, `${key}: one swing`);
    assert.equal(foe.rot, 0);
    assert.equal(sim.counts.layToRest, 1);
  }
});

test("weapons: unknown keys get the staff; rules are data only", () => {
  assert.equal(weaponFor("nope"), WEAPONS.staff);
  assert.equal(weaponFor("toString"), WEAPONS.staff);
  assert.equal(weaponFor(undefined), WEAPONS.staff);
  assert.equal(WEAPON_RULES.length, 1);
  // The staff has no lays-to-rest tag: normal damage.
  assert.equal(ruleApplies(WEAPONS.staff, FOES.laidout, "layToRest"), false);
  assert.equal(hitOutcome(WEAPONS.staff, HIT.JAB, FOES.laidout, plain(), out()).layToRest, false);
  // A foe with a tag no rule names takes normal damage from the irons.
  const ghost = { ...FOES.laidout, tags: ["ghost"] };
  const o = hitOutcome(WEAPONS.irons, HIT.JAB, ghost, plain(), out());
  assert.equal(o.layToRest, false);
  assert.equal(o.rot, 1);
  // A rule added as data works with no code change.
  WEAPON_RULES.push({ weaponTag: "cold-iron", foeTag: "ghost", effect: "layToRest" });
  try {
    assert.equal(hitOutcome(WEAPONS.irons, HIT.JAB, ghost, plain(), out()).layToRest, true);
    assert.equal(hitOutcome(WEAPONS.staff, HIT.JAB, ghost, plain(), out()).layToRest, false);
  } finally {
    WEAPON_RULES.pop();
  }
});

test("weapons: Strike a Light carries the irons too", () => {
  const sim = createSim({ weapon: "irons", seed: 1, numbers: NUMBERS });
  sim.clearFoes();
  sim.teleport(0);
  const i = sim.spawn("thresher", 2, { facing: -1 });
  sim.hero.state = HSTATE.IDLE;
  sim.strike(0.25);
  assert.ok(sim.foes[i].collapsing, "laid to rest by the burst");
  assert.equal(sim.foes[i].act, ACT.COLLAPSE);
});
