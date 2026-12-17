// The Stand Post (game/web/js/play/hero.js and brain.js; design.md §2.6, §5): planting and hanging
// on the staff, who finds him there (saw-hide, the bump rule, the sniff), the drag down and the
// pull, the regeneration and the Strike charge, and the three ways off the post.

import assert from "node:assert/strict";
import { test } from "node:test";
import { NUMBERS } from "../../web/js/play/rules.js";
import { HERO_FRAMES as HF, FOE_TIMERS } from "../../web/js/play/frames.js";
import { LEVEL1 } from "../../web/js/play/level.js";
import { DRAG } from "../../web/js/play/foes.js";
import { createSim } from "../../web/js/play/sim.js";
import { ACT, ALERT } from "../../web/js/play/brain.js";
import { HSTATE as H, STAFF_AT, OWN_POST } from "../../web/js/play/hero.js";

const LANE = LEVEL1.lane;
/** A flat field with one climbable level post at x 0 (z −1.1, like LEVEL1's) and a far lamp. */
const FLAT = {
  lane: { ...LANE, minX: -50, maxX: 50 }, start: { x: -10, facing: 1 },
  lamps: [{ x: -45, z: -1, height: 1.95, radius: 4 }], posts: [{ x: 0, z: -1.1, kind: "empty" }], decoys: [], cover: [],
  zones: [{ from: -50, to: 50, light: 1 }], barriers: [], foes: [], end: { lamp: 0 },
};
const CALM = structuredClone(NUMBERS);
CALM.luck.crit = 0;
CALM.luck.stumble = 0;

function arena({ numbers = CALM, seed = 1, x = -10 } = {}) {
  const sim = createSim({ level: FLAT, seed, numbers });
  sim.clearFoes();
  sim.teleport(x);
  return sim;
}

/** Steps with `each` before each step until `cond` (or n steps); returns the steps taken. */
function until(sim, cond, n = 3600, each, onEvent = () => {}) {
  for (let i = 0; i < n; i++) {
    if (cond()) return i;
    if (each) each(i);
    sim.step();
    sim.events.drain(onEvent);
  }
  return n;
}

/** Hold Hands until he hangs on a post (his own staff, or the level post he stands at). */
function postUp(sim, n = 400) {
  let i = 0;
  const steps = until(sim, () => sim.hero.state === H.POSTED, n, () => {
    sim.input.handsDown = i++ === 0;
    sim.input.handsHeld = true;
  });
  sim.input.handsHeld = false;
  sim.input.handsUp = true;
  return steps;
}

/** One tap of Hands (press, then let go the next step). */
function tapHands(sim) {
  sim.input.handsDown = true;
  sim.input.handsHeld = true;
  sim.step();
  sim.input.handsHeld = false;
  sim.input.handsUp = true;
  sim.step();
}

test("hide: a far-lane patroller walks past a posted Stook and stays unaware", () => {
  const sim = arena({ x: 5 });
  postUp(sim);
  assert.equal(sim.hero.post, OWN_POST);
  assert.ok(sim.hero.hidden && sim.hero.posted);
  assert.ok(Math.abs(sim.hero.postZ - LANE.post) < 1e-9);
  const z = sim.foes[sim.spawn("laidout", 1, { facing: 1, lane: "far", route: { kind: "patrol", from: 1, to: 9, wait: [1, 1] } })];
  let maxAlert = 0, passed = false, maxMeter = 0;
  until(sim, () => passed && z.x > 8, 60 * 20, () => {
    maxAlert = Math.max(maxAlert, z.alert);
    maxMeter = Math.max(maxMeter, z.meter);
    if (z.x > sim.hero.x + 0.5) passed = true;
  });
  assert.ok(passed, "it walked right past the post");
  assert.equal(maxAlert, ALERT.UNAWARE);
  assert.equal(maxMeter, 0, "nothing to see, hear or feel on the post");
  assert.equal(sim.counts.found + sim.counts.drag, 0);
  assert.equal(sim.hero.state, H.POSTED);
});

/** He plants at 6 (or climbs the level post at 0) with a searching zombie 5 m off facing him (meter 0.65). */
function watched(seed, numbers, x = 6) {
  const sim = arena({ seed, numbers, x });
  sim.hero.facing = 1;
  const z = sim.foes[sim.spawn("laidout", x + 5, { facing: -1, alert: "searching", meter: 0.65 })];
  return { sim, z };
}

test("hide: a zombie watching the plant (meter ≥ 0.6) drags him down; the staff stays in the ground; Hands pulls it", () => {
  const { sim, z } = watched(1, CALM);
  let sawHide = false, knocked = -1, i = 0;
  const evs = [];
  until(sim, () => sim.hero.state === H.KNOCKED, 60 * 6, () => {
    sim.input.handsDown = i++ === 0;
    sim.input.handsHeld = sim.hero.state !== H.POSTED;
    sawHide ||= z.sawHide;
  }, (e) => evs.push(e.type));
  knocked = sim.frame;
  assert.ok(knocked < 60 * 6, "dragged down within 6 s");
  assert.ok(sawHide, "it saw him plant");
  assert.equal(sim.counts.found, 1);
  assert.equal(sim.counts.drag, 1);
  assert.ok(evs.indexOf("found") < evs.indexOf("drag"));
  assert.equal(sim.hero.state, H.KNOCKED);
  assert.equal(sim.hero.staff, STAFF_AT.PLANTED);
  assert.equal(sim.hero.staffX, 6, "the staff stays in the ground at the post");
  assert.ok(Math.abs(sim.hero.health - (1 - NUMBERS.health.drag)) < 1e-9);
  assert.equal(sim.hero.posted, false);
  assert.equal(sim.hero.hidden, false);
  // While it stands in the ground away from his hands, Attack and Staff do nothing.
  until(sim, () => sim.hero.state === H.IDLE, 200);
  sim.hero.iframes = 999;
  z.active = false; // out of the way for the pull
  assert.ok(Math.abs(sim.hero.x - sim.hero.staffX) <= NUMBERS.hero.postReach, "he lands beside it");
  // Hands at it (a tap): pull, 24 f, noise 2.5 m, the staff in his hand.
  tapHands(sim);
  assert.equal(sim.hero.state, H.PULL);
  const t0 = sim.frame; // a tap: the let-go starts it (holding would climb)
  let pulled = -1, noise = 0;
  until(sim, () => sim.hero.state !== H.PULL, 60, undefined, (e) => {
    if (e.type === "pull") pulled = sim.frame - t0;
    if (e.type === "noise" && e.a === NUMBERS.noise.pull) noise++;
  });
  assert.equal(pulled, HF.pull.marks.free);
  assert.equal(noise, 1);
  assert.equal(sim.frame - t0, HF.pull.total);
  assert.equal(HF.pull.total, 24);
  assert.equal(sim.hero.state, H.IDLE);
  assert.equal(sim.hero.staff, STAFF_AT.HAND);
  // Seen climbing a level post: dragged off it too (his staff stays slung).
  const w = watched(1, CALM, 0.2);
  let j = 0;
  until(w.sim, () => w.sim.hero.state === H.KNOCKED, 60 * 6, () => {
    w.sim.input.handsDown = j++ === 0;
    w.sim.input.handsHeld = w.sim.hero.state !== H.POSTED;
  });
  assert.equal(w.sim.hero.state, H.KNOCKED);
  assert.equal(w.sim.counts.drag, 1);
  assert.equal(w.sim.hero.staff, STAFF_AT.SLUNG);
});

test("hide: a stumbling drag whiffs and the second try still drags him", () => {
  const LUCK = structuredClone(NUMBERS);
  LUCK.luck.crit = 0;
  let checked = 0;
  for (let seed = 1; seed <= 400 && checked < 2; seed++) {
    const { sim, z } = watched(seed, LUCK);
    let i = 0, stumbleAt = -1, dragAt = -1, stagger = false;
    until(sim, () => sim.hero.state === H.KNOCKED || sim.frame > 60 * 12, 60 * 12, () => {
      sim.input.handsDown = i++ === 0;
      sim.input.handsHeld = sim.hero.state !== H.POSTED;
      if (stumbleAt >= 0 && z.act === ACT.STAGGER) stagger = true;
    }, (e) => {
      if (e.type === "stumble" && e.b === DRAG && stumbleAt < 0) stumbleAt = sim.frame;
      if (e.type === "drag" && dragAt < 0) dragAt = sim.frame;
    });
    if (stumbleAt < 0 || (dragAt >= 0 && dragAt < stumbleAt)) continue; // this seed's first drag didn't stumble
    checked++;
    assert.ok(stagger, `seed ${seed}: the stumble staggers it`);
    assert.ok(dragAt > stumbleAt + FOE_TIMERS.stumble, `seed ${seed}: dragged after the stagger (${stumbleAt} → ${dragAt})`);
    assert.equal(sim.hero.state, H.KNOCKED, `seed ${seed}`);
    assert.equal(sim.counts.drag, 1);
    assert.equal(sim.hero.staff, STAFF_AT.PLANTED);
  }
  assert.equal(checked, 2, "seeds that force the 8% stumble on the first drag exist and were checked");
});

test("hide: the bump rule: near and fight lanes find him on his staff, the far lane doesn't, nobody bumps a level post", () => {
  const cases = [
    { lane: "near", post: "own", finds: true },
    { lane: "fight", post: "own", finds: true },
    { lane: "far", post: "own", finds: false },
    { lane: "near", post: "level", finds: false },
    { lane: "fight", post: "level", finds: false },
  ];
  for (const c of cases) {
    const sim = arena({ x: c.post === "own" ? 3 : 0 });
    postUp(sim);
    assert.equal(sim.hero.post, c.post === "own" ? OWN_POST : 0);
    const px = sim.hero.postX;
    const z = sim.foes[sim.spawn("thresher", px - 4, { facing: 1, lane: c.lane, route: { kind: "patrol", from: px - 4, to: px + 4, wait: [1, 1] } })];
    let over = false, found = false;
    until(sim, () => found || (over && z.x > px + 1), 60 * 30, () => {
      if (Math.abs(z.x - px) < 0.05) over = true;
    }, (e) => {
      if (e.type === "found") found = true;
    });
    assert.equal(found, c.finds, `${c.lane} lane, ${c.post} post`);
    if (c.finds) {
      assert.equal(z.alert, ALERT.HUNTING);
      until(sim, () => sim.hero.state === H.KNOCKED, 120);
      assert.equal(sim.hero.state, H.KNOCKED, `${c.lane}: dragged down`);
    } else {
      assert.ok(over, `${c.lane}: it walked through the post's x`);
      assert.equal(z.alert, ALERT.UNAWARE);
      assert.equal(sim.hero.state, H.POSTED);
    }
  }
});

test("hide: a searcher sniffs a post near its point and finds him 25% of the time", () => {
  let found = 0, sniffs = 0;
  const N = 240;
  for (let seed = 1; seed <= N; seed++) {
    const sim = arena({ seed, x: 0 });
    postUp(sim);
    assert.equal(sim.hero.post, 0);
    const z = sim.foes[sim.spawn("laidout", 2.5, { facing: -1, alert: "searching" })];
    assert.equal(z.point, 0);
    let sniffed = false, hit = false;
    until(sim, () => hit || (sniffed && z.act !== ACT.SNIFF), 60 * 10, () => {
      if (z.act === ACT.SNIFF) sniffed = true;
    }, (e) => {
      if (e.type === "found") hit = true;
    });
    assert.ok(sniffed, `seed ${seed}: it sniffed the post`);
    sniffs++;
    if (hit) found++;
  }
  const rate = found / sniffs;
  assert.ok(Math.abs(rate - NUMBERS.hide.sniffChance) < 0.075, `found ${found}/${sniffs} = ${rate.toFixed(3)}`);
  // A sniff takes 1.5 s, and a post beyond 1.5 m of the point isn't sniffed.
  const sim = arena({ x: 0 });
  postUp(sim);
  const z = sim.foes[sim.spawn("laidout", 4, { facing: -1, alert: "searching" })];
  z.point = 1.6;
  let sniffed = false;
  until(sim, () => z.act === ACT.LOOK, 60 * 10, () => {
    if (z.act === ACT.SNIFF) sniffed = true;
  });
  assert.equal(sniffed, false);
  assert.equal(z.def.frames.sniff, 90);
});

test("hide: on the post the flame regenerates 0.03/s up to 0.6, and no further", () => {
  const sim = arena({ x: 3 });
  sim.setHealth(0.3);
  postUp(sim);
  const h0 = sim.hero.health;
  until(sim, () => false, 60 * 5);
  assert.ok(Math.abs(sim.hero.health - h0 - 0.03 * 5) < 0.002, `${h0} → ${sim.hero.health}`);
  until(sim, () => false, 60 * 10);
  assert.equal(sim.hero.health, NUMBERS.hide.regenCap);
  const s2 = arena({ x: 3 });
  s2.setHealth(0.8);
  postUp(s2);
  until(s2, () => false, 60 * 5);
  assert.equal(s2.hero.health, 0.8, "above the cap it neither rises nor falls");
});

test("hide: Strike a Light: charge 0.25 → 1.0 over 6 s, radius 2.5 + 3.5·charge, knockdown within 1.5 m", () => {
  for (const wait of [0, 3, 6, 9]) {
    const sim = arena({ x: 10 });
    // Above the regeneration cap the flame holds still on the post; a guttering one bottoms out at 0.05.
    const h = wait === 0 ? 0.08 : 0.7;
    sim.setHealth(h);
    postUp(sim);
    assert.equal(sim.hero.post, OWN_POST);
    assert.equal(sim.hero.charge, NUMBERS.strike.charge0, "0.25 at the hook");
    until(sim, () => false, Math.round(wait * 60));
    const c = Math.min(1, 0.25 + 0.75 * wait / 6);
    assert.ok(Math.abs(sim.hero.charge - c) < 0.005, `after ${wait} s: ${sim.hero.charge}`);
    const r = 2.5 + 3.5 * c;
    const near = sim.foes[sim.spawn("laidout", 10 + 1.4, { facing: -1, lane: "far" })];
    const mid = sim.foes[sim.spawn("laidout", 10 - 1.6, { facing: 1, lane: "far" })];
    const edge = sim.foes[sim.spawn("thresher", 10 + r - 0.1, { facing: -1, lane: "far" })];
    const out = sim.foes[sim.spawn("gleaner", 10 - (r + 0.45), { facing: 1 })];
    // Attack: the Strike (66 f): burst at 21, on the ground at 48 with the staff drawn.
    sim.input.attack = true;
    sim.step();
    assert.equal(sim.hero.state, H.STRIKE);
    const t0 = sim.frame;
    let burst = -1, radius = 0, caught = 0, ground = -1;
    until(sim, () => sim.hero.state !== H.STRIKE, 100, () => {
      if (ground < 0 && sim.hero.staff === STAFF_AT.HAND) ground = sim.frame - t0;
    }, (e) => {
      if (e.type === "strike") {
        burst = sim.frame - t0;
        radius = e.a;
        caught = e.b;
      }
    });
    assert.equal(burst, HF.postStrike.marks.burst);
    assert.ok(Math.abs(radius - r) < 0.03, `radius ${radius} vs ${r}`);
    assert.equal(caught, 3, `wait ${wait}: near, mid and the edge one`);
    assert.equal(ground, HF.postStrike.marks.ground);
    assert.equal(sim.frame - t0, HF.postStrike.total);
    assert.equal(sim.hero.state, H.IDLE);
    assert.equal(sim.hero.staff, STAFF_AT.HAND);
    const after = wait === 0 ? NUMBERS.strike.floor : h - NUMBERS.strike.cost;
    assert.ok(Math.abs(sim.hero.health - after) < 1e-9, `it costs 0.1 of flame, down to 0.05 (${sim.hero.health})`);
    assert.ok(near.act === ACT.DOWN || near.act === ACT.FALL || near.act === ACT.GETUP, "1.4 m: knocked down");
    assert.ok(mid.act !== ACT.DOWN && mid.act !== ACT.FALL, "1.6 m: not knocked down");
    assert.ok(edge.blindT > 0 && out.blindT === 0, "only those inside the radius are blinded");
    assert.equal(out.rot, out.def.rot);
  }
});

test("hide: leap and drop off the post, with their timings", () => {
  const ways = [
    { name: "leap", press: (sim) => { sim.input.jump = true; sim.input.move = 1; }, total: HF.leap.total, staff: STAFF_AT.HAND, at: HF.leap.marks.free, travel: NUMBERS.hero.leap, unhook: HF.leap.marks.unhook },
    { name: "drop", press: tapPress, total: HF.drop.total, staff: STAFF_AT.SLUNG, at: HF.drop.marks.pull, travel: 0, unhook: HF.drop.marks.unhook },
    { name: "dropDrawn", drawn: true, press: tapPress, total: HF.dropDrawn.total, staff: STAFF_AT.HAND, at: HF.dropDrawn.marks.pull, travel: 0, unhook: HF.dropDrawn.marks.unhook },
    { name: "dropPost", level: true, press: tapPress, total: HF.dropPost.total, staff: STAFF_AT.SLUNG, at: -1, travel: 0, unhook: HF.dropPost.marks.unhook },
  ];
  function tapPress(sim) {
    sim.input.handsDown = true;
    sim.input.handsHeld = true;
  }
  assert.deepEqual([HF.leap.total, HF.drop.total, HF.dropDrawn.total], [33, 54, 46]);
  for (const w of ways) {
    const sim = arena({ x: w.level ? 0 : 3 });
    if (w.drawn) sim.hero.staff = STAFF_AT.HAND;
    postUp(sim);
    sim.step();
    const x0 = sim.hero.x;
    w.press(sim);
    sim.step();
    sim.input.move = 0;
    sim.input.handsHeld = false;
    const t0 = sim.frame; // the press step started it (t 0)
    let unhook = -1, inHand = -1, landNoise = 0, pullNoise = 0;
    until(sim, () => sim.hero.state === H.IDLE, 100, () => {
      if (unhook < 0 && !sim.hero.hidden) unhook = sim.frame - t0;
      if (inHand < 0 && sim.hero.staff === STAFF_AT.HAND) inHand = sim.frame - t0;
    }, (e) => {
      if (e.type === "noise" && e.a === NUMBERS.noise.land) landNoise++;
      if (e.type === "noise" && e.a === NUMBERS.noise.pull) pullNoise++;
    });
    assert.equal(sim.frame - t0, w.total, `${w.name}: ${w.total} f`);
    assert.equal(unhook, w.unhook, `${w.name}: unhooked at ${w.unhook}`);
    assert.equal(sim.hero.staff, w.staff, `${w.name}: staff`);
    if (w.at >= 0) assert.equal(inHand, w.at, `${w.name}: the staff comes out at ${w.at}`);
    assert.ok(Math.abs(sim.hero.x - x0 - w.travel) < 0.01, `${w.name}: travelled ${sim.hero.x - x0}`);
    assert.equal(sim.hero.y, 0);
    assert.equal(sim.hero.posted || sim.hero.hidden, false);
    assert.equal(landNoise, w.name === "leap" ? 1 : 0, `${w.name}: landing noise`);
    assert.equal(pullNoise, w.name === "drop" || w.name === "dropDrawn" ? 1 : 0, `${w.name}: pull noise`);
  }
});

test("hide: a level post needs no staff (his own planted elsewhere), and its climb is 42 f with noise 1.5 m", () => {
  const sim = arena({ x: 0.3 });
  sim.hero.staff = STAFF_AT.PLANTED;
  sim.hero.staffX = 6;
  let noise = 0, caught = -1, start = -1, i = 0;
  until(sim, () => sim.hero.state === H.POSTED, 200, () => {
    sim.input.handsDown = i++ === 0;
    sim.input.handsHeld = true;
    if (start < 0 && sim.hero.state === H.CLIMB) start = sim.frame;
    if (caught < 0 && sim.hero.hidden) caught = sim.frame - start;
  }, (e) => {
    if (e.type === "noise" && e.a === NUMBERS.noise.climbPost) noise++;
  });
  assert.equal(sim.hero.state, H.POSTED);
  assert.equal(sim.hero.post, 0);
  assert.equal(sim.hero.x, 0, "on the post's x");
  assert.equal(sim.hero.postZ, -1.1);
  assert.equal(sim.hero.staff, STAFF_AT.PLANTED, "his own staff stays where it is");
  assert.equal(sim.hero.staffX, 6);
  assert.equal(noise, 1);
  assert.equal(caught, HF.climbPost.marks.caught);
  assert.equal(HF.climbPost.total, 42);
});
