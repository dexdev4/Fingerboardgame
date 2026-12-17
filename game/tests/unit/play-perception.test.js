// What a zombie notices (game/web/js/play/perception.js, design.md §6.2–6.3): sight ahead only,
// the range formula and its worked examples, the meter's fill times, face to face, feel behind, hearing radii
// by gait, the small-noise cap, loud noises and investigate points, decay, and the Gleaner's ears.

import assert from "node:assert/strict";
import { test } from "node:test";
import { NUMBERS } from "../../web/js/play/rules.js";
import { LAMP_ZONE, fillRate, hear, lightEff, perceive, sightRange, zoneAt } from "../../web/js/play/perception.js";
import { FOES } from "../../web/js/play/foes.js";
import { LEVEL1 } from "../../web/js/play/level.js";
import { ALERT, createFoe } from "../../web/js/play/brain.js";
import { createSim } from "../../web/js/play/sim.js";
import { HSTATE } from "../../web/js/play/hero.js";

const L = NUMBERS.light, M = NUMBERS.sense.motion;
const DT = 1 / 60;
/** A flat open field: zone 1 everywhere, no lamps, barriers or posts. */
const FLAT = {
  lane: { ...LEVEL1.lane, minX: -50, maxX: 50 }, start: { x: 0, facing: 1 },
  lamps: [{ x: -45, z: -1, height: 1.95, radius: 4, end: true }], posts: [], decoys: [], cover: [],
  zones: [{ from: -50, to: 50, light: 1 }], barriers: [], foes: [], end: { lamp: 0 },
};
const world = { numbers: NUMBERS, level: FLAT, lamps: [] };

function fakeHero(x, light, motion, extra = {}) {
  return { x, present: true, hidden: false, exposed: false, cupped: false, light, motion, health: 1, ...extra };
}
function foeAt(key, x, facing, route = { kind: "guard" }) {
  return createFoe({ id: "t", key, x, lane: FOES[key].lane, facing, route }, FOES[key], 0);
}
/** Seconds of perceive() until the meter reaches `to` (or `max` s). */
function timeTo(foe, hero, to, max = 20) {
  let n = 0;
  while (foe.meter < to - 1e-9 && n < max * 60) {
    perceive(foe, hero, world, DT);
    n++;
  }
  return n / 60;
}

test("perception: range R = min(7, 1.5 + 4.5·L·zone) and the worked examples", () => {
  const R = (light) => sightRange(light, 1);
  assert.ok(Math.abs(R(L.walk) - 6.0) < 1e-9, "walk 6.0");
  assert.ok(Math.abs(R(L.run) - 6.9) < 1e-9, "run 6.9");
  assert.ok(Math.abs(R(L.cupMove) - 3.1) < 0.03, "sneak 3.1");
  assert.ok(Math.abs(R(L.cupStill) - 2.6) < 0.03, "still and cupped 2.6");
  assert.equal(sightRange(L.run, LAMP_ZONE), 7, "capped at 7 m");
  assert.equal(sightRange(L.burst, 1), 7);
  // A guttering flame is harder to see.
  assert.equal(lightEff(fakeHero(0, 1, 1)), 1);
  assert.ok(Math.abs(lightEff(fakeHero(0, 1, 1, { health: 0.25 })) - 0.7) < 1e-9);
  // Zones: the hedge's shadow, cover × 0.5 while cupped, a relit lamp's light.
  assert.equal(zoneAt(LEVEL1, null, -17, false), 0.7);
  assert.equal(zoneAt(LEVEL1, null, -17, true), 0.35);
  assert.equal(zoneAt(LEVEL1, null, -12, true), 0.7, "no cover there");
  assert.equal(zoneAt(LEVEL1, [{ x: 1, radius: 4, lit: true }], 2, false), LAMP_ZONE);
  assert.equal(zoneAt(LEVEL1, [{ x: 1, radius: 4, lit: false }], 2, false), 1);
  assert.equal(fillRate(7, 6, 1, 1, 1), 0, "out of range");
});

test("perception: sight only ahead; feel within 1 m behind", () => {
  const ahead = foeAt("laidout", 3, -1), behind = foeAt("laidout", 3, 1);
  const hero = fakeHero(0, L.walk, M.walk);
  perceive(ahead, hero, world, DT);
  perceive(behind, hero, world, DT);
  assert.equal(ahead.seen, true);
  assert.ok(ahead.meter > 0);
  assert.equal(behind.seen, false);
  assert.equal(behind.meter, 0, "3 m behind it: nothing");
  // Feel: 0.9 m behind, 0.5/s whatever the light.
  const close = foeAt("laidout", 0.9, 1);
  const dim = fakeHero(0, 0.08, M.still);
  assert.ok(Math.abs(timeTo(close, dim, 0.5) - 1.0) < 0.02, "0.5/s");
  const far = foeAt("laidout", 1.2, 1);
  perceive(far, dim, world, DT);
  assert.equal(far.meter, 0, "1.2 m behind is out of feel");
  // Sleepers only hear.
  const sleeper = foeAt("laidout", 0.5, 1, { kind: "sleep" });
  assert.equal(sleeper.awake, false);
  perceive(sleeper, fakeHero(0, L.walk, M.walk), world, DT);
  perceive(sleeper, fakeHero(1, L.walk, M.walk), world, DT);
  assert.equal(sleeper.meter, 0);
  // Hidden or gone: nothing.
  const watcher = foeAt("laidout", 1, -1);
  perceive(watcher, fakeHero(0, L.walk, M.walk, { hidden: true }), world, DT);
  perceive(watcher, fakeHero(0, L.walk, M.walk, { present: false }), world, DT);
  assert.equal(watcher.meter, 0);
});

test("perception: fill times (walk at 4 m hunts in 1.33 s; sneak at 2 m takes over 4.3 s)", () => {
  const walk = timeTo(foeAt("laidout", 4, -1), fakeHero(0, L.walk, M.walk), 1);
  assert.ok(Math.abs(walk - 1.333) <= 0.05, `walk at 4 m: ${walk} s`);
  const toSus = timeTo(foeAt("laidout", 4, -1), fakeHero(0, L.walk, M.walk), NUMBERS.alert.suspicious);
  assert.ok(Math.abs(toSus - 0.4) <= 0.03, `walk at 4 m to suspicious: ${toSus} s`);
  const sneak = timeTo(foeAt("laidout", 2, -1), fakeHero(0, L.cupMove, M.sneak, { cupped: true }), 1);
  assert.ok(sneak >= 4.3, `sneak at 2 m: ${sneak} s`);
  // Worked fills (design §6.3 table).
  const f = (d, light, zone, motion) => fillRate(d, sightRange(light, zone), light, zone, motion);
  assert.ok(Math.abs(f(4, L.walk, 1, M.walk) - 0.75) < 0.01);
  assert.ok(Math.abs(f(2, L.cupMove, 1, M.sneak) - 0.22) < 0.01);
  assert.ok(Math.abs(f(2, L.cupMove, 0.7, M.sneak) - 0.13) < 0.01);
  assert.ok(Math.abs(f(2, L.cupStill, 1, M.still) - 0.08) < 0.015);
  // The Thresher sees at ×0.8 and the Gleaner at ×0.6: at 4.5 m a walker is out of the Gleaner's sight.
  const g = foeAt("gleaner", 4.5, -1);
  perceive(g, fakeHero(0, L.walk, M.walk), world, DT);
  assert.equal(g.seen, false);
  const t = foeAt("thresher", 4.5, -1);
  perceive(t, fakeHero(0, L.walk, M.walk), world, DT);
  assert.equal(t.seen, true);
});

test("perception: face to face (within 1.2 m in front) it is suspicious at once and hunting within 0.5 s, cupped or not", () => {
  // Review B-R8: a cupped sneak walked straight up to a zombie's face and past it unseen.
  const S = NUMBERS.sense, A = NUMBERS.alert;
  for (const [d, hero] of [[1.0, fakeHero(0, L.cupMove, M.sneak, { cupped: true })], [S.face, fakeHero(0, L.cupStill, M.still, { cupped: true })]]) {
    const foe = foeAt("laidout", d, -1);
    perceive(foe, hero, world, DT);
    assert.ok(foe.meter >= A.suspicious, `${d} m: suspicious at once (${foe.meter})`);
    const t = timeTo(foe, hero, 1);
    assert.ok(t <= (1 - A.suspicious) / S.faceRate + 0.02 && t <= 0.5, `${d} m: hunting in ${t} s`);
  }
  // Behind it, or just outside the face distance, the rule doesn't apply: a cupped sneak at 2 m still takes over 4 s.
  const behind = foeAt("laidout", 1.0, 1);
  perceive(behind, fakeHero(0, L.cupMove, M.sneak, { cupped: true }), world, DT);
  assert.ok(behind.meter < A.suspicious);
  assert.ok(timeTo(foeAt("laidout", 2, -1), fakeHero(0, L.cupMove, M.sneak, { cupped: true }), 1) >= 4.3);
});

test("perception: hearing radii by gait, from his footfalls", () => {
  const radii = (setup, frames = 150) => {
    const sim = createSim({ level: FLAT, seed: 1 });
    sim.clearFoes();
    sim.teleport(0);
    const seen = new Set();
    for (let i = 0; i < frames; i++) {
      setup(sim.input, i);
      sim.step();
      sim.events.drain((e) => {
        if (e.type === "noise") seen.add(e.a);
      });
    }
    return [...seen].sort((a, b) => a - b);
  };
  const N = NUMBERS.noise;
  assert.deepEqual(radii((inp) => (inp.move = 1)), [N.walk]);
  assert.deepEqual(radii((inp) => {
    inp.move = 1;
    inp.run = true;
  }), [N.run]);
  assert.deepEqual(radii((inp) => {
    inp.move = 1;
    inp.cup = true;
  }), [N.sneak]);
  // A jump lands at 5 m, 2.5 m cupped (the cup comes back once he lets go and holds it again).
  assert.ok(radii((inp, i) => (inp.jump = i === 0)).includes(N.land));
  assert.deepEqual([N.sneak, N.walk, N.run, N.land, N.landCupped], [1.2, 3.5, 7, 5, 2.5]);
  // Footfall spacing: one walk noise per 0.79 m.
  const sim = createSim({ level: FLAT, seed: 1 });
  sim.clearFoes();
  sim.teleport(0);
  sim.input.move = 1;
  for (let i = 0; i < 600; i++) sim.step();
  const steps = sim.counts.noise, dist = sim.hero.x;
  assert.ok(Math.abs(dist / steps - NUMBERS.hero.stride.walk) < 0.02, `${dist / steps} m per footfall`);
});

test("perception: small noises cap at 0.64, loud ones set an investigate point", () => {
  const foe = foeAt("laidout", 2, -1);
  for (let i = 0; i < 20; i++) hear(foe, 0, NUMBERS.noise.walk, false);
  assert.ok(Math.abs(foe.meter - NUMBERS.noise.smallCap) < 1e-9, `${foe.meter}`);
  assert.equal(foe.loud, false);
  // k·(1 − d/r): a walk footfall 1.75 m away adds 0.25·0.5.
  const one = foeAt("laidout", 1.75, -1);
  hear(one, 0, 3.5, false);
  assert.ok(Math.abs(one.meter - 0.125) < 1e-9);
  assert.equal(hear(foeAt("laidout", 3.6, -1), 0, 3.5, false), false, "outside the radius");
  // Loud: past the cap, and an investigate point.
  hear(foe, 0.5, NUMBERS.noise.hit, true);
  assert.ok(foe.meter > NUMBERS.noise.smallCap);
  assert.equal(foe.loud, true);
  assert.equal(foe.loudX, 0.5);
  // In the sim the brain sends it searching to the point.
  const sim = createSim({ level: FLAT, seed: 1 });
  sim.clearFoes();
  sim.teleport(-10);
  const i = sim.spawn("laidout", 3, { facing: 1 });
  sim.noise(0, NUMBERS.noise.knockdown, true);
  sim.step();
  const f = sim.foes[i];
  assert.equal(f.alert, ALERT.SEARCHING);
  assert.equal(f.point, 0);
  for (let s = 0; s < 300; s++) sim.step();
  assert.ok(Math.abs(f.x) < 0.2, `walked to the point: ${f.x}`);
});

test("perception: decay after 1.5 s at 0.12/s; the Gleaner hears at ×1.5", () => {
  const foe = foeAt("laidout", 0, 1);
  hear(foe, 0.5, 3.5, false);
  const m0 = foe.meter;
  const gone = fakeHero(-20, L.walk, M.walk);
  for (let i = 0; i < 90; i++) perceive(foe, gone, world, DT);
  assert.equal(foe.meter, m0, "held for 1.5 s");
  for (let i = 0; i < 60; i++) perceive(foe, gone, world, DT);
  assert.ok(Math.abs(foe.meter - (m0 - NUMBERS.sense.decay)) < 0.005, `${foe.meter}`);
  // From 1 to 0 in about 8 s (after the 1.5 s hold).
  const full = foeAt("laidout", 0, 1);
  full.meter = 1;
  full.quiet = 0;
  const t = (() => {
    let n = 0;
    while (full.meter > 0 && n < 1200) {
      perceive(full, gone, world, DT);
      n++;
    }
    return n / 60;
  })();
  assert.ok(Math.abs(t - (1.5 + 1 / 0.12)) < 0.1, `${t} s`);
  // Ears: a walk footfall 4.5 m off reaches the Gleaner (5.25 m), not a Laid-Out.
  assert.equal(hear(foeAt("gleaner", 4.5, 1), 0, NUMBERS.noise.walk, false), true);
  assert.equal(hear(foeAt("laidout", 4.5, 1), 0, NUMBERS.noise.walk, false), false);
  assert.equal(FOES.gleaner.hearing, 1.5);
});

test("perception: what he shows (L and motion) follows his state", () => {
  const sim = createSim({ level: FLAT, seed: 1 });
  sim.clearFoes();
  sim.teleport(0);
  const run = (n, set) => {
    for (let i = 0; i < n; i++) {
      set(sim.input);
      sim.step();
    }
  };
  const reset = (inp) => {
    inp.move = 0;
    inp.run = inp.cup = false;
  };
  run(30, (inp) => {
    reset(inp);
    inp.move = 1;
  });
  assert.deepEqual([sim.hero.light, sim.hero.motion], [L.walk, M.walk]);
  run(30, (inp) => {
    reset(inp);
    inp.move = 1;
    inp.run = true;
  });
  assert.deepEqual([sim.hero.light, sim.hero.motion], [L.run, M.run]);
  run(60, (inp) => {
    reset(inp);
    inp.move = 1;
    inp.cup = true;
    inp.run = true; // cupping wins
  });
  assert.equal(sim.hero.cupped, true);
  assert.ok(Math.abs(sim.hero.vx - NUMBERS.hero.sneak) < 1e-9);
  assert.deepEqual([sim.hero.light, sim.hero.motion], [L.cupMove, M.sneak]);
  run(60, (inp) => {
    reset(inp);
    inp.cup = true;
  });
  assert.equal(sim.hero.state, HSTATE.IDLE);
  assert.deepEqual([sim.hero.light, sim.hero.motion], [L.cupStill, M.still]);
});
