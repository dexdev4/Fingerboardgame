// Synthetic MediaPipe landmarks for tests: pose the rig with known rotations (forward
// kinematics), then place the 33 landmarks where a real body's would be, in MediaPipe's world
// coordinate convention (origin between the hips, x right, y down, z away = negative).
// The solver should recover the rotations we started from.

import { add, mid, qfromAxisAngle, qmul, qpow, qrotate, sub } from "../../web/js/motion/math.js";
import { BONE_INDEX, BONES, forwardKinematics, endSitePosition } from "../../web/js/motion/skeleton.js";
import { HEAD_PITCH_OFFSET, LM } from "../../web/js/motion/solver.js";
import { focalLength } from "../../web/js/motion/depth.js";

/** A small deterministic random generator (mulberry32), so tests are repeatable. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const at = (fk, name, offset) => add(fk.pos[BONE_INDEX[name]], qrotate(fk.rot[BONE_INDEX[name]], offset));

/** Landmark positions (rig coordinates) for an FK pose. */
export function landmarksFromPose(fk) {
  const P = new Array(33).fill(null);
  const headTan = Math.tan(HEAD_PITCH_OFFSET) * 0.11;
  P[LM.NOSE] = at(fk, "Head", [0, 0.07 - headTan, 0.1]);
  P[1] = at(fk, "Head", [0.03, 0.09, 0.08]);
  P[2] = at(fk, "Head", [0.035, 0.09, 0.08]);
  P[3] = at(fk, "Head", [0.045, 0.09, 0.075]);
  P[4] = at(fk, "Head", [-0.03, 0.09, 0.08]);
  P[5] = at(fk, "Head", [-0.035, 0.09, 0.08]);
  P[6] = at(fk, "Head", [-0.045, 0.09, 0.075]);
  P[LM.LEFT_EAR] = at(fk, "Head", [0.07, 0.07, -0.01]);
  P[LM.RIGHT_EAR] = at(fk, "Head", [-0.07, 0.07, -0.01]);
  P[9] = at(fk, "Head", [0.02, 0.02, 0.09]);
  P[10] = at(fk, "Head", [-0.02, 0.02, 0.09]);
  for (const [side, s, o] of [["Left", 1, 0], ["Right", -1, 1]]) {
    P[LM.LEFT_SHOULDER + o] = fk.pos[BONE_INDEX[`${side}Arm`]];
    P[LM.LEFT_ELBOW + o] = fk.pos[BONE_INDEX[`${side}ForeArm`]];
    P[LM.LEFT_WRIST + o] = fk.pos[BONE_INDEX[`${side}Hand`]];
    P[LM.LEFT_PINKY + o] = at(fk, `${side}Hand`, [s * 0.13, 0, -0.03]);
    P[LM.LEFT_INDEX + o] = at(fk, `${side}Hand`, [s * 0.15, 0, 0.03]);
    P[21 + o] = at(fk, `${side}Hand`, [s * 0.06, 0, 0.05]);
    P[LM.LEFT_HIP + o] = fk.pos[BONE_INDEX[`${side}UpLeg`]];
    P[LM.LEFT_KNEE + o] = fk.pos[BONE_INDEX[`${side}Leg`]];
    P[LM.LEFT_ANKLE + o] = fk.pos[BONE_INDEX[`${side}Foot`]];
    P[LM.LEFT_HEEL + o] = at(fk, `${side}Foot`, [0, -0.04, -0.05]);
    P[LM.LEFT_FOOT_INDEX + o] = endSitePosition(fk, `${side}ToeBase`);
  }
  return P;
}

/** Rig coordinates → MediaPipe world landmarks (relative to the hip midpoint). */
export function toMediaPipeWorld(P) {
  const c = mid(P[LM.LEFT_HIP], P[LM.RIGHT_HIP]);
  return P.map((p) => {
    const r = sub(p, c);
    return [r[0], -r[1], -r[2]];
  });
}

/**
 * Image landmarks from a phone-like pinhole camera (66° across the long side, as the solver
 * assumes) looking along −Z at 1 m height, far enough that 2.5 m fills the picture's height at
 * the hips' starting depth: x right, y down, normalised.
 */
export function toImage(P, aspect, root = [0, 0, 0]) {
  const viewH = 2.5;
  const focal = focalLength(aspect);
  const D = focal * viewH;
  return P.map((p) => {
    const zc = Math.max(0.3, D - (p[2] + root[2]));
    return [0.5 + (focal * (p[0] + root[0])) / zc / aspect, 0.5 - (focal * ((p[1] + root[1]) - 1.0)) / zc];
  });
}

/** A random but anatomically plausible pose (local rotations in BONES order). */
export function randomPose(rand) {
  const r = (lo, hi) => lo + (hi - lo) * rand();
  const q = (axis, lo, hi) => qfromAxisAngle(axis, r(lo, hi));
  const local = BONES.map(() => [0, 0, 0, 1]);
  const setL = (name, value) => (local[BONE_INDEX[name]] = value);
  setL("Hips", qmul(q([0, 1, 0], -1.2, 1.2), q([1, 0, 0], -0.2, 0.3)));
  const chest = qmul(q([1, 0, 0], -0.1, 0.5), qmul(q([0, 1, 0], -0.4, 0.4), q([0, 0, 1], -0.2, 0.2)));
  for (const b of ["Spine", "Spine1", "Spine2"]) setL(b, qpow(chest, 1 / 3));
  const head = qmul(q([0, 1, 0], -0.7, 0.7), q([1, 0, 0], -0.3, 0.4));
  setL("Neck", qpow(head, 0.5));
  setL("Head", qpow(head, 0.5));
  for (const [side, s] of [["Left", 1], ["Right", -1]]) {
    // Upper arm: raise/lower, forward/back, a little twist.
    setL(`${side}Arm`, qmul(q([0, 0, 1], s * -1.3, s * 0.6), qmul(q([0, 1, 0], -0.8, 0.8), q([s, 0, 0], -0.5, 0.5))));
    const elbow = r(0.5, 2.3); // clearly bent: the bend plane is reliable
    const wristTwist = r(-0.8, 0.8);
    setL(`${side}ForeArm`, qmul(qfromAxisAngle([0, s, 0], -elbow), qfromAxisAngle([s, 0, 0], wristTwist / 2)));
    setL(`${side}Hand`, qmul(qfromAxisAngle([s, 0, 0], wristTwist / 2), q([0, 0, 1], -0.4, 0.4)));
    setL(`${side}UpLeg`, qmul(q([1, 0, 0], -1.2, 0.4), qmul(q([0, 0, 1], -0.3 * s, 0.3 * s), q([0, 1, 0], -0.3, 0.3))));
    setL(`${side}Leg`, qfromAxisAngle([1, 0, 0], r(0.5, 2.0)));
    setL(`${side}Foot`, qmul(q([1, 0, 0], -0.5, 0.4), q([0, 1, 0], -0.2, 0.2)));
  }
  return local;
}

export function poseLandmarks(local, root = [0, 0.95, 0]) {
  const fk = forwardKinematics(local, root);
  return { fk, P: landmarksFromPose(fk) };
}
