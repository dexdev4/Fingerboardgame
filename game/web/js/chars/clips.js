// Procedural animation clips for the 22-bone rig. There are no keyframe files: every clip is a
// function of time that fills a pose (a local rotation per bone and the hips' position), and it
// is written in terms of the character's own measurements, so the same clips fit a short round
// count and a tall thin scarecrow. A profile (profiles.js) turns them into a personality.
//
// How a pose is made: a clip does not set bone rotations directly. It fills in a "puppet state"
// with intentions (where each foot stands and how it is tipped, how far the hips sink, how the
// spine bends, where the arms point, in degrees and metres), and `finish` turns that into
// rotations:
//   - feet are placed on the ground and roll over the heel or the ball of the foot, so the part
//     of the sole that touches stays exactly on the floor and exactly where it was put;
//   - legs are solved with two-bone IK toward the ankles, the knee always folding back with a
//     pure hinge, and the hips are held within reach of the planted feet (a smooth minimum, so
//     a leg never snaps straight and a planted foot never lifts or slides);
//   - arms are aimed along directions and pushed out of the trunk's width (the profile's body
//     clearance), so hanging arms rest on a round belly instead of passing through it.
// Everything here is pure (plain arrays, no three.js) and allocates nothing per frame.

import {
  DEG, TAU, bump, clamp, clamp01, easeIn, frac, hermite, keyed, lerp, pulse, ring, smax, smin, smooth, smoothstep,
  qbasis, qcopy, qmirror, qmul, qmulInv, qrot, qrotInv, qset, qslerp, qx, qy, qypr,
  vcopy, vcross, vdot, vlen, vmadd, vnorm, vreject, vset, vsub,
} from "./quat.js";

// ---- The rig ----------------------------------------------------------------------------------

/** The 22 rig bones, parents before children (the same rig and order as PocketMocap's). */
export const BONES = [
  "Hips", "Spine", "Spine1", "Spine2", "Neck", "Head",
  "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand",
  "RightShoulder", "RightArm", "RightForeArm", "RightHand",
  "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase",
  "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase",
];
const PARENT_NAMES = [
  null, "Hips", "Spine", "Spine1", "Spine2", "Neck",
  "Spine2", "LeftShoulder", "LeftArm", "LeftForeArm",
  "Spine2", "RightShoulder", "RightArm", "RightForeArm",
  "Hips", "LeftUpLeg", "LeftLeg", "LeftFoot",
  "Hips", "RightUpLeg", "RightLeg", "RightFoot",
];
/** Bone name → index into BONES (and into pose.q). */
export const B = Object.fromEntries(BONES.map((n, i) => [n, i]));
/** Parent index per bone (−1 for the hips). */
export const PARENT = PARENT_NAMES.map((n) => (n === null ? -1 : B[n]));

/** Rest offsets of the default human (metres, T-pose), used where a figure leaves a bone out. */
export const DEFAULT_REST = {
  Hips: [0, 0.95, 0], Spine: [0, 0.1, 0], Spine1: [0, 0.12, 0], Spine2: [0, 0.12, 0], Neck: [0, 0.14, 0], Head: [0, 0.1, 0],
  LeftShoulder: [0.04, 0.1, 0], LeftArm: [0.13, 0, 0], LeftForeArm: [0.28, 0, 0], LeftHand: [0.26, 0, 0],
  RightShoulder: [-0.04, 0.1, 0], RightArm: [-0.13, 0, 0], RightForeArm: [-0.28, 0, 0], RightHand: [-0.26, 0, 0],
  LeftUpLeg: [0.09, -0.05, 0], LeftLeg: [0, -0.43, 0], LeftFoot: [0, -0.42, 0], LeftToeBase: [0, -0.04, 0.13],
  RightUpLeg: [-0.09, -0.05, 0], RightLeg: [0, -0.43, 0], RightFoot: [0, -0.42, 0], RightToeBase: [0, -0.04, 0.13],
};

const SIDES = ["Left", "Right"];
const toArray = (v) => (Array.isArray(v) ? [v[0], v[1], v[2]] : [v.x, v.y, v.z]);

/**
 * Measure a character. `rest` maps bone name → rest offset from its parent (arrays or {x, y, z},
 * as in `figure.rest`); `info` is the model's `extras.hollowHarvest` (`floor`, and optionally
 * `foot: { heel, toe }` = how far the sole reaches behind the ankle and beyond the toe joint,
 * and `crown` = the top of the head above the head joint).
 * Returns the offsets plus the lengths the clips work in (all metres).
 */
export function makeRig(rest = DEFAULT_REST, info = {}) {
  const off = BONES.map((n) => toArray(rest[n] || DEFAULT_REST[n]));
  const len = (i) => Math.hypot(off[i][0], off[i][1], off[i][2]);
  const thigh = len(B.LeftLeg), shin = len(B.LeftFoot);
  const floor = info.floor || 0;
  const hipY = off[B.Hips][1] - floor;
  const ankleH = Math.max(0.01, hipY + off[B.LeftUpLeg][1] - thigh - shin);
  const ball = Math.max(0.02, off[B.LeftToeBase][2]);
  const toeH = clamp(ankleH + off[B.LeftToeBase][1], 0.004, ankleH);
  const upperArm = len(B.LeftForeArm), foreArm = len(B.LeftHand);
  return {
    off,
    thigh, shin,
    /** Leg length: the unit most of the motion is sized in. */
    leg: thigh + shin,
    /** Height of the ankle joint above the sole, and of the toe joint. */
    ankleH, toeH,
    /** Sole: ankle to the toe joint (forward), toe joint to the tip, ankle back to the heel. */
    ball,
    toeLen: info.foot?.toe ?? ball * 0.5,
    heelBack: info.foot?.heel ?? ball * 0.32,
    /** Hips height with the legs straight and the feet flat. */
    standY: ankleH + thigh + shin - off[B.LeftUpLeg][1],
    hipX: Math.abs(off[B.LeftUpLeg][0]),
    upperArm, foreArm,
    hand: info.hand ?? foreArm * 0.42,
    armRadius: info.armRadius ?? upperArm * 0.16,
    /** Spine to the arm joint, sideways. */
    shoulderHalf: Math.abs(off[B.LeftShoulder][0]) + Math.abs(off[B.LeftArm][0]),
    torso: off[B.Spine][1] + off[B.Spine1][1] + off[B.Spine2][1],
    /** The top of the head above the head joint (a tenth of the height up to that joint, unless the model says). */
    crown: info.crown ?? 0.1 * (ankleH + thigh + shin - off[B.LeftUpLeg][1] + off[B.Spine][1] + off[B.Spine1][1] + off[B.Spine2][1] + off[B.Neck][1] + off[B.Head][1]),
  };
}

/** A pose: `q[i]` = local rotation of BONES[i], `hips` = the hips' position, `jaw` = 0 shut..1 open. */
export function makePose() {
  return { q: BONES.map(() => [0, 0, 0, 1]), hips: [0, 0, 0], jaw: 0 };
}
export function copyPose(out, a) {
  for (let i = 0; i < BONES.length; i++) qcopy(out.q[i], a.q[i]);
  vcopy(out.hips, a.hips);
  out.jaw = a.jaw;
  return out;
}
/** out = a blended toward b by t (0..1): slerp per bone, lerp for the hips and the jaw. */
export function blendPose(out, a, b, t) {
  for (let i = 0; i < BONES.length; i++) qslerp(out.q[i], a.q[i], b.q[i], t);
  for (let k = 0; k < 3; k++) out.hips[k] = a.hips[k] + (b.hips[k] - a.hips[k]) * t;
  out.jaw = a.jaw + (b.jaw - a.jaw) * t;
  return out;
}

/** Storage for forward kinematics: joint positions and bone rotations in the figure's own space. */
export function makeFK() {
  return { pos: BONES.map(() => [0, 0, 0]), rot: BONES.map(() => [0, 0, 0, 1]) };
}
const _fkv = [0, 0, 0];
/** Fill `fk` from a pose (positions relative to the figure's root, i.e. the floor under it). */
export function poseFK(rig, pose, fk) {
  for (let i = 0; i < BONES.length; i++) {
    const p = PARENT[i];
    if (p < 0) {
      vcopy(fk.pos[i], pose.hips);
      qcopy(fk.rot[i], pose.q[i]);
    } else {
      qrot(_fkv, fk.rot[p], rig.off[i]);
      vset(fk.pos[i], fk.pos[p][0] + _fkv[0], fk.pos[p][1] + _fkv[1], fk.pos[p][2] + _fkv[2]);
      qmul(fk.rot[i], fk.rot[p], pose.q[i]);
    }
  }
  return fk;
}
const _sole = [0, 0, 0], _soleP = [0, 0, 0];
/**
 * The lowest point of a foot's sole (side 0 = left, 1 = right) after poseFK: returns its
 * height and writes the point into `out`. The sole is the heel, the underside of the toe joint
 * and the toe tip.
 */
export function soleLow(rig, fk, side, out = _soleP) {
  const foot = B[SIDES[side] + "Foot"], toe = foot + 1;
  let low = Infinity;
  for (let k = 0; k < 3; k++) {
    const bone = k === 0 ? foot : toe;
    if (k === 0) vset(_sole, 0, -rig.ankleH, -rig.heelBack);
    else vset(_sole, 0, -rig.toeH, k === 1 ? 0 : rig.toeLen);
    qrot(_sole, fk.rot[bone], _sole);
    const y = fk.pos[bone][1] + _sole[1];
    if (y < low) {
      low = y;
      vset(out, fk.pos[bone][0] + _sole[0], y, fk.pos[bone][2] + _sole[2]);
    }
  }
  return low;
}

// ---- The puppet: intentions in, rotations out -------------------------------------------------

const armSpec = () => ({ out: 0, fwd: 0, elbow: 0, in: 0, hang: 1, shrug: 0, slump: 0, hand: [0, 0, 0], at: [0, 0, 0], atW: 0, atHead: 0 });
const footSpec = () => ({ x: 0, z: 0, yaw: 0, pitch: 0, lift: 0, curl: 1, plant: 1 });

/** How straight a planted leg may get (part of its length): keeps a soft knee, never a snap. */
const REACH = 0.996;

function makePuppet(rig, P) {
  const L = rig.leg, pos = P.posture;
  /**
   * The puppet state a clip fills in. Angles in degrees, lengths in metres.
   *   px, pz: hips offset sideways and forward; drop: hips below standing height (negative =
   *   up on the toes, as far as the planted feet allow)
   *   pelvis, spine, chest, neck, head: [pitch, yaw, roll]; spine is shared by the three spine
   *   bones, chest is extra on the top one
   *   arm[0|1] (left, right): out, fwd, elbow, in, hang (see profiles.js), shrug, slump, and
   *   hand [twist, sideways, curl]; optionally a point for the hand to reach: `at` (metres,
   *   from the chest joint in the frame the angles are authored in, so `hang` 1 makes it level
   *   whatever the chest does; or with atHead 1 in the head's frame from the head joint, so it
   *   follows a nod; not mirrored for the right arm), pulled toward by atW (0 = the angles
   *   alone, 1 = there; the angles still choose which way the elbow points)
   *   foot[0|1]: x, z = where the ankle stands when the foot is flat; yaw (toes out), pitch
   *   (+ = heel up on the ball of the foot, − = toes up on the heel), lift (above the floor),
   *   curl (1 = toes stay flat while the heel rises, 0 = pointed), plant (1 = the hips must
   *   stay within reach of this foot)
   *   kneeOut[0|1]: knees turned out beyond the toes;  jaw: 0..1
   */
  const st = {
    px: 0, pz: 0, drop: 0,
    pelvis: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0],
    arm: [armSpec(), armSpec()],
    foot: [footSpec(), footSpec()],
    kneeOut: [0, 0],
    jaw: 0,
  };

  /** Stand in the profile's posture: every clip starts from here and adds to it. */
  function rest() {
    st.px = 0;
    st.pz = 0;
    st.drop = pos.crouch * L;
    vset(st.pelvis, pos.pelvis, 0, 0);
    vset(st.spine, pos.spine, 0, 0);
    vset(st.chest, pos.chest, 0, 0);
    vset(st.neck, pos.neck, pos.turn * 0.4, pos.tilt * 0.4);
    vset(st.head, pos.head, pos.turn * 0.6, pos.tilt * 0.6);
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
      a.out = pos.arms.out; a.fwd = pos.arms.fwd; a.elbow = pos.arms.elbow; a.in = pos.arms.in; a.hang = pos.arms.hang;
      a.shrug = pos.shrug; a.slump = pos.slump;
      vcopy(a.hand, pos.hand);
      a.atW = 0; a.atHead = 0;
      f.x = s * pos.stance * rig.hipX; f.z = s * pos.lead * L * 0.5; f.yaw = pos.toeOut; f.pitch = 0; f.lift = 0; f.curl = 1; f.plant = 1;
      st.kneeOut[i] = pos.kneeOut;
    }
    st.jaw = 0;
    return st;
  }

  // Scratch (reused every frame).
  const Qh = [0, 0, 0, 1], Qc = [0, 0, 0, 1], Qw = [0, 0, 0, 1], Qt = [0, 0, 0, 1], Qsh = [0, 0, 0, 1], F = [0, 0, 0, 1];
  const footPos = [[0, 0, 0], [0, 0, 0]], footRot = [[0, 0, 0, 1], [0, 0, 0, 1]], toeCurl = [0, 0];
  const v0 = [0, 0, 0], v1 = [0, 0, 0], v2 = [0, 0, 0], v3 = [0, 0, 0], v4 = [0, 0, 0];
  const ax = [0, 0, 0], ay = [0, 0, 0], az = [0, 0, 0];
  const hipsPos = [0, 0, 0], chestFromHips = [0, 0, 0], hipsInChest = [0, 0, 0];
  const U = [0, 0, 0], Fd = [0, 0, 0], Bend = [0, 0, 0], S = [0, 0, 0], E = [0, 0, 0], W = [0, 0, 0], T = [0, 0, 0];
  const AXIS_Z = [0, 0, 1];

  /** Ankle position, foot rotation and toe bend for one foot spec (the sole's contact stays put). */
  function placeFoot(i) {
    const f = st.foot[i], s = i ? -1 : 1;
    const yaw = s * f.yaw * DEG, a = f.pitch * DEG;
    const sa = Math.sin(a), ca = Math.cos(a);
    // In the foot's own vertical plane: (fwd, up) of the ankle from where it stands when flat.
    let fwd, up;
    if (a < 0) {
      // Rolling over the heel.
      up = rig.ankleH * ca - rig.heelBack * sa;
      fwd = -rig.heelBack + rig.ankleH * sa + rig.heelBack * ca;
    } else {
      // Rolling over the ball of the foot (the toe joint stays where it is).
      const h = rig.ankleH - rig.toeH;
      up = rig.toeH + h * ca + rig.ball * sa;
      fwd = rig.ball + h * sa - rig.ball * ca;
    }
    // Toes: flat on the floor while the heel is up (curl 1), pointed with the foot (curl 0).
    const tc = Math.max(a, 0) * clamp01(f.curl);
    toeCurl[i] = tc;
    // Whatever part of the sole is lowest must not sink into the floor (pointed toes).
    const st_ = Math.sin(a - tc), ct_ = Math.cos(a - tc);
    const jointY = -(rig.ankleH - rig.toeH) * ca - rig.ball * sa;
    const low = Math.min(-rig.ankleH * ca + rig.heelBack * sa, jointY - rig.toeH * ct_, jointY - rig.toeH * ct_ - rig.toeLen * st_);
    if (up + low < 0) up = -low;
    vset(footPos[i], f.x + Math.sin(yaw) * fwd, up + f.lift, f.z + Math.cos(yaw) * fwd);
    // Ry(yaw)·Rx(pitch)
    const sy = Math.sin(yaw / 2), cy = Math.cos(yaw / 2), sx = Math.sin(a / 2), cx = Math.cos(a / 2);
    qset(footRot[i], cy * sx, sy * cx, -sy * sx, cy * cx);
  }

  /** Two-bone IK for one leg: thigh, shin (a pure hinge about X), foot and toes. */
  function solveLeg(i, q) {
    const s = i ? -1 : 1, up = i ? B.RightUpLeg : B.LeftUpLeg;
    const l1 = rig.thigh, l2 = rig.shin;
    // Hip joint → ankle.
    qrot(v0, Qh, rig.off[up]);
    vset(v0, hipsPos[0] + v0[0], hipsPos[1] + v0[1], hipsPos[2] + v0[2]);
    vsub(v1, footPos[i], v0);
    const d = clamp(vlen(v1), Math.abs(l1 - l2) + 0.02 * (l1 + l2), (l1 + l2) * 0.998);
    vnorm(v1, v1);
    // The knee points the way the foot does (plus the knee-out turn).
    const poleYaw = s * (st.foot[i].yaw + st.kneeOut[i]) * DEG;
    vset(v2, Math.sin(poleYaw), 0, Math.cos(poleYaw));
    vreject(v2, v2, v1);
    if (vdot(v2, v2) < 1e-6) vreject(v2, vset(v2, 0, 1, 0), v1);
    vnorm(v2, v2);
    const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
    // Thigh direction a (v3), shin direction b (v4).
    vset(v3, v1[0] * cosA + v2[0] * sinA, v1[1] * cosA + v2[1] * sinA, v1[2] * cosA + v2[2] * sinA);
    vset(v4, v1[0] * d - v3[0] * l1, v1[1] * d - v3[1] * l1, v1[2] * d - v3[2] * l1);
    vnorm(v4, v4);
    // Thigh frame: X = the knee's hinge, Y = up along the thigh.
    vnorm(ax, vcross(ax, v2, v1));
    vset(ay, -v3[0], -v3[1], -v3[2]);
    vcross(az, ax, ay);
    qbasis(Qt, ax, ay, az);
    qmulInv(q[up], Qh, Qt);
    const knee = Math.acos(clamp(vdot(v3, v4), -1, 1));
    qx(q[up + 1], knee);
    qmul(Qt, Qt, q[up + 1]);
    qmulInv(q[up + 2], Qt, footRot[i]);
    qx(q[up + 3], -toeCurl[i]);
  }

  // The trunk as the arms see it: an ellipse around the line from the chest down to the hips,
  // narrow at the shoulders and as wide as the profile's body from the ribs down.
  const sh = rig.shoulderHalf;
  const bellyX = P.body.width * sh + rig.armRadius, bellyZ = P.body.depth * sh + rig.armRadius;
  const topX = Math.min(0.8 * sh, bellyX), topZ = Math.min(0.6 * sh, bellyZ);
  const bellyFwd = P.body.forward * sh;
  const clearTop = -0.15 * rig.upperArm, clearFade = 0.45 * rig.upperArm;

  /** Push a point (chest frame, relative to the chest joint) out of the trunk. */
  function clear(p, s) {
    if (p[1] >= clearTop) return;
    const t = clamp(p[1] / Math.min(hipsInChest[1], -1e-3), 0, 1.6);
    const grow = smooth(t / 0.55) * (1 - 0.3 * smooth((t - 1) / 0.5));
    const cx = hipsInChest[0] * Math.min(t, 1), cz = hipsInChest[2] * Math.min(t, 1) + bellyFwd * smooth(t / 0.6);
    const rx = lerp(topX, bellyX, grow), rz = lerp(topZ, bellyZ, grow);
    let dx = (p[0] - cx) / rx;
    const dz = (p[2] - cz) / rz;
    let rho = Math.sqrt(dx * dx + dz * dz);
    if (rho < 1e-3) {
      dx = s * 1e-3;
      rho = 1e-3;
    }
    const k = lerp(1, smax(rho, 1, 0.35) / rho, smoothstep(clearTop, clearTop - clearFade, p[1]));
    p[0] = cx + dx * rx * k;
    p[2] = cz + dz * rz * k;
  }

  /**
   * Two-bone IK for an arm toward its `at` point (the middle of the hand gets there), blended
   * into the authored directions U (upper arm) and Fd (forearm) by atW. The elbow goes where the
   * authored arm would put it (away from Bend), so the angles still decide the elbow's side. Uses S (the arm
   * joint, chest frame), F (authored frame → chest frame) and the neck and head rotations
   * finish() has just set (neckQ, headQ).
   */
  function reachFor(a, U, Fd, Bend) {
    if (a.atHead > 0) {
      // The head's frame: chest → neck joint → head joint (their rotations are set by now).
      qrot(T, headQ, a.at);
      vset(T, T[0] + rig.off[B.Head][0], T[1] + rig.off[B.Head][1], T[2] + rig.off[B.Head][2]);
      qrot(T, neckQ, T);
      vset(T, T[0] + rig.off[B.Neck][0], T[1] + rig.off[B.Neck][1], T[2] + rig.off[B.Neck][2]);
      if (a.atHead < 1) {
        qrot(v2, F, a.at);
        vset(T, lerp(v2[0], T[0], a.atHead), lerp(v2[1], T[1], a.atHead), lerp(v2[2], T[2], a.atHead));
      }
    } else qrot(T, F, a.at); // the frame the angles are authored in (see `hang`)
    const l1 = rig.upperArm, l2 = rig.foreArm + rig.hand * 0.5;
    vsub(v3, T, S);
    const d = clamp(vlen(v3), Math.abs(l1 - l2) + 0.05 * (l1 + l2), (l1 + l2) * 0.995);
    vnorm(v3, v3);
    // The elbow sits off the shoulder-to-hand line on the side away from the way the forearm
    // folds (a hanging arm folding forward has its elbow behind that line).
    vreject(v4, vset(v4, -Bend[0], -Bend[1], -Bend[2]), v3);
    if (vdot(v4, v4) < 1e-6) vreject(v4, vset(v4, 0, -1, 0), v3);
    vnorm(v4, v4);
    const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
    vset(v4, v3[0] * cosA + v4[0] * sinA, v3[1] * cosA + v4[1] * sinA, v3[2] * cosA + v4[2] * sinA); // upper arm
    // Forearm: from the elbow to the target.
    vset(v2, v3[0] * d - v4[0] * l1, v3[1] * d - v4[1] * l1, v3[2] * d - v4[2] * l1);
    vnorm(v2, v2);
    const w = clamp01(a.atW);
    vnorm(U, vset(U, lerp(U[0], v4[0], w), lerp(U[1], v4[1], w), lerp(U[2], v4[2], w)));
    vnorm(Fd, vset(Fd, lerp(Fd[0], v2[0], w), lerp(Fd[1], v2[1], w), lerp(Fd[2], v2[2], w)));
  }
  const neckQ = [0, 0, 0, 1], headQ = [0, 0, 0, 1];

  /** Aim one arm along its spec, keep it out of the trunk, and set the shoulder and the hand. */
  function solveArm(i, q) {
    const s = i ? -1 : 1, a = st.arm[i], sho = i ? B.RightShoulder : B.LeftShoulder;
    // Shoulder: Ry(−slump)·Rz(shrug) for the left (the product below), mirrored for the right.
    const hz = (s * a.shrug * DEG) / 2, hy = (-s * a.slump * DEG) / 2;
    const sz = Math.sin(hz), cz = Math.cos(hz), sy = Math.sin(hy), cy = Math.cos(hy);
    qset(Qsh, sz * sy, cz * sy, sz * cy, cz * cy);
    qcopy(q[sho], Qsh);
    // Directions as authored (for a left arm, x mirrored for the right): the upper arm from
    // `out` and `fwd`, the forearm folded by `elbow` toward a direction between forward and in.
    const o = a.out * DEG, f = a.fwd * DEG, el = a.elbow * DEG, inn = a.in * DEG;
    vset(U, Math.sin(o), -Math.cos(o) * Math.cos(f), Math.cos(o) * Math.sin(f));
    vset(v0, 0, Math.sin(f), Math.cos(f));
    vnorm(v1, vreject(v1, vset(v1, -1, 0, 0), U));
    vnorm(Bend, vset(Bend, v0[0] * Math.cos(inn) + v1[0] * Math.sin(inn), v0[1] * Math.cos(inn) + v1[1] * Math.sin(inn), v0[2] * Math.cos(inn) + v1[2] * Math.sin(inn)));
    vset(Fd, U[0] * Math.cos(el) + Bend[0] * Math.sin(el), U[1] * Math.cos(el) + Bend[1] * Math.sin(el), U[2] * Math.cos(el) + Bend[2] * Math.sin(el));
    U[0] *= s; Fd[0] *= s; Bend[0] *= s;
    // The frame they are authored in: the chest (hang 0) … upright but turned with the chest (1).
    qrot(v0, Qc, AXIS_Z);
    qy(Qw, Math.atan2(v0[0], v0[2]));
    qslerp(F, Qc, Qw, clamp01(a.hang));
    qmulInv(F, Qc, F);
    qrot(U, F, U);
    qrot(Fd, F, Fd);
    qrot(Bend, F, Bend);
    qrot(S, Qsh, rig.off[sho + 1]);
    vset(S, S[0] + rig.off[sho][0], S[1] + rig.off[sho][1], S[2] + rig.off[sho][2]);
    if (a.atW > 0) reachFor(a, U, Fd, Bend);
    // Keep the elbow, then the wrist (and the hand beyond it), out of the trunk.
    for (let n = 0; n < 2; n++) {
      vmadd(E, S, U, rig.upperArm);
      clear(E, s);
      vnorm(U, vsub(U, E, S));
    }
    vmadd(E, S, U, rig.upperArm);
    const reach = rig.foreArm + rig.hand * 0.5;
    for (let n = 0; n < 2; n++) {
      vmadd(W, E, Fd, reach);
      clear(W, s);
      vnorm(Fd, vsub(Fd, W, E));
    }
    // Into the shoulder bone's frame, then: rest axis ±X → the upper arm, +Z → the way it folds.
    qrotInv(U, Qsh, U);
    qrotInv(Fd, Qsh, Fd);
    qrotInv(Bend, Qsh, Bend);
    vreject(v0, Bend, U);
    if (vdot(v0, v0) < 1e-6) vreject(v0, vset(v0, 0, 1, 0), U);
    vnorm(v0, v0);
    vreject(v1, Fd, U);
    vnorm(v1, vmadd(v1, v1, v0, 0.05));
    vcross(v2, U, v1);
    vset(ax, s * U[0], s * U[1], s * U[2]);
    vset(ay, -s * v2[0], -s * v2[1], -s * v2[2]);
    qbasis(q[sho + 1], ax, ay, v1);
    const bend = Math.acos(clamp(vdot(U, Fd), -1, 1));
    qset(q[sho + 2], 0, -s * Math.sin(bend / 2), 0, Math.cos(bend / 2));
    // Hand: twist about the arm, sideways, curl; written for the left and mirrored.
    qypr(q[sho + 3], a.hand[1] * DEG, a.hand[0] * DEG, a.hand[2] * DEG);
    if (i) qmirror(q[sho + 3], q[sho + 3]);
  }

  /** Turn the state into a pose. */
  function finish(pose) {
    const q = pose.q;
    qypr(Qh, st.pelvis[1] * DEG, st.pelvis[0] * DEG, st.pelvis[2] * DEG);
    placeFoot(0);
    placeFoot(1);
    // Hips: as high as asked, but within reach of every planted foot (smoothly, so nothing snaps).
    const R = L * REACH;
    let lim = 0;
    for (let i = 0; i < 2; i++) {
      qrot(v0, Qh, rig.off[i ? B.RightUpLeg : B.LeftUpLeg]);
      const dx = footPos[i][0] - st.px - v0[0], dz = footPos[i][2] - st.pz - v0[2];
      const slack = 1 - clamp01(st.foot[i].plant);
      const top = footPos[i][1] + Math.sqrt(Math.max(R * R - dx * dx - dz * dz, R * R * 0.04)) - v0[1] + slack * slack * L * 2;
      lim = i ? smin(lim, top, L * 0.012) : top;
    }
    const y = smin(rig.standY - st.drop, lim, L * 0.012);
    vset(hipsPos, st.px, y, st.pz);
    vcopy(pose.hips, hipsPos);
    qcopy(q[B.Hips], Qh);
    solveLeg(0, q);
    solveLeg(1, q);
    // Spine: the bend shared by three bones, the chest's extra on the top one.
    const sp = st.spine, ch = st.chest;
    qypr(q[B.Spine], (sp[1] / 3) * DEG, (sp[0] / 3) * DEG, (sp[2] / 3) * DEG);
    qcopy(q[B.Spine1], q[B.Spine]);
    qypr(q[B.Spine2], (sp[1] / 3 + ch[1]) * DEG, (sp[0] / 3 + ch[0]) * DEG, (sp[2] / 3 + ch[2]) * DEG);
    qrot(chestFromHips, Qh, rig.off[B.Spine]);
    qmul(Qc, Qh, q[B.Spine]);
    qrot(v0, Qc, rig.off[B.Spine1]);
    vset(chestFromHips, chestFromHips[0] + v0[0], chestFromHips[1] + v0[1], chestFromHips[2] + v0[2]);
    qmul(Qc, Qc, q[B.Spine1]);
    qrot(v0, Qc, rig.off[B.Spine2]);
    vset(chestFromHips, chestFromHips[0] + v0[0], chestFromHips[1] + v0[1], chestFromHips[2] + v0[2]);
    qmul(Qc, Qc, q[B.Spine2]);
    qrotInv(hipsInChest, Qc, chestFromHips);
    vset(hipsInChest, -hipsInChest[0], -hipsInChest[1], -hipsInChest[2]);
    qypr(q[B.Neck], st.neck[1] * DEG, st.neck[0] * DEG, st.neck[2] * DEG);
    qypr(q[B.Head], st.head[1] * DEG, st.head[0] * DEG, st.head[2] * DEG);
    qcopy(neckQ, q[B.Neck]);
    qcopy(headQ, q[B.Head]);
    solveArm(0, q);
    solveArm(1, q);
    pose.jaw = clamp01(st.jaw);
    return pose;
  }

  return { st, rest, finish };
}

// ---- Walking, running, sneaking ---------------------------------------------------------------

/** Work out a gait's fixed numbers (metres, phases) from the profile's and the rig's. */
function compileGait(rig, P, w) {
  const L = rig.leg;
  const duty = clamp(w.duty, 0.25, 0.8), swing = 1 - duty;
  const back = w.back * L;
  // One stride (two steps), no longer than the legs can keep on the ground under the hips.
  const stride = Math.min(2 * w.step * L, ((0.72 * L * REACH - Math.abs(back)) * 2) / duty);
  const period = Math.max(0.2, w.period);
  const st = -w.strike, off = w.toeOff, sp = w.swingPitch;
  // Foot pitch over one cycle of that foot (0 = it touches down): [phase, degrees, ...].
  const pitch = w.strike >= 0
    ? [0, st, 0.17 * duty, 0, 0.5 * duty, 0, duty, off, duty + 0.3 * swing, sp, duty + 0.74 * swing, st * 0.8, 1, st]
    : [0, st, 0.5 * duty, st * 0.12, 0.62 * duty, st * 0.12, duty, off, duty + 0.4 * swing, sp, 1, st];
  return {
    w, period, stride, duty, swing, back, pitch,
    speed: stride / period,
    halfW: w.stance * rig.hipX,
    lift: w.lift * L,
    liftPeak: clamp(w.liftPeak, 0.15, 0.85),
    circ: w.circ * L,
    flight: duty < 0.5 ? (w.flight || 0) * L : 0,
    // How soon after leaving the ground a foot stops holding the hips down (part of the swing).
    release: duty < 0.5 ? 0.08 : 0.15,
    // The hips' path: `top` is their height as the legs pass, `dip` how far they sink below it
    // around each contact. planGait works `dip` out from what the legs can reach.
    top: rig.standY - w.drop * L,
    dip: 0,
  };
}

/**
 * Height of a swinging foot over its swing (u = 0 leaving .. 1 landing; 0..1, highest at
 * `peak`). It leaves and lands with some speed, not tangentially, so the toes pop off the floor
 * and the heel drops onto it instead of skimming along the ground.
 */
function swingArc(u, peak) {
  return u < peak ? hermite(0, 1, 1.3, 0, u / peak) : hermite(1, 0, 0, -1.7, (u - peak) / (1 - peak));
}

/** The body's bob, twice per cycle: −1 at the phase `down` after each contact, +1 between (th in radians). */
const gaitBounce = (th, down) => -Math.cos(2 * th - 2 * TAU * down);

/** Fill the puppet state with a gait at phase p (0 = the left foot touches down). */
function gaitState(rig, P, G, p, st) {
  const L = rig.leg, w = G.w, pos = P.posture, th = TAU * p;
  const { duty, swing, stride } = G;
  for (let i = 0; i < 2; i++) {
    const s = i ? -1 : 1, f = st.foot[i];
    const ph = i ? frac(p + 0.5) : p;
    f.pitch = keyed(G.pitch, ph);
    f.yaw = w.toeOut;
    if (ph < duty) {
      // On the ground: the spot it stands on slides back under the body at the ground's speed.
      f.z = stride * (duty / 2 - ph) - G.back;
      f.x = s * G.halfW;
      f.lift = 0;
      f.curl = 1;
      f.plant = 1;
    } else {
      // In the air: leaves and arrives moving with the ground (no scuff), arcs in between.
      const u = (ph - duty) / swing;
      f.z = hermite(-stride * duty * 0.5, stride * duty * 0.5, -stride * swing, -stride * swing, u) - G.back;
      const out = Math.sin(Math.PI * u);
      f.x = s * (G.halfW + G.circ * out * out); // wide thighs: the foot swings round, not through
      f.lift = G.lift * swingArc(u, G.liftPeak);
      f.curl = Math.max(1 - smooth(u / 0.4), smooth((u - 0.7) / 0.3)); // toes relax, then ready to land
      f.plant = Math.max(1 - smooth(u / G.release), smooth((u - 0.86) / 0.14));
    }
    st.kneeOut[i] = w.kneeOut;
  }
  // Flight (running): between one foot leaving and the other landing the whole body rises.
  const fly = G.flight > 0 ? G.flight * bump(frac(2 * p), duty + 0.5, 0.5 - duty) : 0;
  st.foot[0].lift += fly;
  st.foot[1].lift += fly;
  // Hips: lowest a little after each contact, highest as the other leg passes; a lopsided lilt.
  const over = Math.cos(th - TAU * (duty * 0.5 - 0.02)); // +1 standing on the left foot
  const lead = Math.cos(th); // +1 as the left foot lands in front
  const Bo = gaitBounce(th, w.down);
  st.drop = rig.standY - G.top + G.dip * (0.5 - 0.5 * Bo) * (1 + w.asym * (0.5 + 0.5 * Math.sin(th + 0.6))) - fly;
  st.px = w.sway * L * over;
  st.pz = w.surge * L * Math.sin(2 * th - 2 * TAU * w.down);
  st.pelvis[0] = pos.pelvis + w.lean * 0.4 - w.nod * 0.25 * Bo;
  st.pelvis[1] = -w.yaw * lead;
  st.pelvis[2] = (w.roll - w.rock) * over;
  // Chest: turns against the pelvis, gives a little after the hips do, shoulders tip the other way.
  const chestTurn = Math.cos(th - TAU * 0.04);
  st.spine[0] = pos.spine + w.lean * 0.6 - w.nod * gaitBounce(th, w.down + 0.05);
  st.spine[1] = (w.yaw + w.twist) * chestTurn;
  st.spine[2] = -(w.roll * 1.5 - w.rock * 0.35) * Math.cos(th - TAU * (duty * 0.5 + 0.03));
  // Head: stays on its target while the body works under it, arriving late; it may bobble.
  const h = w.head, hl = TAU * h.lag;
  const worldTurn = -w.yaw * Math.cos(th - hl) + (w.yaw + w.twist) * Math.cos(th - TAU * 0.04 - hl);
  const worldRoll = (w.roll - w.rock) * Math.cos(th - TAU * (duty * 0.5 - 0.02) - hl) - (w.roll * 1.5 - w.rock * 0.35) * Math.cos(th - TAU * (duty * 0.5 + 0.03) - hl);
  const scan = (h.scan || 0) * Math.sin(th + 0.9);
  const nod = -h.nod * gaitBounce(th, w.down + 0.05 + h.lag);
  const wob = h.wobble * Math.sin(2 * th - 2 * TAU * (w.down + 0.16));
  st.neck[0] = pos.neck - w.lean * 0.3 + nod * 0.5;
  st.head[0] = pos.head - w.lean * 0.3 + nod * 0.5 + wob * 0.4;
  st.neck[1] = pos.turn * 0.4 - worldTurn * h.steady * 0.5 + scan * 0.4;
  st.head[1] = pos.turn * 0.6 - worldTurn * h.steady * 0.5 + scan * 0.6;
  st.neck[2] = pos.tilt * 0.4 - worldRoll * h.steady * 0.5 + wob * 0.4;
  st.head[2] = pos.tilt * 0.6 - worldRoll * h.steady * 0.5 + wob;
  // Arms: against the legs, each joint a little later than the one above it.
  const g = w.arms, base = g.pose || pos.arms;
  for (let i = 0; i < 2; i++) {
    const s = i ? -1 : 1, a = st.arm[i];
    const c = -s * Math.cos(th - TAU * g.lag); // +1 = this arm fully forward
    const c2 = -s * Math.cos(th - TAU * (g.lag + g.drag));
    const c3 = -s * Math.sin(th - TAU * (g.lag + 2 * g.drag));
    const amp = g.swing * (1 + s * w.asym * 0.6);
    const sw = c > 0 ? c * amp : c * amp * g.back;
    a.out = base.out + (g.pose ? 0 : g.out) + g.outSwing * c * c;
    a.fwd = base.fwd + sw;
    a.elbow = Math.max(2, base.elbow + (g.pose ? 0 : g.elbow) + g.flex * (0.5 + 0.5 * c2));
    a.in = base.in;
    a.hang = g.hang;
    a.slump = pos.slump + g.shoulder * sw * 0.5;
    a.shrug = pos.shrug + g.bounce * gaitBounce(th, w.down + 0.09);
    a.hand[0] = pos.hand[0];
    a.hand[1] = pos.hand[1] + g.flop * 0.25 * c3;
    a.hand[2] = (g.hand ?? pos.hand[2]) - g.flop * c3;
  }
  st.jaw = 0;
}

// ---- The clips --------------------------------------------------------------------------------

const seg = (t, a, b) => clamp01((t - a) / (b - a));
/** A square-ish wave from a sine: dwells near ±1 and crosses over smoothly. */
const dwell = (x, e) => {
  const s = Math.sin(x);
  return s / Math.sqrt(s * s + e);
};

/**
 * Build the clip set for one character.
 *   const clips = makeClips(rig, profile)
 *   clips.names                    every clip name
 *   clips.get(name)                { name, loop, duration, speed, gait, air, start, marks }
 *   clips.sample(name, t, pose)    fill `pose` for time t (seconds; loops wrap, one-shots hold)
 * `speed` is the ground speed (m/s) at which a gait's planted foot stands still; `air` marks
 * the airborne loop (fall); `start` is where a gait begins when set off from a standstill;
 * `marks` are named times in seconds (jump: takeoff; walk/run/sneak: stepL, stepR; land: settled;
 * signature: peak, the height of the flourish, when an audience would react).
 */
export function makeClips(rig, P) {
  const L = rig.leg, pos = P.posture, tempo = P.tempo;
  const puppet = makePuppet(rig, P);
  const st = puppet.st, rest = puppet.rest;
  const clips = {};
  const add = (name, loop, duration, fill, extra) => {
    clips[name] = { name, loop, duration, speed: 0, gait: false, air: false, start: 0, marks: {}, fill, ...extra };
  };

  // -- Gaits --
  const planPose = makePose();
  /**
   * How far the hips must dip around each contact so the legs reach the ground without the
   * limiter in `finish` having to pull them down: the walk's bounce follows from the length of
   * its steps. The profile's `bounce` deepens it.
   */
  function planGait(G) {
    const w = G.w, N = 96;
    let dip = 0;
    for (let n = 0; n < N; n++) {
      const p = n / N;
      rest();
      gaitState(rig, P, G, p, st);
      st.drop = -L; // as high as the legs allow
      puppet.finish(planPose);
      const sink = 0.5 + 0.5 * Math.cos(2 * TAU * (p - w.down)); // 1 where the hips are lowest
      if (sink > 0.25) dip = Math.max(dip, (G.top - planPose.hips[1] + 0.004 * L) / sink);
    }
    G.dip = dip + w.bounce * L;
    return G;
  }
  for (const name of ["walk", "run", "sneak"]) {
    const G = planGait(compileGait(rig, P, P[name]));
    add(name, true, G.period, (t) => {
      rest();
      gaitState(rig, P, G, frac(t / G.period), st);
    }, {
      speed: G.speed, gait: true, marks: { stepL: 0, stepR: G.period / 2 }, stride: G.stride,
      // Setting off from a standstill: the left foot under the body, the right one swinging
      // through, which is the stride pose nearest to standing (the least sliding in a fade).
      start: G.period * G.duty * 0.5,
    });
  }

  // -- Idle: breathing, shifting weight from leg to leg, glancing about; never still --
  const I = P.idle;
  const halfStance = pos.stance * rig.hipX;
  const accent = {
    // Bones rattle in a quick shiver.
    rattle(u, t) {
      const e = pulse(u, 0.6, 0.625, 0.67, 0.76);
      if (e <= 0) return;
      const j1 = Math.sin(TAU * 13 * t), j2 = Math.sin(TAU * 17 * t + 1), j3 = Math.sin(TAU * 11 * t + 2);
      st.spine[1] += 3 * e * j1;
      st.spine[2] += 2 * e * j2;
      st.head[2] += 7 * e * j2;
      st.head[1] += 5 * e * j3;
      st.drop += 0.008 * L * e * j3;
      st.kneeOut[0] -= 7 * e * (0.5 + 0.5 * j1);
      st.kneeOut[1] -= 7 * e * (0.5 - 0.5 * j1);
      for (let i = 0; i < 2; i++) {
        st.arm[i].elbow += 9 * e * (i ? j1 : j2);
        st.arm[i].shrug += 6 * e * (0.6 + 0.4 * j3);
        st.arm[i].out += 4 * e * (i ? j3 : j1);
        st.arm[i].hand[2] += 14 * e * (i ? j2 : j3);
      }
      st.jaw = e * (0.5 + 0.5 * j1);
    },
    // Rises on the toes with the chest puffed, settles with a little bounce.
    preen(u) {
      const e = pulse(u, 0.52, 0.6, 0.69, 0.75);
      const tau = Math.max(0, u - 0.73) * I.period, bob = Math.exp(-5 * tau) * Math.sin(TAU * 2.4 * tau);
      for (let i = 0; i < 2; i++) {
        st.foot[i].pitch += 20 * e;
        st.arm[i].out += 5 * e;
        st.arm[i].elbow += 6 * e - 4 * bob;
        st.arm[i].shrug += 3 * e + 2 * bob;
      }
      st.drop += -0.2 * L * e + 0.014 * L * bob;
      st.chest[0] -= 6 * e;
      st.spine[0] -= 3 * e - 2 * bob;
      st.head[0] -= 7 * e - 3 * bob;
    },
    // Lifts the nose and sniffs twice.
    sniff(u, t) {
      const e = pulse(u, 0.5, 0.58, 0.68, 0.78);
      if (e <= 0) return;
      const sn = pulse(u, 0.57, 0.6, 0.67, 0.7) * Math.max(0, Math.sin(TAU * 2.2 * t));
      st.neck[0] -= 13 * e + 3 * sn;
      st.head[0] -= 9 * e + 5 * sn;
      st.chest[0] -= 4 * e + 2 * sn;
      st.spine[0] -= 4 * e;
      st.head[1] += 8 * e;
      for (let i = 0; i < 2; i++) st.arm[i].shrug -= 3 * e;
      st.jaw = 0.15 * e;
    },
  };
  add("idle", true, I.period, (t) => {
    rest();
    const u = frac(t / I.period), th = TAU * u;
    const b = Math.sin(I.breaths * th), bLate = Math.sin(I.breaths * th - 0.7), bLater = Math.sin(I.breaths * th - 1.3);
    // Weight: mostly on one leg, then the other (and longer on one than the other).
    const wt = dwell(th + 0.5 * Math.sin(th) + 0.4, 0.2), wtLate = dwell(th + 0.5 * Math.sin(th) + 0.4 - 0.35, 0.3), wtLater = dwell(th + 0.5 * Math.sin(th) + 0.4 - 0.7, 0.4);
    st.px = wt * I.shift * halfStance;
    st.pz = 0.006 * L * Math.sin(3 * th + 1);
    st.drop += (0.006 * (1 - wt * wt) - 0.0025 * I.breath * b) * L;
    st.pelvis[2] += I.hipDrop * wt;
    st.pelvis[1] += 2 * wt;
    st.pelvis[0] += 0.6 * Math.sin(2 * th + 0.5);
    st.spine[2] -= I.hipDrop * 1.5 * wtLate;
    st.spine[1] -= 3 * wtLate + 1.5 * Math.sin(2 * th + 2);
    st.spine[0] -= I.breath * 0.8 * b;
    st.chest[0] -= I.breath * b;
    // Head: glances with holds, a slow nod, the tilt drifting; breathing shows a beat late.
    const glance = 0.65 * dwell(th + 2.2, 0.12) + 0.35 * dwell(3 * th + 0.6, 0.3);
    const yaw = I.look * glance, roll = I.hipDrop * 0.6 * wtLater + I.tiltSwing * dwell(2 * th + 0.9, 0.35);
    const nod = I.nod * Math.sin(2 * th + 1.4) + I.breath * 0.7 * bLater;
    st.neck[0] += nod * 0.5; st.head[0] += nod * 0.5;
    st.neck[1] += yaw * 0.4; st.head[1] += yaw * 0.6;
    st.neck[2] += roll * 0.4; st.head[2] += roll * 0.6;
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
      a.shrug += I.breath * 0.9 * bLate;
      a.out += I.breath * 0.6 * bLate + I.armSway * 0.4 * s * wtLater;
      a.fwd += I.armSway * (0.6 * Math.sin(2 * th + 1 + i * 1.7) - 0.5 * s * wtLate);
      a.elbow += I.armSway * 0.8 * (1 + Math.sin(3 * th + i * 2.1)) + I.breath * 0.5 * bLater;
      a.hand[2] += I.fidget * Math.sin(5 * th + i * 2.6) * (0.5 + 0.5 * Math.sin(th + i * 3));
      a.hand[1] += I.fidget * 0.5 * Math.sin(4 * th + 1 + i * 1.3);
      // The leg without the weight relaxes: heel a little off the floor, knee falling in.
      const free = smooth((-s * wt - 0.3) / 0.6);
      f.pitch = 7 * free;
      st.kneeOut[i] += 4 * free;
    }
    accent[I.accent]?.(u, t);
  });

  // -- Jump: anticipation crouch, then the push off the toes; holds the stretch. The arms swing
  //    back in the crouch, then up and out to the sides (not forward over the face), a little
  //    behind the shoulders with the elbows soft, so the head stays clear in profile --
  const J = P.jump;
  const jWind = J.wind / tempo, jPush = J.push / tempo, jHold = J.hold / tempo;
  add("jump", false, jWind + jPush + jHold, (t) => {
    rest();
    const k = smooth(t / jWind) * (1 - smooth((t - jWind) / (jPush * 0.8)));     // crouched
    const e = easeIn(seg(t, jWind, jWind + jPush));                              // legs driving
    const air = smooth(seg(t, jWind + jPush, jWind + jPush + jHold));            // off the ground
    const armsBack = smooth(seg(t, 0, jWind * 0.8)), armsUp = smooth(seg(t, jWind * 0.75, jWind + jPush + jHold * 0.5));
    const head = smooth(seg(t, jWind * 0.3, jWind + jPush));
    st.drop += J.crouch * L * k - 0.3 * L * e;
    st.pz -= 0.03 * L * k;
    // Folded over the knees, then stretched: whatever the posture, the take-off is one long line
    // from the toes to the fingertips, the head leading (it looks where it is going).
    st.pelvis[0] = lerp(st.pelvis[0] + J.bend * 0.5 * k, -3, 0.85 * e);
    st.spine[0] = lerp(st.spine[0] + J.bend * k, -6, 0.85 * e);
    st.chest[0] = lerp(st.chest[0], -5, 0.85 * e);
    st.neck[0] = lerp(st.neck[0] - J.bend * 0.35 * k, -3, 0.85 * head);
    st.head[0] = lerp(st.head[0] - J.bend * 0.35 * k, -10, 0.85 * head);
    // The forearms fold straight forward (in 0) by the time the arms pass level, where any
    // sideways fold would flip over (see solveArm); the fold is small up there anyway.
    const level = smooth(armsUp / 0.6);
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
      f.pitch = 62 * e;
      f.curl = 1 - air;
      f.lift = 0.02 * L * air;
      st.kneeOut[i] += 6 * k;
      // Raised past level, a positive `fwd` tips the arm back: the V opens behind the head.
      a.fwd += -(48 + 8 * s) * armsBack * (1 - armsUp) + (50 + 4 * s - pos.arms.fwd) * armsUp;
      a.out += 12 * armsBack * (1 - armsUp) + (J.arms + 4 * s - pos.arms.out) * armsUp;
      a.elbow = lerp(a.elbow + 28 * armsBack, 18 - 8 * air, armsUp);
      a.in = lerp(a.in, 0, level);
      a.shrug += 12 * armsUp;
      a.hang = lerp(a.hang, 0.35, armsUp);
      a.hand[2] -= 22 * armsUp * (1 - air);
      a.hand[0] += 40 * armsUp; // palms turned up and out
    }
  }, { marks: { takeoff: jWind + jPush } });

  // -- Fall: dropping through the air. The arms windmill out at shoulder height (one reaching
  //    ahead, one behind, so it reads from the side and the head stays clear above them), the
  //    front knee is up and the other leg trails, toes pointed; everything paddles a little,
  //    each limb in its own time --
  const Fa = P.fall, fPeriod = Fa.period / tempo;
  add("fall", true, fPeriod, (t) => {
    rest();
    const th = TAU * frac(t / fPeriod), sn = Math.sin(th), cs = Math.cos(th);
    st.drop = -0.01 * L;
    st.pelvis[0] += 4 + 2 * sn;
    st.pelvis[1] -= 8;
    st.pelvis[2] += 3 * cs;
    // The rush of air straightens a hunch and lifts the chin a little.
    st.spine[0] += 4 - 3 * Math.sin(th - 0.6) - 0.4 * Math.max(0, pos.spine);
    st.spine[1] += 10 + 4 * Math.cos(th - 0.4);
    st.chest[0] -= 4 + 0.4 * Math.max(0, pos.chest);
    st.neck[0] += 7 - 0.4 * Math.max(0, pos.neck); st.head[0] += 10 + 3 * Math.sin(th - 1.2);
    st.head[1] -= 4;
    st.head[2] += 4 * Math.cos(th - 1);
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
      const k = Math.sin(th + i * 2.6);
      f.x = s * rig.hipX * (0.7 + 0.4 * pos.stance);
      f.yaw = pos.toeOut * 0.5;
      st.kneeOut[i] += 5;
      f.curl = 0;
      f.plant = 0;
      a.hang = 0.4;
      a.shrug += 8 + 3 * k;
      // The forearms hang down from the elbows: the front arm folds with in 180 and the back
      // arm with in 0 (both straight down its swing plane; a sideways fold could flip over).
      a.in = i ? 180 : 0;
      if (i === 0) {
        // Left leg: knee up in front, the shin hanging under it.
        f.z = (0.17 + 0.04 * k) * L;
        f.lift = (Fa.tuck + 0.07 + 0.035 * k) * L;
        f.pitch = 30 + 8 * k;
        // Left arm: out to the side and behind, paddling.
        a.out = Fa.arms + 0.3 * Fa.flail * Math.sin(th + 0.5);
        a.fwd = -38 + Fa.flail * Math.cos(th + 0.5);
        a.elbow = 24 + 12 * Math.sin(th - 0.4);
        a.hand[2] = 22 + 16 * Math.sin(th - 1.2);
      } else {
        // Right leg: trailing behind, nearly straight.
        f.z = -(0.3 + 0.04 * k) * L;
        f.lift = (Fa.tuck * 0.5 + 0.035 + 0.03 * k) * L;
        f.pitch = 46 - 8 * k;
        // Right arm: out to the side and ahead, paddling the other way.
        a.out = Fa.arms - 8 + 0.3 * Fa.flail * Math.sin(th + 2.9);
        a.fwd = 42 + Fa.flail * Math.cos(th + 2.9);
        a.elbow = 26 + 12 * Math.sin(th + 2);
        a.hand[2] = 22 + 16 * Math.sin(th + 1.2);
      }
    }
    st.jaw = 0.3;
  }, { air: true });

  // -- Land: squash on impact, the head and arms arriving late, up again with a small overshoot --
  const La = P.land, lTime = La.time / tempo;
  const K_SQUASH = [0, 0.12, 0.13, 1, 0.21, 0.94, 0.52, -0.07, 0.76, 0.025, 1, 0];
  const K_BEND = [0, 0, 0.17, 1, 0.27, 0.9, 0.6, -0.1, 0.82, 0.03, 1, 0];
  const K_HEAD = [0, 0, 0.09, -0.35, 0.25, 1, 0.36, 0.8, 0.68, -0.12, 0.88, 0.03, 1, 0];
  const K_ARMS = [0, 0, 0.08, -0.45, 0.29, 1, 0.42, 0.72, 0.72, -0.2, 0.91, 0.04, 1, 0];
  const K_HANDS = [0, 0, 0.12, -0.6, 0.35, 1, 0.5, 0.6, 0.8, -0.3, 0.95, 0.05, 1, 0];
  add("land", false, lTime, (t) => {
    rest();
    const u = t / lTime;
    const sq = keyed(K_SQUASH, u), bend = keyed(K_BEND, u), head = keyed(K_HEAD, u), arms = keyed(K_ARMS, u), hands = keyed(K_HANDS, u);
    const pre = 1 - smooth(u / 0.25);
    st.drop += La.squash * L * sq;
    st.pz += 0.025 * L * sq;
    st.pelvis[0] += La.bend * 0.3 * sq;
    st.spine[0] += La.bend * bend;
    st.chest[0] += La.bend * 0.25 * bend;
    st.neck[0] += 13 * head - 8 * bend;
    st.head[0] += 17 * head - 5 * bend;
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
      f.x += s * 0.12 * rig.hipX * Math.max(sq, pre);
      st.kneeOut[i] += 10 * Math.max(sq, 0);
      // Thrown up by the stop, then swinging down past rest and back.
      a.out += 22 * Math.abs(arms) + 26 * pre;
      a.fwd += (20 + 6 * s) * arms + 10 * pre;
      a.elbow += 26 * Math.max(arms, 0) + 14 * pre - 8 * Math.min(arms, 0);
      a.shrug += 9 * sq - 6 * Math.max(arms, 0);
      a.hang = lerp(a.hang, 0.7, pre);
      a.hand[2] -= 30 * hands;
    }
    st.jaw = 0.8 * bump(u, 0.1, 0.1);
  }, { marks: { settled: lTime * 0.8 } });

  // -- Hurt: struck from the front left: the chest goes back, the head whips after it, arms fly;
  //    held a moment, then a stagger forward and upright again --
  const Hu = P.hurt, hTime = Hu.time / tempo;
  const K_HIT = [0, 0, 0.09, 1, 0.22, 0.82, 0.52, -0.16, 0.78, 0.04, 1, 0];
  const K_CHEST = [0, 0, 0.12, 1, 0.27, 0.86, 0.58, -0.18, 0.82, 0.04, 1, 0];
  const K_WHIP = [0, 0, 0.055, -0.7, 0.21, 1, 0.33, 0.8, 0.64, -0.22, 0.87, 0.05, 1, 0];
  const K_FLING = [0, 0, 0.17, 1, 0.31, 0.8, 0.66, -0.2, 0.9, 0.04, 1, 0];
  const K_FLOP = [0, 0, 0.1, -0.5, 0.24, 1, 0.4, 0.7, 0.74, -0.3, 0.94, 0.05, 1, 0];
  add("hurt", false, hTime, (t) => {
    rest();
    const u = t / hTime;
    const hit = keyed(K_HIT, u), chest = keyed(K_CHEST, u), whip = keyed(K_WHIP, u), fling = keyed(K_FLING, u), flop = keyed(K_FLOP, u);
    st.pz -= 0.08 * L * hit;
    st.px -= 0.03 * L * hit;
    st.drop += 0.06 * L * Math.abs(hit);
    st.pelvis[0] -= 6 * hit;
    st.pelvis[1] -= Hu.twist * 0.4 * hit;
    st.spine[0] -= Hu.back * chest;
    st.spine[1] -= Hu.twist * chest;
    st.spine[2] += 6 * chest;
    st.chest[0] -= Hu.back * 0.3 * chest;
    st.neck[0] -= 12 * Hu.back / 22 * whip;
    st.head[0] -= 18 * Hu.back / 22 * whip;
    st.head[1] -= 12 * whip;
    st.head[2] -= 8 * flop;
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
      // Thrown forward and up by the jolt, elbows loose and the hands flopping after them.
      a.fwd += (34 + 14 * s) * fling;
      a.out += (30 - 8 * s) * Math.abs(fling);
      a.elbow += 30 * Math.max(chest, 0) + 22 * Math.abs(fling);
      a.in = lerp(a.in, 10, clamp01(fling));
      a.shrug += 13 * Math.max(hit, 0);
      a.hang = lerp(a.hang, 0.35, clamp01(Math.abs(chest)));
      a.hand[2] += 32 * flop;
      // Rocks back on the heels, toes in the air (the left more than the right).
      f.pitch = -(i ? 8 : 15) * Math.max(0, chest);
      st.kneeOut[i] -= 5 * hit;
    }
    st.jaw = clamp01(1.1 * bump(u, 0.12, 0.12) + pulse(u, 0.22, 0.28, 0.42, 0.6) * (0.5 + 0.5 * Math.sin(TAU * 14 * t)) * 0.7);
  });

  // -- Cheer: three ways, by the profile's cheer.style --
  //    v:     a dip, then up on the toes with both arms thrown high in a V and pumped
  //    clap:  quick little claps at chest height, then a stiff bow from the hips (a head waiter)
  //    shake: both fists shaken at shoulder height with a heavy bounce, head ducked (shy)
  const Ch = P.cheer, cTime = Ch.time / tempo;
  const cheerV = (t, u) => {
    const dip = pulse(u, 0, 0.09, 0.11, 0.2);
    const up = pulse(u, 0.11, 0.23, 0.74, 0.94);
    const upLate = pulse(u, 0.15, 0.29, 0.78, 0.98), upLater = pulse(u, 0.19, 0.35, 0.82, 1);
    const beat = TAU * 2.3 * tempo;
    const pump = up * Math.sin(beat * Math.max(0, t - 0.23 * cTime)), pumpLate = upLate * Math.sin(beat * Math.max(0, t - 0.23 * cTime) - 0.9);
    const toes = up * (0.7 + 0.3 * pump);
    st.drop += 0.11 * L * dip - Ch.hop * 4 * L * toes + 0.02 * L * Math.max(0, -pump) * up;
    st.pelvis[0] += 7 * dip - 3 * up;
    st.spine[0] += 15 * dip - 6 * upLate;
    st.chest[0] -= 4 * upLate + 2 * pump;
    st.spine[2] += 4 * pumpLate;
    st.px += 0.012 * L * pumpLate;
    st.neck[0] -= 9 * upLater;
    st.head[0] -= 13 * upLater + 3 * pumpLate;
    st.head[2] += 7 * pumpLate;
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
      f.pitch = 30 * toes;
      const raise = i ? upLate : up, p_ = i ? pumpLate : pump; // one arm leads, the other answers
      a.out += (Ch.arms - pos.arms.out - 6 * s) * raise - 12 * dip + 6 * p_ * raise;
      // Raised past level, a negative `fwd` brings the arm forward: the V is held a little in
      // front of the head, not behind it.
      a.fwd += -22 * raise - 28 * dip * (1 - raise);
      a.elbow = lerp(a.elbow + 24 * dip, 22 - 16 * p_, raise);
      a.in = lerp(a.in, -60, raise);
      a.shrug += 15 * raise;
      a.hang = lerp(a.hang, 0.6, raise); // up toward the sky, whatever the chest is doing
      a.hand[2] += -10 * raise + 22 * upLater * p_;
    }
    st.jaw = 0.5 * up;
  };
  // Where the hands meet in front of the chest (chest frame, from the chest joint): just clear
  // of the profile's chest and belly, a little below the arm joints.
  const sh = rig.shoulderHalf, chestFront = (P.body.depth + Math.max(0, P.body.forward)) * sh + rig.armRadius + 0.05 * rig.upperArm;
  const cheerClap = (t, u) => {
    const hands = pulse(u, 0.02, 0.12, 0.84, 0.95);                       // hands up together
    const clap = pulse(u, 0.1, 0.14, 0.5, 0.56);                          // the claps
    const bow = pulse(u, 0.54, 0.64, 0.74, 0.86), bowLate = pulse(u, 0.57, 0.67, 0.77, 0.9);
    // Quick, small claps: the hands part a little and snap shut, about six a second.
    const beat = TAU * 6 * tempo * t, open = clap * (0.5 + 0.5 * Math.cos(beat));
    const snap = clap * Math.max(0, -Math.cos(beat)) ** 3;               // the moment they meet
    st.chest[0] -= 4 * hands; st.head[0] -= 6 * clap; st.head[1] += 4 * clap * Math.sin(beat * 0.25);
    st.drop += 0.008 * L * snap;
    // The bow: from the hips, the back straight and stiff, head in line.
    st.pelvis[0] += 26 * bow; st.spine[0] += 4 * bowLate - 2 * bow; st.chest[0] -= 3 * bow;
    st.neck[0] += 4 * bowLate; st.head[0] += 6 * bowLate;
    st.pz -= 0.05 * L * bow;
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
      f.pitch = -6 * bow; // weight back on the heels for balance
      a.atW = hands;
      vset(a.at, s * (0.012 + 0.07 * open * (1 - bow)), 0.25 * sh - 0.12 * rig.torso * bow, chestFront + 0.04 * L * (1 - bow));
      // Elbows back by the sides, forearms forward and in (the authored fold sets the elbows' side).
      a.elbow = lerp(a.elbow, 90, hands); a.in = lerp(a.in, 35, hands); a.out = lerp(a.out, 20, hands); a.fwd = lerp(a.fwd, 25, hands);
      a.hand[2] = lerp(a.hand[2], -6, hands); a.hand[0] += 70 * hands;    // palms facing
    }
    st.jaw = 0.35 * clap * (0.5 + 0.5 * Math.cos(beat * 0.5));
  };
  const cheerShake = (t, u) => {
    const fists = pulse(u, 0.04, 0.16, 0.8, 0.94);
    const shake = pulse(u, 0.14, 0.2, 0.74, 0.82);
    // The shake: both fists together, quick; the bounce: slow, heavy, the knees giving each time.
    const sk = shake * Math.sin(TAU * 4.2 * tempo * t), bounce = shake * (0.5 - 0.5 * Math.cos(TAU * 2.1 * tempo * t));
    st.drop += 0.06 * L * bounce + 0.02 * L * fists;
    st.spine[0] += 6 * fists + 2 * bounce; st.chest[0] += 3 * fists;
    st.neck[0] += 10 * fists + 2 * bounce; st.head[0] += 8 * fists - 3 * sk;   // ducked, peeking up
    st.head[2] += 8 * fists; st.head[1] += 6 * fists;                           // a shy tilt
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
      a.atW = fists;
      vset(a.at, s * 0.75 * sh, 0.35 * sh + 0.06 * L * sk, chestFront + 0.12 * L);
      a.elbow = lerp(a.elbow, 100, fists); a.in = lerp(a.in, 20, fists); a.out = lerp(a.out, 24, fists); a.fwd = lerp(a.fwd, 40, fists);
      a.hang = lerp(a.hang, 1, fists); // the fists' spot is level, however hunched he is
      a.shrug += 10 * fists + 4 * bounce;
      a.hand[2] = lerp(a.hand[2], -60, fists);                                  // fists
      f.pitch = 6 * bounce;
      st.kneeOut[i] += 8 * bounce;
    }
    st.jaw = 0.25 * shake;
  };
  const cheerFill = Ch.style === "clap" ? cheerClap : Ch.style === "shake" ? cheerShake : cheerV;
  add("cheer", false, cTime, (t) => {
    rest();
    cheerFill(t, t / cTime);
  });

  // -- Signature moves --
  const signatures = {
    /** A friendly wave (the neutral puppet). */
    wave: {
      time: 2.0,
      peak: 0.35,
      fill(t, D) {
        const u = t / D;
        const up = pulse(u, 0.05, 0.25, 0.75, 0.97), upLate = pulse(u, 0.1, 0.32, 0.8, 1);
        const wv = up * Math.sin(TAU * 2.6 * t);
        const a = st.arm[1];
        a.out += 62 * up; a.fwd += 20 * up; a.elbow = lerp(a.elbow, 96 + 22 * wv, up); a.in = lerp(a.in, -20, up); a.hang = lerp(a.hang, 0.2, up);
        a.shrug += 8 * up; a.hand[2] += 16 * wv * upLate; a.hand[1] += 20 * wv;
        st.spine[2] -= 4 * upLate; st.spine[1] -= 5 * upLate;
        st.head[2] -= 8 * upLate; st.head[1] -= 6 * upLate; st.head[0] -= 3 * upLate;
        st.px -= 0.02 * L * upLate;
        st.arm[0].out += 4 * upLate;
      },
    },
    /**
     * Doffs his hat: the head comes up, the right hand takes the brim and lifts the hat clear,
     * sweeps it out to the side and forward at shoulder height and holds it through a courtly bow,
     * brings it back, sets it on his head with a nod, and then his bones rattle in a shiver
     * from head to toe. The hand goes to the hat by IK (a point in the head's frame, just above
     * and in front of the crown), so it lands on the hat whatever the head is doing.
     */
    hatTip: {
      time: 3.2,
      peak: 0.44,
      fill(t, D) {
        const u = t / D;
        const reach = smooth(seg(u, 0.02, 0.14)), release = smooth(seg(u, 0.7, 0.8));
        const lift = smooth(seg(u, 0.13, 0.22)) * (1 - smooth(seg(u, 0.6, 0.68)));     // the hat clear of the head
        const sweep = smooth(seg(u, 0.22, 0.36)) * (1 - smooth(seg(u, 0.5, 0.6)));     // out at the side
        const bow = pulse(u, 0.33, 0.41, 0.5, 0.58), bowLate = pulse(u, 0.35, 0.44, 0.52, 0.61);
        const nod = pulse(u, 0.64, 0.68, 0.7, 0.76);
        const up = reach * (1 - release);                                              // the arm is busy
        const a = st.arm[1], b = st.arm[0];
        // The arm's own angles: hand up by the head, then swept out to the side and forward at
        // shoulder height with the palm up (holding the hat out, so it reads from the side as
        // well as from the front), lower in the bow, then back to rest.
        const side = sweep;
        a.out = lerp(a.out, lerp(32, 46 + 6 * bow, side), up);
        a.fwd = lerp(a.fwd, lerp(100, 86 - 22 * bow, side), up);
        a.elbow = lerp(a.elbow, lerp(118, 18, side), up);
        a.in = lerp(a.in, lerp(25, 0, side), up);
        a.hang = lerp(a.hang, 0.2, up);
        a.shrug += 12 * up * (1 - side) + 6 * side;
        a.hand[0] += 50 * side;
        a.hand[2] += -20 * up + 26 * side;
        // The hat: a point on the brim, just right of the middle of the forehead, rising as it lifts.
        a.atHead = 1;
        a.atW = up * (1 - side);
        vset(a.at, -0.03 * rig.crown / 0.15, rig.crown * (1.05 + 0.8 * lift), rig.crown * 0.45);
        // Chin up for the lift, a little turn toward the hat, and the bow from the hips with the
        // spine kept long (courtly, not a slump); the left foot steps back for it.
        const chinUp = up * (1 - side);
        st.neck[0] -= 6 * chinUp; st.head[0] -= 9 * chinUp;
        st.head[1] -= 10 * side; st.neck[1] -= 4 * side; st.head[2] += 5 * chinUp;
        st.pelvis[0] += 14 * bow; st.spine[0] += 12 * bowLate; st.chest[0] -= 4 * bow;
        st.neck[0] += 6 * bowLate + 7 * nod; st.head[0] += 10 * bowLate + 10 * nod;
        st.spine[1] -= 8 * side; st.spine[2] += 3 * side;
        st.drop += 0.025 * L * bow;
        st.foot[0].z -= 0.12 * L * bow; st.foot[0].pitch = 26 * bow;
        // The other hand comes to the belly for the bow.
        b.fwd += 32 * bowLate; b.out += 10 * bowLate; b.elbow = lerp(b.elbow, 96, bowLate); b.in = lerp(b.in, 70, bowLate); b.hang = lerp(b.hang, 0.4, bowLate);
        b.hand[2] -= 14 * bowLate;
        // The rattle: starts in the spine, spreads outward, dies away.
        const e = pulse(u, 0.78, 0.81, 0.9, 0.98), eLate = pulse(u, 0.8, 0.84, 0.92, 1);
        if (e > 0 || eLate > 0) {
          const j1 = Math.sin(TAU * 12.5 * t), j2 = Math.sin(TAU * 16 * t + 1), j3 = Math.sin(TAU * 10 * t + 2), j4 = Math.sin(TAU * 19 * t + 0.5);
          st.spine[1] += 4 * e * j1; st.spine[2] += 3 * e * j2; st.chest[0] += 2 * e * j3;
          st.head[2] += 9 * eLate * j2; st.head[1] += 7 * eLate * j3; st.head[0] += 4 * eLate * j4;
          st.drop += 0.012 * L * e * j3 + 0.02 * L * e;
          st.kneeOut[0] -= 10 * e * (0.5 + 0.5 * j1); st.kneeOut[1] -= 10 * e * (0.5 - 0.5 * j1);
          for (let i = 0; i < 2; i++) {
            const c = st.arm[i];
            c.elbow += 12 * eLate * (i ? j1 : j2) + 10 * e; c.shrug += 9 * e * (0.6 + 0.4 * j3); c.out += 6 * eLate * (i ? j3 : j4) + 5 * e;
            c.hand[2] += 20 * eLate * (i ? j2 : j4); c.hand[1] += 10 * eLate * j1;
          }
          st.jaw = clamp01(eLate * (0.55 + 0.45 * j1));
        }
      },
    },
    /** Swirls the cape across his face with the right arm and leans back behind it. */
    capeSwirl: {
      time: 2.6,
      peak: 0.3,
      fill(t, D) {
        const u = t / D;
        const wind = pulse(u, 0, 0.09, 0.11, 0.2);                       // gathers the cape out to the side
        const sweep = pulse(u, 0.1, 0.24, 0.7, 0.9), sweepLate = pulse(u, 0.14, 0.3, 0.74, 0.95), sweepLater = pulse(u, 0.18, 0.36, 0.78, 1);
        const settle = u > 0.24 && u < 0.7 ? ring((u - 0.24) * D, 2.2, 4) : 0;   // the pose rings as it lands
        const peek = pulse(u, 0.42, 0.5, 0.6, 0.68);
        const creep = seg(u, 0.24, 0.72) * sweep;                                // the pose keeps growing while it is held
        const a = st.arm[1], b = st.arm[0];
        // Right arm: out and back, then up and across so the forearm lies level before the face.
        a.out += 46 * wind - 14 * sweep; a.fwd += -24 * wind + 74 * sweep + 4 * settle * sweep + 5 * creep;
        a.elbow = lerp(a.elbow - 60 * wind, 104 + 6 * settle - 8 * peek, sweep); a.in = lerp(a.in, 96, sweep); a.hang = lerp(a.hang, 0.1, Math.max(sweep, wind));
        a.shrug += 10 * sweep + 6 * wind; a.slump += 14 * sweep; a.hand[2] = lerp(a.hand[2], -8, sweep); a.hand[0] = lerp(a.hand[0], 40, sweep);
        // Left arm: flung out behind, fingers spread.
        b.out += 30 * sweepLate + 8 * creep; b.fwd -= 34 * sweepLate + 6 * creep; b.elbow = lerp(b.elbow, 28, sweepLate); b.in = lerp(b.in, 0, sweepLate); b.hang = lerp(b.hang, 0.3, sweepLate); b.hand[2] += 34 * sweepLater;
        // The lean: weight on the back foot, chest thrown back, a glare over the forearm.
        st.pz -= 0.06 * L * sweep; st.px += 0.02 * L * sweep; st.drop += 0.05 * L * wind + 0.03 * L * sweep;
        st.pelvis[0] += 5 * wind - 7 * sweep; st.pelvis[1] += 8 * wind - 12 * sweep;
        st.spine[0] += 10 * wind - 15 * sweepLate - 2 * settle * sweep - 4 * creep; st.spine[1] += 10 * wind - 16 * sweepLate - 4 * creep; st.spine[2] += 5 * sweepLate;
        st.chest[0] -= 5 * sweepLate;
        st.neck[0] += 9 * sweepLater - 6 * peek; st.head[0] += 12 * sweepLater - 9 * peek; st.head[1] += 22 * sweepLater + 5 * creep; st.neck[1] += 8 * sweepLater; st.head[2] -= 6 * sweepLater;
        st.foot[0].z += 0.1 * L * sweep; st.foot[0].pitch = -16 * sweep; st.foot[0].yaw += 8 * sweep;
        st.jaw = 0.35 * peek;
      },
    },
    /**
     * Sinks, then throws the head back and howls with the chest lifted and swelling, fists
     * pulled in to the chest; the voice shakes the head (a vibrato) and the shoulders shiver;
     * at the end he sags, spent, and the arms drop.
     */
    howl: {
      time: 3.0,
      peak: 0.42,
      fill(t, D) {
        const u = t / D;
        const wind = pulse(u, 0, 0.14, 0.17, 0.27);                                        // the breath in
        const up = pulse(u, 0.17, 0.3, 0.72, 0.9), upLate = pulse(u, 0.2, 0.34, 0.75, 0.94), upLater = pulse(u, 0.23, 0.39, 0.78, 1);
        const sag = pulse(u, 0.84, 0.92, 0.93, 1);                                          // spent
        const hold = pulse(u, 0.34, 0.42, 0.68, 0.78);                                      // the long note
        const vib = hold * Math.sin(TAU * 6 * t), vib2 = hold * Math.sin(TAU * 6 * t + 1.3);
        const shiver = hold * Math.sin(TAU * 9.5 * t);
        const sway = upLate * Math.sin(TAU * 0.8 * (t - 0.34 * D));
        const grow = seg(u, 0.3, 0.72);                                                     // the howl swells while it is held
        const swell = hold * (0.5 + 0.5 * Math.sin(TAU * 0.9 * (t - 0.42 * D)));            // the chest filling between breaths
        st.drop += 0.11 * L * wind - 0.05 * L * up + 0.03 * L * sag;
        st.pz -= 0.02 * L * up;
        st.pelvis[0] += 6 * wind - 7 * up;
        st.spine[0] += 14 * wind - (pos.spine + 10 + 4 * grow) * up + 5 * sag + 0.6 * vib;
        st.chest[0] += 5 * wind - (pos.chest + 8 + 4 * grow + 4 * swell) * upLate + 0.8 * vib;
        st.spine[2] += 3 * sway; st.spine[1] += 2 * sway;
        st.neck[0] += 12 * wind - (pos.neck + 16) * upLate + 6 * sag; st.head[0] += 10 * wind - (pos.head + 30 + 4 * grow) * upLater + 5 * sag + 3 * vib;
        st.head[1] += 7 * sway + 2 * vib2; st.head[2] += 4 * sway;
        for (let i = 0; i < 2; i++) {
          const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
          a.shrug += 8 * wind - (pos.shrug + 4) * up + 3 * shiver * (i ? -1 : 1) + 6 * swell;
          a.slump += 6 * wind - (pos.slump + 12) * upLate;
          // Fists drawn in to the chest while he howls, dropping as he sags.
          const fists = upLate * (1 - 0.85 * sag);
          a.atW = fists;
          a.hang = lerp(a.hang, 0.6, upLate);
          vset(a.at, s * 0.55 * rig.shoulderHalf, 0.05 * rig.shoulderHalf + 0.02 * L * swell, (P.body.depth + Math.max(0, P.body.forward)) * rig.shoulderHalf + rig.armRadius + 0.06 * L);
          a.out = lerp(a.out - 4 * wind, 22, upLate); a.fwd = lerp(a.fwd + 10 * wind, 30, upLate);
          a.elbow = lerp(a.elbow + 30 * wind, 110, upLate) + 14 * sag; a.in = lerp(a.in, 35, upLate);
          a.hand[2] += -22 * wind - 45 * upLate * (1 - sag); a.hand[0] -= 20 * upLate;
          f.pitch = (8 + 8 * grow) * up * (i ? 0.5 : 1);
          st.kneeOut[i] += 6 * wind;
        }
        st.jaw = clamp01(up * 1.1 - 0.1 + 0.08 * vib);
      },
    },
  };
  const sig = signatures[P.signature] || signatures.wave;
  const sTime = sig.time / tempo;
  add("signature", false, sTime, (t) => {
    rest();
    sig.fill(t, sTime);
  }, { move: P.signature in signatures ? P.signature : "wave", marks: { peak: sig.peak * sTime } });

  const names = Object.keys(clips);
  return {
    rig, profile: P, names, clips,
    get: (name) => clips[name],
    /** Fill `pose` with clip `name` at time t (seconds). Loops wrap; one-shots hold their ends. */
    sample(name, t, pose) {
      const c = clips[name];
      c.fill(c.loop ? t - Math.floor(t / c.duration) * c.duration : clamp(t, 0, c.duration));
      return puppet.finish(pose);
    },
  };
}
