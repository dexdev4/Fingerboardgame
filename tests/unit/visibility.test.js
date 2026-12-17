// Only what the camera sees is animated: parts out of frame (or not confidently visible) hold a
// neutral pose instead of MediaPipe's guess, ease in and out of view, and short dropouts are
// bridged. Synthetic people whose real pose is known, with chosen landmarks hidden.

import assert from "node:assert/strict";
import test from "node:test";

import { normalize, qangle, qfromAxisAngle, qmul, qrotate } from "../../web/js/motion/math.js";
import { BONE_INDEX as B, BONES, forwardKinematics } from "../../web/js/motion/skeleton.js";
import { LM, NEUTRAL_POSE, landmarkSeen, solveTake } from "../../web/js/motion/solver.js";
import { poseLandmarks, toImage, toMediaPipeWorld } from "./synthetic.js";

const DEG = Math.PI / 180;
const ASPECT = 16 / 9; // landscape: the whole person (arms spread, walking) stays in frame
const LEGS = [LM.LEFT_KNEE, LM.RIGHT_KNEE, LM.LEFT_ANKLE, LM.RIGHT_ANKLE, LM.LEFT_HEEL, LM.RIGHT_HEEL, LM.LEFT_FOOT_INDEX, LM.RIGHT_FOOT_INDEX];
const HIPS = [LM.LEFT_HIP, LM.RIGHT_HIP];
const FACE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** A take of n frames: pose(f) gives local rotations, root(f) the hips position. */
function take(n, pose, root = () => [0, 0.95, 0]) {
  return {
    fps: 30,
    aspect: ASPECT,
    frames: Array.from({ length: n }, (_, f) => {
      const { P } = poseLandmarks(pose(f), root(f));
      return { world: toMediaPipeWorld(P), image: toImage(P, ASPECT, [0, 0, 0]), vis: P.map(() => 0.99) };
    }),
  };
}

/** Hide landmarks in some frames the way MediaPipe reports a body part below the picture. */
function hide(t, landmarks, frames = null) {
  t.frames.forEach((fr, f) => {
    if (frames && !frames(f)) return;
    for (const k of landmarks) {
      fr.vis[k] = 0.2;
      fr.image[k] = [fr.image[k][0], 1.15];
    }
  });
  return t;
}

/** Knees bent `knee` rad, the left arm waving. */
function moving(knee) {
  return (f) => {
    const q = BONES.map(() => [0, 0, 0, 1]);
    q[B.LeftArm] = qfromAxisAngle([0, 0, 1], -0.6 + 0.5 * Math.sin(f / 4));
    for (const s of ["Left", "Right"]) {
      q[B[`${s}UpLeg`]] = qfromAxisAngle([1, 0, 0], -knee(f) / 2);
      q[B[`${s}Leg`]] = qfromAxisAngle([1, 0, 0], knee(f));
    }
    return q;
  };
}
const kneeAngle = (clip, f, side = "Left") => qangle(clip.local[f][B[`${side}Leg`]], [0, 0, 0, 1]) / DEG;

test("a landmark counts as seen only when confident and inside the picture", () => {
  const fr = { world: [[0, 0, 0]], image: [[0.5, 0.5]], vis: [0.9] };
  assert.ok(landmarkSeen(fr, 0));
  assert.ok(!landmarkSeen({ ...fr, vis: [0.3] }, 0), "low visibility");
  assert.ok(!landmarkSeen({ ...fr, image: [[0.5, 1.1]] }, 0), "below the picture");
  assert.ok(!landmarkSeen({ ...fr, image: [[-0.2, 0.5]] }, 0), "left of the picture");
  assert.ok(landmarkSeen({ ...fr, image: [[0.5, 1.01]] }, 0), "right on the edge still counts");
  assert.ok(!landmarkSeen({ world: null, image: null, vis: null }, 0), "nobody detected");
});

test("legs out of frame stay neutral; the visible arm still animates", () => {
  const t = hide(take(40, moving(() => 1.0)), LEGS);
  const clip = solveTake(t, { smoothing: 0.2 });
  for (let f = 0; f < 40; f++) {
    for (const b of ["LeftUpLeg", "LeftLeg", "RightUpLeg", "RightLeg", "LeftFoot", "RightToeBase"]) {
      assert.ok(qangle(clip.local[f][B[b]], NEUTRAL_POSE[B[b]]) < 1e-6, `${b} neutral at frame ${f}`);
    }
  }
  const guessed = solveTake(t, { smoothing: 0.2, visibleOnly: false });
  const exact = solveTake(t, { smoothing: 0.2, visibleOnly: false, shinPrior: false });
  assert.ok(kneeAngle(exact, 20) > 45, `with "guess" the hidden knees follow MediaPipe's guess (${kneeAngle(exact, 20).toFixed(0)}°)`);
  // By default a shin out of the picture is pulled toward hanging down (the detector's real guesses
  // sweep it back or forward), but the guessed bend still shows, and the thigh follows the guess.
  assert.ok(kneeAngle(guessed, 20) > 25 && kneeAngle(guessed, 20) < kneeAngle(exact, 20) - 10, `the guessed shin hangs closer to vertical (${kneeAngle(guessed, 20).toFixed(0)}°)`);
  const knee = (c) => forwardKinematics(c.local[20], [0, 0, 0]).pos[B.LeftLeg];
  const d = Math.hypot(...knee(guessed).map((v, i) => v - knee(exact)[i]));
  assert.ok(d < 0.01, `the thigh keeps the guess (knee moved ${(100 * d).toFixed(1)} cm)`);
  const arm = clip.local.map((q) => q[B.LeftArm]);
  assert.ok(Math.max(...arm.map((q) => qangle(q, arm[0]))) > 20 * DEG, "the arm waves");
  arm.forEach((q, f) => assert.ok(qangle(q, guessed.local[f][B.LeftArm]) < 1e-6, "visible parts are untouched"));
  assert.equal(clip.stats.seen.leftLeg, 0);
  assert.equal(clip.stats.seen.leftArm, 1);
  // Feet on the floor with the neutral legs.
  const fk = forwardKinematics(clip.local[20], clip.root[20]);
  assert.ok(Math.abs(fk.pos[B.LeftFoot][1] - 0.05) < 0.01);
});

test("a leg that leaves the picture eases to neutral and comes back; short dropouts are bridged", () => {
  const t = hide(take(90, moving(() => 1.0)), LEGS, (f) => (f >= 30 && f < 60) || (f >= 75 && f < 80));
  const clip = solveTake(t, { smoothing: 0.2 });
  const k = clip.local.map((_, f) => kneeAngle(clip, f));
  assert.ok(k[10] > 50 && k[25] > 50, `bent while visible (${k[10].toFixed(0)}°)`);
  assert.ok(k[40] < 0.01 && k[50] < 0.01, "straight (neutral) while out of view");
  assert.ok(k[70] > 50 && k[77] > 50 && k[85] > 50, `a 5-frame dropout is bridged (${k[77].toFixed(0)}°)`);
  const steps = k.slice(1).map((v, i) => Math.abs(v - k[i]));
  assert.ok(Math.max(...steps) < 20, `eases in and out, no snapping (largest step ${Math.max(...steps).toFixed(1)}°/frame)`);
});

test("upper-body shot (hips and legs out of view): torso keeps its facing but stands upright", () => {
  const pose = () => {
    const q = BONES.map(() => [0, 0, 0, 1]);
    q[B.Hips] = qmul(qfromAxisAngle([0, 1, 0], 40 * DEG), qfromAxisAngle([1, 0, 0], 25 * DEG)); // turned + bent over
    q[B.LeftArm] = qfromAxisAngle([0, 0, 1], 0.4);
    return q;
  };
  const truth = forwardKinematics(pose(), [0, 0.95, 0]);
  const clip = solveTake(hide(take(20, pose), [...LEGS, ...HIPS]), { smoothing: 0 });
  const fk = forwardKinematics(clip.local[10], clip.root[10]);
  const hipsUp = qrotate(fk.rot[B.Hips], [0, 1, 0]);
  assert.ok(hipsUp[1] > 0.9999, "hips upright");
  const face = (k) => normalize([qrotate(k.rot[B.Spine2], [0, 0, 1])[0], 0, qrotate(k.rot[B.Spine2], [0, 0, 1])[2]]);
  const yaw = (k) => Math.atan2(face(k)[0], face(k)[2]) / DEG;
  assert.ok(Math.abs(yaw(fk) - yaw(truth)) < 3, `chest faces the same way (${yaw(fk).toFixed(0)}° vs ${yaw(truth).toFixed(0)}°)`);
  const lean = (k) => Math.acos(qrotate(k.rot[B.Spine2], [0, 1, 0])[1]) / DEG;
  assert.ok(Math.abs(lean(fk) - lean(truth)) < 4, `the chest's lean is kept (${lean(fk).toFixed(0)}° vs ${lean(truth).toFixed(0)}°)`);
  assert.ok(clip.local.flat().every((q) => q.every(Number.isFinite)));
  assert.equal(clip.stats.seen.hips, 0);
});

test("face turned away: the head stays level instead of guessing", () => {
  const pose = () => {
    const q = BONES.map(() => [0, 0, 0, 1]);
    q[B.Head] = qfromAxisAngle([1, 0, 0], 0.5);
    return q;
  };
  const clip = solveTake(hide(take(10, pose), FACE), { smoothing: 0 });
  assert.ok(qangle(clip.local[5][B.Head], [0, 0, 0, 1]) < 1e-6 && qangle(clip.local[5][B.Neck], [0, 0, 0, 1]) < 1e-6);
});

test("follow-movement root still works with the legs out of view (scaled from the torso)", () => {
  const t = hide(take(60, () => BONES.map(() => [0, 0, 0, 1]), (f) => [f * 0.02, 0.95, 0]), LEGS);
  const clip = solveTake(t, { smoothing: 0, root: "track" });
  const dx = clip.root[59][0] - clip.root[0][0];
  assert.ok(Math.abs(dx - 1.18) < 0.08, `moved ${dx.toFixed(2)} m (want 1.18)`);
});
