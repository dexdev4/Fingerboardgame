// Unit tests for the motion core: math, filters, the landmark → rotation solver, root motion.
// Run with: npm test

import assert from "node:assert/strict";
import test from "node:test";

import {
  angle, eulerContinuous, qangle, qfromAxisAngle, qfromEuler, qmul, qrotate, qtoEuler,
} from "../../web/js/motion/math.js";
import { fillGaps, smoothTrack } from "../../web/js/motion/filters.js";
import { BONE_INDEX, BONES, OFFSETS, forwardKinematics, REST_HIPS_HEIGHT } from "../../web/js/motion/skeleton.js";
import { fromMediaPipe, solveFrame, solveTake } from "../../web/js/motion/solver.js";
import { poseLandmarks, randomPose, rng, toImage, toMediaPipeWorld } from "./synthetic.js";

const DEG = Math.PI / 180;
const identityPose = () => BONES.map(() => [0, 0, 0, 1]);
const solveP = (P) => solveFrame(toMediaPipeWorld(P).map(fromMediaPipe));

test("Euler round trips in both orders and stays continuous", () => {
  const rand = rng(1);
  for (const order of ["ZYX", "ZXY"]) {
    for (let i = 0; i < 200; i++) {
      const q = qmul(qfromAxisAngle([rand() - 0.5, rand() - 0.5, rand() - 0.5], rand() * 6), [0, 0, 0, 1]);
      const back = qfromEuler(qtoEuler(q, order), order);
      assert.ok(qangle(q, back) < 1e-6, `${order} round trip`);
    }
  }
  // A rotation sweeping past 180° must not jump back by 360°.
  let prev = null;
  for (let a = 0; a < 400; a += 10) {
    const e = eulerContinuous(qtoEuler(qfromAxisAngle([0, 0, 1], a * DEG), "ZYX"), prev, "ZYX");
    if (prev) assert.ok(Math.abs(e[2] - prev[2]) < 11, `continuous at ${a}°`);
    prev = e;
  }
});

test("rest pose solves to (almost) identity everywhere", () => {
  const { P } = poseLandmarks(identityPose());
  const local = solveP(P);
  for (let b = 0; b < BONES.length; b++) {
    assert.ok(qangle(local[b], [0, 0, 0, 1]) < 1 * DEG, `${BONES[b][0]} is ${(qangle(local[b], [0, 0, 0, 1]) / DEG).toFixed(2)}°`);
  }
});

test("random natural poses are recovered (bone directions and key orientations)", () => {
  const rand = rng(42);
  let worstDir = 0;
  let worstRot = 0;
  let worstShoulder = 0;
  for (let i = 0; i < 300; i++) {
    const truth = randomPose(rand);
    const { fk, P } = poseLandmarks(truth);
    const solved = forwardKinematics(solveP(P), fk.pos[0]);
    // Every limb bone should point the same way (compare joint-to-joint directions). The spine
    // and neck are skipped: from landmarks alone, pelvis tilt and spine bend can't be told
    // apart (only the hip line and the overall torso are visible), so the solver spreads the
    // bend evenly; the chest's full orientation is checked below instead.
    const SPINE = new Set(["Spine", "Spine1", "Spine2", "Neck", "Head", "LeftShoulder", "RightShoulder", "LeftUpLeg", "RightUpLeg"]);
    for (let b = 1; b < BONES.length; b++) {
      if (SPINE.has(BONES[b][0])) continue;
      const p = BONES.findIndex((bb) => bb[0] === BONES[b][1]);
      const want = [fk.pos[b][0] - fk.pos[p][0], fk.pos[b][1] - fk.pos[p][1], fk.pos[b][2] - fk.pos[p][2]];
      const got = [solved.pos[b][0] - solved.pos[p][0], solved.pos[b][1] - solved.pos[p][1], solved.pos[b][2] - solved.pos[p][2]];
      worstDir = Math.max(worstDir, angle(want, got));
    }
    // Full orientation (including twist) for the bones the landmarks define.
    // The hip line (the Hips' local X axis) is what the landmarks define for the pelvis.
    const hipLine = angle(qrotate(fk.rot[0], [1, 0, 0]), qrotate(solved.rot[0], [1, 0, 0]));
    assert.ok(hipLine < 2 * DEG, `pose ${i}: hip line off by ${(hipLine / DEG).toFixed(1)}°`);
    // Same for the chest: the shoulder line is defined; its forward tilt mixes with the hips'.
    const shLine = angle(qrotate(fk.rot[BONE_INDEX.Spine2], [1, 0, 0]), qrotate(solved.rot[BONE_INDEX.Spine2], [1, 0, 0]));
    assert.ok(shLine < 2 * DEG, `pose ${i}: shoulder line off by ${(shLine / DEG).toFixed(1)}°`);
    // ...and the rig's shoulders must land where the real shoulders are (arms start there).
    for (const name of ["LeftArm", "RightArm"]) {
      const b = BONE_INDEX[name];
      const d = Math.hypot(...[0, 1, 2].map((c) => fk.pos[b][c] - solved.pos[b][c]));
      worstShoulder = Math.max(worstShoulder, d);
    }
    for (const name of ["Head", "LeftArm", "RightArm", "LeftHand", "RightHand", "LeftUpLeg", "RightUpLeg", "LeftFoot", "RightFoot"]) {
      const b = BONE_INDEX[name];
      const err = qangle(fk.rot[b], solved.rot[b]);
      worstRot = Math.max(worstRot, err);
      assert.ok(err < 6 * DEG, `pose ${i}: ${name} off by ${(err / DEG).toFixed(1)}°`);
    }
  }
  console.log(`  worst bone direction error ${(worstDir / DEG).toFixed(2)}°, worst orientation error ${(worstRot / DEG).toFixed(2)}°, worst shoulder position ${(worstShoulder * 100).toFixed(1)} cm`);
  assert.ok(worstShoulder < 0.03, `shoulders within 3 cm (worst ${(worstShoulder * 100).toFixed(1)} cm)`);
  assert.ok(worstDir < 3 * DEG, `bone directions within 3° (worst ${(worstDir / DEG).toFixed(2)}°)`);
});

test("gap filling and smoothing", () => {
  const track = [[0, 0, 0], null, null, [3, 3, 3], null];
  const { track: filled, filled: count } = fillGaps(track);
  assert.deepEqual(filled[1], [1, 1, 1]);
  assert.deepEqual(filled[4], [3, 3, 3]);
  assert.equal(count, 3);
  // Smoothing keeps a constant signal and reduces jitter.
  const rand = rng(7);
  const noisy = Array.from({ length: 120 }, (_, i) => [Math.sin(i / 20) + (rand() - 0.5) * 0.05, 0, 0]);
  const clean = Array.from({ length: 120 }, (_, i) => Math.sin(i / 20));
  const sm = smoothTrack(noisy, 30, 0.6);
  const err = (arr) => arr.reduce((s, p, i) => s + (p[0] - clean[i]) ** 2, 0);
  assert.ok(err(sm) < err(noisy) * 0.5, "smoothing at least halves the squared error");
  assert.deepEqual(smoothTrack([[1, 2, 3], [1, 2, 3]], 30, 0.8)[1].map((v) => +v.toFixed(9)), [1, 2, 3]);
});

/** A take built from a sequence of poses, as the app would record it. */
function syntheticTake(poses, roots, aspect = 9 / 16) {
  return {
    fps: 30,
    aspect,
    frames: poses.map((local, f) => {
      const { P } = poseLandmarks(local, roots[f]);
      return { world: toMediaPipeWorld(P), image: toImage(P, aspect), vis: P.map(() => 0.99) };
    }),
  };
}

test("in-place root keeps the lowest foot on the floor, even when crouching", () => {
  const poses = [];
  const roots = [];
  for (let f = 0; f < 30; f++) {
    const knee = 1.6 * Math.sin((f / 29) * Math.PI); // stand → deep squat → stand
    const local = identityPose();
    for (const s of ["Left", "Right"]) {
      local[BONE_INDEX[`${s}UpLeg`]] = qfromAxisAngle([1, 0, 0], -knee / 2);
      local[BONE_INDEX[`${s}Leg`]] = qfromAxisAngle([1, 0, 0], knee);
      local[BONE_INDEX[`${s}Foot`]] = qfromAxisAngle([1, 0, 0], -knee / 2);
    }
    poses.push(local);
    roots.push([0, 0.95, 0]);
  }
  const clip = solveTake(syntheticTake(poses, roots), { smoothing: 0, root: "inplace" });
  assert.equal(clip.frameCount, 30);
  const deepest = clip.root[15][1];
  assert.ok(deepest < REST_HIPS_HEIGHT - 0.25, `hips drop in the squat (${deepest.toFixed(2)} m)`);
  for (let f = 0; f < 30; f++) {
    const fk = forwardKinematics(clip.local[f], clip.root[f]);
    const ankle = Math.min(fk.pos[BONE_INDEX.LeftFoot][1], fk.pos[BONE_INDEX.RightFoot][1]);
    assert.ok(Math.abs(ankle - 0.05) < 0.03, `frame ${f}: ankle height ${ankle.toFixed(3)} m`);
  }
});

test("tracked root follows sideways movement and jumps", () => {
  const poses = [];
  const roots = [];
  for (let f = 0; f < 60; f++) {
    poses.push(identityPose());
    const jump = f >= 40 && f < 50 ? Math.sin(((f - 40) / 10) * Math.PI) * 0.3 : 0;
    roots.push([f * 0.02, 0.95 + jump, 0]); // walks 1.2 m to its left (+X), then jumps 30 cm
  }
  const clip = solveTake(syntheticTake(poses, roots, 16 / 9), { smoothing: 0, root: "track" });
  const dx = clip.root[59][0] - clip.root[0][0];
  assert.ok(Math.abs(dx - 1.18) < 0.06, `moved ${dx.toFixed(3)} m (want 1.18)`);
  const peak = Math.max(...clip.root.slice(40, 50).map((r) => r[1]));
  assert.ok(Math.abs(peak - (0.95 + 0.3)) < 0.06, `jump peak ${peak.toFixed(3)} m`);
  assert.ok(Math.abs(clip.root[10][1] - 0.95) < 0.04, "standing height on the ground");
});

test("frames without a detected person are bridged; nothing detected → empty clip", () => {
  const poses = Array.from({ length: 10 }, () => identityPose());
  const take = syntheticTake(poses, poses.map(() => [0, 0.95, 0]));
  take.frames[4] = { world: null, image: null, vis: null };
  const clip = solveTake(take, { smoothing: 0.3 });
  assert.equal(clip.frameCount, 10);
  assert.equal(clip.stats.detected, 9);
  const empty = solveTake({ fps: 30, frames: [{ world: null }, { world: null }] });
  assert.equal(empty.frameCount, 0);
});

test("landmarks never seen clearly (face turned away, feet out of frame) still give a full clip", () => {
  // Real recordings: someone walking away from the camera never shows their nose, and a framing
  // that cuts the feet off never shows the ankles/heels/toes with confidence. This used to throw.
  const poses = [];
  for (let f = 0; f < 20; f++) {
    const local = identityPose();
    local[BONE_INDEX.LeftArm] = qfromAxisAngle([0, 0, 1], -0.8 * Math.sin(f / 3));
    poses.push(local);
  }
  const take = syntheticTake(poses, poses.map(() => [0, 0.95, 0]));
  const hidden = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 27, 28, 29, 30, 31, 32]; // face + feet
  for (const fr of take.frames) for (const k of hidden) fr.vis[k] = 0.05;
  take.frames[0] = { world: null, image: null, vis: null }; // stepping into view
  take.frames[19] = { world: null, image: null, vis: null };
  const clip = solveTake(take, { smoothing: 0.3 });
  assert.equal(clip.frameCount, 20);
  for (const q of clip.local.flat()) assert.ok(q.every(Number.isFinite), "every rotation is a number");
  const arm = clip.local.map((q) => q[BONE_INDEX.LeftArm]);
  const moved = Math.max(...arm.map((q) => qangle(q, arm[1])));
  assert.ok(moved > 0.5, `the arm still animates (${(moved / DEG).toFixed(0)}°)`);
});

test("skeleton sanity: 22 bones, rest hips at 0.95 m, feet near the floor", () => {
  assert.equal(BONES.length, 22);
  const fk = forwardKinematics(identityPose(), [0, REST_HIPS_HEIGHT, 0]);
  assert.ok(Math.abs(fk.pos[BONE_INDEX.LeftFoot][1] - 0.05) < 1e-9);
  assert.ok(OFFSETS.every((o) => o.length === 3));
  assert.ok(qangle(qmul([0, 0, 0, 1], [0, 0, 0, 1]), [0, 0, 0, 1]) === 0);
  assert.ok(Math.abs(qrotate(qfromAxisAngle([0, 1, 0], Math.PI / 2), [1, 0, 0])[2] + 1) < 1e-9);
});

test("noisy landmarks (1.5 cm jitter) degrade gracefully", () => {
  const rand = rng(99);
  const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
  const errs = [];
  for (let i = 0; i < 200; i++) {
    const truth = randomPose(rand);
    const { fk, P } = poseLandmarks(truth);
    const noisy = P.map((p) => p.map((v) => v + gauss() * 0.015));
    const solved = forwardKinematics(solveP(noisy), fk.pos[0]);
    for (const name of ["LeftForeArm", "RightForeArm", "LeftLeg", "RightLeg", "LeftFoot", "RightFoot"]) {
      const b = BONE_INDEX[name];
      const p = BONES.findIndex((bb) => bb[0] === BONES[b][1]);
      const want = [0, 1, 2].map((c) => fk.pos[b][c] - fk.pos[p][c]);
      const got = [0, 1, 2].map((c) => solved.pos[b][c] - solved.pos[p][c]);
      errs.push(angle(want, got) / DEG);
    }
  }
  errs.sort((a, b) => a - b);
  const med = errs[Math.floor(errs.length / 2)];
  const p95 = errs[Math.floor(errs.length * 0.95)];
  console.log(`  noisy: median limb direction error ${med.toFixed(2)}°, 95th percentile ${p95.toFixed(2)}°`);
  assert.ok(med < 4 && p95 < 10, "limb directions stay close under noise");
});

test("straight limbs bent only in depth are straightened; real (foreshortened) bends are kept", () => {
  const frames = 20;
  const make = (kneeBend, depthNoise) => {
    const poses = [];
    for (let f = 0; f < frames; f++) {
      const local = identityPose();
      for (const s of ["Left", "Right"]) {
        local[BONE_INDEX[`${s}UpLeg`]] = qfromAxisAngle([1, 0, 0], -kneeBend / 2);
        local[BONE_INDEX[`${s}Leg`]] = qfromAxisAngle([1, 0, 0], kneeBend);
        local[BONE_INDEX[`${s}Foot`]] = qfromAxisAngle([1, 0, 0], -kneeBend / 2);
      }
      poses.push(local);
    }
    const take = syntheticTake(poses, poses.map(() => [0, 0.95, 0]));
    // The detector's depth error: push the knees toward the camera in the 3D landmarks only.
    for (const fr of take.frames) for (const k of [25, 26]) fr.world[k][2] -= depthNoise;
    return solveTake(take, { smoothing: 0 });
  };
  const knee = (clip) => {
    const fk = forwardKinematics(clip.local[10], clip.root[10]);
    const d = (a, b) => [0, 1, 2].map((i) => fk.pos[BONE_INDEX[b]][i] - fk.pos[BONE_INDEX[a]][i]);
    return angle(d("LeftUpLeg", "LeftLeg"), d("LeftLeg", "LeftFoot")) / DEG;
  };
  const standing = knee(make(0, 0.12)); // straight legs, 12 cm of depth error at the knee
  const squat = knee(make(1.4, 0));     // real 80° knee bend, seen from the front
  console.log(`  standing with depth error → knee ${standing.toFixed(1)}°, front-view squat → ${squat.toFixed(1)}°`);
  assert.ok(standing < 3, "straight legs come out straight");
  assert.ok(Math.abs(squat - 80.2) < 5, "the squat keeps its bend");
});
