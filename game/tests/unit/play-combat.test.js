// Hits both ways (game/web/js/play/combat.js with weapons.js, brain.js and hero.js; design.md
// §4.2–4.5, §5, §8.2): reach and once-per-swing, damage, the Crook, armour, the dodge's i-frames,
// the parry, the unparryable overhead, the grab and its shake, the Glean, the last ember, seeded
// luck, hit stop, bodies that don't block, passing a hunter, poise, knockback and barriers.

import assert from "node:assert/strict";
import { test } from "node:test";
import { NUMBERS, makeRng } from "../../web/js/play/rules.js";
import { FOE_FRAMES, HERO_FRAMES, HERO_TIMERS } from "../../web/js/play/frames.js";
import { HIT, WEAPONS, hitOutcome } from "../../web/js/play/weapons.js";
import { FOES } from "../../web/js/play/foes.js";
import { LEVEL1 } from "../../web/js/play/level.js";
import { createSim } from "../../web/js/play/sim.js";
import { ACT, isFree, react } from "../../web/js/play/brain.js";
import { HSTATE, STAFF_AT, heroInvulnerable } from "../../web/js/play/hero.js";

const H = HSTATE;
/** No luck: no crits, no stumbles (the luck tests use the real numbers). */
const CALM = structuredClone(NUMBERS);
CALM.luck.crit = 0;
CALM.luck.stumble = 0;
/** A flat open field; its lamp is far away and does not end the level. */
const FLAT = {
  lane: { ...LEVEL1.lane, minX: -50, maxX: 50 }, start: { x: 0, facing: 1 },
  lamps: [{ x: -45, z: -1, height: 1.95, radius: 4 }], posts: [], decoys: [], cover: [],
  zones: [{ from: -50, to: 50, light: 1 }], barriers: [], foes: [], end: { lamp: 0 },
};

function arena({ numbers = CALM, level = FLAT, seed = 1, staff = STAFF_AT.HAND } = {}) {
  const sim = createSim({ level, seed, numbers });
  sim.clearFoes();
  sim.teleport(0);
  sim.hero.staff = staff;
  sim.hero.facing = 1;
  return sim;
}
/** Steps the sim n times; `each(i)` sets the input before each step. Returns the events seen. */
function run(sim, n, each) {
  const seen = [];
  for (let i = 0; i < n; i++) {
    if (each) each(i);
    sim.step();
    sim.events.drain((e) => seen.push({ type: e.type, frame: e.frame, x: e.x, a: e.a, b: e.b }));
  }
  return seen;
}
const only = (events, type) => events.filter((e) => e.type === type);
/** An unaware guard with its back to him, already struck (so no ambush). */
function target(sim, key, x) {
  const f = sim.foes[sim.spawn(key, x, { facing: 1 })];
  f.struck = true;
  return f;
}
/** A full string (Jab, Sweep, Crook): Attack held until the Crook starts; stops after the Crook lands (or ends). */
function string(sim) {
  const seen = [];
  for (let i = 0; i < 140; i++) {
    sim.input.attack = (!(sim.hero.state === H.ATTACK && sim.hero.sub === 2) && sim.hero.state !== H.IDLE) || i === 0;
    sim.step();
    let crook = false;
    sim.events.drain((e) => {
      seen.push({ type: e.type, frame: e.frame, x: e.x, a: e.a, b: e.b });
      if (e.type === "hit" && sim.hero.sub === 2) crook = true;
    });
    if (crook || (i > 0 && sim.hero.state === H.IDLE)) break;
  }
  return seen;
}

test("combat: a hit inside reach lands, outside misses, once per swing per foe", () => {
  for (const [x, lands] of [[1.0, true], [0.3, true], [1.56, true], [1.6, false], [-1.0, false]]) {
    const sim = arena();
    const f = target(sim, "laidout", x);
    const ev = run(sim, 30, (i) => (sim.input.attack = i === 0));
    assert.equal(only(ev, "swing").length, 1);
    assert.equal(only(ev, "hit").length, lands ? 1 : 0, `foe at ${x}`);
    assert.equal(f.rot, lands ? 19 : 20);
    if (!lands) assert.equal(only(ev, "noise").some((e) => e.a === NUMBERS.noise.miss), true, "a miss is 4 m of noise");
    else assert.equal(only(ev, "noise").some((e) => e.a === NUMBERS.noise.hit && e.b === 1), true, "a hit is 9 m, loud");
  }
  // Two foes in the swing: each is struck once.
  const sim = arena();
  const a = target(sim, "laidout", 0.8), b = target(sim, "thresher", 1.2);
  const ev = run(sim, 30, (i) => (sim.input.attack = i === 0));
  assert.equal(only(ev, "hit").length, 2);
  assert.deepEqual([a.rot, b.rot], [19, 31]);
});

test("combat: damage 1/1/2; the Crook knocks down a Laid-Out but only staggers a Thresher", () => {
  for (const key of ["laidout", "thresher", "gleaner"]) {
    const sim = arena();
    const f = target(sim, key, 1.0);
    react(f, ACT.STAGGER, 600); // held still for the string (a staggering foe doesn't flinch out of it)
    const ev = string(sim);
    assert.deepEqual(only(ev, "swing").map((e) => e.a), [HIT.JAB, HIT.SWEEP, HIT.CROOK], key);
    assert.deepEqual(only(ev, "hit").map((e) => e.b), [1, 1, 2], `${key}: rot per hit`);
    assert.equal(f.rot, FOES[key].rot - 4);
    if (key === "thresher") {
      assert.equal(only(ev, "knockdown").length, 0);
      assert.equal(f.act, ACT.STAGGER);
      assert.equal(f.reactT, FOE_FRAMES.thresher.staggerCrook, "stagger 48 f");
    } else {
      assert.equal(only(ev, "knockdown").length, 1, `${key} knocked down`);
      assert.ok(f.act === ACT.FALL || f.act === ACT.DOWN);
    }
  }
  // The rules as data: a Thresher is knocked down only when open.
  const ctx = { crit: false, ambush: false, parried: false, downed: false, armoured: false, recovering: false, poised: false, staggered: false };
  const o = {};
  assert.equal(hitOutcome(WEAPONS.staff, HIT.CROOK, FOES.laidout, ctx, o).knockdown, true);
  assert.equal(hitOutcome(WEAPONS.staff, HIT.CROOK, FOES.thresher, ctx, o).knockdown, false);
  assert.equal(o.stagger, 48);
  assert.equal(hitOutcome(WEAPONS.staff, HIT.CROOK, FOES.thresher, { ...ctx, parried: true }, o).knockdown, true);
  assert.equal(hitOutcome(WEAPONS.staff, HIT.JAB, FOES.thresher, ctx, o).flinch, 0, "the Thresher never flinches");
  assert.equal(hitOutcome(WEAPONS.staff, HIT.SWEEP, FOES.laidout, ctx, o).flinch, 18);
  assert.equal(hitOutcome(WEAPONS.staff, HIT.JAB, FOES.gleaner, ctx, o).flinch, 21);
});

test("combat: armour windows ignore flinch (the hit still costs rot)", () => {
  // Hit at the start of the swipe's telegraph: it flinches (interrupted) and is pushed back.
  {
    const sim = arena();
    const f = sim.foes[sim.spawn("laidout", 0.9, { facing: -1, alert: "hunting" })];
    let flinched = false, push = 0;
    const ev = run(sim, 20, (i) => {
      sim.input.attack = i === 0;
      if (f.act === ACT.FLINCH) flinched = true;
      push = Math.max(push, f.push);
    });
    assert.equal(only(ev, "hit").length, 1);
    assert.ok(flinched || f.act === ACT.FLINCH, "interrupted");
    assert.ok(push > 0, "knocked back");
  }
  // Hit after its armour frame (18): no flinch, no push, and the swipe lands.
  {
    const sim = arena();
    const f = sim.foes[sim.spawn("laidout", 0.9, { facing: -1, alert: "hunting" })];
    let pressed = false, tAtHit = -1;
    const ev = run(sim, 60, () => {
      sim.input.attack = !pressed && f.act === ACT.TELEGRAPH && f.t === 11;
      if (sim.input.attack) pressed = true;
    });
    for (const e of only(ev, "hit")) tAtHit = e.frame;
    assert.ok(tAtHit > 0);
    assert.equal(f.rot, 19);
    assert.equal(only(ev, "hurt").length, 1, "the armoured swipe still hits him");
    assert.equal(f.poiseT, 0, "no flinch, no poise");
  }
});

test("combat: the dodge's i-frames (4–18) take him through a swipe whose active frames overlap", () => {
  const tel = FOE_FRAMES.laidout.swipe.telegraph;
  for (const dodge of [true, false]) {
    const sim = arena({ staff: STAFF_AT.SLUNG });
    const f = sim.foes[sim.spawn("laidout", 0.5, { facing: -1, alert: "hunting" })];
    let overlapped = 0, alwaysSafe = true;
    const ev = run(sim, 80, () => {
      sim.input.dodge = dodge && f.act === ACT.TELEGRAPH && f.t === tel - 6;
      const dx = sim.hero.x - f.x;
      if (f.act === ACT.ACTIVE && dx * f.facing >= -0.05 && dx * f.facing <= FOES.laidout.attacks[0].reach) {
        overlapped++;
        if (!heroInvulnerable(sim.hero)) alwaysSafe = false;
      }
    });
    if (dodge) {
      assert.ok(overlapped >= 2, `in reach on ${overlapped} active frames`);
      assert.ok(alwaysSafe, "i-frames on every one");
      assert.equal(only(ev, "hurt").length, 0);
      assert.equal(sim.hero.dodgeStreak, 1);
    } else assert.equal(only(ev, "hurt").length, 1, "the control is hit");
  }
  // The window itself.
  const sim = arena({ staff: STAFF_AT.SLUNG });
  const seen = [];
  run(sim, 30, (i) => {
    sim.input.dodge = i === 0;
    if (sim.hero.state === H.DODGE) seen.push([sim.hero.t, heroInvulnerable(sim.hero)]);
  });
  for (const [t, inv] of seen) assert.equal(inv, t >= 4 && t <= 18, `dodge frame ${t}`);
  assert.ok(Math.abs(sim.hero.x + NUMBERS.hero.dodge) < 1e-6, "a 1.6 m hop away from facing");
});

test("combat: a parry in its catch window (2–9) staggers 72 f and makes the next hit a crit", () => {
  const tel = FOE_FRAMES.laidout.swipe.telegraph;
  const sim = arena();
  const f = sim.foes[sim.spawn("laidout", 0.9, { facing: -1, alert: "hunting" })];
  let ev = run(sim, tel + 4, () => (sim.input.parry = f.act === ACT.TELEGRAPH && f.t === tel - 6));
  assert.equal(only(ev, "parry").length, 1);
  assert.equal(only(ev, "hurt").length, 0);
  assert.equal(f.act, ACT.STAGGER);
  assert.equal(f.reactT, 72);
  assert.equal(f.open, true);
  assert.ok(sim.hero.critT > HERO_TIMERS.critAfterParry - 10);
  assert.equal(sim.hero.state, H.PARRY);
  // The next hit is a crit: 2 rot, and a Jab crit knocks down.
  ev = run(sim, 30, () => (sim.input.attack = sim.hero.state === H.PARRY));
  assert.deepEqual(only(ev, "hit").map((e) => e.b), [2]);
  assert.equal(only(ev, "knockdown").length, 1);
  assert.equal(sim.hero.critT, 0, "spent");
  // Too early (his frame 12 on its first active frame): no catch, and the swipe lands.
  const late = arena();
  const g = late.foes[late.spawn("laidout", 0.9, { facing: -1, alert: "hunting" })];
  ev = run(late, tel + 10, () => (late.input.parry = g.act === ACT.TELEGRAPH && g.t === tel - 12));
  assert.equal(only(ev, "parry").length, 0);
  assert.equal(only(ev, "hurt").length, 1);
  assert.ok(Math.abs(late.hero.health - 0.75) < 1e-9);
  // Window edges: pressed n frames before its first active frame, he is on parry frame n − 1 then:
  // frames 2 and 9 catch, 1 and 10 do not.
  for (const [early, caught] of [[3, true], [10, true], [2, false], [11, false]]) {
    const s = arena();
    const z = s.foes[s.spawn("laidout", 0.9, { facing: -1, alert: "hunting" })];
    const e2 = run(s, tel + 6, () => (s.input.parry = z.act === ACT.TELEGRAPH && z.t === tel - early));
    assert.equal(only(e2, "parry").length, caught ? 1 : 0, `parry ${early} frames before`);
  }
});

test("combat: the Thresher's overhead cannot be parried; its shove can", () => {
  const T = FOE_FRAMES.thresher;
  const sim = arena();
  const f = sim.foes[sim.spawn("thresher", 1.1, { facing: -1, alert: "hunting" })];
  let ev = run(sim, T.overhead.telegraph + 12, () => (sim.input.parry = f.act === ACT.TELEGRAPH && f.t === T.overhead.telegraph - 6));
  assert.equal(f.def.attacks[0].key, "overhead");
  assert.equal(only(ev, "parry").length, 0);
  assert.deepEqual(only(ev, "hurt").map((e) => e.b), [0.45]);
  assert.equal(sim.hero.state, H.KNOCKED);
  const s2 = arena();
  const g = s2.foes[s2.spawn("thresher", 0.7, { facing: -1, alert: "hunting" })];
  let picked = null;
  ev = run(s2, T.shove.telegraph + 4, () => {
    if (g.act === ACT.TELEGRAPH) picked = g.def.attacks[g.attack].key;
    s2.input.parry = g.act === ACT.TELEGRAPH && g.t === T.shove.telegraph - 6;
  });
  assert.equal(picked, "shove", "the shove closer than 0.9 m");
  assert.equal(only(ev, "parry").length, 1);
  assert.equal(g.act, ACT.STAGGER);
  assert.equal(g.open, true, "open: a Crook now knocks it down");
});

test("combat: the grab, the 5-press shake, and the throw", () => {
  const grab = () => {
    const sim = arena({ staff: STAFF_AT.SLUNG });
    sim.hero.dodgeStreak = 2; // dodged twice in a row: the Laid-Out grabs at 1.1–1.3 m
    const f = sim.foes[sim.spawn("laidout", 1.2, { facing: -1, alert: "hunting" })];
    const ev = [];
    for (let i = 0; i < 90 && sim.hero.state !== H.GRABBED; i++) ev.push(...run(sim, 1));
    assert.equal(f.def.attacks[1].key, "grab");
    assert.equal(only(ev, "grab").length, 1);
    assert.equal(sim.hero.state, H.GRABBED);
    assert.equal(f.act, ACT.GRAB_HOLD);
    assert.ok(Math.abs(sim.hero.health - 0.9) < 1e-9, "0.10 on contact");
    return { sim, f };
  };
  {
    const { sim, f } = grab();
    let presses = 0;
    const ev = run(sim, 60, (i) => {
      sim.input.attack = i % 8 === 0 && presses < 5;
      if (sim.input.attack) presses++;
    });
    assert.equal(only(ev, "free").length, 1, "five presses shake him free");
    assert.ok(sim.hero.state === H.IDLE || sim.hero.state === H.MOVE);
    assert.equal(f.act, ACT.STAGGER);
    assert.equal(sim.hero.grabFoe, -1);
  }
  {
    // Presses too far apart (over 30 f) start the count again: thrown after 150 f.
    const { sim } = grab();
    const ev = run(sim, 170, (i) => (sim.input.attack = i % 40 === 0));
    assert.equal(only(ev, "free").length, 0);
    assert.equal(only(ev, "thrown").length, 1);
    assert.equal(sim.hero.state, H.KNOCKED);
    assert.ok(Math.abs(sim.hero.health - (1 - 0.1 - 5 * 0.08 - 0.15)) < 1e-9, `${sim.hero.health}`);
  }
});

test("combat: a parried Glean trips the Gleaner; a landed one costs 0.20 and starts its gnaw", () => {
  const G = FOE_FRAMES.gleaner.glean;
  {
    const sim = arena();
    const f = sim.foes[sim.spawn("gleaner", 1.9, { facing: -1, alert: "hunting" })];
    const ev = run(sim, G.telegraph + 6, () => (sim.input.parry = f.act === ACT.TELEGRAPH && f.t === G.telegraph - 6));
    assert.equal(f.attack, -1);
    assert.equal(only(ev, "parry").length, 1);
    assert.equal(only(ev, "knockdown").length, 1, "tripped");
    assert.ok(f.act === ACT.FALL || f.act === ACT.DOWN);
    assert.ok(f.x < 1.9 - 0.5, "it scuttled in");
  }
  {
    const sim = arena();
    const f = sim.foes[sim.spawn("gleaner", 1.9, { facing: -1, alert: "hunting" })];
    let gnawFrom = -1, recoverX = 0;
    const ev = run(sim, G.telegraph + G.active + G.recovery + 20, () => {
      if (f.act === ACT.RECOVER && f.t === 0) recoverX = f.x;
      if (f.act === ACT.GNAW && gnawFrom < 0) gnawFrom = sim.frame;
    });
    assert.deepEqual(only(ev, "glean").map((e) => e.b), [0.2]);
    assert.ok(Math.abs(sim.hero.health - 0.8) < 1e-9);
    assert.ok(gnawFrom > 0, "it gnaws after the recovery");
    assert.equal(f.reactT, G.gnaw);
    assert.ok(f.x - recoverX > 1.0, `hopped back ${f.x - recoverX} m`);
  }
});

test("combat: the last ember, once per lit lamp", () => {
  const swipeAt = (sim) => {
    const f = sim.foes[sim.spawn("laidout", sim.hero.x + 0.9, { facing: -1, alert: "hunting" })];
    const ev = run(sim, 60, () => {});
    f.active = false;
    return ev;
  };
  const sim = arena({ staff: STAFF_AT.SLUNG });
  sim.setHealth(0.2);
  let ev = swipeAt(sim);
  assert.equal(only(ev, "ember").length, 1);
  assert.ok(Math.abs(sim.hero.health - NUMBERS.health.ember) < 1e-9, "left at 0.05");
  assert.ok(sim.hero.iframes > HERO_TIMERS.emberIframes - 70);
  assert.equal(sim.hero.emberReady, false);
  // A lamp lit gives it back.
  sim.lightLamp(0);
  assert.equal(sim.hero.emberReady, true);
  sim.hero.iframes = 0;
  sim.setHealth(0.2);
  ev = swipeAt(sim);
  assert.equal(only(ev, "ember").length, 1);
  // Spent: the next blow puts the flame out.
  sim.hero.iframes = 0;
  sim.teleport(0);
  ev = swipeAt(sim);
  assert.equal(only(ev, "death").length, 1);
  assert.equal(sim.hero.state, H.HEAP);
  assert.equal(sim.hero.staff, STAFF_AT.DROPPED);
});

test("combat: in a grab the last ember's 90 f hold the grip's drain off: time to shake free", () => {
  // Grabbed at 0.12: the contact leaves 0.02 and the first tick (30 f) would put the flame out,
  // so the ember fires there. Its i-frames stop the next ticks (review A-R5: he died one tick,
  // 30 f, after it).
  const grabbed = () => {
    const sim = arena({ staff: STAFF_AT.SLUNG });
    sim.hero.dodgeStreak = 2;
    sim.setHealth(0.12);
    sim.spawn("laidout", 1.2, { facing: -1, alert: "hunting" });
    for (let i = 0; i < 90 && sim.hero.state !== H.GRABBED; i++) run(sim, 1);
    assert.equal(sim.hero.state, H.GRABBED);
    return sim;
  };
  {
    // No presses: the ember, then 90 f of grip with no drain before the next tick takes him.
    const sim = grabbed();
    const ev = run(sim, 200);
    const ember = only(ev, "ember"), death = only(ev, "death");
    assert.equal(ember.length, 1);
    assert.equal(death.length, 1);
    assert.ok(death[0].frame - ember[0].frame >= HERO_TIMERS.emberIframes, `died ${death[0].frame - ember[0].frame} f after the ember`);
  }
  {
    // Five presses after the ember shake him free with the ember's flame left.
    const sim = grabbed(), ev = [];
    let emberAt = -1, presses = 0;
    for (let i = 0; i < 160; i++) {
      sim.input.attack = emberAt >= 0 && presses < 5 && (sim.frame - emberAt) % 8 === 1;
      if (sim.input.attack) presses++;
      ev.push(...run(sim, 1));
      if (emberAt < 0 && only(ev, "ember").length) emberAt = sim.frame;
    }
    assert.equal(only(ev, "free").length, 1, "shaken free");
    assert.equal(only(ev, "death").length, 0);
    assert.ok(Math.abs(sim.hero.health - NUMBERS.health.ember) < 1e-9, `left at the ember's flame (${sim.hero.health})`);
  }
});

test("combat: seeded luck: crit 10% and stumble 8% within ±2% over 10k rolls; a seed replays exactly", () => {
  for (const seed of [1, 7, 12345]) {
    const rng = makeRng(seed);
    let crit = 0, stumble = 0;
    for (let i = 0; i < 10000; i++) {
      const r = rng.next();
      assert.ok(r >= 0 && r < 1);
      if (r < NUMBERS.luck.crit) crit++;
      if (r < NUMBERS.luck.stumble) stumble++;
    }
    assert.ok(Math.abs(crit / 10000 - 0.1) <= 0.02, `seed ${seed}: crit ${crit / 100}%`);
    assert.ok(Math.abs(stumble / 10000 - 0.08) <= 0.02, `seed ${seed}: stumble ${stumble / 100}%`);
  }
  // In the sim: stumbles over many swipes come at about 8%.
  const sim = arena({ numbers: NUMBERS, staff: STAFF_AT.SLUNG, seed: 5 });
  sim.hero.iframes = 1e9;
  const f = sim.foes[sim.spawn("laidout", 0.9, { facing: -1, alert: "hunting" })];
  let attacks = 0;
  for (let i = 0; i < 60 * 600; i++) {
    sim.hero.iframes = 1e9;
    const before = f.act;
    sim.step();
    if (f.act === ACT.TELEGRAPH && before !== ACT.TELEGRAPH) attacks++;
  }
  sim.events.drain(() => {});
  const rate = sim.counts.stumble / attacks;
  assert.ok(attacks > 150 && Math.abs(rate - 0.08) < 0.04, `${sim.counts.stumble} stumbles in ${attacks} swipes`);
  // The same seed and inputs replay the same events.
  const replay = (seed) => {
    const s = createSim({ seed });
    const out = [];
    for (let i = 0; i < 1500; i++) {
      s.input.move = 1;
      s.input.attack = i % 50 === 0;
      s.step();
      s.events.drain((e) => out.push(`${e.frame}:${e.type}:${e.a}`));
    }
    return out.join(",");
  };
  assert.equal(replay(3), replay(3));
});

test("combat: hit stop is 3 f per hit and 5 f on the Crook, and only the struck foe freezes", () => {
  const sim = arena();
  const f = target(sim, "laidout", 1.0);
  react(f, ACT.STAGGER, 600);
  const walker = sim.foes[sim.spawn("thresher", 10, { facing: 1, route: { kind: "patrol", from: 5, to: 20, wait: [1, 1] } })];
  const stops = [];
  let walkerMoved = true;
  run(sim, 140, () => {
    sim.input.attack = !(sim.hero.state === H.ATTACK && sim.hero.sub === 2) && sim.hero.state !== H.IDLE || sim.frame < 2;
    if (f.frozen > 0) {
      walkerMoved &&= walker.frozen === 0;
      stops.push([f.frozen, sim.hero.frozen, sim.hitStop]);
    }
  });
  // The first frozen frame after each hit.
  const starts = stops.filter((s, i) => i === 0 || stops[i - 1][0] <= s[0]).map((s) => s[0]);
  assert.deepEqual(starts, [3, 3, 5], "Jab 3, Sweep 3, Crook 5");
  assert.ok(walkerMoved, "the other foe never froze");
  assert.ok(stops.every((s) => s[1] === s[0] && s[2] === s[0]), "he freezes with it; sim.hitStop shows it");
  // While frozen neither he nor it moves on; the walker does.
  const s2 = arena();
  const g = target(s2, "laidout", 1.0);
  const w = s2.foes[s2.spawn("thresher", 10, { facing: 1, route: { kind: "patrol", from: 5, to: 20, wait: [1, 1] } })];
  run(s2, 9, (i) => (s2.input.attack = i === 0));
  assert.equal(g.frozen, 3);
  const [gx, gt, ht, wx] = [g.x, g.t, s2.hero.t, w.x];
  run(s2, 2);
  assert.deepEqual([g.x, g.t, s2.hero.t], [gx, gt, ht]);
  assert.ok(w.x > wx, "the walker kept walking");
});

test("combat: bodies don't block; passing a free hunter starts its attack that frame", () => {
  // He walks straight through a sleeper's x.
  {
    const sim = arena({ staff: STAFF_AT.SLUNG });
    const f = sim.foes[sim.spawn("laidout", 2, { facing: 1, route: { kind: "sleep" } })];
    const ev = run(sim, 60 * 4, () => (sim.input.move = 1));
    assert.ok(sim.hero.x > 4, `walked to ${sim.hero.x}`);
    assert.equal(only(ev, "hurt").length, 0);
    assert.equal(f.act, ACT.SLEEP);
  }
  // Running at a hunter: the frame he comes within its reach, it starts its attack.
  for (const key of ["laidout", "thresher", "gleaner"]) {
    const sim = arena({ staff: STAFF_AT.SLUNG });
    const f = sim.foes[sim.spawn(key, 6, { facing: -1, alert: "hunting" })];
    let checked = false;
    for (let i = 0; i < 300 && !checked; i++) {
      sim.input.move = 1;
      sim.input.run = true;
      const fx = f.x, act = f.act;
      sim.step();
      if (!isFree(act)) continue;
      const d = Math.abs(sim.hero.x - fx);
      // The first attack he meets running in: the Swipe (1.1 m), the Overhead (1.2 m), the Glean (from 2.6 m).
      const reach = { laidout: 1.1, thresher: 1.2, gleaner: 2.6 }[key];
      if (d <= reach) {
        assert.equal(f.act, ACT.TELEGRAPH, `${key}: attacks the frame he is in reach (d ${d.toFixed(2)})`);
        assert.equal(f.t, 0);
        checked = true;
      }
    }
    assert.ok(checked, `${key}: he came within its reach`);
  }
});

test("combat: poise, knockback only on interrupt, no flinch out of a stagger", () => {
  // A string into a free Laid-Out: the Jab flinches it; within the poise the Sweep and Crook don't
  // flinch or knock it down, and don't push it.
  {
    const sim = arena();
    const f = sim.foes[sim.spawn("laidout", 1.0, { facing: -1, alert: "hunting" })];
    f.cool[0] = f.cool[1] = 1e6; // no attacks of its own
    const acts = [];
    const ev = run(sim, 140, () => {
      sim.input.attack = !(sim.hero.state === H.ATTACK && sim.hero.sub === 2) && sim.hero.state !== H.IDLE || sim.frame < 2;
      acts.push(f.act);
    });
    assert.deepEqual(only(ev, "hit").map((e) => e.b), [1, 1, 2]);
    assert.equal(only(ev, "knockdown").length, 0, "poised: the Crook does not knock it down");
    assert.ok(acts.includes(ACT.FLINCH));
  }
  // The rules as data.
  const base = { crit: false, ambush: false, parried: false, downed: false, armoured: false, recovering: false, poised: false, staggered: false };
  const o = {};
  hitOutcome(WEAPONS.staff, HIT.JAB, FOES.laidout, base, o);
  assert.deepEqual([o.flinch, o.knockback], [15, 0.25], "a flinch pushes");
  hitOutcome(WEAPONS.staff, HIT.JAB, FOES.laidout, { ...base, armoured: true }, o);
  assert.deepEqual([o.flinch, o.knockback, o.rot], [0, 0, 1], "armour holds its ground");
  hitOutcome(WEAPONS.staff, HIT.JAB, FOES.thresher, base, o);
  assert.deepEqual([o.flinch, o.knockback], [0, 0], "a heavy body holds its ground");
  hitOutcome(WEAPONS.staff, HIT.CROOK, FOES.laidout, { ...base, poised: true }, o);
  assert.deepEqual([o.knockdown, o.knockback], [false, 0], "poised");
  hitOutcome(WEAPONS.staff, HIT.CROOK, FOES.laidout, { ...base, poised: true, parried: true }, o);
  assert.equal(o.knockdown, true, "open beats poise");
  hitOutcome(WEAPONS.staff, HIT.JAB, FOES.laidout, { ...base, recovering: true }, o);
  assert.equal(o.flinch, 0, "committed to its recovery");
  hitOutcome(WEAPONS.staff, HIT.CROOK, FOES.laidout, { ...base, recovering: true }, o);
  assert.equal(o.knockdown, true, "a knockdown still lands in the recovery");
  hitOutcome(WEAPONS.staff, HIT.SWEEP, FOES.gleaner, { ...base, staggered: true }, o);
  assert.deepEqual([o.flinch, o.knockback], [0, 0], "a stagger runs on");
  // The cooldown starts when the attack goes active, so an interrupted recovery doesn't skip it.
  const sim = arena({ staff: STAFF_AT.SLUNG });
  const f = sim.foes[sim.spawn("laidout", 0.9, { facing: -1, alert: "hunting" })];
  run(sim, FOE_FRAMES.laidout.swipe.telegraph + 2);
  const sw = FOE_FRAMES.laidout.swipe;
  assert.ok(f.cool[0] >= sw.active + sw.recovery + sw.cooldown - 4, `${f.cool[0]}`);
});

test("combat: no hit crosses a closed barrier, either way", () => {
  const FENCED = { ...FLAT, barriers: [{ x: 0.6, kind: "fence", height: 0.8 }] };
  const sim = arena({ level: FENCED });
  const f = target(sim, "laidout", 1.0);
  let ev = run(sim, 30, (i) => (sim.input.attack = i === 0));
  assert.equal(only(ev, "swing").length, 1);
  assert.equal(only(ev, "hit").length, 0, "his swing stops at the fence");
  assert.equal(f.rot, 20);
  // A hunter across the fence climbs it instead of swinging through it.
  const s2 = arena({ level: FENCED, staff: STAFF_AT.SLUNG });
  const g = s2.foes[s2.spawn("laidout", 1.0, { facing: -1, alert: "hunting" })];
  let climbed = false, attackedAcross = false;
  ev = run(s2, 60 * 3, () => {
    if (g.act === ACT.CLIMB) climbed = true;
    if (g.act === ACT.TELEGRAPH && g.x > 0.6) attackedAcross = true;
  });
  assert.ok(climbed, "it climbs the fence");
  assert.equal(attackedAcross, false);
  // Once over, it fights.
  assert.ok(g.x < 0.6);
  // An open gate lets the hits through.
  const GATED = { ...FLAT, barriers: [{ x: 0.6, kind: "gate", height: 1.4, lift: 2.5 }] };
  const s3 = arena({ level: GATED });
  s3.openGate(0);
  const h = target(s3, "laidout", 1.0);
  ev = run(s3, 30, (i) => (s3.input.attack = i === 0));
  assert.equal(only(ev, "hit").length, 1);
  assert.equal(h.rot, 19);
  // The frame data the hit checks read.
  assert.deepEqual(HERO_FRAMES.jab.windows.active, [8, 11]);
});
