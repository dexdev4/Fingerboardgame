// The first level's stage (world/fallow.js through createStage({ layout: "fallow" })): it builds
// in node; every lamp, post, decoy, cover, barrier and the lych-gate of LEVEL1 has its mesh where
// the level puts it, and nothing else stands on the walk lane; the lamps (beacons) and the gate
// work and allocate nothing; relit lamps are the only warm lights and stay under the hero's flame
// (palette.test.js's rule); the view window plus the moon's shadow box stays within the level's
// 85,000-triangle share at every camera x; and the stroll layout is untouched.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Session } from "node:inspector/promises";
import * as THREE from "three";
import { createStage } from "../../web/js/world/stage.js";
import { POST_HOOK, GATE } from "../../web/js/world/fallow.js";
import { LEVEL1 } from "../../web/js/play/level.js";
import { STAFF } from "../../web/js/chars/staff.js";

const BUDGET = 85000; // contract S8: the stage's share of the play screen's 150k
const STROLL = { high: { triangles: 46478, meshes: 20 }, low: { triangles: 42345, meshes: 20 } };

const built = {};
const fallow = (quality = "high") => (built[quality] ??= createStage({ quality, layout: "fallow" }));

const isLit = (o) => o.isMesh && o.material.customProgramCacheKey?.() === "hh-stage-lit";
const find = (stage, name) => stage.scene.getObjectByName(name);

/** World positions of the static lit props (the merged chunks: lit and casting). */
function staticPoints(stage) {
  const out = [];
  stage.scene.traverse((o) => {
    if (isLit(o) && o.castShadow) out.push(o.geometry.attributes.position.array);
  });
  return out;
}
function count(points, [x0, x1], [y0, y1], [z0, z1]) {
  let n = 0;
  for (const a of points) {
    for (let i = 0; i < a.length; i += 3) {
      if (a[i] >= x0 && a[i] <= x1 && a[i + 1] >= y0 && a[i + 1] <= y1 && a[i + 2] >= z0 && a[i + 2] <= z1) n++;
    }
  }
  return n;
}
/** World vertices of one mesh. */
function worldPoints(mesh) {
  mesh.updateMatrixWorld(true);
  const pos = mesh.geometry.attributes.position, v = new THREE.Vector3(), out = [];
  for (let i = 0; i < pos.count; i++) out.push(v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).clone());
  return out;
}

/** Value (max channel) and chroma (max − min) of a display colour, as palette.test.js measures them. */
function vc(colour) {
  const c = [colour.r, colour.g, colour.b];
  return { value: Math.max(...c), chroma: Math.max(...c) - Math.min(...c) };
}

test("fallow: builds in node on both tiers, with the level's walk, spots, lamps and gate", () => {
  for (const quality of ["high", "low"]) {
    const stage = fallow(quality);
    assert.equal(stage.layout, "fallow");
    assert.ok(stage.stats.triangles > 20000 && stage.stats.meshes > 20, JSON.stringify(stage.stats));
    assert.deepEqual(stage.walk, { minX: LEVEL1.lane.minX, maxX: LEVEL1.lane.maxX, z: 0, halfDepth: 1.3 });
    assert.equal(stage.spots.start.x, LEVEL1.start.x);
    assert.deepEqual(stage.spots.lamps.map((p) => [p.x, p.z]), LEVEL1.lamps.map((l) => [l.x, l.z]));
    assert.deepEqual(stage.beacons.map((b) => [b.x, b.z, b.height, b.radius, b.lit]), LEVEL1.lamps.map((l) => [l.x, l.z, l.height, l.radius, false]));
    assert.equal(stage.beacons[LEVEL1.end.lamp].end, true);
    assert.equal(stage.gate.x, LEVEL1.barriers.find((b) => b.kind === "gate").x);
    assert.equal(stage.gate.height, LEVEL1.barriers.find((b) => b.kind === "gate").height);
    assert.equal(stage.lights.lamps.length, quality === "low" ? 2 : 3);
    assert.equal(stage.lights.moon.castShadow, quality !== "low");
  }
});

test("fallow: every LEVEL1 lamp, post, decoy, cover, barrier and the lych-gate has its mesh there", () => {
  const stage = fallow();
  const pts = staticPoints(stage);
  for (const L of LEVEL1.lamps) {
    // The cage and cap over the wick, and the cold wick itself, tipped at the lamp's height.
    assert.ok(count(pts, [L.x - 0.2, L.x + 0.2], [L.height + 0.15, L.height + 0.5], [L.z - 0.2, L.z + 0.2]) >= 30, `lamp at ${L.x}: its head`);
    assert.ok(count(pts, [L.x - 0.02, L.x + 0.02], [L.height - 0.04, L.height + 0.01], [L.z - 0.02, L.z + 0.02]) >= 4, `lamp at ${L.x}: its wick`);
  }
  assert.equal(stage.posts.length, LEVEL1.posts.length);
  for (const [i, p] of LEVEL1.posts.entries()) {
    const post = stage.posts[i];
    assert.equal(post.kind, p.kind);
    assert.ok(Math.abs(post.hook.y - POST_HOOK) < 1e-9 && Math.abs(POST_HOOK - (STAFF.length - STAFF.plantDepth - STAFF.hookBelowTip)) < 1e-9, "the hook is at his own staff's hook height");
    assert.ok(Math.abs(post.hook.x - p.x) < 0.25 && post.hook.z > p.z && post.hook.z < p.z + 0.25, `post at ${p.x}: the hook is on its camera side`);
    const h = post.hook;
    assert.ok(count(pts, [h.x - 0.08, h.x + 0.08], [h.y - 0.06, h.y + 0.08], [h.z - 0.1, h.z + 0.05]) >= 8, `post at ${p.x}: its hook`);
    assert.ok(count(pts, [p.x - 0.3, p.x + 0.3], [0.3, 1.5], [p.z - 0.2, p.z + 0.2]) >= 10, `post at ${p.x}: its shaft`);
    assert.ok(post.radius > 0.03 && post.radius < 0.12);
  }
  for (const d of LEVEL1.decoys) assert.ok(count(pts, [d.x - 0.8, d.x + 0.8], [1.2, 1.95], [d.z - 0.35, d.z + 0.35]) >= 150, `decoy at ${d.x}`);
  for (const cov of LEVEL1.cover) assert.ok(count(pts, [cov.from, cov.to], [0.15, 0.8], [cov.z - 0.35, cov.z + 0.35]) >= 100, `${cov.kind} ${cov.from}…${cov.to}`);
  for (const b of LEVEL1.barriers.filter((b) => b.kind !== "gate")) {
    assert.ok(count(pts, [b.x - 0.6, b.x + 0.6], [0.3, b.height], [-1.2, 1.2]) >= 20, `${b.kind} at ${b.x} crosses the lane`);
    // Where he crosses it, nothing stands over the level's height (the stile's hand post is aside).
    assert.equal(count(pts, [b.x - 1, b.x + 1], [b.height + 0.25, 3], [-0.35, 0.35]), 0, `${b.kind} at ${b.x} is no higher than the level says where he crosses`);
  }
  // The pen from the stile to the gate: rails behind it, a low rail in front kept under the
  // camera's line to the cast's feet.
  for (let x = 5; x < 14; x += 2) assert.ok(count(pts, [x - 1, x + 1], [0.3, 1.0], [-2.45, -2.05]) > 0, `the pen's back at ${x}`);
  assert.ok(count(pts, [4.5, 14.5], [0, 0.5], [2.3, 2.6]) > 0, "the pen's front rail");
  assert.equal(count(pts, [4.5, 14.5], [0.5, 3], [2.3, 2.6]), 0, "the pen's front stays low");
  // The lych-gate past the lane's end, and the iron shoe behind bars on it.
  assert.ok(count(pts, [LEVEL1.lane.maxX, LEVEL1.lane.maxX + 2.2], [2.3, 3.7], [-2.1, 2.1]) >= 100, "the lych-gate's roof");
  const s = stage.spots.shoe;
  assert.ok(s.x > LEVEL1.lane.maxX && s.x < LEVEL1.lane.maxX + 0.6 && s.z < -1, "the shoe's box is on the back post nearest the lane");
  assert.ok(count(pts, [s.x - 0.12, s.x + 0.12], [s.y - 0.15, s.y + 0.15], [s.z - 0.12, s.z + 0.12]) >= 60, "the shoe and its bars");
  // Nothing else stands on the walk lane (posts, lamps and decoys are behind it, the cover hedge
  // in front of it); straw on the floor and the sleeper's bed stay low.
  const across = LEVEL1.barriers.map((b) => b.x);
  for (let x = LEVEL1.lane.minX + 0.3; x < LEVEL1.lane.maxX - 0.3; x += 0.5) {
    if (across.some((bx) => Math.abs(bx - x) < 1)) continue;
    assert.equal(count(pts, [x, x + 0.5], [0.2, 2.6], [-0.25, 0.2]), 0, `something stands on the walk lane at x ${x}`);
  }
});

test("fallow: setBeacon lights a lamp: its flame, its light and its halos", () => {
  const stage = createStage({ quality: "high", layout: "fallow" });
  const flame = find(stage, "fallow-flames");
  assert.ok(flame?.isInstancedMesh && flame.count === LEVEL1.lamps.length, "one instanced mesh, an instance per lamp");
  const m = new THREE.Matrix4();
  // Read the matrix directly: decompose() reports a zero scale as 1.
  const instance = (i) => (flame.getMatrixAt(i, m), { p: new THREE.Vector3().setFromMatrixPosition(m), s: new THREE.Vector3(m.elements[0], m.elements[1], m.elements[2]).length() });
  for (let i = 0; i < flame.count; i++) assert.equal(instance(i).s, 0, "dead lamps have no flame");
  let glints = null;
  stage.scene.traverse((o) => {
    if (o.geometry?.attributes?.iColor) glints = o.geometry.attributes.iColor;
  });
  const glow = () => glints.array.reduce((a, b) => a + b, 0);
  const dark = glow();
  const cam = new THREE.PerspectiveCamera(34, 2.2, 0.1, 400);
  stage.frame(cam, "side", 1);
  stage.update(0, cam);
  assert.ok(stage.lights.lamps.every((l) => l.intensity === 0), "no lamp light while every lamp is dead");

  stage.setBeacon(1, 1);
  const b = stage.beacons[1], L = LEVEL1.lamps[1];
  assert.ok(b.lit && b.k === 1);
  const f = instance(1);
  assert.ok(Math.abs(f.s - 1) < 1e-6 && Math.abs(f.p.x - L.x) < 1e-6 && Math.abs(f.p.z - L.z) < 1e-6 && Math.abs(f.p.y - L.height) < 0.05, "the flame stands on the wick");
  assert.ok(glow() > dark + 0.5, "its halos, light pool and sparks come up");
  stage.update(1 / 60, cam);
  const lit = stage.lights.lamps.filter((l) => l.intensity > 0);
  assert.equal(lit.length, 1, "one stage lamp takes the lit lamp");
  assert.ok(Math.abs(lit[0].position.x - L.x) < 0.1 && lit[0].position.y > L.height, "it hangs at the flame");

  stage.setBeacon(1, 0.5);
  assert.ok(Math.abs(instance(1).s - 0.5) < 1e-6, "half lit: a half-size flame");
  stage.setBeacon(0, 9);
  assert.equal(stage.beacons[0].k, 1.5, "a flare is capped at 1.5");
  stage.setBeacon(0, 0);
  stage.setBeacon(1, 0);
  assert.ok(Math.abs(glow() - dark) < 1e-6, "out again, the halos go with it");
  stage.update(1 / 60, cam);
  assert.ok(stage.lights.lamps.every((l) => l.intensity === 0));
  stage.setBeacon(7, 1); // not a lamp: ignored
});

test("fallow: setGate lifts the bar out of its keeper, then swings the leaf off the lane", () => {
  const stage = createStage({ quality: "low", layout: "fallow" });
  const leaf = find(stage, "fallow-gate-leaf"), bar = find(stage, "fallow-gate-bar");
  assert.ok(leaf && bar, "the leaf and the bar are their own meshes");
  for (const part of [leaf, bar]) assert.ok(!part.castShadow && part.receiveShadow, "moving parts cast no shadow");
  const gx = stage.gate.x;
  const acrossLane = (pts) => pts.some((v) => Math.abs(v.z) < 0.3 && Math.abs(v.x - gx) < 0.5 && v.y > 0.2 && v.y < GATE.height);
  // The bar runs from its pin on the near post along its own −z; the lane's middle is `half` along.
  const barAtMiddle = () => (bar.updateMatrixWorld(true), new THREE.Vector3(0, 0, -GATE.half).applyMatrix4(bar.matrixWorld));
  assert.ok(acrossLane(worldPoints(leaf)), "shut, the leaf is across the lane");
  const shut = barAtMiddle();
  assert.ok(Math.abs(shut.y - GATE.barY) < 0.06 && Math.abs(shut.z) < 0.2, `the bar lies at the latch height over the lane's middle (${shut.toArray().map((n) => n.toFixed(2))})`);
  const latch = stage.gate.latch;
  assert.ok(Math.abs(latch.y - GATE.barY) < 1e-9 && Math.abs(latch.z) < 0.1 && latch.x < gx && latch.x > gx - 0.3, "his hands go under the bar just short of the gate");

  stage.setGate(0, 1);
  assert.equal(stage.gate.lift, 1);
  assert.ok(barAtMiddle().y > GATE.barY + 0.25, "lifted, the bar rises out of its keeper");
  assert.ok(acrossLane(worldPoints(leaf)), "the leaf stays shut while he lifts");

  stage.setGate(1);
  assert.equal(stage.gate.open, 1);
  const open = worldPoints(leaf);
  assert.ok(open.every((v) => v.z < -1.0), `open, the leaf lies behind the lane (z up to ${Math.max(...open.map((v) => v.z)).toFixed(2)})`);
  assert.ok(worldPoints(bar).every((v) => v.z > 0.3 || v.y > 1.6 || Math.abs(v.x - gx) > 0.6), "the bar is thrown up, out of the way");
  stage.setGate(0);
  assert.ok(acrossLane(worldPoints(leaf)), "and shut again");
});

test("fallow: view window plus shadow box stays within 85,000 triangles at every camera x", () => {
  // As the GPU counts them: frustum-culled by bounding sphere; the moon's shadow pass draws every
  // caster that meets its box (its camera follows the view in 2 m steps). Instanced draws count
  // every instance; points count nothing.
  const tris = (o) => {
    if (o.isPoints || !o.geometry) return 0;
    const g = o.geometry, n = (g.index ? g.index.count : g.attributes.position.count) / 3;
    return n * (o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry ? g.instanceCount : 1);
  };
  const cam = new THREE.PerspectiveCamera(34, 2.4, 0.1, 400); // wider than any phone in landscape
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4();
  const report = [];
  for (const quality of ["high", "low"]) {
    const stage = fallow(quality), moon = stage.lights.moon;
    let worst = { total: 0 }, calls = 0;
    for (let x = LEVEL1.lane.minX; x <= LEVEL1.lane.maxX; x++) {
      stage.frame(cam, "side", x);
      cam.updateMatrixWorld();
      stage.update(0, cam);
      stage.scene.updateMatrixWorld(true);
      frustum.setFromProjectionMatrix(pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      let shadowBox = null;
      if (moon.castShadow) {
        moon.shadow.updateMatrices(moon);
        shadowBox = moon.shadow.getFrustum();
      }
      const m = { x, view: 0, shadow: 0, calls: 0 };
      stage.scene.traverseVisible((o) => {
        if (!(o.isMesh || o.isPoints)) return;
        if (!o.frustumCulled || frustum.intersectsObject(o)) (m.view += tris(o)), m.calls++;
        if (shadowBox && o.castShadow && (!o.frustumCulled || shadowBox.intersectsObject(o))) (m.shadow += tris(o)), m.calls++;
      });
      m.total = m.view + m.shadow;
      if (m.total > worst.total) worst = m;
      calls = Math.max(calls, m.calls);
      assert.ok(m.total <= BUDGET, `${quality}, camera x ${x}: ${m.view} in view + ${m.shadow} shadow casters > ${BUDGET}`);
    }
    assert.ok(calls <= 34, `${quality}: up to ${calls} draw calls for the stage`);
    report.push(`${quality} worst ${worst.total} at x ${worst.x} (${worst.view} + ${worst.shadow}), ≤ ${calls} calls`);
  }
  console.log(`# fallow budget: ${report.join("; ")}`);
});

test("palette: relit lamps are the only warm lights, and stay under the hero's flame", () => {
  const stage = createStage({ quality: "high", layout: "fallow" });
  const flame = 1.0, pips = 1.0; // #FFF3D6 and #FFE9B8: full value (palette.test.js)
  const rule = (name, colour) => {
    const { value, chroma } = vc(colour);
    assert.ok(value <= 0.85 && value < Math.min(flame, pips) - 0.1, `${name} is dimmer than the hero's light (value ${value.toFixed(2)})`);
    assert.ok(chroma <= 0.42 + 1e-6, `${name} is a greyed tallow, not a saturated orange (chroma ${chroma.toFixed(2)})`);
  };
  const warm = (r, g, b) => r > b + 0.06 && r >= g;
  // Dark: nothing in the field glows warm (fireflies and will-o'-wisps are green, crows' eyes cold).
  let glints = null;
  const glowColours = [];
  stage.scene.traverse((o) => {
    if (o.geometry?.attributes?.iColor) glints = o.geometry.attributes.iColor.array;
    if (o.isMesh && o.material.isShaderMaterial && !o.isInstancedMesh && o.geometry.attributes.aSway && o.geometry.attributes.color) glowColours.push(o.geometry.attributes.color.array);
  });
  for (let i = 0; i < glints.length; i += 3) assert.ok(!warm(glints[i], glints[i + 1], glints[i + 2]), `glint ${i / 3} is warm with every lamp dead`);
  for (const a of glowColours) for (let i = 0; i < a.length; i += 3) assert.ok(!warm(a[i], a[i + 1], a[i + 2]), "a glowing prop is warm");
  // Lit at full: the flame's colours and the light it throws.
  for (let i = 0; i < stage.beacons.length; i++) stage.setBeacon(i, 1);
  const g = stage.scene.getObjectByName("fallow-flames").geometry.attributes.color, c = new THREE.Color();
  for (let i = 0; i < g.count; i++) rule("the relit flame", c.fromBufferAttribute(g, i).convertLinearToSRGB());
  const cam = new THREE.PerspectiveCamera(34, 2.2, 0.1, 400);
  for (const L of LEVEL1.lamps) {
    stage.frame(cam, "side", L.x);
    stage.update(1 / 60, cam);
    const on = stage.lights.lamps.filter((l) => l.intensity > 0);
    assert.ok(on.length > 0, `lamp at ${L.x} throws light`);
    for (const l of on) rule("the relit lamp's light", l.color.clone().convertLinearToSRGB());
  }
  // and the warm halos are the relit lamps' own: lit, some glints are warm now.
  let warmNow = 0;
  for (let i = 0; i < glints.length; i += 3) if (warm(glints[i], glints[i + 1], glints[i + 2])) warmNow++;
  assert.ok(warmNow >= LEVEL1.lamps.length * 2, `${warmNow} warm halos with every lamp lit`);
});

test("stroll: the stroll layout is unchanged (the title and stroll budgets rest on it)", () => {
  for (const quality of ["high", "low"]) {
    const stage = createStage({ quality });
    assert.equal(stage.layout, "stroll");
    assert.deepEqual(stage.stats, STROLL[quality]);
    assert.deepEqual(stage.walk, { minX: -14, maxX: 14, z: 0, halfDepth: 1.3 });
    assert.deepEqual(stage.beacons, []);
    assert.equal(stage.gate, null);
    stage.setBeacon(0, 1);
    stage.setGate(1);
    assert.ok(stage.spots.poleCross.isBox3 && stage.spots.lineup.length === 3);
    assert.equal(stage.scene.getObjectByName("fallow-flames"), undefined);
  }
});

test("fallow: update, setBeacon and setGate allocate nothing", async () => {
  const stage = createStage({ quality: "high", layout: "fallow" });
  const cam = new THREE.PerspectiveCamera(34, 2.2, 0.1, 400);
  stage.frame(cam, "side", -26);
  const cycle = (frames, extra) => {
    for (let i = 0; i < frames; i++) {
      cam.position.x = -26 + ((i * 0.05) % 52);
      stage.setBeacon(i % 3, ((i % 90) / 60) % 1.5);
      stage.setGate(((i % 300) - 150) / 150, (i % 120) / 120);
      stage.update(1 / 60, cam);
      if (extra) extra(i);
    }
  };
  cycle(4000);
  const session = new Session();
  session.connect();
  const objects = async (frames, extra) => {
    await session.post("HeapProfiler.startSampling", { samplingInterval: 16, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    cycle(frames, extra);
    const { profile } = await session.post("HeapProfiler.stopSampling");
    const where = new Map();
    (function walk(node, inside) {
      const url = node.callFrame.url;
      const own = url.includes("/web/js/world/") ? "stage" : url.includes("fallow.test") ? "test" : inside;
      where.set(node.id, own);
      for (const child of node.children) walk(child, own);
    })(profile.head, null);
    const n = { stage: 0, test: 0 };
    for (const s of profile.samples) {
      const own = where.get(s.nodeId);
      if (own && s.size >= 40) n[own]++;
    }
    return n;
  };
  const frames = 900;
  const clean = await objects(frames);
  const keep = [];
  const leaky = await objects(frames, (i) => (keep[i & 7] = [i, i, i, i]));
  session.disconnect();
  assert.ok(leaky.test > frames * 0.7, `control: ${leaky.test} arrays seen for ${frames} allocated`);
  assert.ok(clean.stage < frames / 4, `${clean.stage} objects over ${frames} frames`);
});
