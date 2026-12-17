// Stook's state machine (game/web/js/play/hero.js; design.md §2.6, §4): the string's chains and
// cancels, the 8 f input buffer, the cup, the draw-strike, the plant, where the staff is in every
// state, what the view is told to play, lamps, death and relight, and the level's end.

import assert from "node:assert/strict";
import { test } from "node:test";
import { NUMBERS } from "../../web/js/play/rules.js";
import { HERO_FRAMES as HF, HERO_TIMERS as HT } from "../../web/js/play/frames.js";
import { LEVEL1 } from "../../web/js/play/level.js";
import { createSim } from "../../web/js/play/sim.js";
import { ACT, ALERT } from "../../web/js/play/brain.js";
import { HSTATE as H, STAFF_AT, SUB, OWN_POST, heroPresentation, hitHero, knockHero, grabHero, damageHero } from "../../web/js/play/hero.js";

const FLAT = {
  lane: { ...LEVEL1.lane, minX: -50, maxX: 50 }, start: { x: 0, facing: 1 },
  lamps: [{ x: -45, z: -1, height: 1.95, radius: 4 }, { x: 20, z: -1, height: 1.95, radius: 4 }], posts: [], decoys: [], cover: [],
  zones: [{ from: -50, to: 50, light: 1 }], barriers: [], foes: [], end: { lamp: 0 },
};
const CALM = structuredClone(NUMBERS);
CALM.luck.crit = 0;
CALM.luck.stumble = 0;

function arena({ drawn = false, x = 0, seed = 1 } = {}) {
  const sim = createSim({ level: FLAT, seed, numbers: CALM });
  sim.clearFoes();
  sim.teleport(x);
  if (drawn) sim.hero.staff = STAFF_AT.HAND;
  return sim;
}
function steps(sim, n, each) {
  for (let i = 0; i < n; i++) {
    if (each) each(i);
    sim.step();
    sim.events.drain(() => {});
  }
}
function until(sim, cond, n = 600, each) {
  for (let i = 0; i < n; i++) {
    if (cond()) return i;
    if (each) each(i);
    sim.step();
    sim.events.drain(() => {});
  }
  return n;
}
/** Press `key` this step and step once. */
function press(sim, key) {
  sim.input[key] = true;
  sim.step();
  sim.events.drain(() => {});
}
/** Step until the hero is in `state` with t === tt (in the current move). */
function toT(sim, state, tt) {
  until(sim, () => sim.hero.state === state && sim.hero.t === tt, 400);
  assert.equal(sim.hero.state, state);
  assert.equal(sim.hero.t, tt);
}

test("hero: the string chains on a press from the active frames to the chain window's end, at the chain frame", () => {
  const sim = arena({ drawn: true });
  press(sim, "attack");
  assert.deepEqual([sim.hero.state, sim.hero.sub, sim.hero.t], [H.ATTACK, 0, 0]);
  toT(sim, H.ATTACK, 10);
  press(sim, "attack"); // jab t 11
  toT(sim, H.ATTACK, 14);
  sim.step();
  assert.deepEqual([sim.hero.sub, sim.hero.t], [1, 0], "the Sweep starts at the Jab's 15");
  toT(sim, H.ATTACK, 11);
  press(sim, "attack"); // sweep t 12
  until(sim, () => sim.hero.sub === 2);
  // Jab 15 + Sweep 18 + Crook 43: 76 f with chains (99 f is the sum of totals).
  until(sim, () => sim.hero.state !== H.ATTACK, 100);
  assert.equal(sim.frame, 1 + 15 + 18 + HF.crook.total);
  assert.equal(sim.hero.state, H.IDLE);
  // No second press: the Jab plays out (26 f).
  const s2 = arena({ drawn: true });
  press(s2, "attack");
  until(s2, () => s2.hero.state !== H.ATTACK, 100);
  assert.equal(s2.frame, 1 + HF.jab.total);
  // A press in the Jab's startup (t 3) stays in the buffer until the active frames and chains;
  // one at t 0 has run out by then.
  for (const [at, chains] of [[1, true], [0, false]]) {
    const s3 = arena({ drawn: true });
    press(s3, "attack");
    if (at > 0) toT(s3, H.ATTACK, at);
    if (at > 0) press(s3, "attack");
    until(s3, () => s3.hero.state !== H.ATTACK || s3.hero.sub > 0, 100);
    assert.equal(s3.hero.state === H.ATTACK && s3.hero.sub === 1, chains, `press at ${at + 1}`);
  }
  // A press after the chain window closes (Jab 25) starts a new string after the Jab ends instead.
  const s4 = arena({ drawn: true });
  press(s4, "attack");
  toT(s4, H.ATTACK, 25);
  press(s4, "attack");
  until(s4, () => s4.hero.state !== H.ATTACK || s4.hero.sub > 0, 10);
  assert.equal(s4.hero.state, H.IDLE);
  s4.step();
  assert.deepEqual([s4.hero.state, s4.hero.sub], [H.ATTACK, 0], "a fresh Jab from the buffer");
});

test("hero: cancels: Dodge from the Jab's 12, the Crook's 26; Attack from the dodge's 22", () => {
  for (const [sub, from] of [[0, 12], [1, 14], [2, 26]]) {
    const sim = arena({ drawn: true });
    sim.hero.state = H.ATTACK;
    sim.hero.sub = sub;
    sim.hero.t = 0;
    toT(sim, H.ATTACK, from - 2);
    press(sim, "dodge"); // from − 1: buffered
    assert.equal(sim.hero.state, H.ATTACK);
    sim.step();
    assert.deepEqual([sim.hero.state, sim.hero.t], [H.DODGE, 0], `dodge out of ${sub} at ${from}`);
  }
  const sim = arena({ drawn: true });
  press(sim, "dodge");
  assert.equal(sim.hero.state, H.DODGE);
  toT(sim, H.DODGE, 20);
  press(sim, "attack");
  assert.equal(sim.hero.state, H.DODGE);
  sim.step();
  assert.deepEqual([sim.hero.state, sim.hero.t], [H.ATTACK, 0], "attack out of the dodge at 22");
});

test("hero: inputs are buffered 8 f (a press counts on its own step and the 7 after)", () => {
  // A light hit: stun 0–18, anything from 19.
  for (const [at, starts] of [[12, true], [11, false]]) {
    const sim = arena({ drawn: true });
    hitHero(sim.hero, sim, -1, 0);
    toT(sim, H.HIT, at - 1);
    press(sim, "dodge"); // the press lands on t = at
    until(sim, () => sim.hero.state !== H.HIT, 30);
    assert.equal(sim.hero.state === H.DODGE, starts, `dodge pressed at hit t ${at}`);
    if (starts) assert.equal(sim.frame, at + 7, "it starts on the first frame it may (19)");
  }
  assert.equal(HT.buffer, 8);
  // In the hit stop the hero is frozen; a press there is kept until he moves again.
  const sim = arena({ drawn: true });
  sim.hero.frozen = 12;
  press(sim, "attack");
  steps(sim, 11);
  assert.equal(sim.hero.state, H.IDLE);
  sim.step();
  assert.equal(sim.hero.state, H.ATTACK);
  // A Hands tap is kept the same way: tapped in the hit stop beside a dark lamp, he lights it
  // when the stop ends (review A-R7: the tap used to be lost).
  const l = arena({ x: 19.5 });
  l.hero.frozen = 5;
  l.input.handsDown = l.input.handsUp = true;
  steps(l, 1);
  until(l, () => l.hero.state !== H.IDLE, 12);
  assert.equal(l.hero.state, H.LIGHT);
  // Its buffer is the same 8 f: a tap 9 f before he can act is gone.
  const g = arena({ x: 19.5 });
  g.hero.frozen = 9;
  g.input.handsDown = g.input.handsUp = true;
  steps(g, 20);
  assert.equal(g.hero.state, H.IDLE);
});

test("hero: the cup forces sneak speed and drops on draw, jump, dodge, plant and a hit; no cup or run while drawn", () => {
  const H_ = NUMBERS.hero;
  const sim = arena();
  sim.input.cup = true;
  sim.input.run = true; // cupping wins
  sim.input.move = 1;
  steps(sim, 120);
  assert.ok(sim.hero.cupped);
  assert.ok(Math.abs(sim.hero.vx - H_.sneak) < 1e-9, `sneak ${sim.hero.vx}`);
  assert.equal(sim.hero.running, false);
  sim.input.run = false;
  const breaks = {
    draw: (s) => press(s, "staff"),
    jump: (s) => press(s, "jump"),
    dodge: (s) => press(s, "dodge"),
    plant: (s) => {
      s.input.move = 0;
      s.input.handsHeld = true;
      press(s, "handsDown");
      until(s, () => s.hero.state === H.PLANT, 30);
    },
    hit: (s) => hitHero(s.hero, s, -1, 0),
  };
  for (const [name, f] of Object.entries(breaks)) {
    for (const latch of [false, true]) {
      const s = arena();
      if (latch) press(s, "cupToggle");
      else s.input.cup = true;
      s.input.move = 1;
      steps(s, 30);
      assert.ok(s.hero.cupped, `${name}: cupped first`);
      f(s);
      steps(s, 2);
      assert.equal(s.hero.cupped, false, `${name} drops the cup (${latch ? "latched" : "held"})`);
      if (latch) assert.equal(s.hero.cupLatch, false, `${name}: the latch is off`);
      s.input.handsHeld = false;
      s.input.move = 0;
      until(s, () => s.hero.state === H.IDLE || s.hero.state === H.MOVE, 200);
      if (!latch && name !== "plant" && s.hero.staff !== STAFF_AT.HAND) {
        steps(s, 5);
        assert.equal(s.hero.cupped, false, `${name}: still held, still broken until let go`);
        s.input.cup = false;
        s.step();
        s.input.cup = true;
        s.step();
        assert.ok(s.hero.cupped, `${name}: let go and cup again`);
      }
    }
  }
  // Drawn: no cup, no run, 1.2 m/s.
  const d = arena({ drawn: true });
  d.input.cup = true;
  d.input.run = true;
  d.input.move = 1;
  steps(d, 120);
  assert.equal(d.hero.cupped, false);
  assert.equal(d.hero.running, false);
  assert.ok(Math.abs(d.hero.vx - H_.drawn) < 1e-9);
  // Running: 3.4 m/s, and Staff does nothing at a run.
  const r = arena();
  r.input.run = true;
  r.input.move = 1;
  steps(r, 120);
  assert.ok(Math.abs(r.hero.vx - H_.run) < 1e-9);
  press(r, "staff");
  assert.equal(r.hero.state, H.MOVE);
});

test("hero: draw-strike: Attack with the staff slung draws into a Jab (27 f, in hand at 12, noise 2 m)", () => {
  const sim = arena();
  const noises = [];
  sim.input.attack = true;
  sim.step();
  sim.events.drain((e) => e.type === "noise" && noises.push(e.a));
  assert.deepEqual([sim.hero.state, sim.hero.sub], [H.DRAW, SUB.DRAW_STRIKE]);
  assert.deepEqual(noises, [NUMBERS.noise.draw]);
  const out = heroPresentation(sim.hero, {});
  assert.equal(out.clip, "drawStrike");
  assert.equal(out.armFade, 0.1);
  toT(sim, H.DRAW, 11);
  assert.equal(sim.hero.staff, STAFF_AT.SLUNG);
  sim.step();
  assert.equal(sim.hero.staff, STAFF_AT.HAND);
  until(sim, () => sim.hero.state !== H.DRAW, 40);
  assert.deepEqual([sim.hero.state, sim.hero.sub, sim.hero.t], [H.ATTACK, 0, 0]);
  assert.equal(sim.frame, HF.drawStrike.total + 1);
  // Staff (not Attack): a plain draw (33 f) to the guard; Staff again stows (36 f).
  const s2 = arena();
  press(s2, "staff");
  until(s2, () => s2.hero.state !== H.DRAW, 50);
  assert.deepEqual([s2.hero.state, s2.hero.staff, s2.frame], [H.IDLE, STAFF_AT.HAND, HF.draw.total + 1]);
  press(s2, "staff");
  assert.equal(s2.hero.state, H.STOW);
  until(s2, () => s2.hero.state !== H.STOW, 50);
  assert.equal(s2.hero.staff, STAFF_AT.SLUNG);
});

test("hero: plant timings: hold Hands 12 f, then plant → climb → hook in 87 f stowed, 72 f drawn", () => {
  for (const drawn of [false, true]) {
    const sim = arena({ drawn });
    let plantAt = -1, thunk = -1, postedAt = -1, i = 0;
    until(sim, () => sim.hero.state === H.POSTED, 300, () => {
      sim.input.handsDown = i++ === 0;
      sim.input.handsHeld = true;
      if (plantAt < 0 && sim.hero.state === H.PLANT) plantAt = sim.frame;
      if (thunk < 0 && sim.hero.staff === STAFF_AT.PLANTED) thunk = sim.frame - plantAt;
    });
    postedAt = sim.frame;
    assert.equal(plantAt, HT.handsHold, "the hold");
    assert.equal(thunk, drawn ? HF.plantDrawn.marks.thunk : HF.plantStowed.marks.thunk);
    assert.equal(postedAt - plantAt, drawn ? 72 : 87);
    assert.equal(sim.hero.post, OWN_POST);
    assert.equal(sim.hero.staff, STAFF_AT.PLANTED);
    assert.ok(Math.abs(sim.hero.staffZ - LEVEL1.lane.post) < 1e-9);
    assert.equal(sim.hero.plantedDrawn, drawn);
  }
  // Moving during the plant cancels it with the staff in his hand.
  const sim = arena();
  sim.input.handsHeld = true;
  press(sim, "handsDown");
  until(sim, () => sim.hero.state === H.PLANT, 30);
  steps(sim, 5);
  sim.input.move = 1;
  sim.step();
  assert.equal(sim.hero.state, H.MOVE);
  assert.equal(sim.hero.staff, STAFF_AT.HAND);
});

test("hero: where the staff is, state by state (design §2.6)", () => {
  // Slung through a slung knockdown; in hand through a drawn one; as it was through a grab and a light hit.
  for (const drawn of [false, true]) {
    const want = drawn ? STAFF_AT.HAND : STAFF_AT.SLUNG;
    const sim = arena({ drawn });
    knockHero(sim.hero, sim, -1, 0.5);
    let ok = true;
    until(sim, () => sim.hero.state !== H.KNOCKED, 200, () => (ok &&= sim.hero.staff === want));
    assert.ok(ok && sim.hero.staff === want, `knocked down ${drawn ? "drawn" : "slung"}`);
    const g = arena({ drawn });
    const z = g.foes[g.spawn("laidout", 0.6, { facing: -1, alert: "hunting" })];
    grabHero(g.hero, g, z.index);
    steps(g, 20);
    assert.equal(g.hero.staff, want, "grabbed: as it was");
    const h = arena({ drawn });
    hitHero(h.hero, h, -1, 0.25);
    until(h, () => h.hero.state !== H.HIT, 40, () => assert.equal(h.hero.staff, want));
    // A dodge: slung stays slung (arms free), drawn stays in hand.
    const d = arena({ drawn });
    press(d, "dodge");
    until(d, () => d.hero.state !== H.DODGE, 40, () => assert.equal(d.hero.staff, want));
    assert.equal(heroPresentation(d.hero, {}).staff, want);
  }
  // Death: DROPPED, flat beside him; relight: SLUNG.
  const sim = arena({ drawn: true });
  sim.hero.emberReady = false;
  damageHero(sim.hero, sim, 2, -1);
  assert.equal(sim.hero.state, H.HEAP);
  assert.equal(sim.hero.staff, STAFF_AT.DROPPED);
  assert.ok(Math.abs(sim.hero.staffX - (sim.hero.x + 0.35)) < 1e-9);
  until(sim, () => sim.hero.state === H.RELIGHT, 400, () => assert.equal(sim.hero.staff, STAFF_AT.DROPPED));
  assert.equal(sim.hero.staff, STAFF_AT.SLUNG);
  // Lighting a lamp: SLUNG → HAND at the dip (30) → SLUNG at the snuff (84).
  const l = arena({ x: 19.5 });
  l.input.handsHeld = true;
  press(l, "handsDown");
  assert.equal(l.hero.state, H.LIGHT);
  const seen = [];
  let last = -1;
  until(l, () => l.hero.state !== H.LIGHT, 120, () => {
    if (last !== l.hero.staff) seen.push((last = l.hero.staff), l.hero.t);
  });
  assert.deepEqual(seen, [STAFF_AT.SLUNG, 0, STAFF_AT.HAND, HF.lightLamp.marks.dip, STAFF_AT.SLUNG, HF.lightLamp.marks.snuff]);
  // A hit while lighting leaves it where the clip has it: in his hand only from the dip to the
  // snuff (review A-R6: a hit after the snuff left the re-slung staff in his hand).
  const { dip, snuff } = HF.lightLamp.marks;
  for (const tt of [10, dip, 40, snuff - 1, snuff + 2, 90]) {
    const s = arena({ x: 19.5 });
    s.input.handsHeld = true;
    press(s, "handsDown");
    toT(s, H.LIGHT, tt);
    hitHero(s.hero, s, -1, 0.3);
    assert.equal(s.hero.staff, tt >= dip && tt < snuff ? STAFF_AT.HAND : STAFF_AT.SLUNG, `hit at the lamp's t ${tt}`);
  }
  // At a gate with it drawn he slings it first (the stow), then lifts while Hands is held; let go
  // during the stow and he only slings it (review A-R2: the lift used to start with it in hand).
  const GATED = { ...FLAT, barriers: [{ x: 0.5, kind: "gate", height: 1.4, lift: 2.5 }] };
  for (const hold of [true, false]) {
    const g = createSim({ level: GATED, seed: 1, numbers: CALM });
    g.clearFoes();
    g.teleport(0);
    g.hero.staff = STAFF_AT.HAND;
    g.input.handsHeld = true;
    press(g, "handsDown");
    assert.deepEqual([g.hero.state, g.hero.sub], [H.STOW, SUB.STOW_TO_LIFT]);
    if (!hold) g.input.handsHeld = false;
    until(g, () => g.hero.state !== H.STOW, 60, () => assert.notEqual(g.hero.state, H.LIFT));
    assert.equal(g.hero.state, hold ? H.LIFT : H.IDLE, hold ? "held: the lift" : "let go: idle");
    assert.equal(g.hero.staff, STAFF_AT.SLUNG);
    if (hold) until(g, () => g.hero.state !== H.LIFT, 30, () => assert.equal(g.hero.staff, STAFF_AT.SLUNG));
  }
});

test("hero: Attack and Staff do nothing while the staff stands in the ground away from him", () => {
  const sim = arena();
  sim.hero.staff = STAFF_AT.PLANTED;
  sim.hero.staffX = 5;
  for (const key of ["attack", "staff"]) {
    press(sim, key);
    steps(sim, 10);
    assert.equal(sim.hero.state, H.IDLE, key);
    assert.equal(sim.hero.staff, STAFF_AT.PLANTED);
  }
  // Dodge still works (a slung-style hop), and so does jumping.
  press(sim, "dodge");
  assert.equal(sim.hero.state, H.DODGE);
  until(sim, () => sim.hero.state === H.IDLE, 40);
  press(sim, "jump");
  assert.equal(sim.hero.state, H.AIR);
});

test("hero: heroPresentation.armFade is the fade for drawn combat starts, 0.2 for chained links, 0.1 for the draws, undefined for gaits and a slung dodge", () => {
  const out = {};
  const look = (sim) => heroPresentation(sim.hero, out);
  const d = arena({ drawn: true });
  const drawnStarts = [
    ["jab", (s) => press(s, "attack")],
    ["dodge", (s) => press(s, "dodge")],
    ["parry", (s) => press(s, "parry")],
  ];
  for (const [clip, f] of drawnStarts) {
    const s = arena({ drawn: true });
    f(s);
    const o = look(s);
    assert.equal(o.clip, clip);
    assert.ok(o.armFade !== undefined && o.armFade === o.fade, `${clip}: armFade ${o.armFade} vs fade ${o.fade}`);
  }
  for (const sub of [1, 2]) {
    const s = arena({ drawn: true });
    s.hero.state = H.ATTACK;
    s.hero.sub = sub;
    const o = look(s);
    assert.equal(o.clip, sub === 1 ? "sweep" : "crook");
    assert.equal(o.armFade, 0.2, "a chained link: the arms come round from the swing before");
  }
  for (const [state, sub, clip] of [[H.PIN, 0, "pin"], [H.PARRY, SUB.PARRIED, "parried"]]) {
    d.hero.state = state;
    d.hero.sub = sub;
    const o = look(d);
    assert.equal(o.clip, clip);
    assert.equal(o.armFade, o.fade);
  }
  // Gaits and a slung dodge: undefined; the draws: 0.1 (the reach starts where the arm hangs).
  const g = arena();
  g.input.move = 1;
  steps(g, 30);
  assert.equal(look(g).clip, "walk");
  assert.equal(out.armFade, undefined);
  g.input.run = true;
  steps(g, 30);
  assert.equal(look(g).clip, "run");
  assert.equal(out.armFade, undefined);
  g.input.run = false;
  g.input.cup = true;
  steps(g, 30);
  assert.equal(look(g).clip, "sneak");
  assert.equal(out.armFade, undefined);
  const gd = arena({ drawn: true });
  gd.input.move = 1;
  steps(gd, 30);
  assert.equal(look(gd).clip, "walk");
  assert.equal(out.armFade, undefined, "walking drawn is a gait");
  const ds = arena();
  press(ds, "attack");
  assert.equal(look(ds).clip, "drawStrike");
  assert.equal(out.armFade, 0.1);
  const dr = arena();
  press(dr, "staff");
  assert.equal(look(dr).clip, "draw");
  assert.equal(out.armFade, 0.1);
  const sd = arena();
  press(sd, "dodge");
  assert.equal(look(sd).clip, "dodge");
  assert.equal(out.armFade, undefined);
  // serial changes when a move restarts (Jab → Jab).
  const s = arena({ drawn: true });
  press(s, "attack");
  const first = look(s).serial;
  until(s, () => s.hero.state === H.IDLE, 40);
  press(s, "attack");
  assert.notEqual(look(s).serial, first);
});

test("hero: lighting a lamp sets the checkpoint, gives the last ember back and refills the flame", () => {
  const sim = arena({ x: 19.4 });
  sim.setHealth(0.3);
  sim.hero.emberReady = false;
  sim.input.handsHeld = true;
  press(sim, "handsDown");
  assert.equal(sim.hero.state, H.LIGHT);
  let litAt = -1;
  for (let i = 0; i < 120 && sim.hero.state === H.LIGHT; i++) {
    sim.step();
    sim.events.drain((e) => {
      if (e.type === "lampLit") litAt = sim.hero.t;
    });
  }
  assert.equal(litAt, HF.lightLamp.marks.lit);
  assert.equal(sim.lastLamp, 1);
  assert.ok(sim.lamps[1].lit);
  assert.equal(sim.hero.emberReady, true);
  assert.equal(sim.done, false, "not the end lamp");
  // In its light the flame refills at 0.5/s.
  const h0 = sim.hero.health;
  steps(sim, 60);
  assert.ok(Math.abs(sim.hero.health - Math.min(1, h0 + NUMBERS.health.lampRegen)) < 0.01, `${h0} → ${sim.hero.health}`);
  steps(sim, 120);
  assert.equal(sim.hero.health, 1);
  // Out of its light it doesn't.
  sim.teleport(10);
  sim.setHealth(0.5);
  steps(sim, 60);
  assert.equal(sim.hero.health, 0.5);
});

test("hero: death → heap → relight at the last lamp; foes reset, the laid to rest stay down", () => {
  const sim = createSim({ seed: 3 });
  sim.lightLamp(0);
  sim.lightLamp(1);
  sim.lastLamp = 1;
  const [z1, z2, z3] = sim.foes;
  // Z1 is laid to rest; Z2 is hunting far from home; Z3 is woken.
  sim.setWeapon("irons");
  z1.x = -9;
  sim.teleport(-10);
  sim.hero.staff = STAFF_AT.HAND;
  sim.hero.facing = 1;
  press(sim, "attack");
  until(sim, () => z1.dead || z1.collapsing, 60);
  assert.ok(z1.dead || z1.collapsing, "irons lay it to rest");
  steps(sim, 10); // past the hit stop
  z2.x = -6.5;
  z2.alert = ALERT.HUNTING;
  z3.awake = true;
  z3.act = ACT.IDLE;
  z3.alert = ALERT.SEARCHING;
  z3.x = 3;
  // His flame goes out.
  sim.hero.emberReady = false;
  const deaths = sim.counts.death;
  damageHero(sim.hero, sim, 5, z2.index);
  sim.events.drain(() => {});
  assert.equal(sim.counts.death, deaths + 1);
  assert.equal(sim.hero.state, H.HEAP);
  assert.equal(sim.hero.present, false);
  let relitAt = -1, relightLamp = -2;
  for (let i = 0; i < 400 && relitAt < 0; i++) {
    sim.step();
    sim.events.drain((e) => {
      if (e.type === "relight") {
        relitAt = i + 1;
        relightLamp = e.a;
      }
    });
  }
  assert.equal(relitAt, HF.heap.total + HT.curtain, "heap 84 f, then the 72 f curtain");
  assert.equal(relightLamp, 1);
  assert.equal(sim.hero.state, H.RELIGHT);
  assert.equal(sim.hero.x, LEVEL1.lamps[1].x);
  assert.deepEqual([sim.hero.health, sim.hero.staff, sim.hero.emberReady], [1, STAFF_AT.SLUNG, true]);
  assert.ok(z1.dead || z1.collapsing, "the laid to rest stay down");
  until(sim, () => z1.dead, 200);
  assert.ok(z1.dead);
  assert.equal(z2.alert, ALERT.UNAWARE);
  assert.ok(Math.abs(z2.x - z2.spec.x) < 0.05, `Z2 back at its start (${z2.x})`); // and a step along its route
  assert.deepEqual([z3.act, z3.alert, z3.x], [ACT.SLEEP, ALERT.UNAWARE, z3.spec.x], "Z3 asleep again where it lay");
  until(sim, () => sim.hero.state !== H.RELIGHT, 100);
  assert.equal(sim.hero.state, H.IDLE);
  assert.equal(sim.hero.present, true);
  // With no lamp lit he relights at the start.
  const s2 = createSim({ seed: 1 });
  s2.hero.emberReady = false;
  damageHero(s2.hero, s2, 5, -1);
  until(s2, () => s2.hero.state === H.RELIGHT, 400);
  assert.equal(s2.hero.x, LEVEL1.start.x);
});

test("hero: the last ember: a killing blow leaves 0.05 and 90 f of i-frames, once per lamp", () => {
  const sim = arena();
  sim.setHealth(0.1);
  assert.equal(damageHero(sim.hero, sim, 0.2, -1), false);
  assert.equal(sim.hero.health, NUMBERS.health.ember);
  assert.equal(sim.hero.iframes, HT.emberIframes);
  assert.equal(damageHero(sim.hero, sim, 0.2, -1), true);
  assert.equal(sim.hero.state, H.HEAP);
});

test("hero: lighting the end lamp ends the level", () => {
  const sim = createSim({ seed: 1 });
  sim.clearFoes();
  sim.teleport(LEVEL1.lamps[2].x - 0.5);
  sim.input.handsHeld = true;
  press(sim, "handsDown");
  assert.equal(sim.hero.state, H.LIGHT);
  let endAt = -1;
  for (let i = 0; i < 200 && sim.hero.state !== H.DONE; i++) {
    sim.step();
    sim.events.drain((e) => {
      if (e.type === "end") endAt = sim.hero.t;
    });
  }
  assert.equal(endAt, HF.lightLamp.marks.lit);
  assert.equal(sim.done, true);
  assert.equal(sim.hero.state, H.DONE);
  assert.equal(sim.hero.present, false);
  assert.equal(heroPresentation(sim.hero, {}).clip, "cheer");
  // Nothing moves him after the end.
  const x = sim.hero.x;
  sim.input.move = 1;
  steps(sim, 30);
  assert.equal(sim.hero.x, x);
  // "Back to the last lamp" (sim.relight) does nothing once the level is done: no soft-lock with
  // him standing at the end lamp, sim.done still set and no second end (review A-R3).
  let relit = 0;
  sim.relight();
  steps(sim, 90, () => sim.events.drain((e) => e.type === "relight" && relit++));
  assert.deepEqual([sim.done, sim.hero.state, relit], [true, H.DONE, 0]);
  // Again (sim.restart) starts the level over: not done, no deaths counted.
  sim.restart();
  assert.deepEqual([sim.done, sim.hero.state, sim.hero.deaths], [false, H.IDLE, 0]);
});
