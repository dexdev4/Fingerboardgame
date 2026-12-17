// The play simulation allocates nothing per step (game/docs/ARCHITECTURE.md: per-frame paths must
// not allocate). 600 sim.step()s of a running fight — the string, parries, dodges, hits taken,
// grabs, knockdowns, noises, spacing, the event ring and what the view reads — are sampled with
// V8's heap profiler, the same way animator.test.js checks the animator.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Session } from "node:inspector/promises";
import { NUMBERS } from "../../web/js/play/rules.js";
import { LEVEL1 } from "../../web/js/play/level.js";
import { createSim } from "../../web/js/play/sim.js";
import { foePresentation } from "../../web/js/play/brain.js";
import { HSTATE as H, STAFF_AT, heroPresentation } from "../../web/js/play/hero.js";

const FLAT = {
  lane: { ...LEVEL1.lane, minX: -50, maxX: 50 }, start: { x: 0, facing: 1 },
  lamps: [{ x: -45, z: -1, height: 1.95, radius: 4 }], posts: [], decoys: [], cover: [],
  zones: [{ from: -50, to: 50, light: 1 }], barriers: [], foes: [], end: { lamp: 0 },
};

test("play: 600 steps of a running fight allocate nothing", async () => {
  const sim = createSim({ level: FLAT, seed: 7, numbers: NUMBERS });
  sim.clearFoes();
  sim.teleport(0);
  sim.hero.staff = STAFF_AT.HAND;
  const foes = [
    sim.spawn("laidout", 1.6, { facing: -1, alert: "hunting" }),
    sim.spawn("thresher", -1.8, { facing: 1, alert: "hunting" }),
    sim.spawn("gleaner", 4.5, { facing: -1, alert: "hunting" }),
    sim.spawn("laidout", 8, { facing: -1, route: { kind: "sleep" } }),
  ].map((i) => sim.foes[i]);
  const heroOut = {}, foeOut = {};
  const tally = { hit: 0, hurt: 0, swing: 0, noise: 0, knockdown: 0 };
  const onEvent = (e) => {
    if (e.type in tally) tally[e.type]++;
  };
  const inp = sim.input;
  const cycle = (frames, extra) => {
    for (let i = 0; i < frames; i++) {
      const hero = sim.hero, k = i % 240;
      // Keep the fight going: nobody is laid to rest and his flame never goes out.
      for (let j = 0; j < foes.length; j++) if (foes[j].rot < 6) foes[j].rot = foes[j].def.rot;
      if (hero.health < 0.5) sim.setHealth(1);
      if (hero.state === H.HEAP || hero.state === H.RELIGHT) sim.teleport(0);
      if (hero.staff === STAFF_AT.SLUNG && k === 200) inp.staff = true;
      inp.attack = k < 120 && i % 7 === 0;
      inp.parry = k >= 120 && k < 180 && i % 11 === 0;
      inp.dodge = k >= 180 && i % 29 === 0;
      inp.move = k >= 180 && k < 200 ? (hero.x > 0 ? -1 : 1) : 0;
      sim.step();
      sim.events.drain(onEvent);
      heroPresentation(hero, heroOut);
      for (let j = 0; j < foes.length; j++) foePresentation(foes[j], foeOut);
      if (extra) extra(i);
    }
  };
  cycle(20000); // warm up every path until the optimiser has settled (shorter warm-ups still see it recompile)
  for (const key in tally) tally[key] = 0;
  const session = new Session();
  session.connect();
  const objects = async (frames, extra) => {
    await session.post("HeapProfiler.startSampling", { samplingInterval: 16, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    cycle(frames, extra);
    const { profile } = await session.post("HeapProfiler.stopSampling");
    const where = new Map();
    (function walk(node, inside) {
      const url = node.callFrame.url;
      const own = url.includes("/web/js/play/") ? "play" : url.includes("play-alloc.test") ? "test" : inside;
      where.set(node.id, own);
      for (const child of node.children) walk(child, own);
    })(profile.head, null);
    const count = { play: 0, test: 0, numbers: 0 };
    for (const s of profile.samples) {
      const own = where.get(s.nodeId);
      if (!own) continue;
      if (s.size >= 40) count[own]++;
      else if (own === "play") count.numbers += s.size;
    }
    return count;
  };
  const frames = 600;
  const clean = await objects(frames);
  const fight = { ...tally };
  const keep = [];
  const leaky = await objects(frames, (i) => (keep[i & 7] = [i, i, i, i]));
  session.disconnect();
  // It really was a fight: his swings landed, theirs did too, someone went down, noises spread.
  assert.ok(fight.swing >= 8 && fight.hit >= 8, `swings ${fight.swing}, hits ${fight.hit}`);
  assert.ok(fight.hurt >= 1, `hurt ${fight.hurt}`);
  assert.ok(fight.knockdown >= 1, `knockdowns ${fight.knockdown}`);
  assert.ok(fight.noise >= 15, `noises ${fight.noise}`);
  assert.ok(leaky.test > frames * 0.7, `control: ${leaky.test} arrays seen for ${frames} allocated`);
  // What remains is the engine boxing numbers (samples under 40 bytes, not counted) and a stray
  // folded box now and then; one real allocation a step would be ~600.
  assert.ok(clean.play < frames / 10, `${clean.play} objects over ${frames} steps`);
});
