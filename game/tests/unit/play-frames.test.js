// Frame data (game/web/js/play/frames.js): every mark and window lies inside its action, the
// string's chains open after the active frames, i-frames sit inside their moves, and the numbers
// are design.md §2.3, §4 and §8's.

import assert from "node:assert/strict";
import { test } from "node:test";
import { FOE_FRAMES, FOE_TIMERS, FPS, HERO_ACTIONS, HERO_FRAMES, HERO_TIMERS, attackTotal, sec } from "../../web/js/play/frames.js";
import { FOES } from "../../web/js/play/foes.js";

const isFrame = (n) => Number.isInteger(n) && n >= 0;

test("frames: every hero mark and window lies inside its action", () => {
  assert.equal(FPS, 60);
  assert.equal(sec(30), 0.5);
  assert.deepEqual(HERO_ACTIONS, Object.keys(HERO_FRAMES));
  for (const [key, f] of Object.entries(HERO_FRAMES)) {
    assert.ok(isFrame(f.total) && f.total > 0, `${key}: total`);
    for (const [name, m] of Object.entries(f.marks || {})) {
      assert.ok(isFrame(m) && m < f.total, `${key}.${name} = ${m} is inside 0..${f.total - 1}`);
    }
    for (const [name, w] of Object.entries(f.windows || {})) {
      assert.ok(isFrame(w[0]) && isFrame(w[1]) && w[0] <= w[1] && w[1] < f.total, `${key}.${name} [${w}] inside ${f.total}`);
    }
    // Marks come in order.
    const marks = Object.values(f.marks || {});
    for (let i = 1; i < marks.length; i++) assert.ok(marks[i] > marks[i - 1], `${key}: marks in order`);
  }
});

test("frames: chains start after the active frames end; dodge cancels as designed", () => {
  const { jab, sweep, crook } = HERO_FRAMES;
  assert.ok(jab.windows.chain[0] > jab.windows.active[1]);
  assert.ok(sweep.windows.chain[0] > sweep.windows.active[1]);
  assert.equal(jab.windows.chain[0], 15, "Sweep starts from Jab frame 15");
  assert.equal(sweep.windows.chain[0], 18, "Crook starts from Sweep frame 18");
  assert.equal(jab.windows.chain[1], jab.total - 1);
  assert.equal(sweep.windows.chain[1], sweep.total - 1);
  assert.equal(crook.windows.chain, undefined, "the Crook ends the string");
  assert.deepEqual([jab.windows.dodge[0], sweep.windows.dodge[0], crook.windows.dodge[0]], [12, 14, 26]);
  for (const k of ["jab", "sweep", "crook"]) {
    const w = HERO_FRAMES[k].windows;
    assert.ok(w.dodge[0] > w.active[1], `${k}: the dodge cancel comes after the active frames`);
  }
  // The full string's frames add up to design §4.2's 99 f (1.65 s).
  assert.equal(jab.total + sweep.total + crook.total, 99);
});

test("frames: i-frames sit inside their moves", () => {
  const { dodge, roll, knocked, parry } = HERO_FRAMES;
  assert.deepEqual(dodge.windows.iframes, [4, 18]);
  assert.ok(dodge.windows.iframes[1] < dodge.total);
  assert.ok(roll.windows.iframes[1] < roll.total);
  assert.ok(knocked.windows.iframes[0] === knocked.marks.rise && knocked.windows.iframes[1] === knocked.total - 1, "get-up has i-frames");
  assert.deepEqual(parry.windows.catch, [2, 9]);
  assert.equal(parry.windows.open[0], parry.windows.catch[1] + 1, "a missed parry is open from frame 10");
  assert.ok(HERO_TIMERS.hitIframes > HERO_FRAMES.hit.windows.stun[1], "light-hit i-frames outlast the stun");
});

test("frames: totals and marks are design.md's", () => {
  const H = HERO_FRAMES;
  const want = {
    draw: 33, drawStrike: 27, stow: 36, jab: 26, sweep: 30, crook: 43, pin: 30, dodge: 27, parry: 27,
    plantStowed: 39, plantDrawn: 24, climb: 33, climbPost: 42, hook: 15, drop: 54, dropDrawn: 33, dropPost: 30,
    pull: 24, leap: 33, postStrike: 66, hit: 27, knocked: 108, roll: 24, lightLamp: 96, heap: 84, relight: 72,
  };
  for (const [k, n] of Object.entries(want)) assert.equal(H[k].total, n, `${k} total`);
  assert.deepEqual(H.draw.marks, { grab: 11, free: 20, catch: 29 });
  assert.deepEqual(H.stow.marks, { lift: 10, over: 22, seat: 32 });
  assert.deepEqual(H.jab.windows.active, [8, 11]);
  assert.deepEqual(H.sweep.windows.active, [9, 13]);
  assert.deepEqual(H.crook.windows.active, [14, 18]);
  assert.deepEqual(H.pin.windows.active, [10, 12]);
  assert.equal(H.dodge.windows.attack[0], 22);
  assert.equal(H.plantStowed.marks.thunk, 30);
  assert.equal(H.plantDrawn.marks.thunk, 16);
  assert.equal(H.climb.marks.feetOff, 12);
  assert.equal(H.hook.marks.caught, 4);
  assert.equal(H.plantStowed.total + H.climb.total + H.hook.total, 87, "plant to hook from stowed: 87 f");
  assert.equal(H.plantDrawn.total + H.climb.total + H.hook.total, 72, "plant to hook from drawn: 72 f");
  assert.deepEqual(H.drop.marks, { unhook: 6, ground: 21, pull: 33, seat: 50 });
  assert.deepEqual(H.postStrike.marks, { burst: 21, ground: 48 });
  assert.deepEqual(H.lightLamp.marks, { dip: 30, lit: 66, snuff: 84 });
  assert.equal(H.hit.windows.stun[1], 18);
  // Knocked: fall 30, lie 36, get up 42; Dodge from lie frame 18 rolls.
  assert.equal(H.knocked.marks.down, 30);
  assert.equal(H.knocked.marks.rise - H.knocked.marks.down, 36);
  assert.equal(H.knocked.total - H.knocked.marks.rise, 42);
  assert.equal(H.knocked.marks.rollFrom - H.knocked.marks.down, 18);
  // About 4 s from death to control.
  const toControl = sec(H.heap.total + HERO_TIMERS.curtain + H.relight.total);
  assert.ok(toControl > 3.5 && toControl < 4.5, `${toControl} s`);
  const T = HERO_TIMERS;
  assert.deepEqual(
    [T.buffer, T.handsHold, T.hitIframes, T.emberIframes, T.hitStop, T.hitStopCrook, T.critAfterParry, T.grabThrow, T.mashGap, T.mashPresses, T.grabTick, T.latch],
    [8, 12, 36, 90, 3, 5, 72, 150, 30, 5, 30, 30],
  );
});

test("frames: foe attacks fit, and match design §8.2", () => {
  const want = {
    laidout: { swipe: [33, 18, 7, 48], grab: [48, 30, 12, 54] },
    thresher: { overhead: [54, 0, 9, 72], shove: [27, 0, 6, 36] },
    gleaner: { rake: [24, 12, 9, 36], glean: [30, 20, 6, 42] },
  };
  for (const [key, frames] of Object.entries(FOE_FRAMES)) {
    for (const atk of FOES[key].attacks) {
      const a = atk.frames;
      assert.equal(a, frames[atk.key], `${key}.${atk.key} reads frames.js`);
      assert.ok(isFrame(a.telegraph) && isFrame(a.armour) && a.armour <= a.telegraph, `${key}.${atk.key}: armour inside the telegraph`);
      assert.ok(a.active > 0 && a.recovery > 0 && isFrame(a.cooldown), `${key}.${atk.key}`);
      if (a.second) assert.ok(a.second >= a.active, "the Rake's second hit starts after the first ends");
      assert.equal(attackTotal(a), a.telegraph + (a.second ? a.second + a.active : a.active) + a.recovery);
      const w = want[key][atk.key];
      if (w) assert.deepEqual([a.telegraph, a.armour, a.active, a.recovery], w, `${key}.${atk.key}`);
    }
    for (const s of ["stagger", "fall", "down", "getUp", "collapse", "climbFence", "wake", "turn", "sniff"]) {
      assert.ok(isFrame(frames[s]) && frames[s] > 0, `${key}.${s}`);
    }
  }
  assert.equal(FOE_FRAMES.gleaner.rake.second, 18);
  assert.equal(FOE_FRAMES.gleaner.glean.gnaw, 42);
  assert.deepEqual([FOE_FRAMES.laidout.down, FOE_FRAMES.laidout.getUp], [150, 84]);
  assert.deepEqual([FOE_FRAMES.thresher.down, FOE_FRAMES.thresher.getUp], [150, 120]);
  assert.deepEqual([FOE_FRAMES.gleaner.down, FOE_FRAMES.gleaner.getUp], [120, 48]);
  assert.deepEqual([FOE_FRAMES.laidout.climbFence, FOE_FRAMES.thresher.climbFence, FOE_FRAMES.gleaner.climbFence], [120, 150, 48]);
  assert.equal(FOE_FRAMES.thresher.staggerCrook, 48);
  assert.equal(FOE_FRAMES.gleaner.flinch, 21);
  for (const k of Object.keys(FOE_FRAMES)) assert.equal(FOE_FRAMES[k].stagger, 72, "a parry staggers 72 f");
  assert.deepEqual([FOE_TIMERS.stumble, FOE_TIMERS.staggerShake, FOE_TIMERS.staggerStrike], [48, 48, 60]);
  assert.equal(FOE_FRAMES.laidout.sniff, 90, "a sniff lasts 1.5 s");
});
