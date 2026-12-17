// The Unburied's minds (game/web/js/play/brain.js; design.md §6.4–6.5, §8.2): the alert timeline,
// investigating a noise, lit lamps as safe zones (the edge, the give-up, lighting one), the group
// pull of a long fight, Strike a Light's blindness, spacing, groans, backing off, and what the view
// is told to play.

import assert from "node:assert/strict";
import { test } from "node:test";
import { NUMBERS } from "../../web/js/play/rules.js";
import { FOE_TIMERS } from "../../web/js/play/frames.js";
import { LEVEL1 } from "../../web/js/play/level.js";
import { createSim } from "../../web/js/play/sim.js";
import { ACT, ALERT, foePresentation, isAttacking } from "../../web/js/play/brain.js";
import { HSTATE, STAFF_AT } from "../../web/js/play/hero.js";

const H = HSTATE;
const FLAT = {
  lane: { ...LEVEL1.lane, minX: -50, maxX: 50 }, start: { x: 0, facing: 1 },
  lamps: [{ x: -45, z: -1, height: 1.95, radius: 4 }], posts: [], decoys: [], cover: [],
  zones: [{ from: -50, to: 50, light: 1 }], barriers: [], foes: [], end: { lamp: 0 },
};
const LAMPED = { ...FLAT, lamps: [{ x: 0, z: -1, height: 1.95, radius: 4 }] };
const CALM = structuredClone(NUMBERS);
CALM.luck.crit = 0;
CALM.luck.stumble = 0;

function arena({ level = FLAT, numbers = CALM, seed = 1 } = {}) {
  const sim = createSim({ level, seed, numbers });
  sim.clearFoes();
  sim.teleport(0);
  return sim;
}
/** Steps until `cond` holds (or n steps); `each` runs before each step. Returns the steps taken. */
function until(sim, cond, n = 3600, each) {
  for (let i = 0; i < n; i++) {
    if (cond()) return i;
    if (each) each(i);
    sim.step();
    sim.events.drain(() => {});
  }
  return n;
}

test("brain: unaware → suspicious → searching → hunting → lost → patrol, with its timings", () => {
  const sim = arena();
  const f = sim.foes[sim.spawn("laidout", 4, { facing: -1 })];
  const alerts = [];
  const log = () => sim.events.drain((e) => {
    if (e.type === "alert" && e.a === f.index) alerts.push([e.b, sim.frame]);
  });
  // He stands in the open 4 m in front of it, flame full.
  for (let i = 0; i < 600 && f.alert !== ALERT.HUNTING; i++) {
    sim.hero.iframes = 99;
    sim.step();
    log();
  }
  assert.deepEqual(alerts.map((a) => a[0]), [ALERT.SUSPICIOUS, ALERT.SEARCHING, ALERT.HUNTING]);
  const [sus, sea, hun] = alerts.map((a) => a[1] / 60);
  assert.ok(sus > 0.5 && sus < 1.1, `suspicious after ${sus} s`);
  assert.ok(sea > sus && hun > sea && hun < 3.5, `searching ${sea} s, hunting ${hun} s`);
  assert.equal(f.meter, 1);
  // He vanishes (out of sight, far away): lost after 4 s without contact.
  const seenAt = sim.hero.x;
  sim.teleport(-40);
  const t0 = sim.frame;
  for (let i = 0; i < 60 * 30 && f.alert !== ALERT.UNAWARE; i++) {
    sim.step();
    log();
  }
  const [lost, back] = alerts.slice(3);
  assert.equal(lost[0], ALERT.LOST);
  assert.ok(Math.abs((lost[1] - t0) / 60 - NUMBERS.alert.lostAfter) < 0.05, `lost after ${(lost[1] - t0) / 60} s`);
  assert.equal(f.point, seenAt, "it searches where it last saw him");
  assert.equal(back[0], ALERT.UNAWARE);
  const search = (back[1] - lost[1]) / 60;
  assert.ok(search >= NUMBERS.alert.lostSearch && search < NUMBERS.alert.lostSearch + 6, `searched ${search} s`);
  assert.ok(f.meter <= NUMBERS.alert.after + 1e-9, "left at 0.29, decaying");
  // Then it goes home to its guard spot.
  until(sim, () => Math.abs(f.x - 4) < 0.25 && f.act === ACT.IDLE, 60 * 20);
  assert.ok(Math.abs(f.x - 4) < 0.25);
  assert.equal(f.facing, -1);
});

test("brain: a loud noise is investigated: it walks the near lane to the point, looks round, gives up", () => {
  const sim = arena();
  sim.teleport(-30);
  const f = sim.foes[sim.spawn("laidout", 5, { facing: 1 })];
  assert.equal(f.z, LEVEL1.lane.far);
  sim.noise(1, NUMBERS.noise.hit, true);
  sim.step();
  assert.equal(f.alert, ALERT.SEARCHING);
  assert.equal(f.act, ACT.INVESTIGATE);
  until(sim, () => f.act === ACT.LOOK, 60 * 10);
  assert.ok(Math.abs(f.x - 1) <= NUMBERS.alert.near + 1e-9, `at the point: ${f.x}`);
  assert.equal(f.z, LEVEL1.lane.near, "searchers walk the near lane");
  const t = until(sim, () => f.alert === ALERT.UNAWARE, 60 * 10);
  assert.ok(Math.abs(t / 60 - NUMBERS.alert.searchLook) < 0.1, `looked round ${t / 60} s`);
  // A small noise alone does not send it searching.
  const s2 = arena();
  const g = s2.foes[s2.spawn("laidout", 2, { facing: 1 })];
  for (let i = 0; i < 10; i++) s2.noise(1, NUMBERS.noise.walk, false);
  s2.step();
  assert.ok(g.meter <= NUMBERS.noise.smallCap);
  assert.equal(g.alert, ALERT.SUSPICIOUS);
});

test("brain: a lit lamp is a safe zone: the hunter stops at its edge and gives up after 6 s", () => {
  const sim = arena({ level: LAMPED });
  sim.lightLamp(0);
  sim.teleport(1);
  const f = sim.foes[sim.spawn("laidout", 9, { facing: -1, alert: "hunting" })];
  let minX = 99, edgeAt = -1, lostAt = -1;
  for (let i = 0; i < 60 * 30; i++) {
    sim.step();
    sim.events.drain(() => {});
    minX = Math.min(minX, f.x);
    if (f.act === ACT.WAIT_EDGE && edgeAt < 0) edgeAt = sim.frame;
    if (f.alert === ALERT.LOST && lostAt < 0) lostAt = sim.frame;
  }
  assert.ok(minX >= 4 - 1e-9, `never steps in (closest ${minX})`);
  assert.ok(edgeAt > 0);
  assert.ok(Math.abs((lostAt - edgeAt) / 60 - NUMBERS.alert.edgeGiveUp) < 0.1, `gave up after ${(lostAt - edgeAt) / 60} s`);
  assert.equal(sim.counts.hurt, 0);
  assert.ok(sim.counts.groan >= 2, "it groans at the edge");
  // Having given him up, it doesn't take him up again while he stays in the light: it goes home.
  assert.equal(f.alert, ALERT.UNAWARE);
  assert.ok(f.x > 8.5, `went back (x ${f.x})`);
  // He leaves the light: it can see him again.
  assert.equal(f.shunned, true);
  sim.teleport(6);
  sim.step();
  assert.equal(f.shunned, false);
});

test("brain: a hunter doesn't attack into the light: just inside the edge he takes no blow and it gives him up", () => {
  // The edge is 4 m from the lamp; standing 0.3 m or 0.8 m inside it, he is within a swipe's reach
  // of a hunter waiting outside (review A-R4: it used to strike into the light every 2–3 s).
  for (const inside of [0.3, 0.8]) {
    const sim = arena({ level: LAMPED });
    sim.lightLamp(0);
    sim.teleport(4 - inside);
    sim.hero.facing = 1;
    const f = sim.foes[sim.spawn("laidout", 9, { facing: -1, alert: "hunting" })];
    let lostAt = -1;
    for (let i = 0; i < 60 * 12; i++) {
      sim.step();
      sim.events.drain(() => {});
      if (f.alert === ALERT.LOST && lostAt < 0) lostAt = sim.frame;
    }
    assert.equal(sim.counts.hurt, 0, `${inside} m inside: hurt ${sim.counts.hurt} times`);
    assert.ok(lostAt > 0, `${inside} m inside: it gave him up`);
    assert.ok(f.x >= 4 - 1e-9, `${inside} m inside: it never stepped in (${f.x})`);
  }
});

test("brain: lighting a lamp evacuates it, clamps points and routes to its edges (Z2 then patrols −8…−3)", () => {
  const sim = createSim({ seed: 1 });
  const z2 = sim.foes[1];
  assert.deepEqual([z2.route.from, z2.route.to], [-8, 0]);
  sim.lightLamp(1);
  assert.equal(z2.route.from, -8);
  assert.ok(Math.abs(z2.route.to - -3) <= 0.1, `${z2.route.to}`);
  assert.equal(sim.lastLamp, 1);
  // A hunter inside walks out to the nearer edge; points inside move to the edges.
  const s2 = arena({ level: LAMPED });
  s2.teleport(0.5);
  const f = s2.foes[s2.spawn("laidout", 2, { facing: -1, alert: "hunting" })];
  f.lastKnown = 1;
  f.point = -1;
  s2.lightLamp(0);
  assert.ok(Math.abs(f.lastKnown - 4.05) < 1e-9 && Math.abs(f.point + 4.05) < 1e-9, `${f.lastKnown}, ${f.point}`);
  let out = -1, lost = -1;
  for (let i = 0; i < 60 * 12; i++) {
    s2.step();
    s2.events.drain(() => {});
    if (out < 0 && f.x >= 4) out = s2.frame;
    if (lost < 0 && f.alert === ALERT.LOST) lost = s2.frame;
  }
  assert.ok(out > 0 && out < 60 * 4, "it walked out");
  assert.ok(lost > 0 && Math.abs((lost - out) / 60 - NUMBERS.alert.edgeGiveUp) < 0.6, `lost ${(lost - out) / 60} s after leaving`);
  assert.equal(s2.counts.hurt, 0);
});

test("brain: a long fight pulls others in: a sleeper 7 m off wakes within a few hits", () => {
  const sim = arena();
  sim.hero.staff = STAFF_AT.HAND;
  const target = sim.foes[sim.spawn("thresher", 1.0, { facing: 1 })];
  target.struck = true;
  const sleeper = sim.foes[sim.spawn("laidout", 7, { facing: -1, route: { kind: "sleep" } })];
  assert.equal(sleeper.act, ACT.SLEEP);
  let hits = 0, wokeAfter = -1;
  for (let i = 0; i < 60 * 30 && wokeAfter < 0; i++) {
    sim.hero.iframes = 99;
    sim.input.attack = sim.hero.state === H.IDLE || sim.hero.state === H.ATTACK;
    target.cool.fill(1e6);
    sim.step();
    sim.events.drain((e) => {
      if (e.type === "hit") hits++;
    });
    if (sleeper.act === ACT.WAKE && wokeAfter < 0) wokeAfter = hits;
  }
  assert.ok(wokeAfter > 0 && wokeAfter <= 8, `woke after ${wokeAfter} hits`);
  until(sim, () => sleeper.act !== ACT.WAKE, 200);
  assert.ok(sleeper.alert === ALERT.SEARCHING || sleeper.alert === ALERT.HUNTING);
  assert.ok(Math.abs(sleeper.point - 1) < 1.5, "it comes to the fight");
  // A walker going by does not wake it (sleepers only hear, and footfalls are small).
  const s2 = arena();
  s2.teleport(-3);
  const z = s2.foes[s2.spawn("laidout", 0, { facing: 1, route: { kind: "sleep" } })];
  until(s2, () => s2.hero.x > 3, 600, () => (s2.input.move = 1));
  assert.equal(z.act, ACT.SLEEP);
});

test("brain: Strike a Light blinds for 2 + 2·charge s and knocks down within 1.5 m", () => {
  for (const c of [0.25, 1]) {
    const sim = arena();
    const near = sim.foes[sim.spawn("laidout", 1.2, { facing: -1, alert: "hunting" })];
    const mid = sim.foes[sim.spawn("thresher", -2.4, { facing: 1, alert: "hunting" })];
    const far = sim.foes[sim.spawn("gleaner", 2.5 + 3.5 * c + 0.3, { facing: -1 })];
    sim.strike(c);
    const blind = Math.round((2 + 2 * c) * 60);
    assert.equal(near.act, ACT.FALL, "within 1.5 m: knocked down");
    assert.equal(mid.act, ACT.STAGGER);
    assert.equal(mid.reactT, FOE_TIMERS.staggerStrike);
    assert.deepEqual([near.blindT, mid.blindT, far.blindT], [blind, blind, 0], `charge ${c}`);
    assert.deepEqual([near.rot, mid.rot], [18, 30], "2 rot each");
    // Blind: it perceives nothing; then it comes back searching where the light was.
    sim.teleport(30); // out of everyone's sight, so what it does on coming back is the blindness's doing
    let blindSteps = 0, cameBack = -1, meter = 0, point = NaN;
    for (let i = 0; i < blind + 5; i++) {
      sim.step();
      if (mid.blindT > 0) {
        blindSteps++;
        assert.equal(mid.seen, false);
      } else if (cameBack < 0) {
        // The step its sight returns: searching where the light was.
        cameBack = mid.alert;
        meter = mid.meter;
        point = mid.point;
      }
    }
    assert.ok(Math.abs(blindSteps - (blind - 1)) <= 1);
    assert.equal(cameBack, ALERT.SEARCHING);
    assert.equal(mid.alert, ALERT.SEARCHING);
    assert.ok(meter >= NUMBERS.strike.after);
    assert.equal(point, 0);
  }
});

test("brain: spacing: at most two attack at once, one from each side; the rest hold back", () => {
  const sim = arena();
  sim.hero.staff = STAFF_AT.SLUNG;
  const fs = [
    sim.spawn("laidout", 2, { facing: -1, alert: "hunting" }),
    sim.spawn("laidout", 3, { facing: -1, alert: "hunting" }),
    sim.spawn("thresher", -2, { facing: 1, alert: "hunting" }),
    sim.spawn("gleaner", -3.5, { facing: 1, alert: "hunting" }),
  ].map((i) => sim.foes[i]);
  let maxAttackers = 0, sameSide = 0, attackFrames = 0;
  for (let i = 0; i < 60 * 20; i++) {
    sim.hero.iframes = 99;
    sim.step();
    sim.events.drain(() => {});
    const attackers = fs.filter((f) => isAttacking(f.act));
    maxAttackers = Math.max(maxAttackers, attackers.length);
    if (attackers.length) attackFrames++;
    const left = attackers.filter((f) => f.x <= sim.hero.x).length, right = attackers.length - left;
    if (left > 1 || right > 1) sameSide++;
    for (const f of fs) {
      const holder = sim.tokenL === f.index || sim.tokenR === f.index;
      if (!holder && !isAttacking(f.act) && f.alert === ALERT.HUNTING && i > 180 && f.act !== ACT.CHASE) {
        assert.ok(Math.abs(f.x - sim.hero.x) > NUMBERS.alert.holdBack - 0.25, `${f.id} holds back (${Math.abs(f.x - sim.hero.x).toFixed(2)} m)`);
      }
    }
  }
  assert.ok(attackFrames > 300, "they do attack");
  assert.equal(maxAttackers, 2);
  assert.equal(sameSide, 0, "never two from one side");
});

test("brain: hunters groan every 3 s; a Gleaner too close backs off, at most 45 frames, then rakes", () => {
  const sim = arena();
  sim.teleport(-30);
  const f = sim.foes[sim.spawn("laidout", 0, { facing: -1, alert: "hunting" })];
  sim.hero.present = false; // nobody to chase: it stands and groans
  sim.hero.hidden = true;
  const groans = [];
  for (let i = 0; i < 60 * 10; i++) {
    sim.step();
    sim.events.drain((e) => e.type === "groan" && groans.push(e.frame));
    f.lostT = 0;
  }
  for (let i = 1; i < groans.length; i++) assert.ok(Math.abs(groans[i] - groans[i - 1] - 180) <= 1, `${groans}`);
  assert.ok(groans.length >= 3);
  // Backing off.
  const s2 = arena();
  s2.hero.iframes = 1e9;
  const g = s2.foes[s2.spawn("gleaner", 1.2, { facing: -1, alert: "hunting" })];
  g.cool[0] = 200; // the Rake cools: it wants the Glean's distance
  const pres = {};
  let backing = 0, maxBack = 0;
  for (let i = 0; i < 120; i++) {
    s2.hero.iframes = 1e9;
    s2.step();
    foePresentation(g, pres);
    if (g.backing) {
      backing++;
      assert.equal(pres.clip, "lurch");
      assert.ok(pres.speed < 0, "the lurch played backward");
    }
    maxBack = Math.max(maxBack, g.backT);
  }
  assert.ok(backing > 10, `backed off ${backing} frames`);
  assert.ok(maxBack <= 45 + 1);
});

test("brain: foePresentation names the clip for every act", () => {
  const sim = arena();
  const f = sim.foes[sim.spawn("laidout", 3, { facing: -1, route: { kind: "sleep" } })];
  const out = {};
  assert.equal(foePresentation(f, out).clip, "sleep");
  f.act = ACT.TELEGRAPH;
  f.attack = 0;
  f.t = 12;
  foePresentation(f, out);
  assert.deepEqual([out.clip, out.attack, out.once], ["swipe", "swipe", true]);
  assert.ok(Math.abs(out.at - 12 / 60) < 1e-9);
  f.act = ACT.ACTIVE;
  f.t = 2;
  foePresentation(f, out);
  assert.ok(Math.abs(out.at - (33 + 2) / 60) < 1e-9, "one clip through telegraph, active and recovery");
  const names = { [ACT.PATROL]: "shamble", [ACT.CHASE]: "lurch", [ACT.LOOK]: "search", [ACT.SNIFF]: "sniff", [ACT.FLINCH]: "flinch",
    [ACT.STAGGER]: "stagger", [ACT.FALL]: "fall", [ACT.DOWN]: "down", [ACT.GETUP]: "getUp", [ACT.BLIND]: "blind",
    [ACT.DRAG]: "drag", [ACT.GNAW]: "gnaw", [ACT.CLIMB]: "climb", [ACT.COLLAPSE]: "collapse", [ACT.WAKE]: "wake",
    [ACT.SUSPECT]: "suspicious", [ACT.GRAB_HOLD]: "grabHold", [ACT.IDLE]: "idle" };
  for (const [act, clip] of Object.entries(names)) {
    f.act = Number(act);
    f.backing = false;
    assert.equal(foePresentation(f, out).clip, clip, `act ${act}`);
  }
  assert.equal(out, foePresentation(f, out), "the same object, reused");
});
