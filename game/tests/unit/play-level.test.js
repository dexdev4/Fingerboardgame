// Level 1 and the balance (game/web/js/play/level.js; design.md §9, §11): the level is valid, a
// careful bot (sneak, hide, light every lamp, one gate fight with parries) finishes it without
// dying, a reckless bot (walk on, attack everything) dies before the gate, one Laid-Out can be
// beaten losing at most 2 hits while two at once usually kill him, a careful player passes Z1 by
// hiding, hiding in front of a watcher fails, and the irons lay a Laid-Out to rest in one hit.

import assert from "node:assert/strict";
import { test } from "node:test";
import { LEVEL1, validateLevel } from "../../web/js/play/level.js";
import { createSim } from "../../web/js/play/sim.js";
import { makeRng } from "../../web/js/play/rules.js";
import { ACT, ALERT } from "../../web/js/play/brain.js";
import { HSTATE, STAFF_AT } from "../../web/js/play/hero.js";

const H = HSTATE;
/** A flat open field for duels: zone 1 everywhere, the only lamp far away, no barriers or posts. */
const FLAT = {
  lane: { ...LEVEL1.lane, minX: -50, maxX: 50 }, start: { x: 0, facing: 1 },
  lamps: [{ x: -45, z: -1, height: 1.95, radius: 4, end: true }], posts: [], decoys: [], cover: [],
  zones: [{ from: -50, to: 50, light: 1 }], barriers: [], foes: [], end: { lamp: 0 },
};

// ---- the bots ---------------------------------------------------------------------------------------

function clearHeld(inp) {
  inp.move = 0;
  inp.run = inp.cup = inp.handsHeld = inp.toward = false;
}

/**
 * What every bot can do in a fight. `parry: false` meets parryable attacks by stepping out of
 * reach instead (then punishes the recovery); `dodge: true` dodges away from every attack and walks
 * back in to punish while the attack cools down. `human: true` plays with a person's timing: it sees
 * a telegraph only after a 0.25 s reaction and presses parry or dodge up to 5 frames early or late.
 */
function tactics(sim, { parry = true, human = false, dodge = false } = {}) {
  const hero = sim.hero, inp = sim.input, foes = sim.foes;
  const t = {};
  const reaction = human ? 15 : 0, luck = makeRng(sim.seed + 1000);
  const planFor = new Float64Array(foes.length * 2).fill(-1); // [attack start frame, parry frame] per foe
  /** The telegraph frame he presses parry (or dodge) on for this attack. */
  const parryAt = (f, tel) => {
    const start = sim.frame - f.t;
    if (planFor[2 * f.index] !== start) {
      planFor[2 * f.index] = start;
      // Parry: catch frames 2–9, so aim at 6 frames ahead; dodge: i-frames from 4, so aim at 10.
      planFor[2 * f.index + 1] = tel - (dodge ? 10 : 6) + (human ? Math.floor(luck.next() * 11) - 5 : 0);
    }
    return Math.max(reaction, planFor[2 * f.index + 1]);
  };
  t.free = () => hero.state === H.IDLE || hero.state === H.MOVE;
  t.go = (x, tol = 0.08) => {
    const dx = x - hero.x;
    inp.move = dx > tol ? 1 : dx < -tol ? -1 : 0;
    return inp.move === 0;
  };
  t.down = (f) => f.act === ACT.FALL || f.act === ACT.DOWN || f.dead || f.collapsing;
  t.alive = (f) => f.active && !f.dead && !f.collapsing;
  /** The nearest standing foe hunting him within range (other than `not`). */
  t.nearHunter = (range, not) => {
    let best = null, bd = range;
    for (const f of foes) {
      if (f === not || !f.active || t.down(f) || f.alert !== ALERT.HUNTING) continue;
      const d = Math.abs(f.x - hero.x);
      if (d < bd) {
        bd = d;
        best = f;
      }
    }
    return best;
  };
  /** The foe whose telegraph will reach him soonest (within its reach + 0.4 m), or null. */
  t.threat = () => {
    let best = null, left = 1e9;
    for (const f of foes) {
      if (!f.active || f.dead || f.act !== ACT.TELEGRAPH || f.t < reaction) continue;
      const atk = f.def.attacks[f.attack];
      if (Math.abs(f.x - hero.x) > atk.reach + (atk.scuttle || 0) + 0.4) continue;
      const l = atk.frames.telegraph - f.t;
      if (l < left) {
        left = l;
        best = f;
      }
    }
    return best;
  };
  /** Meet a telegraphed attack: parry it (drawn, parryable), else step out of its reach, or dodge (slung). */
  t.defend = (f) => {
    const atk = f.def.attacks[f.attack], tel = atk.frames.telegraph;
    const d = f.x - hero.x, ad = Math.abs(d), dir = d > 0 ? 1 : -1;
    if (dodge) {
      if (f.t === parryAt(f, tel)) {
        inp.dodge = true;
        inp.move = -dir;
      }
      return;
    }
    if (hero.staff === STAFF_AT.HAND && atk.parry !== "none" && parry) {
      const at = parryAt(f, tel);
      if (f.t < at) {
        if (hero.facing !== dir) inp.move = dir;
      } else if (f.t === at) inp.parry = true;
      return;
    }
    if (hero.staff !== STAFF_AT.HAND) {
      if (f.t === tel - 6) {
        inp.dodge = true;
        inp.move = -dir;
      }
      return;
    }
    if (f.t >= tel - 24 && ad < atk.reach + 0.25) inp.move = -dir;
  };
  /** One step of a duel with the staff drawn: meet threats, punish openings (a parry, a stumble, a recovery). */
  t.fight = (f) => {
    const d = f.x - hero.x, ad = Math.abs(d), dir = d > 0 ? 1 : -1;
    if (hero.state === H.PARRY) {
      if (hero.sub === 1 && hero.t >= 6) inp.attack = true;
      return;
    }
    // The attack it just made is cooling down (dodge mode): walk back in and punish.
    let cool = 0;
    for (let k = 0; k < f.def.attacks.length - 1; k++) cool = Math.max(cool, f.cool[k]);
    const cooling = dodge && cool > 40 && f.act !== ACT.TELEGRAPH;
    if (hero.state === H.ATTACK) {
      if ((f.open || cooling || f.act === ACT.RECOVER || f.act === ACT.FALL) && hero.t >= 9) inp.attack = true;
      return;
    }
    if (!t.free()) return;
    const th = t.threat();
    if (th) return t.defend(th);
    if (hero.staff !== STAFF_AT.HAND) {
      inp.staff = true;
      return;
    }
    if (hero.facing !== dir) {
      inp.move = dir;
      return;
    }
    if ((f.open && !f.def.heavy && f.act === ACT.STAGGER) || (!f.def.heavy && f.act === ACT.RECOVER) || cooling) {
      if (ad > 1.3) inp.move = dir;
      else inp.attack = true;
      return;
    }
    if (ad > 1.7) inp.move = dir;
  };
  /** fight(), plus pins while it is down. */
  t.duel = (f) => {
    if (t.down(f) && t.alive(f) && hero.staff === STAFF_AT.HAND) {
      const d = f.x - hero.x, dir = d > 0 ? 1 : -1;
      if (!t.free()) return;
      if (hero.facing !== dir || Math.abs(d) > 0.75) inp.move = dir;
      else inp.attack = true;
      return;
    }
    t.fight(f);
  };
  return t;
}

/** A careful player: sneaks, hides on posts, lights every lamp, fights only at the gate (with parries). */
function careful(sim, log = () => {}) {
  const hero = sim.hero, inp = sim.input, foes = sim.foes;
  const z1 = foes[0], z2 = foes[1], z4 = foes[3], z5 = foes[4];
  const { free, go, down, alive, nearHunter, threat, defend, fight, duel } = tactics(sim);
  let phase = "lampA", hold = 0, engaged = false, duelFoe = null, pullT = 0;
  const tap = () => (inp.handsDown = true);
  const set = (p) => {
    if (p !== phase) log(`${sim.frame} ${p} x=${hero.x.toFixed(2)} flame=${hero.health.toFixed(2)}`);
    phase = p;
    hold = 0;
  };
  const plant = (next) => {
    if (hero.state === H.POSTED) return set(next);
    if (free() && hold < 20) {
      if (hold === 0) inp.handsDown = true;
      inp.handsHeld = true;
      hold++;
    }
  };
  const watching = (f, range) => alive(f) && (f.x - hero.x) * f.facing < 0 && Math.abs(f.x - hero.x) < range;
  const onGround = () => !hero.posted && hero.state !== H.PLANT && hero.state !== H.CLIMB && hero.state !== H.HOOK &&
    hero.state !== H.DROP && hero.state !== H.LEAP && hero.state !== H.STRIKE && hero.state !== H.LIGHT && hero.state !== H.LIFT;
  /** Before the gate: pull the staff after a drag-down, fight whoever found him, stow after. True when it acted. */
  const guard = () => {
    if (phase === "gate" || phase === "lych" || !onGround()) return false;
    if (duelFoe && (!alive(duelFoe) || (!down(duelFoe) && duelFoe.alert !== ALERT.HUNTING && Math.abs(duelFoe.x - hero.x) > 5))) duelFoe = null;
    if (!duelFoe) duelFoe = nearHunter(3, null);
    if (hero.staff === STAFF_AT.PLANTED && free()) {
      const th = threat();
      if (th) {
        defend(th);
        return true;
      }
      if (go(hero.staffX, 0.3)) {
        if ((pullT++ & 1) === 0) inp.handsDown = true; // a tap of Hands at it pulls it
        else inp.handsUp = true;
      }
      return true;
    }
    if (duelFoe) {
      duel(duelFoe);
      return true;
    }
    if (hero.staff === STAFF_AT.HAND && phase !== "pen") {
      if (free()) inp.staff = true;
      return true;
    }
    return false;
  };
  return () => {
    clearHeld(inp);
    if (hero.state === H.HEAP || hero.state === H.RELIGHT) {
      const lamp = sim.lastLamp; // back at a lamp: start the phase that lamp begins
      phase = lamp === 0 ? "z1wait" : lamp === 1 ? "pen" : "lampA";
      duelFoe = null;
      return;
    }
    if (guard()) return;
    if (!alive(z1) && (phase === "z1wait" || phase === "z1follow")) set("cross");
    switch (phase) {
      case "lampA":
        if (sim.lamps[0].lit) return set("z1wait");
        if (go(-21.6) && free() && hero.vx === 0) tap();
        return;
      case "z1wait":
        // Wait cupped behind the lamp until Z1 walks +x away from him.
        inp.cup = true;
        go(-22.2);
        if (z1.facing === 1 && z1.act === ACT.PATROL && z1.x > -16.6 && z1.alert === ALERT.UNAWARE) set("z1follow");
        return;
      case "z1follow":
        // Sneak 2.8 m behind Z1; plant while it waits at its +x end facing away.
        inp.cup = true;
        go(Math.min(-12.8, z1.x - 2.8));
        if (z1.act === ACT.IDLE && z1.x > -10.3 && hero.x > -13.25 && free()) set("z1plant");
        return;
      case "z1plant":
        return plant("z1posted");
      case "z1posted": {
        // Drop once Z1 has walked past going −x, while Z2 walks away from the fence.
        const z1gone = !alive(z1) || (z1.routeDir === -1 && z1.facing === -1 && z1.x < hero.x - 1.3 && !(z1.act === ACT.IDLE && z1.t > 90));
        const z2ok = !alive(z2) || (z2.alert === ALERT.UNAWARE && z2.routeDir === 1 && z2.x > -8);
        if (z1gone && z2ok) {
          tap();
          set("cross");
        }
        return;
      }
      case "cross":
        if (!free() && hero.state !== H.AIR) return;
        inp.cup = Math.abs(z1.x - hero.x) < 3.8 || hero.x > -8.8;
        go(-8.4);
        if (hero.x > -9.7 && hero.x < -9.2 && hero.y === 0 && free()) inp.jump = true;
        if (hero.x > -8.6 && hero.y === 0 && free()) {
          // Z2 coming but far: hide here; else follow it to the empty post.
          if (alive(z2) && z2.routeDir === -1 && z2.x - hero.x > 6.3) set("fencePlant");
          else set("z2post");
        }
        return;
      case "fencePlant":
        return plant("fencePosted");
      case "fencePosted":
        if (!alive(z2) || (z2.routeDir === 1 && z2.facing === 1 && z2.act === ACT.PATROL && z2.x - hero.x > 3.3 && (z1.facing === -1 || hero.x - z1.x > 4))) {
          tap();
          set("z2post");
        }
        return;
      case "z2post":
        // Sneak to the empty post at −5 (3.4 m behind Z2) and climb it when nobody watches.
        if (!free()) return;
        if (!alive(z2)) return set("lampB");
        inp.cup = true;
        if (z2.x > hero.x && z2.x - hero.x < 3.4 && (z2.routeDir === 1 || z2.facing === -1)) return;
        if (z2.act === ACT.LOOK && z2.facing === -1 && z2.x > hero.x) return; // it looks round: stand still
        if (go(-5.45) && !watching(z2, 6.6) && !watching(z1, 6.6)) {
          tap();
          set("z2climb");
        }
        return;
      case "z2climb":
        if (hero.state === H.POSTED) set("z2posted");
        else if (free()) set("z2post");
        return;
      case "z2posted":
        // Drop while Z2 waits at its −x end facing away, and Z1 does not look this way.
        if (!alive(z2) || (z2.act === ACT.IDLE && z2.x < -7.6 && z2.facing === -1 && z2.t < 40 && !watching(z1, 7))) {
          tap();
          set("lampB");
        }
        return;
      case "lampB":
        if (sim.lamps[1].lit && free()) return set("pen");
        if (!free()) return;
        if (go(0.3) && hero.vx === 0) tap();
        return;
      case "pen":
        // Over the stile, draw past the sleeper; out of the Thresher's sight at 7.6, wait for the
        // Gleaner to prowl to the far end of its path (the fight's noise then takes longest to bring it).
        if (!free() && hero.state !== H.AIR && hero.state !== H.DRAW) return;
        if (hero.staff === STAFF_AT.HAND && alive(z5) && z5.alert === ALERT.UNAWARE && !(z5.x > 20.5 && z5.routeDir === 1) && hero.x < 8) {
          go(7.6);
          return;
        }
        go(9.5);
        if (hero.x > 3.2 && hero.x < 3.6 && hero.y === 0 && hero.staff === STAFF_AT.SLUNG) inp.jump = true;
        if (hero.x > 7 && hero.staff === STAFF_AT.SLUNG && free()) inp.staff = true;
        if (hero.x > 9 && hero.staff === STAFF_AT.HAND) set("gate");
        return;
      case "gate": {
        // The forced fight: parry the Thresher's shove (or step out of its overhead), and lift the
        // gate while it is down.
        if (sim.barriers[2].open) return set("lych");
        if (hero.state === H.LIFT) {
          inp.handsHeld = true;
          return;
        }
        const other = nearHunter(3.5, z4); // a second foe in on the fight comes first
        if (other) return fight(other);
        if (down(z4) || z4.act === ACT.GETUP) {
          if (hero.staff === STAFF_AT.HAND && free()) {
            inp.staff = true;
            inp.move = 1;
            return;
          }
          if (hero.state === H.STOW) {
            inp.move = 1;
            return;
          }
          inp.run = true;
          if (free() && go(14.4, 0.12) && Math.abs(hero.vx) < 0.5) {
            inp.handsDown = true;
            inp.handsHeld = true;
          }
          return;
        }
        if (hero.staff !== STAFF_AT.HAND) {
          if (free()) inp.staff = true;
          return;
        }
        return fight(z4);
      }
      case "lych": {
        // Run for the last lamp; meet the Gleaner if it comes (4 m in, 6 m out).
        if (sim.done || hero.state === H.LIGHT) return;
        if (!engaged && nearHunter(4, null) === z5) engaged = true;
        if (engaged && (down(z5) || z5.alert !== ALERT.HUNTING || Math.abs(z5.x - hero.x) > 6)) engaged = false;
        if (engaged) {
          if (hero.staff === STAFF_AT.SLUNG) {
            if (free()) inp.staff = true;
            return;
          }
          return fight(z5);
        }
        if (hero.staff === STAFF_AT.HAND && free()) {
          inp.staff = true;
          inp.move = 1;
          return;
        }
        if (!free() && hero.state !== H.STOW) return;
        inp.run = true;
        if (go(24.4, 0.15) && free() && hero.vx === 0) tap();
        return;
      }
    }
  };
}

/** A reckless player: walks right, draws, attacks whatever is in front, jumps barriers, lifts the gate. */
function reckless(sim) {
  const hero = sim.hero, inp = sim.input, foes = sim.foes;
  let liftT = 0;
  return () => {
    clearHeld(inp);
    if (hero.state === H.LIFT) {
      inp.handsHeld = true;
      return;
    }
    const free = hero.state === H.IDLE || hero.state === H.MOVE;
    if (hero.staff === STAFF_AT.SLUNG && free && hero.x > -20) {
      inp.staff = true;
      return;
    }
    let near = 99;
    for (const f of foes) {
      if (!f.active || f.dead || f.collapsing) continue;
      near = Math.min(near, Math.abs(f.x - hero.x));
    }
    for (const b of sim.barriers) {
      if (!b.open && b.kind !== "gate" && b.x - hero.x > 0.1 && b.x - hero.x < 0.5 && hero.y === 0 && free) {
        inp.move = 1;
        inp.jump = true;
        return;
      }
    }
    if (near < 1.5) {
      inp.attack = (sim.frame & 3) === 0;
      return;
    }
    inp.move = 1;
    for (const b of sim.barriers) {
      if (b.open || b.kind !== "gate" || Math.abs(b.x - hero.x) >= 0.7 || !free) continue;
      inp.move = 0;
      if (liftT++ === 0 || hero.state !== H.LIFT) inp.handsDown = true;
      inp.handsHeld = true;
    }
  };
}

/** Runs a bot on a sim; stops when the level is done, `until(sim)` holds, or after maxFrames. */
function play(sim, policy, maxFrames, until = () => false) {
  let deaths = 0, hurts = 0, firstDeathX = null;
  for (let i = 0; i < maxFrames && !sim.done && !until(sim); i++) {
    policy();
    sim.step();
    sim.events.drain((e) => {
      if (e.type === "death") {
        deaths++;
        if (firstDeathX === null) firstDeathX = e.x;
      }
      if (e.type === "hurt") hurts++;
    });
  }
  return { done: sim.done, deaths, hurts, firstDeathX, frame: sim.frame };
}

// ---- the tests ----------------------------------------------------------------------------------------

test("level: LEVEL1 is valid, and validateLevel finds broken levels", () => {
  assert.deepEqual(validateLevel(LEVEL1), []);
  const broken = structuredClone(LEVEL1);
  broken.foes[0].route.from = -30;
  broken.foes.push({ ...broken.foes[1] });
  broken.posts.push({ x: 2, z: -0.2, kind: "empty" });
  broken.barriers.splice(1, 0, { x: 3, kind: "fence", height: 1.6 });
  broken.foes.push({ id: "zz", key: "laidout", x: 1.5, lane: "far", facing: 1, route: { kind: "guard" } });
  const p = validateLevel(broken).join("\n");
  assert.match(p, /outside the lane/);
  assert.match(p, /duplicate id/);
  assert.match(p, /behind the far lane/);
  assert.match(p, /not reachable/);
  assert.match(p, /inside the lamp/);
  // Lamp B cuts Z2's patrol to −8…−3: more than 1 m stays.
  const cut = structuredClone(LEVEL1);
  cut.foes[1].route = { kind: "patrol", from: -3.5, to: 0, wait: [3, 3] };
  cut.foes[1].x = -2;
  assert.match(validateLevel(cut).join("\n"), /less than 1 m of its route/);
});

test("level: a careful bot finishes level 1 without dying on seeds 1..5 (one gate fight, with parries)", () => {
  const results = [];
  for (let seed = 1; seed <= 5; seed++) {
    const sim = createSim({ seed });
    const r = play(sim, careful(sim), 60 * 420);
    results.push({ seed, ...r, parries: sim.counts.parry, gates: sim.counts.gate, lamps: sim.lamps.filter((l) => l.lit).length });
  }
  const clean = results.filter((r) => r.done && r.deaths === 0);
  assert.ok(clean.length >= 4, `finished without dying: ${clean.map((r) => r.seed)} of ${JSON.stringify(results)}`);
  for (const r of clean) {
    assert.equal(r.lamps, 3, `seed ${r.seed}: every lamp lit`);
    assert.equal(r.gates, 1, `seed ${r.seed}: the gate lifted`);
    assert.ok(r.parries >= 1, `seed ${r.seed}: the gate fight used a parry`);
    assert.ok(r.frame / 60 > 120 && r.frame / 60 < 420, `seed ${r.seed}: ${r.frame / 60} s`);
  }
});

test("level: a reckless bot dies before the gate on most seeds", () => {
  const before = [];
  for (let seed = 1; seed <= 5; seed++) {
    const sim = createSim({ seed });
    const r = play(sim, reckless(sim), 60 * 200);
    if (r.firstDeathX !== null && r.firstDeathX < LEVEL1.barriers[2].x) before.push(seed);
  }
  assert.ok(before.length >= 4, `died before the gate on seeds ${before}`);
});

test("level: a careful player passes Z1 by hiding, every time", () => {
  for (let seed = 1; seed <= 6; seed++) {
    const sim = createSim({ seed });
    const z1 = sim.foes[0];
    let maxAlert = 0, passedWhilePosted = false;
    const policy = careful(sim);
    play(sim, () => {
      policy();
      maxAlert = Math.max(maxAlert, z1.alert);
      if (sim.hero.posted && z1.x < sim.hero.x - 0.5 && z1.routeDir === -1) passedWhilePosted = true;
    }, 60 * 240, (s) => s.hero.x > -8.6 && s.hero.y === 0);
    assert.ok(sim.hero.x > -8.6, `seed ${seed}: over the fence (x ${sim.hero.x.toFixed(2)})`);
    assert.ok(passedWhilePosted, `seed ${seed}: Z1 walked past him on his post`);
    assert.equal(maxAlert, ALERT.UNAWARE, `seed ${seed}: Z1 never noticed him`);
    assert.equal(sim.counts.found + sim.counts.hurt + sim.counts.death, 0, `seed ${seed}`);
  }
});

test("level: hiding in front of a watching zombie fails", () => {
  const sim = createSim({ seed: 1 });
  sim.lightLamp(0);
  // Z1 starts at −12 walking −x: he plants 2.6 m in front of it.
  sim.teleport(-14.6);
  sim.hero.facing = 1;
  const z1 = sim.foes[0];
  let sawHide = false;
  for (let i = 0; i < 60 * 8 && sim.hero.state !== H.KNOCKED; i++) {
    sim.input.handsDown = i === 0;
    sim.input.handsHeld = i < 20;
    sim.step();
    sawHide ||= z1.sawHide;
  }
  assert.ok(sawHide, "it saw him plant");
  assert.equal(sim.counts.found, 1);
  assert.equal(sim.counts.drag, 1);
  assert.equal(sim.hero.state, H.KNOCKED);
  assert.equal(sim.hero.staff, STAFF_AT.PLANTED);
  assert.ok(Math.abs(sim.hero.staffX + 14.6) < 1e-9, "the staff stays in the ground at the post");
  assert.ok(Math.abs(sim.hero.health - 0.9) < 1e-9);
});

/** A duel on the flat field against foes spawned hunting (`spec`: [key, x] pairs); the hero starts drawn at 0. */
function duel(seed, spec, opts = {}) {
  const sim = createSim({ level: FLAT, seed });
  sim.clearFoes();
  sim.teleport(0);
  sim.hero.staff = STAFF_AT.HAND;
  const idx = spec.map(([key, x]) => sim.spawn(key, x, { facing: x > 0 ? -1 : 1, alert: "hunting" }));
  const them = idx.map((i) => sim.foes[i]);
  const t = tactics(sim, opts);
  let hits = 0;
  const policy = () => {
    clearHeld(sim.input);
    if (!sim.hero.present) return;
    // The nearest standing one; when all are down, pin the nearest.
    let target = t.nearHunter(99, null);
    if (!target) {
      let bd = 1e9;
      for (const f of them) if (t.alive(f) && Math.abs(f.x - sim.hero.x) < bd) [bd, target] = [Math.abs(f.x - sim.hero.x), f];
    }
    if (target) t.duel(target);
  };
  const r = play(sim, () => {
    const h0 = sim.hero.health;
    policy();
    if (sim.hero.health < h0) hits++;
  }, 60 * 120, () => them.every((f) => !t.alive(f)) || sim.hero.state === H.HEAP);
  return { ...r, won: them.every((f) => !t.alive(f)), dead: r.deaths > 0, hurts: sim.counts.hurt, sim, them };
}

test("level: one Laid-Out is beaten losing at most 2 hits (parry, step back or dodge, and punish)", () => {
  // A player with a person's timing (0.25 s reaction, parries up to 5 frames off) who parries and punishes.
  for (let seed = 1; seed <= 8; seed++) {
    const r = duel(seed, [["laidout", 2.5]], { human: true });
    assert.ok(r.won && !r.dead, `human, seed ${seed}: won ${r.won} dead ${r.dead}`);
    assert.ok(r.hurts <= 2, `human, seed ${seed}: ${r.hurts} hits taken`);
    const s = r.frame / 60;
    assert.ok(s > 10 && s < 60, `seed ${seed}: ${s.toFixed(1)} s (it is hard to kill)`);
  }
  // Without parries: step out of its swipe and punish the recovery with a full string.
  for (let seed = 1; seed <= 4; seed++) {
    const r = duel(seed, [["laidout", 2.5]], { parry: false });
    assert.ok(r.won && !r.dead && r.hurts <= 2, `step back, seed ${seed}: won ${r.won}, ${r.hurts} hits`);
    assert.equal(r.sim.counts.parry, 0);
  }
  // Dodging (with a person's timing) and punishing while its swipe cools down.
  for (let seed = 1; seed <= 8; seed++) {
    const r = duel(seed, [["laidout", 2.5]], { dodge: true, human: true });
    assert.ok(r.won && !r.dead && r.hurts <= 2, `dodge, seed ${seed}: won ${r.won}, ${r.hurts} hits`);
    assert.equal(r.sim.counts.parry, 0);
  }
});

test("level: two Laid-Outs at once usually kill him", () => {
  let deaths = 0;
  for (let seed = 1; seed <= 5; seed++) if (duel(seed, [["laidout", 2.5], ["laidout", -2.5]], { human: true }).dead) deaths++;
  assert.ok(deaths >= 4, `${deaths} of 5`);
});

test("level: with ?weapon=irons one hit lays a Laid-Out to rest", () => {
  const sim = createSim({ seed: 2, weapon: "irons" });
  sim.teleport(-13);
  sim.hero.staff = STAFF_AT.HAND;
  sim.hero.facing = 1;
  const z1 = sim.foes[0];
  for (let i = 0; i < 40; i++) {
    sim.input.attack = i === 0;
    sim.step();
  }
  assert.equal(sim.counts.swing, 1);
  assert.equal(sim.counts.hit, 1);
  assert.equal(sim.counts.layToRest, 1);
  assert.ok(z1.collapsing || z1.dead);
  // Laid to rest stays dead through a death and relight.
  sim.relight();
  assert.ok(z1.collapsing || z1.dead);
  assert.equal(sim.snapshot().hero.weapon, "irons");
});
