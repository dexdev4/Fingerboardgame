// Stock animations: every pose and loop builds, rests on the floor, loops seamlessly, and opens
// as a take that trims, tweaks and exports like a capture.

import assert from "node:assert/strict";
import test from "node:test";

import { qangle, qrotate } from "../../web/js/motion/math.js";
import { BONE_INDEX as B, forwardKinematics } from "../../web/js/motion/skeleton.js";
import { lowestSole } from "../../web/js/motion/solver.js";
import { STOCK, buildStock, groundY } from "../../web/js/motion/stock.js";
import { createStockTake, solveWithSettings } from "../../web/js/motion/take.js";
import { exportFBX } from "../../web/js/export/fbx.js";
import { exportGLB } from "../../web/js/export/gltf.js";
import { exportBVH } from "../../web/js/export/bvh.js";

const fk = (c, f) => forwardKinematics(c.local[f], c.root[f]);

test("every stock animation builds finite, unit rotations and stays on the floor", () => {
  assert.ok(Object.keys(STOCK).length >= 25);
  for (const key of Object.keys(STOCK)) {
    const c = buildStock(key);
    assert.ok(c.frameCount >= 20, key);
    for (let f = 0; f < c.frameCount; f++) {
      for (const q of c.local[f]) assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-6 && q.every(Number.isFinite), `${key} frame ${f}`);
      const p = fk(c, f);
      // Nothing goes through the floor; poses (not jumps) touch it.
      const low = Math.min(lowestSole(p), ...p.pos.map((v) => v[1] - 0.025));
      assert.ok(low > -0.03, `${key} frame ${f} below the floor (${low.toFixed(3)})`);
      if (!STOCK[key].gait && key !== "jump" && key !== "jacks") assert.ok(REST_TOUCH(c, f) < 0.04, `${key} frame ${f} floats`);
      if (key === "walk" || key === "sneak") assert.ok(Math.abs(lowestSole(p)) < 0.01, `${key} frame ${f}: a foot is on the floor`);
    }
  }
});
function REST_TOUCH(c, f) {
  return Math.abs(c.root[f][1] - groundY(c.local[f]));
}

test("poses mean what they say", () => {
  const at = (key) => fk(buildStock(key), 0);
  assert.ok(buildStock("tpose").local[0].every((q) => qangle(q, [0, 0, 0, 1]) < 1e-9), "T-pose is the rest pose");
  const sit = at("sitChair");
  assert.ok(sit.pos[B.Hips][1] > 0.4 && sit.pos[B.Hips][1] < 0.6, "seated at chair height");
  assert.ok(Math.abs(sit.pos[B.LeftLeg][1] - sit.pos[B.LeftUpLeg][1]) < 0.08, "thighs level");
  for (const key of ["lieBack", "lieFront", "lieSide"]) {
    const p = at(key);
    assert.ok(p.pos[B.Hips][1] < 0.35, `${key}: hips near the floor`);
    assert.ok(Math.abs(p.pos[B.Head][1] - p.pos[B.Hips][1]) < 0.25, `${key}: body horizontal`);
  }
  assert.ok(qrotate(at("lieBack").rot[B.Spine2], [0, 0, 1])[1] > 0.9, "lying on the back faces up");
  assert.ok(qrotate(at("lieFront").rot[B.Spine2], [0, 0, 1])[1] < -0.9, "lying face down faces down");
  assert.ok(at("cheer").pos[B.LeftHand][1] > 1.8 && at("cheer").pos[B.RightHand][1] > 1.8, "cheer: hands up high");
  assert.ok(at("kneel").pos[B.LeftLeg][1] < 0.08, "kneeling: knees on the floor");
  assert.ok(at("point").pos[B.RightHand][2] > 0.4, "pointing ahead");
});

test("loops are seamless, and walks and runs travel at the speed of their steps", () => {
  for (const [key, def] of Object.entries(STOCK)) {
    if (!def.loop) continue;
    const c = buildStock(key);
    // The last frame leads into the first as smoothly as any two neighbouring frames.
    const step = (a, b) => Math.max(...c.local[a].map((q, i) => qangle(q, c.local[b][i])));
    let maxStep = 0;
    for (let f = 1; f < c.frameCount; f++) maxStep = Math.max(maxStep, step(f - 1, f));
    assert.ok(step(c.frameCount - 1, 0) <= maxStep * 1.5 + 1e-6, `${key} jumps at the loop point`);
  }
  for (const key of ["walk", "run", "sprint", "sneak"]) {
    const c = buildStock(key, { root: "track" });
    assert.ok(c.root.at(-1)[2] > 0.8, `${key} travels forward`);
    // A planted foot barely slides while the body moves over it.
    let slide = 0, cnt = 0;
    for (let f = 1; f < c.frameCount; f++) {
      const pa = fk(c, f - 1).pos, pb = fk(c, f).pos;
      const s = pa[B.LeftFoot][1] < pa[B.RightFoot][1] ? "Left" : "Right"; // the foot carrying the weight
      {
        const a = pa[B[`${s}Foot`]], b = pb[B[`${s}Foot`]];
        if (a[1] < 0.08 && b[1] < 0.08) {
          slide += Math.abs(b[2] - a[2]);
          cnt++;
        }
      }
    }
    assert.ok(cnt > 5 && slide / cnt < 0.025, `${key}: planted feet slide ${((slide / cnt) * 1000).toFixed(0)} mm/frame`);
    const inPlace = buildStock(key);
    assert.ok(inPlace.root.every((r) => r[0] === 0 && r[2] === 0), `${key} in place stays put`);
  }
  const run = buildStock("run").stats.speed, walk = buildStock("walk").stats.speed;
  assert.ok(run > walk * 1.8, `running (${run.toFixed(1)} m/s) is faster than walking (${walk.toFixed(1)} m/s)`);
});

test("stock takes trim, take tweaks and clean-up, and export", () => {
  const take = createStockTake("wave");
  assert.equal(take.stock, "wave");
  assert.equal(take.name, "Wave");
  const full = solveWithSettings(take);
  take.settings.start = 10;
  take.settings.end = 40;
  const trimmed = solveWithSettings(take);
  assert.equal(trimmed.frameCount, 30);
  assert.ok(qangle(trimmed.local[0][B.RightForeArm], full.local[10][B.RightForeArm]) < 1e-6);
  take.settings.edits = [{ type: "mirror", label: "Mirrored" }];
  const mirrored = solveWithSettings(take);
  assert.ok(fk(mirrored, 0).pos[B.LeftHand][1] > 1.4, "mirrored: the left hand waves");
  take.settings.levelHead = true;
  const leveled = solveWithSettings(take);
  assert.ok(Math.abs(qrotate(fk(leveled, 5).rot[B.Head], [1, 0, 0])[1]) < 0.01, "level head works on stock clips");
  for (const out of [exportFBX(leveled), exportGLB(leveled)]) assert.ok(out.length > 10000);
  assert.match(exportBVH(leveled), /Frames: 30/);
});
