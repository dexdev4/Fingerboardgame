// Depth from the picture (depth.js) and rejection of upside-down tracking glitches: synthetic
// people seen through a perspective camera, with the detector's typical 3D errors added.

import assert from "node:assert/strict";
import test from "node:test";

import { qfromAxisAngle, qmul } from "../../web/js/motion/math.js";
import { BONE_INDEX as B, BONES, forwardKinematics } from "../../web/js/motion/skeleton.js";
import { LM, flippedFrames, landmarkConfidence, solveTake } from "../../web/js/motion/solver.js";
import { liftDepth } from "../../web/js/motion/depth.js";
import { poseLandmarks, rng, toImage, toMediaPipeWorld } from "./synthetic.js";

const DEG = Math.PI / 180;
const ASPECT = 16 / 9;
const identity = () => BONES.map(() => [0, 0, 0, 1]);

/** A take from pose(f); `spoil(world, f)` adds detector errors to the 3D landmarks only. */
function take(n, pose, spoil = () => {}) {
  return {
    fps: 30,
    aspect: ASPECT,
    frames: Array.from({ length: n }, (_, f) => {
      const { P } = poseLandmarks(pose(f), [0, 0.95, 0]);
      const world = toMediaPipeWorld(P);
      spoil(world, f);
      return { world, image: toImage(P, ASPECT), vis: P.map(() => 0.99) };
    }),
  };
}

const dir = (fk, a, b) => {
  const d = [0, 1, 2].map((i) => fk.pos[B[b]][i] - fk.pos[B[a]][i]);
  const l = Math.hypot(...d);
  return d.map((v) => v / l);
};
const angleBetween = (u, v) => Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))) / DEG;

test("bone lengths are measured from the clip", () => {
  const t = take(30, (f) => {
    const q = identity();
    q[B.LeftArm] = qfromAxisAngle([0, 0, 1], -0.5 + f * 0.03);
    return q;
  });
  const tracks = liftDepth(t.frames, ASPECT, { fps: 30, conf: landmarkConfidence });
  for (const [k, want] of [["upperArm", 0.28], ["forearm", 0.26], ["thigh", 0.43], ["shin", 0.42], ["shoulders", 0.34]]) {
    assert.ok(Math.abs(tracks.lengths[k] - want) < 0.015, `${k}: ${tracks.lengths[k].toFixed(3)} m (want ${want})`);
  }
});

test("an arm pointing at the camera gets its depth from foreshortening when the detector's depth is too shallow", () => {
  // The arm swings from out to the side to straight at the camera and back. The detector sees
  // only half of the real depth (a typical flattening), so its arm looks swung less far forward.
  const pose = (f) => {
    const q = identity();
    const a = (Math.PI / 2) * Math.abs(Math.sin(f / 12));
    q[B.LeftArm] = qmul(qfromAxisAngle([0, 1, 0], -a), qfromAxisAngle([0, 0, 1], -0.15));
    return q;
  };
  const flatten = (world) => {
    for (const k of [LM.LEFT_ELBOW, LM.LEFT_WRIST, 17, 19, 21]) world[k][2] = world[LM.LEFT_SHOULDER][2] + 0.5 * (world[k][2] - world[LM.LEFT_SHOULDER][2]);
  };
  const t = take(60, pose, flatten);
  const err = (clip) => {
    let e = 0;
    for (let f = 0; f < 60; f++) {
      const a = forwardKinematics(clip.local[f], [0, 0, 0]);
      const truth = forwardKinematics(pose(f), [0, 0, 0]);
      e += angleBetween(dir(a, "LeftArm", "LeftHand"), dir(truth, "LeftArm", "LeftHand")) / 60;
    }
    return e;
  };
  const lifted = err(solveTake(t, { smoothing: 0 }));
  const detector = err(solveTake(t, { smoothing: 0, depth: false }));
  console.log(`  arm direction error: ${lifted.toFixed(1)}° with depth from the picture, ${detector.toFixed(1)}° with the detector's depth`);
  // (How far foreshortening wins over the detector is set per clip from how well the two agree,
  // balanced against tools/accuracy_bench.mjs, where the real detector's depth is fairly good.)
  assert.ok(lifted < detector * 0.75, `${lifted.toFixed(1)}° vs ${detector.toFixed(1)}°`);
});

test("a squat seen front-on bends its knees forward even when the detector's knee depth says otherwise", () => {
  // Down and up again (so the legs are also seen straight). The detector flattens the knees onto
  // the hip–ankle line and a little behind it: only foreshortening shows the bend, and only the
  // knee rule can say which way it goes.
  const bend = (f) => 1.4 * Math.sin((Math.PI * f) / 59) ** 2;
  const pose = (f) => {
    const q = identity();
    for (const s of ["Left", "Right"]) {
      q[B[`${s}UpLeg`]] = qfromAxisAngle([1, 0, 0], -bend(f) / 2);
      q[B[`${s}Leg`]] = qfromAxisAngle([1, 0, 0], bend(f));
      q[B[`${s}Foot`]] = qfromAxisAngle([1, 0, 0], -bend(f) / 2);
    }
    return q;
  };
  const kneesBehind = (world) => {
    for (const [h, k, a] of [[LM.LEFT_HIP, LM.LEFT_KNEE, LM.LEFT_ANKLE], [LM.RIGHT_HIP, LM.RIGHT_KNEE, LM.RIGHT_ANKLE]]) {
      world[k][2] = (world[h][2] + world[a][2]) / 2 + 0.04; // MediaPipe z: positive = away
    }
  };
  const t = take(60, pose, kneesBehind);
  const kneeFwd = (local) => {
    const fk = forwardKinematics(local, [0, 0, 0]);
    return fk.pos[B.LeftLeg][2] - (fk.pos[B.LeftUpLeg][2] + fk.pos[B.LeftFoot][2]) / 2;
  };
  const truth = kneeFwd(pose(30));
  const lifted = kneeFwd(solveTake(t, { smoothing: 0 }).local[30]);
  const raw = kneeFwd(solveTake(t, { smoothing: 0, depth: false }).local[30]);
  console.log(`  knee ahead of the hip–ankle line at the bottom: ${(lifted * 100).toFixed(0)} cm (truth ${(truth * 100).toFixed(0)} cm, detector ${(raw * 100).toFixed(0)} cm)`);
  assert.ok(raw < 0.03, "the spoiled detection has no forward bend");
  assert.ok(lifted > 0.3 * truth, "foreshortening and the knee rule bring the bend back, forward");
});

test("image positions beat noisy 3D positions across the picture", () => {
  const rand = rng(21);
  const pose = (f) => {
    const q = identity();
    q[B.LeftArm] = qfromAxisAngle([0, 0, 1], -0.8 + 0.6 * Math.sin(f / 9));
    q[B.RightArm] = qfromAxisAngle([0, 0, 1], 0.8 - 0.6 * Math.sin(f / 7));
    q[B.LeftForeArm] = qfromAxisAngle([0, 1, 0], 0.4 + 0.3 * Math.sin(f / 5));
    return q;
  };
  const t = take(60, pose, (world) => {
    for (const p of world) {
      p[0] += (rand() - 0.5) * 0.08;
      p[1] += (rand() - 0.5) * 0.08;
    }
  });
  const err = (clip) => {
    let e = 0;
    for (let f = 0; f < 60; f++) {
      const a = forwardKinematics(clip.local[f], [0, 0, 0]);
      const truth = forwardKinematics(pose(f), [0, 0, 0]);
      for (const [p, c] of [["LeftArm", "LeftForeArm"], ["LeftForeArm", "LeftHand"], ["RightArm", "RightForeArm"]]) e += angleBetween(dir(a, p, c), dir(truth, p, c)) / 180;
    }
    return e;
  };
  const lifted = err(solveTake(t, { smoothing: 0.3 }));
  const detector = err(solveTake(t, { smoothing: 0.3, depth: false }));
  assert.ok(lifted < detector * 0.6, `${lifted.toFixed(1)}° vs ${detector.toFixed(1)}°`);
});

test("a stretch where tracking flips the body upside down is dropped; a gradual handstand is kept", () => {
  const n = 40;
  const upright = take(n, () => identity());
  // The detector's glitch: frames 0-11 come out upside down (picture and 3D), then it recovers.
  const flip = (fr) => {
    const c = [0, 1].map((i) => (fr.image[LM.LEFT_HIP][i] + fr.image[LM.RIGHT_HIP][i]) / 2);
    fr.image = fr.image.map((p) => [2 * c[0] - p[0], 2 * c[1] - p[1]]);
    fr.world = fr.world.map((p) => [-p[0], -p[1], p[2]]);
  };
  for (let f = 0; f < 12; f++) flip(upright.frames[f]);
  assert.deepEqual(flippedFrames(upright.frames, ASPECT), Array.from({ length: 12 }, (_, i) => i));
  const clip = solveTake(upright, { smoothing: 0.3 });
  assert.equal(clip.stats.flipped, 12);
  const fk = forwardKinematics(clip.local[5], clip.root[5]);
  assert.ok(fk.pos[B.Head][1] > fk.pos[B.Hips][1], "the dropped frames stand upright like the rest");
  // A real handstand: the body turns over gradually.
  const hand = take(n, (f) => {
    const q = identity();
    q[B.Hips] = qfromAxisAngle([0, 0, 1], Math.min(1, f / 25) * Math.PI);
    return q;
  });
  assert.deepEqual(flippedFrames(hand.frames, ASPECT), [], "turning over slowly is real");
});

test("follow movement: walking toward the camera reads the distance from the whole body, not just the legs", async () => {
  const { buildStock } = await import("../../web/js/motion/stock.js");
  const { focalLength } = await import("../../web/js/motion/depth.js");
  const clip = buildStock("walk", { root: "track" }); // walks toward +Z, the camera
  const focal = focalLength(ASPECT);
  const cam = [0, 1.1, 7];
  const frames = clip.local.map((q, f) => {
    const r = clip.root[f];
    const { P } = poseLandmarks(q, [r[0], r[1], r[2] - 1]);
    const image = P.map((p) => {
      const d = cam[2] - p[2];
      return [(ASPECT / 2 + (focal * (p[0] - cam[0])) / d) / ASPECT, 0.5 - (focal * (p[1] - cam[1])) / d];
    });
    return { world: toMediaPipeWorld(P), image, vis: P.map(() => 0.99) };
  });
  const t = { fps: clip.fps, aspect: ASPECT, frames };
  const truth = clip.root.map((r) => r[2] - clip.root[0][2]);
  const score = (c) => ({
    err: c.root.reduce((s, r, f) => s + Math.abs(r[2] - truth[f]), 0) / c.frameCount,
    jitter: c.root.slice(2).reduce((s, r, i) => s + Math.abs(r[2] - 2 * c.root[i + 1][2] + c.root[i][2]), 0) / (c.frameCount - 2),
  });
  const now = score(solveTake(t, { root: "track", smoothing: 0.5 }));
  const legs = score(solveTake(t, { root: "track", smoothing: 0.5, depth: false }));
  console.log(`  walking toward the camera: depth error ${(now.err * 100).toFixed(1)} cm (legs only ${(legs.err * 100).toFixed(1)} cm), jitter ${(now.jitter * 1000).toFixed(1)} vs ${(legs.jitter * 1000).toFixed(1)} mm/frame²`);
  assert.ok(now.err < legs.err * 0.6, "closer to the real path");
  assert.ok(now.jitter < legs.jitter * 0.3, "much steadier");
});
