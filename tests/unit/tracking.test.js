// Tracking clean-ups that need no settings: the detector's left/right mix-up when someone faces
// away (swappedFrames), and the extra smoothing of hand and foot rotations (smoothEnds).
// Synthetic people whose real pose is known.

import assert from "node:assert/strict";
import test from "node:test";

import { qangle, qfromAxisAngle, qmul } from "../../web/js/motion/math.js";
import { BONE_INDEX as B, BONES, forwardKinematics } from "../../web/js/motion/skeleton.js";
import { LM, solveTake, swapSides, swappedFrames } from "../../web/js/motion/solver.js";
import { poseLandmarks, rng, toImage, toMediaPipeWorld } from "./synthetic.js";

const DEG = Math.PI / 180;
const ASPECT = 16 / 9;

function take(n, pose) {
  return {
    fps: 30,
    aspect: ASPECT,
    frames: Array.from({ length: n }, (_, f) => {
      const { P } = poseLandmarks(pose(f), [0, 0.95, 0]);
      return { world: toMediaPipeWorld(P), image: toImage(P, ASPECT, [0, 0, 0]), vis: P.map(() => 0.99) };
    }),
  };
}

/** Facing `yaw` degrees away from the camera, the left arm raised and waving. */
const waving = (yaw) => (f) => {
  const q = BONES.map(() => [0, 0, 0, 1]);
  q[B.Hips] = qfromAxisAngle([0, 1, 0], (typeof yaw === "function" ? yaw(f) : yaw) * DEG);
  q[B.LeftArm] = qfromAxisAngle([0, 0, 1], 1.1 + 0.3 * Math.sin(f / 3));
  q[B.RightArm] = qfromAxisAngle([0, 0, 1], 1.2);
  return q;
};

test("someone facing away whose left and right the detector swapped for a while is put back", () => {
  const t = take(60, waving(165));
  const truth = t.frames.map((fr) => fr);
  // The detector's mirror mistake: names exchanged and depth reflected (it thinks they face the camera).
  const bad = new Set([...Array(15).keys()].map((i) => i + 15).concat([40, 41, 42]));
  t.frames = t.frames.map((fr, f) => (bad.has(f) ? swapSides(fr) : fr));
  const found = swappedFrames(t.frames, ASPECT);
  assert.deepEqual(found, [...bad].sort((a, b) => a - b), "exactly the swapped frames are found");
  assert.deepEqual(swappedFrames(truth, ASPECT), [], "nothing to fix in a clean take");
  // Solved: the raised arm stays the left one throughout.
  const fixed = solveTake(t, { smoothing: 0.2 });
  const raw = solveTake(t, { smoothing: 0.2, fixSwaps: false });
  const leftUp = (clip, f) => forwardKinematics(clip.local[f], [0, 0, 0]).pos[B.LeftHand][1] > 0.25;
  assert.ok(fixed.stats.swapped === bad.size, `stats count the fixed frames (${fixed.stats.swapped})`);
  for (const f of [5, 20, 41, 55]) assert.ok(leftUp(fixed, f), `left hand up at frame ${f}`);
  assert.ok(!leftUp(raw, 20), "without the fix the arms trade places");
});

test("a real turn, or a stride seen side-on, is not mistaken for a swap", () => {
  // A full spin in two seconds: the shoulders cross over in the picture, but gradually.
  assert.deepEqual(swappedFrames(take(60, waving((f) => f * 6)).frames, ASPECT), []);
  // Walking seen side-on: the legs cross all the time; the torso is edge-on.
  const walk = (f) => {
    const q = BONES.map(() => [0, 0, 0, 1]);
    q[B.Hips] = qfromAxisAngle([0, 1, 0], 90 * DEG);
    const a = 0.5 * Math.sin(f / 4);
    q[B.LeftUpLeg] = qfromAxisAngle([1, 0, 0], -a);
    q[B.RightUpLeg] = qfromAxisAngle([1, 0, 0], a);
    q[B.LeftArm] = qmul(qfromAxisAngle([1, 0, 0], a), qfromAxisAngle([0, 0, 1], -1.2));
    q[B.RightArm] = qmul(qfromAxisAngle([1, 0, 0], -a), qfromAxisAngle([0, 0, 1], 1.2));
    return q;
  };
  const t = take(60, walk);
  // The detector also mixes up which leg is which here; still not a whole-body swap.
  t.frames.forEach((fr, f) => {
    if (f % 10 < 3) for (const [l, r] of [[LM.LEFT_KNEE, LM.RIGHT_KNEE], [LM.LEFT_ANKLE, LM.RIGHT_ANKLE]]) {
      [fr.image[l], fr.image[r]] = [fr.image[r], fr.image[l]];
      [fr.world[l], fr.world[r]] = [fr.world[r], fr.world[l]];
    }
  });
  assert.deepEqual(swappedFrames(t.frames, ASPECT), []);
});

test("hand and foot rotations are smoothed without moving any joint", () => {
  // Standing still; the small hand and foot landmarks wobble by up to ±1 cm (detector noise).
  const rand = rng(7);
  const t = take(90, waving(20));
  for (const fr of t.frames) {
    for (const k of [17, 18, 19, 20, 21, 22, 29, 30, 31, 32]) fr.world[k] = fr.world[k].map((v) => v + (rand() - 0.5) * 0.02);
  }
  const on = solveTake(t, { smoothing: 0.5 });
  const off = solveTake(t, { smoothing: 0.5, smoothEnds: false });
  const wobble = (clip, bone) => {
    let s = 0;
    for (let f = 1; f < clip.frameCount; f++) {
      const w = (g) => forwardKinematics(clip.local[g], [0, 0, 0]).rot[B[bone]];
      s += qangle(w(f), w(f - 1)) / DEG;
    }
    return s / (clip.frameCount - 1);
  };
  for (const bone of ["RightHand", "LeftFoot"]) {
    const a = wobble(on, bone), b = wobble(off, bone);
    assert.ok(a < 0.7 * b, `${bone} wobbles less (${a.toFixed(2)}° vs ${b.toFixed(2)}° per frame)`);
  }
  for (const f of [10, 45, 80]) {
    const p = forwardKinematics(on.local[f], [0, 0, 0]).pos, q = forwardKinematics(off.local[f], [0, 0, 0]).pos;
    for (const j of ["LeftHand", "RightHand", "LeftFoot", "RightFoot", "LeftForeArm"]) {
      assert.ok(Math.hypot(...p[B[j]].map((v, i) => v - q[B[j]][i])) < 1e-6, `${j} stays put`);
    }
  }
});
