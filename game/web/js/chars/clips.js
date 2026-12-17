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
//
// Other modules add clips through the same puppet (the clip kit, `makeClips` below): moves.js
// (Stook's staff and hiding moves, when the profile has `moves`), undead.js (the zombies', when
// it has `undead`) and any `extra` makers the caller passes. A profile's `carry` specs are layers
// that take over the arms (and some acting channels) on the clips they list, eased in and out by
// the animator (animator.js `carry`): the staff held at guard while walking, a mitt cupped over
// the flame while sneaking.

import {
  DEG, TAU, bump, clamp, clamp01, easeIn, frac, hermite, keyed, lerp, pulse, ring, smax, smin, smooth, smoothstep,
  qangle, qbasis, qcopy, qmirror, qmul, qmulInv, qnorm, qrot, qrotInv, qset, qslerp, qx, qy, qypr,
  vcopy, vcross, vdot, vlen, vmadd, vnorm, vreject, vset, vsub,
  easeOut, overshoot, smoother,
} from "./quat.js";
import { moveClips } from "./moves.js";
import { undeadClips } from "./undead.js";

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
  // A bell worn on the chest (the model's `agnes` anchor, at her lip): from the chest joint, in
  // the chest's frame at rest (where she hangs while a mitt holds her still).
  const agnes = info.anchors?.agnes?.rest;
  const bell = agnes ? [0, 1, 2].map((k) => agnes[k] - off[B.Hips][k] - off[B.Spine][k] - off[B.Spine1][k] - off[B.Spine2][k]) : null;
  // Every anchor of the model the same way (carry specs and clip makers aim hands at them).
  const anchors = {};
  for (const [name, a] of Object.entries(info.anchors || {})) {
    if (Array.isArray(a?.rest) && a.rest.length === 3) anchors[name] = [0, 1, 2].map((k) => a.rest[k] - off[B.Hips][k] - off[B.Spine][k] - off[B.Spine1][k] - off[B.Spine2][k]);
  }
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
    /** Old Agnes's lip from the chest joint (chest frame, metres), or null for a figure without her. */
    bell,
    /** The model's anchors (info.anchors[name].rest) from the chest joint, in the chest's frame at rest (m). */
    anchors,
    /** The top of the head above the head joint (a tenth of the height up to that joint, unless the model says). */
    crown: info.crown ?? 0.1 * (ankleH + thigh + shin - off[B.LeftUpLeg][1] + off[B.Spine][1] + off[B.Spine1][1] + off[B.Spine2][1] + off[B.Neck][1] + off[B.Head][1]),
  };
}

/**
 * Acting channels: what a clip says beyond the bones' rotations, each a number blended with the
 * pose like the jaw (0..1 unless noted). chars/acting.js turns them into the extra bones'
 * motion, glows and props, from what each model's info says the character has (a character
 * without a hat simply has nothing for `startle` to lift):
 *   hurt     being hurt: pips to coals, the flame gutters, the collar claps, ears pin, tail tucks
 *   startle  a surprise: the hat lifts, pips grow, ears prick, brows go up
 *   air      off the ground: the hat floats, the coat hem flips, the cape flares, the skirt balloons
 *   impact   a landing's squash: the hat slams, the belly squashes, every bell clashes
 *   squat    crouched: the skirt shortens
 *   joy      cheering
 *   charge   a signature building up (Stook's blue bead swelling)
 *   burst    a signature's release (the flame flares, the coat flies open, light floods out)
 *   dark     lights out (pips to coals, the flame pinched to a bead)
 *   gape     the jaw wide open, up to the info's `open`, once the head is back far enough
 *   rise     Full Height (the belly sucked in, the collar erect)
 *   hunger   thirst or hunger (pupils and gem to red, eyes to the hungry colour)
 *   glare    brows rolled flat
 *   hush     the bells held still (a mitt over the bell)
 *   hitch    the skirt's front hitched up in a mitt
 *   lull     Woolgather's Lull (brow to slits, pale eyes, tail straight out)
 *   fuss     a small fussing gesture: each rise flicks or pats something (collar scroll, bells)
 *   hold     a held prop gripped the way the info says (Pomp's ladle upright)
 *   draw     the drawable prop: 0 home, 1 in the hand, 2 planted (Stook's pole, Pomp's napkin)
 *   look     −1..1: one pip slides over to look
 *   grip     the drawn prop held in both hands (0: the right hand alone, 1: both; Stook's staff)
 *   cup      a mitt cupped over the flame (it dims to a glow through the fingers)
 *   hang     hanging on the post as a scarecrow (the flame to a bead, the legs left loose)
 *   alert    how roused a foe is (0 unaware … 1 hunting): its eye pips' colour and gain
 */
export const ACT = ["hurt", "startle", "air", "impact", "squat", "joy", "charge", "burst", "dark", "gape", "rise", "hunger", "glare", "hush", "hitch", "lull", "fuss", "hold", "draw", "look", "grip", "cup", "hang", "alert"];
/** Acting channel name → index into pose.act. */
export const A = Object.fromEntries(ACT.map((n, i) => [n, i]));

/**
 * A pose: `q[i]` = local rotation of BONES[i], `hips` = the hips' position, `jaw` = 0 shut..1
 * open, `act` = the acting channels (ACT), `grow` = how much longer the leg bones are than at
 * rest (a fraction of their length: Pomp's Full Height), `headUp` = the head joint raised (m).
 */
export function makePose() {
  return {
    q: BONES.map(() => [0, 0, 0, 1]), hips: [0, 0, 0], jaw: 0, act: new Float64Array(ACT.length), grow: 0, headUp: 0,
    via: new Float64Array(2), viaAt: [[0, 0, 0], [0, 0, 0]], viaPole: [[0, 0, 0], [0, 0, 0]],
  };
}
export function copyPose(out, a) {
  for (let i = 0; i < BONES.length; i++) qcopy(out.q[i], a.q[i]);
  vcopy(out.hips, a.hips);
  out.jaw = a.jaw;
  out.act.set(a.act);
  out.grow = a.grow;
  out.headUp = a.headUp;
  out.via.set(a.via);
  for (let i = 0; i < 2; i++) {
    vcopy(out.viaAt[i], a.viaAt[i]);
    vcopy(out.viaPole[i], a.viaPole[i]);
  }
  return out;
}
/** Smooth maximum with continuous curvature (cubic blend over |a − b| < k; smax's is quadratic). */
const smax2 = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + (h * h * h * k) / 6;
};
/** Quintic smoothstep: 0 → 1 with zero slope and zero curvature at both ends. */
const smootherstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * t * (t * (6 * t - 15) + 10);
};
/**
 * The arm bones (shoulder to hand): 1 on the left, 2 on the right, 0 elsewhere. Fades can give
 * them more time than the rest.
 */
export const ARM_BONES = new Uint8Array(BONES.length);
for (const side of ["Left", "Right"]) for (const b of ["Shoulder", "Arm", "ForeArm", "Hand"]) ARM_BONES[B[side + b]] = side === "Left" ? 1 : 2;
/**
 * out = a blended toward b by t (0..1): slerp per bone, lerp for the hips, the jaw and the rest.
 * The arm bones blend by tArms instead when it is given, and arm `viaSide` (0 left, 1 right: the
 * one that takes hold by way of a waypoint, clips' viaArm) by tVia. With the rig given, an arm
 * whose hold changes between a and b (pose.via: the run's hand on the hat) goes round by the
 * hold's waypoint instead of along the slerp (see viaPath below). `out` may be `a` or `b`.
 */
export function blendPose(out, a, b, t, tArms = t, rig = null, tVia = tArms, viaSide = -1) {
  const v0 = rig ? viaEnds(rig, a, b, 0) : false, v1 = rig ? viaEnds(rig, a, b, 1) : false;
  for (let i = 0; i < BONES.length; i++) {
    const side = ARM_BONES[i];
    qslerp(out.q[i], a.q[i], b.q[i], side === 0 ? t : side - 1 === viaSide ? tVia : tArms);
  }
  for (let k = 0; k < 3; k++) out.hips[k] = a.hips[k] + (b.hips[k] - a.hips[k]) * t;
  out.jaw = a.jaw + (b.jaw - a.jaw) * t;
  for (let k = 0; k < ACT.length; k++) out.act[k] = a.act[k] + (b.act[k] - a.act[k]) * t;
  out.grow = a.grow + (b.grow - a.grow) * t;
  out.headUp = a.headUp + (b.headUp - a.headUp) * t;
  for (let i = 0; i < 2; i++) {
    const from = b.via[i] >= a.via[i] ? b : a; // the waypoint belongs to the pose that holds on more
    if (from !== out) {
      vcopy(out.viaAt[i], from.viaAt[i]);
      vcopy(out.viaPole[i], from.viaPole[i]);
    }
    out.via[i] = a.via[i] + (b.via[i] - a.via[i]) * (i === viaSide ? tVia : tArms);
  }
  if (v0) viaPath(out, 0, viaSide === 0 ? tVia : tArms);
  if (v1) viaPath(out, 1, viaSide === 1 ? tVia : tArms);
  return out;
}

// ---- A hand that takes hold or lets go goes round by a waypoint --------------------------------
//
// A fade slerps each bone's rotation on its own. For the arm going from the run's hat (the hand on
// the crown) to a swing at the side, that carried the hand forward and down across the face and
// then punched it out at chest height. While an arm's hold weight differs between the two poses
// (pose.via), blendPose instead takes that arm through a waypoint pose:
//   - the waypoint: the wrist at pose.viaAt (chest frame, from the arm joint: out at his side,
//     about shoulder high, behind the face) with the elbow toward pose.viaPole, by two-bone IK;
//   - the upper arm (in the chest's frame) turns the shortest way to the waypoint's and on to the
//     other end's, at one even speed (each leg takes its share of the time by its angle), the
//     corner rounded off over ROUND of the way; the forearm's bend does the same; the hand slerps.
// Both ends are the poses' own rotations, so a fade starts and ends exactly on them. With a
// partial change of hold (k < 1, a third clip cutting in) the waypoint moves toward the middle
// of the plain turn, which it equals at k = 0. Everything is in the chest's frame and allocates
// nothing. The animator gives that arm at least VIA_FADE for the way round (animator.js).
const ROUND = 0.3;
const viaEnd = () => ({ Q: [0, 0, 0, 1], bend: 0 });
const VIA = [0, 1].map(() => ({ k: 0, a: viaEnd(), b: viaEnd(), v: viaEnd(), f: 0.5 }));
const _vU = [0, 0, 0], _vF = [0, 0, 0], _vP = [0, 0, 0], _vX = [0, 0, 0], _vY = [0, 0, 0], _vZ = [0, 0, 0], _vD = [0, 0, 0];
const _vQ1 = [0, 0, 0, 1], _vQ2 = [0, 0, 0, 1];

/** The upper arm's frame Q (chest frame, as solveArm builds it) for a wrist at d·l with the elbow toward pole; returns the bend. */
function viaIK(rig, s, d, l, pole, Q) {
  const l1 = rig.upperArm, l2 = rig.foreArm, dd = clamp(l, Math.abs(l1 - l2) + 0.01 * (l1 + l2), 0.999 * (l1 + l2));
  vreject(_vP, pole, d);
  if (vdot(_vP, _vP) < 1e-8) vreject(_vP, vset(_vP, 0, -1, 0), d);
  vnorm(_vP, _vP);
  const cosA = clamp((l1 * l1 + dd * dd - l2 * l2) / (2 * l1 * dd), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
  vset(_vU, d[0] * cosA + _vP[0] * sinA, d[1] * cosA + _vP[1] * sinA, d[2] * cosA + _vP[2] * sinA);
  vnorm(_vF, vset(_vF, d[0] * dd - _vU[0] * l1, d[1] * dd - _vU[1] * l1, d[2] * dd - _vU[2] * l1));
  // X along the arm (mirrored for the right), Z the way the forearm folds.
  vnorm(_vZ, vreject(_vZ, _vF, _vU));
  vcross(_vY, _vU, _vZ);
  vset(_vX, s * _vU[0], s * _vU[1], s * _vU[2]);
  vset(_vY, -s * _vY[0], -s * _vY[1], -s * _vY[2]);
  qbasis(Q, _vX, _vY, _vZ);
  return Math.acos(clamp(vdot(_vU, _vF), -1, 1));
}

/** One end of a hold change: the upper arm's rotation in the chest's frame, and the forearm's bend. */
function viaMeasure(pose, i, e) {
  const s = i ? -1 : 1, sho = i ? B.RightShoulder : B.LeftShoulder, q = pose.q, f = q[sho + 2];
  qmul(e.Q, q[sho], q[sho + 1]);
  e.bend = 2 * Math.atan2(-s * f[1], f[3]);
}

/** Before blending (out may be a or b): set up arm i's way round if its hold changes. */
function viaEnds(rig, a, b, i) {
  const V = VIA[i], s = i ? -1 : 1;
  V.k = clamp01(Math.abs(b.via[i] - a.via[i]));
  if (V.k < 1e-4) return false;
  viaMeasure(a, i, V.a);
  viaMeasure(b, i, V.b);
  const from = b.via[i] >= a.via[i] ? b : a;
  const l = vlen(from.viaAt[i]);
  vnorm(_vD, from.viaAt[i]);
  const bend = viaIK(rig, s, _vD, l, from.viaPole[i], _vQ1);
  // k < 1: the waypoint slides toward the middle of the plain turn.
  qslerp(_vQ2, V.a.Q, V.b.Q, 0.5);
  qslerp(V.v.Q, _vQ2, _vQ1, V.k);
  V.v.bend = lerp((V.a.bend + V.b.bend) * 0.5, bend, V.k);
  const t1 = qangle(V.a.Q, V.v.Q) + 0.5 * Math.abs(V.v.bend - V.a.bend), t2 = qangle(V.v.Q, V.b.Q) + 0.5 * Math.abs(V.b.bend - V.v.bend);
  V.f = t1 + t2 > 1e-6 ? clamp(t1 / (t1 + t2), 0.15, 0.85) : 0.5;
  return true;
}

/** Arm i of `out` along its way round at t (after the plain blend has filled it). */
function viaPath(out, i, t) {
  const V = VIA[i], s = i ? -1 : 1, sho = i ? B.RightShoulder : B.LeftShoulder, f = V.f;
  const lo = Math.max(0, f - ROUND * 0.5), hi = Math.min(1, f + ROUND * 0.5);
  const w = t <= lo ? 0 : t >= hi ? 1 : smooth((t - lo) / (hi - lo));
  // Each leg carried on a little past the corner, so the two can be blended across it.
  const u1 = t / f, u2 = (t - f) / (1 - f);
  let bend;
  if (w < 1) qslerpX(_vQ1, V.a.Q, V.v.Q, u1);
  if (w > 0) qslerpX(_vQ2, V.v.Q, V.b.Q, u2);
  if (w <= 0) bend = lerp(V.a.bend, V.v.bend, u1);
  else if (w >= 1) {
    qcopy(_vQ1, _vQ2);
    bend = lerp(V.v.bend, V.b.bend, u2);
  } else {
    qslerp(_vQ1, _vQ1, _vQ2, w);
    bend = lerp(lerp(V.a.bend, V.v.bend, u1), lerp(V.v.bend, V.b.bend, u2), w);
  }
  qmulInv(_vQ1, out.q[sho], _vQ1);
  qset(_vQ2, 0, -s * Math.sin(bend / 2), 0, Math.cos(bend / 2));
  qcopy(out.q[sho + 1], _vQ1);
  qcopy(out.q[sho + 2], _vQ2);
}

/** Slerp that may run a little past either end (u outside 0..1), along the shorter way. */
function qslerpX(o, a, b, u) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let d = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (d < 0) {
    d = -d; bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  let wa = 1 - u, wb = u;
  if (d < 0.9995) {
    const th = Math.acos(d), sn = Math.sin(th);
    wa = Math.sin((1 - u) * th) / sn;
    wb = Math.sin(u * th) / sn;
  }
  return qnorm(o, qset(o, a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb));
}

/** Storage for forward kinematics: joint positions and bone rotations in the figure's own space. */
export function makeFK() {
  return { pos: BONES.map(() => [0, 0, 0]), rot: BONES.map(() => [0, 0, 0, 1]) };
}
const _fkv = [0, 0, 0], _fko = [0, 0, 0];
const GROWN = [B.LeftLeg, B.LeftFoot, B.RightLeg, B.RightFoot];
/**
 * Fill `fk` from a pose (positions relative to the figure's root, i.e. the floor under it). The
 * leg bones are lengthened by pose.grow and the head joint raised by pose.headUp, as the
 * animator writes them.
 */
export function poseFK(rig, pose, fk) {
  const g = pose.grow || 0, up = pose.headUp || 0;
  for (let i = 0; i < BONES.length; i++) {
    const p = PARENT[i];
    if (p < 0) {
      vcopy(fk.pos[i], pose.hips);
      qcopy(fk.rot[i], pose.q[i]);
    } else {
      let o = rig.off[i];
      if (g !== 0 && (i === GROWN[0] || i === GROWN[1] || i === GROWN[2] || i === GROWN[3])) o = vset(_fko, o[0] * (1 + g), o[1] * (1 + g), o[2] * (1 + g));
      else if (up !== 0 && i === B.Head) o = vset(_fko, o[0], o[1] + up, o[2]);
      qrot(_fkv, fk.rot[p], o);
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

/**
 * The fold a raised arm keeps in the air (jump, fall), from straight forward of its swing, in
 * degrees: a little below (`in = fwd + FOLD_AIR` with keepIn).
 */
const FOLD_AIR = 20;
const armSpec = () => ({ out: 0, fwd: 0, elbow: 0, in: 0, keepIn: 0, hang: 1, shrug: 0, slump: 0, hand: [0, 0, 0], at: [0, 0, 0], atW: 0, atHead: 0, atHips: 0, pole: [0, 0, 0], viaW: 0, viaAt: [0, 0, 0], viaPole: [0, 0, 0] });
const footSpec = () => ({ x: 0, z: 0, yaw: 0, pitch: 0, lift: 0, curl: 1, plant: 1 });

/** How straight a planted leg may get (part of its length): keeps a soft knee, never a snap. */
const REACH = 0.996;

/**
 * The frames a reach's point (and pole) can be given in: the one the arm's angles are authored
 * in (chest … level, by `hang`), the head's (from the head joint), the hips' (from the hips
 * joint) and the chest's own (from the chest joint, whatever `hang` is).
 */
const FRAME = { level: 0, head: 1, hips: 2, chest: 3 };
const FR_AUTHORED = 0, FR_HEAD = 1, FR_HIPS = 2, FR_CHEST = 3;
/** The profile's carry layers that are switched on (profiles.js `carry`), in a fixed order. */
const carryNamesOf = (P) => Object.keys(P.carry || {}).filter((k) => P.carry[k]);

function makePuppet(rig, P) {
  const L = rig.leg, pos = P.posture;
  // Acting channels held in the posture itself (Pomp's ladle gripped upright: { hold: 1 }).
  const restAct = Object.entries(pos.act || {}).filter(([k]) => k in A).map(([k, v]) => [A[k], v]);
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
   *   follows a nod; or with atHips 1 in the hips' frame from the hips joint, so it stays with
   *   the pelvis however the chest twists; not mirrored for the right arm), pulled toward by atW
   *   (0 = the angles alone, 1 = there; the angles still choose which way the elbow points)
   *   foot[0|1]: x, z = where the ankle stands when the foot is flat; yaw (toes out), pitch
   *   (+ = heel up on the ball of the foot, − = toes up on the heel), lift (above the floor),
   *   curl (1 = toes stay flat while the heel rises, 0 = pointed), plant (1 = the hips must
   *   stay within reach of this foot)
   *   kneeOut[0|1]: knees turned out beyond the toes;  jaw: 0..1
   *   act: the acting channels (ACT, by index A.name); grow: the leg bones lengthened by this
   *   part of their length (Full Height); headUp: the head joint raised (m)
   */
  const st = {
    px: 0, pz: 0, drop: 0,
    pelvis: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0],
    arm: [armSpec(), armSpec()],
    foot: [footSpec(), footSpec()],
    kneeOut: [0, 0],
    jaw: 0,
    act: new Float64Array(ACT.length),
    grow: 0,
    headUp: 0,
  };
  // Each arm's reach for each carry layer (set by the layer, after the clip, in makeClips).
  const nCarry = carryNamesOf(P).length;
  for (const a of st.arm) a.carry = Array.from({ length: nCarry }, () => ({ w: 0, frame: FR_CHEST, at: [0, 0, 0], pole: [0, 0, 0] }));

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
      a.atW = 0; a.atHead = 0; a.atHips = 0; vset(a.pole, 0, 0, 0); a.keepIn = 0; a.viaW = 0;
      for (let k = 0; k < nCarry; k++) a.carry[k].w = 0;
      f.x = s * pos.stance * rig.hipX; f.z = s * pos.lead * L * 0.5; f.yaw = pos.toeOut; f.pitch = 0; f.lift = 0; f.curl = 1; f.plant = 1;
      st.kneeOut[i] = pos.kneeOut;
    }
    st.jaw = 0;
    st.act.fill(0);
    for (let k = 0; k < restAct.length; k++) st.act[restAct[k][0]] = restAct[k][1];
    st.grow = 0;
    st.headUp = 0;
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
    const l1 = rig.thigh * (1 + st.grow), l2 = rig.shin * (1 + st.grow);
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

  /**
   * Push a point (chest frame, relative to the chest joint) out of the trunk. Both the push and its
   * fade with height have continuous curvature (smax2, smootherstep): with the quadratic smax and
   * a smoothstep an arm brushing the body changed its acceleration in one frame each time it
   * crossed the edge of the soft zone, a jerk in every walk and run cycle.
   */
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
    const k = lerp(1, smax2(rho, 1, 0.45) / rho, smootherstep(clearTop, clearTop - clearFade, p[1]));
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
    reachPoint(a.atHead > 0 ? FR_HEAD : a.atHips > 0 ? FR_HIPS : FR_AUTHORED, a.atHead, a.at, a.pole, a.atW, U, Fd, Bend);
  }
  /**
   * The same toward point `at` in frame `code` (FRAME; `headW` < 1 in the head's frame lerps
   * from the authored one), with `pole` in that frame, by w. reachFor's spec fields, or a
   * carry layer's reach (applied after the clip's own, so it takes the arm over by its weight).
   * With `arc` the bones turn toward the reach at an even rate as w grows (slerp; a carry layer
   * easing in), instead of along the chord (lerp and normalise, the clips' own reaches), which
   * swings a bone that has far to go nearly three times as fast through the middle.
   */
  function reachPoint(code, headW, at, pole, atW, U, Fd, Bend, arc = false) {
    if (code === FR_HEAD) {
      // The head's frame: chest → neck joint → head joint (their rotations are set by now).
      qrot(T, headQ, at);
      vset(T, T[0] + rig.off[B.Head][0], T[1] + rig.off[B.Head][1], T[2] + rig.off[B.Head][2]);
      qrot(T, neckQ, T);
      vset(T, T[0] + rig.off[B.Neck][0], T[1] + rig.off[B.Neck][1], T[2] + rig.off[B.Neck][2]);
      if (headW < 1) {
        qrot(v2, F, at);
        vset(T, lerp(v2[0], T[0], headW), lerp(v2[1], T[1], headW), lerp(v2[2], T[2], headW));
      }
    } else if (code === FR_HIPS) {
      // The hips' frame, from the hips joint: into the chest's frame.
      qrot(T, Qh, at);
      qrotInv(T, Qc, T);
      vset(T, T[0] + hipsInChest[0], T[1] + hipsInChest[1], T[2] + hipsInChest[2]);
    } else if (code === FR_CHEST) vcopy(T, at);
    else qrot(T, F, at); // the frame the angles are authored in (see `hang`)
    const l1 = rig.upperArm, l2 = rig.foreArm + rig.hand * 0.5;
    vsub(v3, T, S);
    const d = clamp(vlen(v3), Math.abs(l1 - l2) + 0.05 * (l1 + l2), (l1 + l2) * 0.995);
    vnorm(v3, v3);
    // The elbow sits off the shoulder-to-hand line on the side away from the way the forearm
    // folds (a hanging arm folding forward has its elbow behind that line), or toward `pole` when
    // the reach gives one (a direction in the same frame as `at`; its length, up to 1, is how much
    // it counts, so a pole faded in with its reach turns the elbow over instead of flipping it).
    vreject(v4, vset(v4, -Bend[0], -Bend[1], -Bend[2]), v3);
    if (vdot(v4, v4) < 1e-6) vreject(v4, vset(v4, 0, -1, 0), v3);
    vnorm(v4, v4);
    const pk = Math.min(1, vlen(pole));
    if (pk > 0) {
      if (code === FR_HEAD) {
        qrot(v2, headQ, pole);
        qrot(v2, neckQ, v2);
      } else if (code === FR_HIPS) {
        qrot(v2, Qh, pole);
        qrotInv(v2, Qc, v2);
      } else if (code === FR_CHEST) vcopy(v2, pole);
      else qrot(v2, F, pole);
      vreject(v2, v2, v3);
      if (vdot(v2, v2) > 1e-6) {
        vnorm(v2, v2);
        vset(v4, lerp(v4[0], v2[0], pk), lerp(v4[1], v2[1], pk), lerp(v4[2], v2[2], pk));
        if (vdot(v4, v4) < 1e-6) vset(v4, v2[0], v2[1], v2[2]); // opposite sides half way: the pole's
        vnorm(v4, v4);
      }
    }
    const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
    vset(v4, v3[0] * cosA + v4[0] * sinA, v3[1] * cosA + v4[1] * sinA, v3[2] * cosA + v4[2] * sinA); // upper arm
    // Forearm: from the elbow to the target.
    vset(v2, v3[0] * d - v4[0] * l1, v3[1] * d - v4[1] * l1, v3[2] * d - v4[2] * l1);
    vnorm(v2, v2);
    const w = clamp01(atW);
    if (arc) {
      slerpDir(U, v4, w);
      slerpDir(Fd, v2, w);
      return;
    }
    vnorm(U, vset(U, lerp(U[0], v4[0], w), lerp(U[1], v4[1], w), lerp(U[2], v4[2], w)));
    vnorm(Fd, vset(Fd, lerp(Fd[0], v2[0], w), lerp(Fd[1], v2[1], w), lerp(Fd[2], v2[2], w)));
  }
  /** Unit direction a turned toward unit b by w of the angle between them (in place). */
  function slerpDir(a, b, w) {
    const c = clamp(vdot(a, b), -1, 1), th = Math.acos(c), sn = Math.sin(th);
    if (sn < 1e-4) {
      vnorm(a, vset(a, lerp(a[0], b[0], w), lerp(a[1], b[1], w), lerp(a[2], b[2], w)));
      if (vdot(a, a) < 1e-12) vcopy(a, b);
      return;
    }
    const ka = Math.sin((1 - w) * th) / sn, kb = Math.sin(w * th) / sn;
    vnorm(a, vset(a, a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb));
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
    // "In" (toward the body, at right angles to the arm and to v0) turns over as the arm passes
    // shoulder height: inward-down below, inward-up above, undefined at the horizontal. Its part
    // fades out across that band (|cos out| < 0.5) and the fold leans on v0 there instead, so a
    // bent arm swinging up through the horizontal turns its fold smoothly instead of flipping it
    // (and the upper arm's twist with it) in one frame. Outside the band nothing changes.
    // keepIn (0..1) switches the band off: "in" then keeps its one continuous direction (toward
    // the body below the shoulder, away from it above), so an arm swung up through the
    // horizontal with a fixed `in` keeps its fold where it is relative to the arm, no twist.
    const co = Math.cos(o), sg = clamp(co / 0.5, -1, 1), kin = lerp(sg * (1.5 - 0.5 * sg * sg), 1, a.keepIn);
    vset(v1, -co, -Math.sin(o) * Math.cos(f), Math.sin(o) * Math.sin(f)); // = ±(the old reject of −X), continuous
    const ci = Math.cos(inn), si = Math.sin(inn) * kin, cf = ci + (ci < 0 ? -1 : 1) * (1 - Math.abs(kin));
    vnorm(Bend, vset(Bend, v0[0] * cf + v1[0] * si, v0[1] * cf + v1[1] * si, v0[2] * cf + v1[2] * si));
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
    // A carry layer's reach, after the clip's (its weight takes the arm over from it).
    for (let k = 0; k < nCarry; k++) {
      const c = a.carry[k];
      if (c.w > 0) reachPoint(c.frame, 1, c.at, c.pole, c.w, U, Fd, Bend, true);
    }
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
    const grow = Math.max(0, st.grow), R = L * (1 + grow) * REACH;
    let lim = 0;
    for (let i = 0; i < 2; i++) {
      qrot(v0, Qh, rig.off[i ? B.RightUpLeg : B.LeftUpLeg]);
      const dx = footPos[i][0] - st.px - v0[0], dz = footPos[i][2] - st.pz - v0[2];
      const slack = 1 - clamp01(st.foot[i].plant);
      const top = footPos[i][1] + Math.sqrt(Math.max(R * R - dx * dx - dz * dz, R * R * 0.04)) - v0[1] + slack * slack * L * 2;
      lim = i ? smin(lim, top, L * 0.012) : top;
    }
    const y = smin(rig.standY + L * grow - st.drop, lim, L * 0.012);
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
    for (let i = 0; i < 2; i++) {
      const a = st.arm[i];
      pose.via[i] = a.viaW;
      vcopy(pose.viaAt[i], a.viaAt);
      vcopy(pose.viaPole[i], a.viaPole);
    }
    pose.jaw = clamp01(st.jaw);
    for (let k = 0; k < ACT.length; k++) pose.act[k] = k === A.look || k === A.draw ? st.act[k] : clamp01(st.act[k]);
    pose.grow = grow;
    pose.headUp = st.headUp;
    return pose;
  }

  /**
   * A point (or with `dir`, a direction) given in frame `code` (FRAME) into the chest's frame,
   * through the posture finish() last solved; `hang` picks the authored frame for code 0. Used
   * once, when a carry layer is compiled, with the profile's resting posture.
   */
  function toChest(code, hang, p, out, dir = false) {
    if (code === FR_HEAD) {
      qrot(out, headQ, p);
      if (!dir) vset(out, out[0] + rig.off[B.Head][0], out[1] + rig.off[B.Head][1], out[2] + rig.off[B.Head][2]);
      qrot(out, neckQ, out);
      if (!dir) vset(out, out[0] + rig.off[B.Neck][0], out[1] + rig.off[B.Neck][1], out[2] + rig.off[B.Neck][2]);
    } else if (code === FR_HIPS) {
      qrot(out, Qh, p);
      qrotInv(out, Qc, out);
      if (!dir) vset(out, out[0] + hipsInChest[0], out[1] + hipsInChest[1], out[2] + hipsInChest[2]);
    } else if (code === FR_CHEST) vcopy(out, p);
    else {
      const f = [0, 0, 0, 1], w = [0, 0, 0, 1], z = [0, 0, 0];
      qrot(z, Qc, AXIS_Z);
      qy(w, Math.atan2(z[0], z[2]));
      qslerp(f, Qc, w, clamp01(hang));
      qmulInv(f, Qc, f);
      qrot(out, f, p);
    }
    return out;
  }

  return { st, rest, finish, toChest };
}

// ---- Walking, running, sneaking ---------------------------------------------------------------

/** `base` with `over` laid on it: plain objects merge, anything else (arrays too) replaces. */
function mergeSpec(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    const b = base[k];
    out[k] = v && typeof v === "object" && !Array.isArray(v) && b && typeof b === "object" && !Array.isArray(b) ? mergeSpec(b, v) : v;
  }
  return out;
}

/** Work out a gait's fixed numbers (metres, phases) from the profile's and the rig's. */
function compileGait(rig, P, w) {
  const L = rig.leg;
  const duty = clamp(w.duty, 0.25, 0.8), swing = 1 - duty;
  const back = w.back * L;
  // One stride (two steps), no longer than the legs can keep on the ground under the hips.
  const stride = Math.min(2 * w.step * L, ((0.72 * L * REACH - Math.abs(back)) * 2) / duty);
  const period = Math.max(0.2, w.period);
  const st = -w.strike, off = w.toeOff, sp = w.swingPitch;
  // A hand held somewhere through the whole gait (Stook's on his hat, Woolgather's hitching his
  // frock): `at` in crown units in the head's frame (head: true), else in shoulder half-widths
  // across and forward and torso lengths up, in the chest's frame from the chest joint, or with
  // hips: true in the hips' frame from the hips joint.
  const h = w.hold;
  const hold = h ? {
    arm: h.arm | 0, head: h.head ? 1 : 0, hips: !h.head && h.hips ? 1 : 0, out: h.out ?? 30, fwd: h.fwd ?? 40, elbow: h.elbow ?? 90, in: h.in ?? 40, hang: h.hang ?? 0.6, hand: h.hand || [0, 0, 0], bob: h.bob || 0, pole: h.pole || null,
    at: h.head ? h.at.map((v) => v * rig.crown) : [h.at[0] * rig.shoulderHalf, h.at[1] * rig.torso, h.at[2] * rig.shoulderHalf],
    // The waypoint a hand taking hold or letting go goes round by (blendPose): `at` from the arm
    // joint in the chest's frame, in reaches (upper arm + forearm), and `pole`, the way the elbow
    // points there; for a left arm (x mirrored for the right).
    via: h.via ? {
      at: [(h.arm ? -1 : 1) * h.via.at[0] * (rig.upperArm + rig.foreArm), h.via.at[1] * (rig.upperArm + rig.foreArm), h.via.at[2] * (rig.upperArm + rig.foreArm)],
      pole: [(h.arm ? -1 : 1) * h.via.pole[0], h.via.pole[1], h.via.pole[2]],
    } : null,
  } : null;
  // Acting channels the gait holds (e.g. { hitch: 1 }), as [index, value] pairs.
  const act = Object.entries(w.act || {}).filter(([k]) => k in A).map(([k, v]) => [A[k], v]);
  // Foot pitch over one cycle of that foot (0 = it touches down): [phase, degrees, ...].
  const pitch = w.strike >= 0
    ? [0, st, 0.17 * duty, 0, 0.5 * duty, 0, duty, off, duty + 0.3 * swing, sp, duty + 0.74 * swing, st * 0.8, 1, st]
    : [0, st, 0.5 * duty, st * 0.12, 0.62 * duty, st * 0.12, duty, off, duty + 0.4 * swing, sp, 1, st];
  return {
    w, period, stride, duty, swing, back, pitch, hold, act,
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
    // Forward amp, back amp × g.back, with no corner where the swing passes the middle: a kink
    // there (c > 0 ? c : c × back) changed the arm's speed by ×back in one frame, twice a cycle.
    // The c² term carries the difference; it keeps the swing one-way for back in [1/3, 3].
    const bk = clamp(g.back, 1 / 3, 3), held = G.hold && G.hold.arm === i;
    const sw = held ? 0 : amp * (0.5 * (1 + bk) * c + 0.5 * (1 - bk) * c * c);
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
  holdAndAct(G, st, Bo);
}

/** A gait's held hand and acting channels (compileGait). */
function holdAndAct(G, st, bob) {
  const h = G.hold;
  if (h) {
    const a = st.arm[h.arm];
    a.out = h.out; a.fwd = h.fwd; a.elbow = h.elbow; a.in = h.in; a.hang = h.hang;
    a.hand[0] = h.hand[0]; a.hand[1] = h.hand[1]; a.hand[2] = h.hand[2];
    a.atW = 1;
    a.atHead = h.head;
    a.atHips = h.hips;
    vset(a.at, h.at[0], h.at[1] + h.bob * bob, h.at[2]);
    if (h.pole) vset(a.pole, h.pole[0], h.pole[1], h.pole[2]);
    if (h.via) {
      a.viaW = 1;
      vcopy(a.viaAt, h.via.at);
      vcopy(a.viaPole, h.via.pole);
    }
  }
  for (let k = 0; k < G.act.length; k++) st.act[G.act[k][0]] = G.act[k][1];
}

/**
 * A glide instead of a run (profile gait `glide`: Pomp's suit carries him): bolt upright and
 * level, the feet dangling toes-down `hover` (×leg) off the ground, a slow bob, the arms a little
 * out; nothing touches the ground, so the clip's `speed` is the gait's `speed` (m/s) as given.
 */
function glideState(rig, P, G, p, st) {
  const L = rig.leg, w = G.w, pos = P.posture, th = TAU * p;
  const bob = Math.sin(th), bob2 = Math.sin(th - 0.8);
  const hover = (w.hover ?? 0.2) * L;
  st.drop = -hover - 0.006 * L * bob;
  st.pz = 0;
  st.px = 0.004 * L * Math.sin(th + 0.3);
  st.pelvis[0] = pos.pelvis + w.lean * 0.4 + 1.5 * bob2;
  st.spine[0] = pos.spine + w.lean * 0.6 - 1 * bob2;
  st.head[0] = pos.head + 1.5 * bob2;
  st.pelvis[2] = 1.5 * Math.sin(th);
  for (let i = 0; i < 2; i++) {
    const s = i ? -1 : 1, f = st.foot[i], a = st.arm[i];
    const sw = Math.sin(th + i * 1.9);
    f.x = s * G.halfW;
    f.z = 0.03 * L * sw - G.back;
    f.lift = hover * (1 + 0.05 * sw);
    f.pitch = w.swingPitch + 6 * sw; // toes dangling down
    f.yaw = w.toeOut;
    f.curl = 0;
    f.plant = 0;
    st.kneeOut[i] = w.kneeOut;
    a.out = pos.arms.out + w.arms.out + 4 * bob2;
    a.fwd = pos.arms.fwd + w.arms.swing * 0.2 * sw;
    a.elbow = pos.arms.elbow + w.arms.elbow;
    a.hand[2] = pos.hand[2] - w.arms.flop * 0.3 * bob2;
  }
  st.jaw = 0;
  holdAndAct(G, st, bob);
}

// ---- The clips --------------------------------------------------------------------------------

const seg = (t, a, b) => clamp01((t - a) / (b - a));
/** When Woolgather counts his bells in the idle loop (parts of the loop), twice. */
const COUNTS = [[0.2, 0.36], [0.58, 0.74]];
/** A square-ish wave from a sine: dwells near ±1 and crosses over smoothly. */
const dwell = (x, e) => {
  const s = Math.sin(x);
  return s / Math.sqrt(s * s + e);
};

/**
 * Build the clip set for one character.
 *   const clips = makeClips(rig, profile, head, extra)   head: the figure's measured head (cast.js
 *                                  measureHead), optional; extra: more clip makers, optional
 *   clips.names                    every clip name
 *   clips.get(name)                { name, loop, duration, speed, gait, air, start, marks, snaps }
 *   clips.sample(name, t, pose, weights)   fill `pose` for time t (seconds; loops wrap, one-shots
 *                                  hold), with the carry layers by `weights` (Float64Array by
 *                                  clips.carries; optional)
 *   clips.carries                  the profile's carry layer names (profile.carry; see below)
 * Clip makers add clips (or replace built-in ones of the same name): moves.js `moveClips` when
 * the profile has `moves`, undead.js `undeadClips` when it has `undead`, then each of `extra`.
 * A maker is `(kit, profile) → { name: clipDef }`, where clipDef = { name, duration, loop,
 * speed?, gait?, air?, start?, marks?, snaps?, sample(t, pose) | fill(t), ...anything else
 * clips.get should show } and kit = { B, BONES, ACT, A, FRAME, rig, profile, head, st, L, sh,
 * chestFront, tempo, anchors, newPose(), stand(st), finish(st, pose), gait(name | spec),
 * gaitClip(name, spec, extra), fill(name, t), sample(name, t, pose), arm(st, side, spec, w),
 * reachTo(st, side, w, x, y, z, frame, pole), reachHips(st, side, w, x, y, z, pole), feet(st,
 * spec, w), ease, smooth, smoother, smoothstep, lerp, clamp, clamp01, frac, pulse, seg, keyed,
 * bump, hermite, sec(frames) } (each documented where the kit is made). A clip's sample starts
 * with stand, fills st as the built-in clips do and returns finish(st, pose); it must not
 * allocate.
 * `speed` is the ground speed (m/s) at which a gait's planted foot stands still; `air` marks
 * the airborne loop (fall); `start` is where a gait begins when set off from a standstill;
 * `marks` are named times in seconds (jump: takeoff; walk/run/sneak: stepL, stepR; land: settled;
 * signature: peak, the height of the flourish, when an audience would react); `snaps` (every
 * clip; [] when none) are the windows ([from, to], clip seconds) where the clip snaps the body on
 * purpose: the jump's push off the ground, the hurt's jolt and first flop (the arms tests do not
 * count turns there); `viaArm` (gaits) is the arm whose hand holds on by way of a waypoint (the run's hat
 * hand), else -1. The signature
 * also has `move` (which signature) and `reach` (0..1: how much a framing camera should widen
 * for it, as for a jump; ui/gallery.js); jump and land have `dip`, how far the head (its chin
 * and snout when `head` is given, else its joint) sinks below standing in the crouch or the
 * squash (m), so a framing camera can take it in before it comes.
 */
export function makeClips(rig, P, head = null, extra = []) {
  const L = rig.leg, pos = P.posture, tempo = P.tempo;
  const puppet = makePuppet(rig, P);
  const st = puppet.st, rest = puppet.rest;
  const clips = {};
  const add = (name, loop, duration, fill, extra) => {
    const c = { name, loop, duration, speed: 0, gait: false, air: false, start: 0, marks: {}, snaps: [], fill, ...extra };
    c.run = (t, pose) => {
      c.fill(t);
      return finishWith(pose);
    };
    clips[name] = c;
  };
  // The carry layers (compiled below, once every clip is made) and what the sample being made
  // asks of them: its clip, its time and the layers' weights (set by sample(), read by finish).
  const carryNames = carryNamesOf(P), nCarry = carryNames.length;
  let carries = [];
  let ctxClip = null, ctxT = 0, ctxW = null;
  /** Finish the puppet state into `pose`, the carry layers over it first (the clip kit's `finish`). */
  function finishWith(pose) {
    if (nCarry) applyCarry();
    return puppet.finish(pose);
  }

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
  const gaits = {};
  for (const name of ["walk", "run", "sneak"]) {
    if (P[name].glide) {
      const G = compileGait(rig, P, P[name]);
      gaits[name] = G;
      add(name, true, G.period, (t) => {
        rest();
        glideState(rig, P, G, frac(t / G.period), st);
      }, { speed: P[name].glide, gait: true, glide: true, stride: P[name].glide * G.period });
      continue;
    }
    const G = planGait(compileGait(rig, P, P[name]));
    gaits[name] = G;
    add(name, true, G.period, (t) => {
      rest();
      gaitState(rig, P, G, frac(t / G.period), st);
    }, {
      speed: G.speed, gait: true, marks: { stepL: 0, stepR: G.period / 2 }, stride: G.stride,
      // The arm a held hand with a waypoint belongs to (-1: none); the animator gives that
      // arm's fades more time (animator.js, VIA_FADE).
      viaArm: G.hold && G.hold.via ? G.hold.arm : -1,
      // Setting off from a standstill: the left foot under the body, the right one swinging
      // through, which is the stride pose nearest to standing (the least sliding in a fade).
      start: G.period * G.duty * 0.5,
    });
  }

  // -- Idle: breathing, shifting weight from leg to leg, glancing about; never still --
  const I = P.idle;
  const halfStance = pos.stance * rig.hipX;
  const sh = rig.shoulderHalf, chestFront = (P.body.depth + Math.max(0, P.body.forward)) * sh + rig.armRadius + 0.05 * rig.upperArm;
  /**
   * Reach one arm (0 left, 1 right) toward a point (metres) in the chest's frame (hang 0) or the
   * head's (head 1), by w; `pole` (optional, same frame) is the way the elbow points.
   */
  const rA = [0, 0, 0], rB = [0, 0, 0];
  const reachTo = (i, w, x, y, z, head = 0, hang = 0, pole = null) => {
    const a = st.arm[i];
    a.hang = lerp(a.hang, hang, w);
    if (pole) vset(a.pole, lerp(a.pole[0], pole[0], w), lerp(a.pole[1], pole[1], w), lerp(a.pole[2], pole[2], w));
    if (a.atW > 0 && a.atHead === head && !a.atHips) {
      // A reach set earlier this frame in the same frame hands over to this one: its point moves
      // toward this one by w and the two pulls add up (one fading as the other grows keeps the
      // hand on its point all the way). Overwriting it made the hand jump when one pulse began
      // while the other was still at full strength, and a pull that dipped half way let the
      // authored angles bend the arm back on itself.
      if (head) vset(a.at, lerp(a.at[0], x, w), lerp(a.at[1], y, w), lerp(a.at[2], z, w));
      else {
        // In the chest's frame the point swings round the shoulder (its direction turns, its
        // distance changes evenly) instead of cutting straight across: from behind the hips to
        // over the shoulder a straight line passes through the shoulder, where the direction to
        // the hand turns half a turn in a frame or two and the arm with it.
        const sho = i ? B.RightShoulder : B.LeftShoulder, o1 = rig.off[sho], o2 = rig.off[sho + 1];
        const px = o1[0] + o2[0], py = o1[1] + o2[1], pz = o1[2] + o2[2];
        vset(rA, a.at[0] - px, a.at[1] - py, a.at[2] - pz);
        vset(rB, x - px, y - py, z - pz);
        const la = vlen(rA), lb = vlen(rB), len = lerp(la, lb, w);
        if (la < 1e-6 || lb < 1e-6) vset(a.at, lerp(a.at[0], x, w), lerp(a.at[1], y, w), lerp(a.at[2], z, w));
        else {
          const c = clamp(vdot(rA, rB) / (la * lb), -1, 1), th = Math.acos(c), sn = Math.sin(th);
          const ka = sn < 1e-4 ? 1 - w : Math.sin((1 - w) * th) / sn, kb = sn < 1e-4 ? w : Math.sin(w * th) / sn;
          vset(rA, (rA[0] / la) * ka + (rB[0] / lb) * kb, (rA[1] / la) * ka + (rB[1] / lb) * kb, (rA[2] / la) * ka + (rB[2] / lb) * kb);
          vnorm(rA, rA);
          vset(a.at, px + rA[0] * len, py + rA[1] * len, pz + rA[2] * len);
        }
      }
      a.atW = Math.min(1, a.atW + w);
      return;
    }
    a.atW = w;
    a.atHead = head;
    a.atHips = 0;
    vset(a.at, x, y, z);
  };
  /** The same toward a point in the hips' frame (from the hips joint): it stays with the pelvis. */
  const reachHips = (i, w, x, y, z, pole = null) => {
    reachTo(i, w, x, y, z, 0, 0, pole);
    st.arm[i].atHips = 1;
  };
  const accent = {
    // The scarecrow remembers his post: the arms float up into the crossbar, one pip slides over
    // to look, the arms come down, and a hand smooths the collar.
    crossbar(u, t) {
      const up = pulse(u, 0.42, 0.54, 0.68, 0.79), upLate = pulse(u, 0.44, 0.57, 0.7, 0.81);
      if (up <= 0 && u < 0.79) return;
      const lookAt = pulse(u, 0.56, 0.59, 0.65, 0.68);
      for (let i = 0; i < 2; i++) {
        const a = st.arm[i], e = i ? upLate : up;
        a.out = lerp(a.out, 86, e); a.fwd = lerp(a.fwd, 2, e); a.elbow = lerp(a.elbow, 10, e); a.in = lerp(a.in, 0, e);
        a.hand[2] = lerp(a.hand[2], -38, e); a.shrug += 3 * e;
      }
      st.act[A.look] = lookAt;
      st.head[1] += 5 * lookAt; st.head[2] -= 4 * up;
      // Smoothing the collar: the right hand up to the coat's collar, two strokes.
      const c = pulse(u, 0.82, 0.86, 0.92, 0.97), stroke = Math.sin(TAU * 2.2 * t);
      if (c > 0) {
        const a = st.arm[1];
        a.out = lerp(a.out, 24 + 6 * stroke, c); a.fwd = lerp(a.fwd, 62, c); a.elbow = lerp(a.elbow, 138 + 6 * stroke, c); a.in = lerp(a.in, 75, c);
        a.hand[2] = lerp(a.hand[2], 10, c);
        st.head[2] += 6 * c; st.neck[0] += 4 * c;
      }
    },
    // The napkin from the pocket: dab, dab; a glance at the pink fingertips; the wilted collar
    // scroll flicked upright (it flops again).
    dab(u, t) {
      const hand = pulse(u, 0.36, 0.42, 0.6, 0.66);
      const mouth = pulse(u, 0.43, 0.47, 0.55, 0.59);
      const glance = pulse(u, 0.68, 0.71, 0.76, 0.79);
      const flick = pulse(u, 0.84, 0.86, 0.88, 0.92);
      st.act[A.draw] = smooth(seg(u, 0.4, 0.43)) * (1 - smooth(seg(u, 0.6, 0.63)));
      st.act[A.fuss] = pulse(u, 0.855, 0.865, 0.87, 0.88);
      if (hand > 0) {
        const dab = mouth * Math.sin(TAU * 4 * t);
        // The pocket on the right breast, across the body; then up to the mouth.
        reachTo(0, hand, lerp(-0.6 * sh, 0.1 * rig.crown, mouth), lerp(-0.25 * rig.torso, 0.8 * rig.crown + 0.15 * rig.crown * dab, mouth), lerp(chestFront, 2.3 * rig.crown, mouth), mouth);
        const a = st.arm[0];
        a.elbow = lerp(a.elbow, 125, hand); a.in = lerp(a.in, 80, hand); a.out = lerp(a.out, 20, hand); a.fwd = lerp(a.fwd, 30, hand);
        st.head[0] -= 6 * mouth; st.neck[0] -= 3 * mouth;
        st.head[2] += 4 * dab;
      }
      if (glance > 0) {
        reachTo(0, glance, 0.2 * sh, 0.15 * rig.torso, chestFront + 0.3 * sh);
        st.arm[0].hand[0] += 70 * glance;
        st.head[0] += 14 * glance; st.head[1] += 8 * glance;
      }
      if (flick > 0) {
        // The left hand up across to the wilted scroll on the right of the collar.
        const a = st.arm[0];
        a.out = lerp(a.out, 30, flick); a.fwd = lerp(a.fwd, 75, flick); a.elbow = lerp(a.elbow, 145, flick); a.in = lerp(a.in, 95, flick);
        a.hand[2] = lerp(a.hand[2], 20, flick);
        st.head[1] -= 10 * flick; st.head[2] -= 5 * flick;
      }
    },
    // Counting the bells: the lips moving, an ear flicking to each bell, a small nod for each.
    count(u, t) {
      for (let n = 0; n < COUNTS.length; n++) {
        const a = COUNTS[n][0], b = COUNTS[n][1], c = pulse(u, a, a + 0.03, b - 0.03, b);
        if (c <= 0) continue;
        const beat = Math.sin(TAU * 2.4 * t), tick = Math.max(0, beat) ** 6;
        st.jaw = Math.max(st.jaw, c * (0.08 + 0.06 * (0.5 + 0.5 * Math.sin(TAU * 5 * t))));
        st.act[A.fuss] = Math.max(st.act[A.fuss], c * tick);
        st.head[0] += 4 * c + 2 * c * tick;
        st.head[1] += 14 * c * (2 * seg(u, a, b) - 1);
      }
    },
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
    if (I.clasp) {
      // Mitts clasped on the belly shelf (Woolgather keeping his bell quiet), breathing with him.
      for (let i = 0; i < 2; i++) {
        const s = i ? -1 : 1, a = st.arm[i];
        reachTo(i, 1, s * I.clasp[0] * sh, I.clasp[1] * rig.torso - 0.004 * L * b, I.clasp[2] * sh);
        a.elbow = 95; a.in = 70; a.out = 22; a.fwd = 22;
        a.hand[2] = -10; a.hand[0] = 20;
      }
      st.act[A.hush] = 0.6;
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
    // Raised past level, the forearms fold a little below straight forward of the arm's swing
    // (in = fwd + 20 with keepIn, the same fold the fall's arms keep), so passing level turns no
    // fold over (see solveArm) and the fade into the fall does not roll the upper arms half a
    // turn. The swing forward (fwd, fu) is done before the arms pass level, where a change of
    // fwd would turn the arm about itself; the palms' turn up eases back over the hold.
    const level = smooth(armsUp / 0.6);
    const fu = smooth(seg(t, jWind * 0.85, jWind + jPush * 1.3)), palms = 1 - smooth(seg(t, jWind + jPush, jWind + jPush + jHold));
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
      f.pitch = 62 * e;
      f.curl = 1 - air;
      f.lift = 0.02 * L * air;
      st.kneeOut[i] += 6 * k;
      // Raised past level, a positive `fwd` tips the arm back: the V opens behind the head.
      a.fwd += -(i ? 40 : J.backL) * armsBack * (1 - fu) + (50 + 4 * s - pos.arms.fwd) * fu;
      a.out += 12 * armsBack * (1 - armsUp) + (J.arms + 4 * s - pos.arms.out) * armsUp;
      a.elbow = lerp(a.elbow + 28 * armsBack, 18 - 8 * air, armsUp);
      a.keepIn = level;
      a.in = lerp(a.in, a.fwd + FOLD_AIR, level);
      a.shrug += 12 * armsUp;
      a.hang = lerp(a.hang, 0.35, armsUp);
      a.hand[2] -= 22 * armsUp * (1 - air);
      a.hand[0] += 40 * armsUp * palms; // palms turned up and out, then back for the fall
    }
    st.act[A.squat] = k;
    st.act[A.air] = Math.max(air, 0.6 * e);
  }, { marks: { takeoff: jWind + jPush }, snaps: [[jWind, jWind + jPush + 1 / 60]] });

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
      // The forearms fold a little below straight forward of the swing (in = fwd + 20, kept
      // through the band where the fold would otherwise fade, keepIn): the jump's arms end on
      // the same fold, so the fade between the two turns no upper arm over.
      a.keepIn = 1;
      a.in = a.fwd + FOLD_AIR;
    }
    st.jaw = 0.3;
    st.act[A.air] = 1;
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
    st.act[A.air] = pre * 0.5;
    st.act[A.impact] = Math.max(0, sq);
    st.act[A.squat] = Math.max(0, sq);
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
    st.act[A.hurt] = pulse(u, 0, 0.05, 0.62, 0.95);
    st.act[A.startle] = pulse(u, 0, 0.04, 0.12, 0.3);
    // The character's own way of being hurt (profile hurt: pop, spin, sink, rock, cover).
    if (Hu.pop) {
      // The skull pops off the neck and spins once under the hat, then drops back on.
      st.headUp += Hu.pop * pulse(u, 0.03, 0.1, 0.46, 0.6);
      st.head[1] += (Hu.spin || 0) * smooth(seg(u, 0.1, 0.44));
    }
    if (Hu.sink) {
      // The turtle: the head sinks into the collar.
      st.headUp -= Hu.sink * pulse(u, 0.02, 0.09, 0.66, 0.92);
    }
    if (Hu.rock) {
      // Rocks back on the heels and wobbles upright in damped swings.
      const tt = Math.max(0, t - 0.06 * hTime), wob = Math.exp(-3.2 * tt / hTime) * Math.cos(TAU * 3 * tt / hTime) * smooth(u / 0.06) * (1 - smooth((u - 0.85) / 0.15));
      st.pelvis[0] -= Hu.rock * 0.6 * wob;
      st.spine[0] -= Hu.rock * 0.4 * wob;
      for (let i = 0; i < 2; i++) st.foot[i].pitch = -Hu.rock * 0.7 * Math.max(0, wob);
    }
    if (Hu.cover) {
      // Both mitts clapped over the bell on his chest.
      const c = pulse(u, 0.04, 0.14, 0.75, 0.95);
      for (let i = 0; i < 2; i++) {
        const s = i ? -1 : 1, a = st.arm[i];
        a.atW = c;
        a.atHead = 0;
        vset(a.at, s * 0.12 * rig.shoulderHalf, Hu.cover[0] * rig.torso, Hu.cover[1] * rig.shoulderHalf);
        a.hang = lerp(a.hang, 0, c);
        a.elbow = lerp(a.elbow, 100, c); a.in = lerp(a.in, 50, c); a.out = lerp(a.out, 25, c); a.fwd = lerp(a.fwd, 30, c);
        a.hand[2] = lerp(a.hand[2], 10, c);
      }
      st.act[A.hush] = c;
    }
  }, { snaps: [[0, 0.15]] });

  // -- Cheer: three ways, by the profile's cheer.style --
  //    v:     a dip, then up on the toes with both arms thrown high in a V and pumped
  //    clap:  quick little claps at chest height, then a stiff bow from the hips (a head waiter)
  //    shake: both fists shaken up beside the head with a heavy bounce, the head up and the
  //           bells clattering (his joy is a clatter); the fists stay clear of the eyes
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
      // The fold is kept through the band (keepIn) and turns the way that does not flip as the
      // arms pass level: up top it is the same V as before.
      a.keepIn = 1;
      a.in = lerp(a.in, 60, raise);
      a.shrug += 15 * raise;
      a.hang = lerp(a.hang, 0.6, raise); // up toward the sky, whatever the chest is doing
      a.hand[2] += -10 * raise + 22 * upLater * p_;
    }
    st.jaw = 0.5 * up;
  };
  // Where the hands meet in front of the chest (chest frame, from the chest joint): just clear
  // of the profile's chest and belly, a little below the arm joints.
  const cheerClap = (t, u) => {
    const hands = pulse(u, 0.02, 0.12, 0.84, 0.95);                       // hands up together
    const clap = pulse(u, 0.1, 0.14, 0.5, 0.56);                          // the claps
    const bow = pulse(u, 0.54, 0.64, 0.74, 0.86), bowLate = pulse(u, 0.57, 0.67, 0.77, 0.9);
    // Quick, small claps: the hands part a little and snap shut, about six a second.
    const beat = TAU * 6 * tempo * t, open = clap * (0.5 + 0.5 * Math.cos(beat));
    const snap = clap * Math.max(0, -Math.cos(beat)) ** 3;               // the moment they meet
    st.chest[0] -= 4 * hands; st.head[0] -= 6 * clap; st.head[1] += 4 * clap * Math.sin(beat * 0.25);
    st.drop += 0.008 * L * snap;
    // A beat the silhouette shows: every few claps he bobs up onto his toes and the collar perks.
    const bob = clap * Math.max(0, Math.sin(beat * 0.25)) ** 2;
    st.drop -= 0.14 * L * bob;
    st.act[A.rise] = Math.max(st.act[A.rise], 0.5 * bob);
    // The bow: from the hips, the back straight and stiff, head in line.
    st.pelvis[0] += 26 * bow; st.spine[0] += 4 * bowLate - 2 * bow; st.chest[0] -= 3 * bow;
    st.neck[0] += 4 * bowLate; st.head[0] += 6 * bowLate;
    st.pz -= 0.05 * L * bow;
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
      f.pitch = -6 * bow + 26 * bob; // up on the toes with each bob; the weight back on the heels for the bow
      a.atW = hands;
      vset(a.at, s * (0.012 + 0.07 * open * (1 - bow)), 0.25 * sh - 0.12 * rig.torso * bow, chestFront + 0.04 * L * (1 - bow));
      // Elbows back by the sides, forearms forward and in (the authored fold sets the elbows' side).
      a.elbow = lerp(a.elbow, 90, hands); a.in = lerp(a.in, 35, hands); a.out = lerp(a.out, 20, hands); a.fwd = lerp(a.fwd, 25, hands);
      a.hand[2] = lerp(a.hand[2], -6, hands); a.hand[0] += 70 * hands;    // palms facing
    }
    // The ladle stays upright in the right fist; the left palm pats the fist under it.
    st.jaw = 0.35 * clap * (0.5 + 0.5 * Math.cos(beat * 0.5));
  };
  const cheerShake = (t, u) => {
    const fists = pulse(u, 0.04, 0.16, 0.8, 0.94);
    const shake = pulse(u, 0.14, 0.2, 0.74, 0.82);
    // The shake: both fists together, quick; the bounce: slow, heavy, the knees giving each time.
    const sk = shake * Math.sin(TAU * 4.2 * tempo * t), bounce = shake * (0.5 - 0.5 * Math.cos(TAU * 2.1 * tempo * t));
    st.drop += 0.06 * L * bounce + 0.02 * L * fists;
    st.spine[0] += 2 * bounce - 5 * fists; st.chest[0] -= 4 * fists;            // standing up into it
    st.neck[0] -= 6 * fists - 2 * bounce; st.head[0] -= 12 * fists + 3 * sk;   // the head up, the muzzle lifted
    st.head[2] += 5 * fists; st.head[1] += 4 * fists;                           // a happy tilt
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, a = st.arm[i], f = st.foot[i];
      a.atW = fists;
      // Beside the head, a little in front of the shoulders: never over the face.
      vset(a.at, s * 1.45 * sh, 0.75 * sh + 0.05 * L * sk, 0.55 * sh);
      a.elbow = lerp(a.elbow, 110, fists); a.in = lerp(a.in, 10, fists); a.out = lerp(a.out, 70, fists); a.fwd = lerp(a.fwd, 10, fists);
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
    st.act[A.joy] = pulse(t / cTime, 0, 0.1, 0.8, 1);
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
  /**
   * Stand Post into Strike a Light (Stook). Draws the pole from his back over the right shoulder
   * and plants it behind him (act.draw 0 → 1 → 2), hangs on it and snaps into the scarecrow's
   * cross with the head lolled while the lights go out (dark) and a blue bead swells (charge);
   * on release the head snaps up and back, the jaw drops onto a black mouth (gape, which the
   * acting layer only opens once the head is back) and white light bursts from the chest
   * (burst). Then the heel of his left hand pushes the jaw shut, the pips relight (dark falls)
   * and the pole goes back over his shoulder.
   */
  // The right elbow out and back while the hand is behind the hips (the angles' own elbow side
  // turns over as the hand passes behind the body).
  const BEHIND_BACK = [-1, 0, -0.2];
  signatures.strike = {
    time: 5.0,
    peak: 0.52,
    reach: 0.6, // the pole raised over his shoulder (the gallery widens its framing by this)
    fill(t, D) {
      const u = t / D;
      const reach = pulse(u, 0.0, 0.08, 0.13, 0.2);                       // up over the shoulder to the pole
      const lower = pulse(u, 0.13, 0.2, 0.25, 0.31);                      // the pole lowered behind him and planted
      const cross = pulse(u, 0.27, 0.34, 0.66, 0.74), crossLate = pulse(u, 0.29, 0.37, 0.68, 0.77);
      const loll = pulse(u, 0.3, 0.36, 0.46, 0.49);
      const snap = pulse(u, 0.465, 0.5, 0.64, 0.7);                       // the head up and back
      const hold = seg(u, 0.36, 0.47);
      const shut = pulse(u, 0.64, 0.68, 0.72, 0.76);                      // the heel of the hand under the jaw
      const fetch = pulse(u, 0.76, 0.81, 0.85, 0.89), stow = pulse(u, 0.85, 0.9, 0.95, 0.99);
      const a = st.arm[1], b = st.arm[0];
      st.act[A.draw] = smooth(seg(u, 0.1, 0.15)) + smooth(seg(u, 0.22, 0.27)) - smooth(seg(u, 0.8, 0.85)) - smooth(seg(u, 0.9, 0.96));
      st.act[A.dark] = smooth(seg(u, 0.28, 0.36)) * (1 - smooth(seg(u, 0.74, 0.86)));
      st.act[A.charge] = smooth(seg(u, 0.33, 0.48)) * (1 - smooth(seg(u, 0.5, 0.53)));
      st.act[A.burst] = smooth(seg(u, 0.49, 0.52)) * (1 - smooth(seg(u, 0.6, 0.7)));
      st.act[A.gape] = smooth(seg(u, 0.5, 0.53)) * (1 - smooth(seg(u, 0.67, 0.72)));
      // Right hand: over the shoulder to the pole, then down behind the back to plant it.
      reachTo(1, reach, -0.45 * sh, 1.25 * rig.torso, -1.15 * sh);
      a.out = lerp(a.out, 140, reach); a.fwd = lerp(a.fwd, -10, reach); a.elbow = lerp(a.elbow, 135, reach); a.in = lerp(a.in, 20, reach);
      if (lower > 0) {
        reachTo(1, lower, -0.55 * sh, -0.45 * rig.torso, -1.2 * sh, 0, 0, BEHIND_BACK);
        a.out = lerp(a.out, 30, lower); a.fwd = lerp(a.fwd, -55, lower); a.elbow = lerp(a.elbow, 40, lower); a.in = lerp(a.in, 0, lower);
      }
      st.head[1] -= 14 * reach; st.spine[1] -= 8 * reach; st.head[2] -= 6 * reach;
      // The cross: arms out level, wrists hanging, the weight back on the post, the head lolled.
      for (let i = 0; i < 2; i++) {
        const c = st.arm[i], e = i ? cross : crossLate;
        c.out = lerp(c.out, 88, e); c.fwd = lerp(c.fwd, 0, e); c.elbow = lerp(c.elbow, 6, e); c.in = lerp(c.in, 0, e); c.hang = lerp(c.hang, 1, e);
        c.hand[2] = lerp(c.hand[2], -40 + 14 * snap, e); c.shrug += 4 * e - 6 * snap;
        st.foot[i].pitch = 4 * cross * (1 - snap);
      }
      st.drop += 0.03 * L * cross;
      st.pz -= 0.03 * L * cross;
      st.pelvis[0] -= 6 * cross;
      st.spine[0] -= (pos.spine * 0.5 + 4) * cross;
      st.chest[0] -= 8 * cross + 10 * snap;
      st.neck[0] += 16 * loll - (pos.neck + 4) * snap;
      st.head[0] += 14 * loll - (pos.head + 36 + 3 * Math.sin(TAU * 3 * t) * snap) * snap;
      st.head[2] += 18 * loll; st.neck[2] += 8 * loll;
      // A tremble while the charge builds.
      const tr = hold * (1 - snap) * Math.sin(TAU * 9 * t);
      st.spine[2] += 0.8 * tr; st.head[1] += 1.2 * tr;
      // The heel of the left hand pushes the jaw shut.
      if (shut > 0) {
        reachTo(0, shut, 0.01 * rig.crown, -0.45 * rig.crown, 0.75 * rig.crown, 1, 0);
        b.out = lerp(b.out, 30, shut); b.fwd = lerp(b.fwd, 60, shut); b.elbow = lerp(b.elbow, 130, shut); b.in = lerp(b.in, 70, shut);
        b.hand[2] = lerp(b.hand[2], 40, shut);
        st.head[0] += 6 * shut;
      }
      // Fetching the pole from behind and stowing it over the shoulder.
      if (fetch > 0) {
        reachTo(1, fetch, -0.55 * sh, -0.45 * rig.torso, -1.2 * sh, 0, 0, BEHIND_BACK);
        a.out = lerp(a.out, 30, fetch); a.fwd = lerp(a.fwd, -55, fetch); a.elbow = lerp(a.elbow, 40, fetch); a.in = lerp(a.in, 0, fetch);
      }
      if (stow > 0) {
        reachTo(1, stow, -0.45 * sh, 1.25 * rig.torso, -1.15 * sh);
        a.out = lerp(a.out, 140, stow); a.fwd = lerp(a.fwd, -10, stow); a.elbow = lerp(a.elbow, 135, stow); a.in = lerp(a.in, 20, stow);
        st.head[1] -= 10 * stow;
      }
      st.jaw = 0;
    },
  };
  /**
   * Full Height (Pomp). Tings the seal with the ladle and the pupils and gem slide to red
   * (hunger); the suit lifts him (the leg bones grow), the belly sucks in, a neck slides out, the
   * collar snaps erect and the brows roll to a glare (rise, glare); one held beat as a dark column;
   * the head tips back like a tureen lid, the jaw drops (gape) and he lunges; then he drops with
   * a tok, hiccups and looks at his clogs.
   */
  signatures.fullHeight = {
    time: 4.4,
    peak: 0.44,
    reach: 1, // from 1.08 m to an erect collar at about 1.8 m
    fill(t, D) {
      const u = t / D;
      const ting = pulse(u, 0.0, 0.05, 0.09, 0.13), tap = bump(u, 0.075, 0.02);
      const up = smooth(seg(u, 0.14, 0.34)) * (1 - smooth(seg(u, 0.72, 0.8)));
      const lid = pulse(u, 0.48, 0.54, 0.66, 0.72);                       // the head tipped back
      const lunge = pulse(u, 0.57, 0.61, 0.66, 0.72);
      const drop = bump(u, 0.79, 0.025);                                  // the tok
      const hic = bump(u, 0.86, 0.012);
      const clogs = pulse(u, 0.88, 0.93, 0.98, 1.0);
      const a = st.arm[1], b = st.arm[0];
      st.act[A.hunger] = smooth(seg(u, 0.07, 0.17)) * (1 - smooth(seg(u, 0.8, 0.95)));
      st.act[A.rise] = up;
      st.act[A.glare] = smooth(seg(u, 0.24, 0.32)) * (1 - smooth(seg(u, 0.72, 0.78)));
      st.act[A.gape] = smooth(seg(u, 0.53, 0.57)) * (1 - smooth(seg(u, 0.68, 0.73)));
      st.act[A.impact] = drop;
      st.grow = 1.9 * up;
      st.headUp = 0.12 * smooth(seg(u, 0.24, 0.38)) * (1 - smooth(seg(u, 0.72, 0.79))) - 0.02 * drop;
      // The ting: the ladle's bowl brought in to the seal on the belly.
      reachTo(1, ting, -0.35 * sh, -0.55 * rig.torso + 0.03 * L * tap, chestFront + 0.15 * sh);
      a.elbow = lerp(a.elbow, 100, ting); a.in = lerp(a.in, 70, ting);
      st.act[A.hold] *= 1 - ting;
      st.head[0] += 8 * ting;
      // Upright as a column: the lean undone, arms down by the sides.
      st.pelvis[0] -= pos.pelvis * up;
      st.spine[0] -= (pos.spine - 2) * up;
      st.chest[0] -= pos.chest * up;
      st.neck[0] -= (pos.neck + 2) * up - 4 * lid;
      st.head[0] -= (pos.head + 4) * up + 50 * lid + 30 * lunge;
      for (let i = 0; i < 2; i++) {
        const c = st.arm[i];
        c.out = lerp(c.out, 12, up); c.fwd = lerp(c.fwd, 4, up); c.elbow = lerp(c.elbow, 18, up); c.in = lerp(c.in, 20, up); c.hang = lerp(c.hang, 1, up);
        c.fwd += 70 * lunge; c.out += 10 * lunge; c.elbow -= 10 * lunge;
        c.hand[2] -= 20 * lunge;
        st.foot[i].pitch = 18 * lunge;
      }
      st.pelvis[0] += 22 * lunge; st.spine[0] += 10 * lunge;
      st.pz += 0.12 * L * lunge;
      st.drop += 0.06 * L * drop;
      // The hiccup, then a look down at his clogs.
      st.chest[0] -= 6 * hic; st.head[0] -= 8 * hic;
      st.jaw = Math.max(st.jaw, 0.5 * hic);
      for (let i = 0; i < 2; i++) st.arm[i].shrug += 12 * hic;
      st.neck[0] += 10 * clogs; st.head[0] += 22 * clogs;
      b.atW = 0;
    },
  };
  /**
   * The Lull (Woolgather). Gathers the hem in his left fist and closes the right mitt over
   * Old Agnes (hitch, hush: every bell stops); the brow drops to pale slits (lull); he rises onto
   * his toes, the spine unrolls, the head lifts, and only then does the mouth split (gape); he
   * launches on all fours (in place); shrinks back into the stoop, pats the bells awake (fuss)
   * and counts them, twice.
   */
  signatures.lull = {
    time: 3.8,
    peak: 0.44,
    reach: 0.4, // up on his toes, the head lifted
    fill(t, D) {
      const u = t / D;
      const gather = pulse(u, 0.0, 0.08, 0.46, 0.52);
      const rise = pulse(u, 0.2, 0.36, 0.46, 0.52), riseLate = pulse(u, 0.24, 0.4, 0.47, 0.53);
      const pounce = pulse(u, 0.49, 0.55, 0.64, 0.72), leap = bump(u, 0.585, 0.03);
      const pat = pulse(u, 0.74, 0.77, 0.84, 0.87), patBeat = Math.max(0, Math.sin(TAU * 3.2 * t)) ** 4;
      const count = pulse(u, 0.84, 0.87, 0.96, 1.0);
      const a = st.arm[1], b = st.arm[0];
      st.act[A.hitch] = gather;
      st.act[A.hush] = gather;
      st.act[A.lull] = smooth(seg(u, 0.1, 0.2)) * (1 - smooth(seg(u, 0.68, 0.78)));
      st.act[A.hunger] = 0.6 * smooth(seg(u, 0.08, 0.2)) * (1 - smooth(seg(u, 0.66, 0.76)));
      st.act[A.gape] = smooth(seg(u, 0.4, 0.44)) * (1 - smooth(seg(u, 0.6, 0.66)));
      st.act[A.air] = pounce * 0.6;
      st.act[A.impact] = bump(u, 0.63, 0.02);
      st.act[A.fuss] = pat * patBeat + count * Math.max(0, Math.sin(TAU * 2.4 * t)) ** 6;
      // Left fist gathers the hem at the front (low in front of the belt, as in the run: the
      // acting layer gathers the panel up into it); the right mitt closes over the bell: its
      // middle a little above her lip (over her widest part) and a palm's depth in front of her
      // (she hangs still in the chest's frame while hushed, so it stays on her through the rise).
      reachHips(0, gather, 0.32 * sh, -0.54 * rig.torso, 1.9 * sh);
      b.elbow = lerp(b.elbow, 70, gather); b.in = lerp(b.in, 60, gather); b.hand[2] = lerp(b.hand[2], -50, gather);
      if (rig.bell) reachTo(1, gather, rig.bell[0] - 0.05 * sh, rig.bell[1] + 0.04 * L, rig.bell[2] + 0.08 * L);
      else reachTo(1, gather, -0.08 * sh, 0.12 * rig.torso, 0.78 * rig.torso);
      a.elbow = lerp(a.elbow, 110, gather); a.in = lerp(a.in, 70, gather); a.hand[2] = lerp(a.hand[2], 10, gather);
      // Up on the toes, the spine unrolled, the head lifted.
      st.drop -= 0.09 * L * rise;
      st.pelvis[0] -= (pos.pelvis + 4) * rise;
      st.spine[0] -= (pos.spine + 6) * rise;
      st.chest[0] -= (pos.chest + 6) * riseLate;
      st.neck[0] -= (pos.neck + 20) * riseLate;
      st.head[0] -= (pos.head + 34) * riseLate;
      for (let i = 0; i < 2; i++) {
        st.foot[i].pitch = 34 * rise;
        st.arm[i].shrug += 6 * rise;
      }
      // On all fours (in place): down and forward, the mitts reaching for the ground ahead.
      st.drop += 0.42 * L * pounce;
      st.pz -= 0.12 * L * pounce;
      st.pelvis[0] += 30 * pounce; st.spine[0] += 32 * pounce; st.chest[0] += 6 * pounce;
      st.neck[0] -= 18 * pounce; st.head[0] -= 22 * pounce;
      for (let i = 0; i < 2; i++) {
        const c = st.arm[i];
        c.atW *= 1 - pounce;
        c.out = lerp(c.out, 18, pounce); c.fwd = lerp(c.fwd, 62 + 8 * leap, pounce); c.elbow = lerp(c.elbow, 12, pounce); c.in = lerp(c.in, 0, pounce); c.hang = lerp(c.hang, 1, pounce);
        c.hand[2] = lerp(c.hand[2], 30, pounce);
        st.foot[i].pitch += 20 * leap;
        st.kneeOut[i] += 10 * pounce;
      }
      st.drop -= 0.06 * L * leap;
      // Patting the bells awake (right mitt down the front), then counting them, nodding.
      if (pat > 0) {
        reachTo(1, pat, -0.1 * sh, (-0.3 - 0.5 * seg(u, 0.77, 0.84)) * rig.torso + 0.04 * L * patBeat, chestFront + 0.2 * sh);
        a.elbow = lerp(a.elbow, 90, pat); a.in = lerp(a.in, 60, pat);
        st.head[0] += 12 * pat; st.neck[0] += 6 * pat;
      }
      if (count > 0) {
        const beat = Math.sin(TAU * 2.4 * t);
        st.jaw = count * (0.1 + 0.06 * (0.5 + 0.5 * Math.sin(TAU * 5 * t)));
        st.head[0] += 10 * count + 2 * count * Math.max(0, beat);
        st.head[1] += 16 * count * (2 * seg(u, 0.87, 0.99) - 1);
      }
    },
  };
  const sig = signatures[P.signature] || signatures.wave;
  const sTime = sig.time / tempo;
  add("signature", false, sTime, (t) => {
    rest();
    sig.fill(t, sTime);
  }, { move: P.signature in signatures ? P.signature : "wave", marks: { peak: sig.peak * sTime }, reach: sig.reach || 0 });

  // ---- The clip kit: other modules' clips (moves.js, undead.js, `extra`) ----------------------
  /** A gait made from a spec like the profile's walk (missing fields from it), or a built-in one by name. */
  function gaitOf(spec) {
    let G = typeof spec === "string" ? gaits[spec] : null;
    if (typeof spec === "string" && !G) throw new Error(`No gait "${spec}" (have: walk, run, sneak)`);
    if (!G) {
      const w = mergeSpec(P.walk, spec || {});
      G = w.glide ? compileGait(rig, P, w) : planGait(compileGait(rig, P, w));
    }
    const glide = !!G.w.glide, fillGait = glide ? glideState : gaitState;
    return {
      period: G.period, glide,
      speed: glide ? G.w.glide : G.speed,
      stride: glide ? G.w.glide * G.period : G.stride,
      start: glide ? 0 : G.period * G.duty * 0.5,
      marks: glide ? {} : { stepL: 0, stepR: G.period / 2 },
      /** Fill kit.st with the gait at phase p (0..1, wraps), from the profile's posture. */
      fill(p) {
        rest();
        fillGait(rig, P, G, frac(p), st);
        return st;
      },
    };
  }
  const ARM_FIELDS = ["out", "fwd", "elbow", "in", "hang", "shrug", "slump", "keepIn"];
  const FOOT_FIELDS = ["x", "z", "yaw", "pitch", "lift", "curl", "plant"];
  const kit = {
    B, BONES, ACT, A, FRAME,
    rig, profile: P, head,
    /** The one puppet state every clip fills (see makePuppet); `finish` reads it. */
    st,
    L, sh, chestFront, tempo,
    /** The model's anchors from the chest joint (chest frame, m): rig.anchors. */
    anchors: rig.anchors || {},
    newPose: makePose,
    /** Stand in the profile's posture (every clip starts here). Returns st. */
    stand: (s = st) => rest(),
    /** Turn st into `pose`: IK, then the carry layers this clip is under. Call once per sample. */
    finish: (s, pose) => finishWith(pose),
    /** A gait (built-in by name, or from a spec over the profile's walk): { period, speed, stride, start, marks, glide, fill(phase) }. */
    gait: gaitOf,
    /** A looping clip definition from a gait spec (or a built-in gait's name). */
    gaitClip(name, spec, extra = {}) {
      const g = gaitOf(spec);
      return { name, loop: true, duration: g.period, speed: g.speed, gait: true, glide: g.glide, stride: g.stride, start: g.start, marks: g.marks, ...extra, fill: (t) => g.fill(t / g.period) };
    },
    /** Fill st from another clip (built-in or made earlier) at time t, unfinished, for a clip that starts from it. */
    fill(name, t) {
      const c = clips[name];
      if (!c?.fill) throw new Error(`Clip "${name}" has no fill (it gives only sample)`);
      c.fill(c.loop ? t - Math.floor(t / c.duration) * c.duration : clamp(t, 0, c.duration));
      return st;
    },
    /** Sample another clip into `pose` (its carry layers as the outer sample's). */
    sample: (name, t, pose) => sampleClip(name, t, pose, ctxW),
    /** Set arm `side` (0 left, 1 right) toward a spec's angles (out, fwd, elbow, in, hang, shrug, slump, keepIn, hand) by w. */
    arm(s, side, spec, w = 1) {
      const a = st.arm[side];
      for (let k = 0; k < ARM_FIELDS.length; k++) {
        const f = ARM_FIELDS[k], v = spec[f];
        if (v !== undefined) a[f] = lerp(a[f], v, w);
      }
      if (spec.hand) for (let k = 0; k < 3; k++) a.hand[k] = lerp(a.hand[k], spec.hand[k], w);
      return a;
    },
    /**
     * Reach a hand toward a point (m) by w, in `frame`: "chest" (from the chest joint; the
     * default), "level" (from the chest joint, upright but turned with the chest), "head" (from
     * the head joint, following a nod) or "hips" (from the hips joint, staying with the pelvis).
     * `pole` (same frame, length up to 1 = how much) is the way the elbow points. A second reach
     * in the same frame and sample hands over from the first (their pulls add, the point swings
     * round the shoulder), as in the built-in clips.
     */
    reachTo(s, side, w, x, y, z, frame = "chest", pole = null) {
      if (frame === "hips") return reachHips(side, w, x, y, z, pole);
      if (frame === "head") return reachTo(side, w, x, y, z, 1, 0, pole);
      return reachTo(side, w, x, y, z, 0, frame === "level" ? 1 : typeof frame === "number" ? frame : 0, pole);
    },
    /** reachTo in the hips' frame. */
    reachHips: (s, side, w, x, y, z, pole = null) => reachHips(side, w, x, y, z, pole),
    /**
     * Set the feet toward a foot spec (x, z, yaw, pitch, lift, curl, plant; see makePuppet) by w:
     * one spec for both (x given for the left foot, mirrored for the right) or [left, right].
     */
    feet(s, spec, w = 1) {
      for (let i = 0; i < 2; i++) {
        const f = st.foot[i], src = Array.isArray(spec) ? spec[i] : spec, mx = !Array.isArray(spec) && i ? -1 : 1;
        if (!src) continue;
        for (let k = 0; k < FOOT_FIELDS.length; k++) {
          const n = FOOT_FIELDS[k], v = src[n];
          if (v !== undefined) f[n] = lerp(f[n], n === "x" ? mx * v : v, w);
        }
      }
      return st.foot;
    },
    ease: { in: easeIn, out: easeOut, inOut: smooth, smoother, overshoot },
    smooth, smoother, smoothstep, lerp, clamp, clamp01, frac, pulse, seg, keyed, bump, hermite,
    /** Seconds of n frames at 60 fps (the sim's clock). */
    sec: (n) => n / 60,
  };
  const makers = [];
  if (P.moves) makers.push(moveClips);
  if (P.undead) makers.push(undeadClips);
  for (const m of extra || []) makers.push(m);
  for (const make of makers) {
    const made = make(kit, P) || {};
    for (const [name, def] of Object.entries(made)) clips[name] = clipFrom(name, def);
  }
  /** A clip record from a maker's definition (checked here, once). */
  function clipFrom(name, def) {
    if (!(def.duration > 0) || !Number.isFinite(def.duration)) throw new Error(`Clip "${name}": duration must be a positive number of seconds`);
    if (typeof def.sample !== "function" && typeof def.fill !== "function") throw new Error(`Clip "${name}": give sample(t, pose) or fill(t)`);
    const c = { speed: 0, gait: false, air: false, start: 0, ...def, name, loop: !!def.loop, marks: def.marks || {}, snaps: def.snaps || [] };
    c.run = c.sample ? c.sample : (t, pose) => {
      c.fill(t);
      return finishWith(pose);
    };
    return c;
  }

  // ---- Carry layers ------------------------------------------------------------------------------
  // profile.carry[name] = {
  //   over:  clip names the layer applies to (default: every clip); on others the clip owns its arms
  //   ride:  clips (of `over`) where the reach points ride the chest instead of their own frame:
  //          converted once through the resting posture, so the hands stay on their marks while
  //          the body jumps, lands or flinches
  //   arms:  { left, right } (or [left, right]); null leaves that arm to the clip. Each may give
  //          angles (out, fwd, elbow, in, hang, shrug, slump, keepIn, hand [3]) taken over by the
  //          weight, and a reach: `at` [x, y, z] in `frame` ("chest" default, "level", "head",
  //          "hips"), from `anchor` (a model anchor, chest frame) when given, `pole` (same
  //          frame), `atW` (default 1). The reach is solved after the clip's own reach, so the
  //          weight takes the hand over from wherever the clip put it.
  //   act:   { channel: value }: acting channels taken toward value by the weight (draw, grip, cup)
  //   jolt:  { tip: deg, back: m, over: clips (default ["hurt", "hit"]), relax: s (0.3) }: over a
  //          clip's first snap window the reach points turn `tip` about the frame's x axis through
  //          their middle (the forward end up) and move `back` toward the body, then ease back
  //   rate:  how fast animator.carry eases it in and out by default (weight/s; CARRY_RATE 3)
  // }
  // A replaced arm's waypoint hold (pose.via) fades out with the weight.
  const v3a = [0, 0, 0], v3b = [0, 0, 0];
  function compileCarry(name, spec) {
    const list = (v) => (v == null ? null : new Set(Array.isArray(v) ? v : [v]));
    const sides = spec.arms ? (Array.isArray(spec.arms) ? [spec.arms[0], spec.arms[1]] : [spec.arms.left, spec.arms.right]) : [null, null];
    const C = {
      name,
      over: list(spec.over),
      ride: list(spec.ride) || new Set(),
      jolt: spec.jolt ? { tip: spec.jolt.tip || 0, back: spec.jolt.back || 0, relax: spec.jolt.relax ?? 0.3, over: list(spec.jolt.over ?? ["hurt", "hit"]) } : null,
      act: Object.entries(spec.act || {}).filter(([k]) => k in A).map(([k, v]) => [A[k], v]),
      arms: sides.map((a) => {
        if (!a) return null;
        const has = new Uint8Array(ARM_FIELDS.length), num = new Float64Array(ARM_FIELDS.length);
        ARM_FIELDS.forEach((f, k) => {
          if (a[f] !== undefined) {
            has[k] = 1;
            num[k] = a[f];
          }
        });
        let reach = null;
        if (a.at || a.anchor) {
          const frame = a.anchor ? FR_CHEST : FRAME[a.frame ?? "chest"];
          if (frame === undefined) throw new Error(`Carry "${name}": unknown frame "${a.frame}"`);
          const base = a.anchor ? rig.anchors?.[a.anchor] || [0, 0, 0] : [0, 0, 0], at = a.at || [0, 0, 0];
          reach = {
            w: a.atW ?? 1, frame,
            at: [base[0] + at[0], base[1] + at[1], base[2] + at[2]],
            pole: a.pole ? [...a.pole] : [0, 0, 0],
            rideAt: [0, 0, 0], ridePole: [0, 0, 0],
            hang: a.hang ?? 1,
          };
        }
        return { has, num, hand: a.hand ? [...a.hand] : null, reach };
      }),
      mid: [0, 0, 0], rideMid: [0, 0, 0],
    };
    // The reach points riding the chest: through the profile's resting posture.
    rest();
    puppet.finish(makePose());
    let n = 0;
    for (const arm of C.arms) {
      const r = arm?.reach;
      if (!r) continue;
      puppet.toChest(r.frame, r.hang, r.at, r.rideAt);
      puppet.toChest(r.frame, r.hang, r.pole, r.ridePole, true);
      for (let k = 0; k < 3; k++) {
        C.mid[k] += r.at[k];
        C.rideMid[k] += r.rideAt[k];
      }
      n++;
    }
    if (n) for (let k = 0; k < 3; k++) {
      C.mid[k] /= n;
      C.rideMid[k] /= n;
    }
    return C;
  }
  carries = carryNames.map((name) => compileCarry(name, P.carry[name]));
  // Per clip, per layer: 1 = applies, 2 = and rides the chest, 4 = and jolts.
  for (const c of Object.values(clips)) {
    c.carry = new Uint8Array(nCarry);
    carries.forEach((C, k) => {
      if (C.over && !C.over.has(c.name)) return;
      c.carry[k] = 1 | (C.ride.has(c.name) ? 2 : 0) | (C.jolt && (!C.jolt.over || C.jolt.over.has(c.name)) && c.snaps.length ? 4 : 0);
    });
  }
  /** Lay the carry layers over st for the sample being made (ctxClip at ctxT, weights ctxW). */
  function applyCarry() {
    for (let i = 0; i < 2; i++) for (let k = 0; k < nCarry; k++) st.arm[i].carry[k].w = 0;
    if (!ctxClip || !ctxW || !ctxClip.carry) return;
    for (let k = 0; k < nCarry; k++) {
      const w = ctxW[k], flags = ctxClip.carry[k];
      if (!(w > 0) || !flags) continue;
      const C = carries[k], ride = (flags & 2) !== 0;
      let j = 0;
      if (flags & 4) {
        const a = ctxClip.snaps[0][0], b = ctxClip.snaps[0][1], t = ctxT;
        j = t < a ? 0 : t < b ? smoother((t - a) / Math.max(b - a, 1e-6)) : 1 - smooth((t - b) / Math.max(C.jolt.relax, 1e-6));
      }
      const phi = j > 0 ? -C.jolt.tip * j * DEG : 0, cs = Math.cos(phi), sn = Math.sin(phi), mid = ride ? C.rideMid : C.mid;
      for (let i = 0; i < 2; i++) {
        const spec = C.arms[i];
        if (!spec) continue;
        const a = st.arm[i];
        for (let f = 0; f < ARM_FIELDS.length; f++) if (spec.has[f]) a[ARM_FIELDS[f]] = lerp(a[ARM_FIELDS[f]], spec.num[f], w);
        if (spec.hand) for (let m = 0; m < 3; m++) a.hand[m] = lerp(a.hand[m], spec.hand[m], w);
        a.viaW *= 1 - w;
        const r = spec.reach;
        if (!r) continue;
        const slot = a.carry[k];
        slot.w = w * r.w;
        slot.frame = ride ? FR_CHEST : r.frame;
        vcopy(v3a, ride ? r.rideAt : r.at);
        vcopy(v3b, ride ? r.ridePole : r.pole);
        if (j > 0) {
          // The jolt: turn about the frame's x axis through the middle, then back toward the body.
          const dy = v3a[1] - mid[1], dz = v3a[2] - mid[2];
          vset(v3a, v3a[0], mid[1] + dy * cs - dz * sn, mid[2] + dy * sn + dz * cs - C.jolt.back * j);
          vset(v3b, v3b[0], v3b[1] * cs - v3b[2] * sn, v3b[1] * sn + v3b[2] * cs);
        }
        vcopy(slot.at, v3a);
        vcopy(slot.pole, v3b);
      }
      for (let m = 0; m < C.act.length; m++) st.act[C.act[m][0]] = lerp(st.act[C.act[m][0]], C.act[m][1], w);
    }
  }
  /** Sample a clip with the carry weights (or none): the set's sample and the kit's. */
  function sampleClip(name, t, pose, weights) {
    const c = clips[name];
    const tt = c.loop ? t - Math.floor(t / c.duration) * c.duration : clamp(t, 0, c.duration);
    const pc = ctxClip, pt = ctxT, pw = ctxW;
    ctxClip = c;
    ctxT = tt;
    ctxW = weights;
    c.run(tt, pose);
    ctxClip = pc;
    ctxT = pt;
    ctxW = pw;
    return pose;
  }

  // How far the head sinks below standing in the jump's crouch and the landing's squash (`dip`).
  {
    const pose = makePose(), fk = makeFK(), v = [0, 0, 0], pts = head ? [head.low, head.front] : [[0, 0, 0]];
    const headAt = (c, t) => {
      poseFK(rig, c.run(t, pose), fk);
      let y = Infinity;
      for (const p of pts) y = Math.min(y, fk.pos[B.Head][1] + qrot(v, fk.rot[B.Head], p)[1]);
      return y;
    };
    const stand = headAt(clips.idle, 0);
    for (const c of [clips.jump, clips.land]) {
      let low = stand;
      for (let n = 0; n <= 40; n++) low = Math.min(low, headAt(c, (c.duration * n) / 40));
      c.dip = stand - low;
    }
  }

  const names = Object.keys(clips);
  return {
    rig, profile: P, names, clips,
    /** The profile's carry layers, in the order of the weights sample() takes. */
    carries: carryNames,
    get: (name) => clips[name],
    /**
     * Fill `pose` with clip `name` at time t (seconds). Loops wrap; one-shots hold their ends.
     * `weights` (optional, by `carries`) lays the carry layers over the clips they apply to.
     */
    sample: (name, t, pose, weights = null) => sampleClip(name, t, pose, weights),
  };
}
