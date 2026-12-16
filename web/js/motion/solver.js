// Turns MediaPipe pose landmarks into joint rotations on the humanoid rig (skeleton.js).
//
// Input per frame: MediaPipe "world landmarks" (33 points, metres, origin between the hips,
// x right / y down / z away-from-camera negative) plus normalised image landmarks.
// Output per frame: a local rotation for each of the 22 bones and a Hips position.
//
// How each part is solved (all rotations are relative to the T-pose rest, which is identity):
//  - Hips: hip line (left→right) and the hips→shoulders "up" line.
//  - Spine: from the hips' orientation to the chest's (shoulder line), spread over 3 bones.
//  - Neck/Head: head orientation from the ears (side) and nose (forward).
//  - Arms/legs: the upper bone points at the middle joint; its TWIST comes from the plane the
//    elbow/knee bends in (they're hinges), remembered from frame to frame while the limb is nearly
//    straight (no reliable plane). The lower bone then bends to point at the end joint.
//  - Hands: wrist→knuckles direction and the index→pinky line; half the twist goes to the forearm.
//  - Feet: heel→toe and heel→ankle.
//
// Only what the camera sees is animated (opts.visibleOnly, on by default): a body part whose
// landmarks are out of frame or not confidently visible holds a relaxed neutral pose (legs
// straight, arms resting at the sides, head level) instead of following MediaPipe's guess.
// Short dropouts are bridged, and parts ease in and out of view rather than snapping.

import {
  add, angle, cross, dot, length, mid, normalize, qangle, qconj, qfromAxes, qfromAxisAngle,
  qfromUnitVectors, qmul, qnormalize, qpow, qrotate, qslerp, qtwist, scale, sub,
} from "./math.js";
import { fillGaps, predictTrack, smoothFit, smoothTrack, splineMu } from "./filters.js";
import { liftDepth } from "./depth.js";
import { limitFrames } from "./limits.js";
import { BONE_INDEX, BONE_NAMES, BONES, OFFSETS, PARENT_INDEX, REST_HIPS_HEIGHT, REST_POSITIONS, endSitePosition, forwardKinematics } from "./skeleton.js";

/** MediaPipe pose landmark indices. */
export const LM = {
  NOSE: 0, LEFT_EAR: 7, RIGHT_EAR: 8,
  LEFT_SHOULDER: 11, RIGHT_SHOULDER: 12, LEFT_ELBOW: 13, RIGHT_ELBOW: 14,
  LEFT_WRIST: 15, RIGHT_WRIST: 16, LEFT_PINKY: 17, RIGHT_PINKY: 18, LEFT_INDEX: 19, RIGHT_INDEX: 20,
  LEFT_HIP: 23, RIGHT_HIP: 24, LEFT_KNEE: 25, RIGHT_KNEE: 26, LEFT_ANKLE: 27, RIGHT_ANKLE: 28,
  LEFT_HEEL: 29, RIGHT_HEEL: 30, LEFT_FOOT_INDEX: 31, RIGHT_FOOT_INDEX: 32,
};
export const LANDMARK_COUNT = 33;

/** The nose sits below the ear line: a neutral head would read as pitched down by this (rad). */
export const HEAD_PITCH_OFFSET = 0.25;
/** Landmarks below this visibility are treated as missing and filled from neighbouring frames. */
export const MIN_VISIBILITY = 0.5;
/**
 * A body landmark inside the picture but hidden behind the body (a kneeling shin seen from the
 * front, the far arm side-on) still counts as seen down to this visibility: the detector's guess
 * for it is good (much better than a neutral pose, measured in tools/accuracy_bench.mjs). The
 * face keeps MIN_VISIBILITY: its guess from behind the head is poor.
 */
export const HIDDEN_VISIBILITY = 0.25;

/** MediaPipe world coordinates → rig coordinates (Y up, character facing the camera = +Z). */
export const fromMediaPipe = (p) => [p[0], -p[1], -p[2]];

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Rotation mapping a (primary, hint) frame onto another: e.g. rest bone axis + bend axis. */
function mapFrame(restPrimary, restHint, primary, hint) {
  const from = qfromAxes("x", restPrimary, "y", restHint);
  const to = qfromAxes("x", primary, "y", hint);
  return qmul(to, qconj(from));
}

/** How much of the hinge seen this frame is taken, by how bent the limb is (rad): almost nothing
 *  when nearly straight (its plane is noise), all of it from 25°. */
const hingeTrust = (bend) => smoothstep(3 * DEGREE, 25 * DEGREE, bend);
/** Each frame the remembered hinge turns this share of the way back toward the natural one (no
 *  information for a long time: back to the natural default). */
const HINGE_RELAX = 0.01;
/** How fast the hinge may turn (rad/s): about the fastest a real thigh or upper arm twists. */
const HINGE_SPEED = 720 * (Math.PI / 180);

/** The signed angle from a to b about `axis` (both perpendicular to it). */
const angleAbout = (a, b, axis) => Math.atan2(dot(cross(a, b), axis), dot(a, b));

/**
 * Solve a two-bone limb (upper arm + forearm, or thigh + shin).
 * `parentW` world rotation of the parent bone; `restDir` the limb's rest direction; `restHinge`
 * the hinge axis in rest (cross of the rest direction and the rest bend direction).
 *
 * The upper bone's twist comes from the hinge: the axis the elbow or knee bends about. A nearly
 * straight limb has no reliable plane, so the hinge is remembered from frame to frame (`mem`,
 * carried along as the limb swings) and turns toward what is seen only as far as the bend makes
 * it trustworthy. `natural` is the hinge a relaxed limb pointing this way would have (the knee
 * bending backward, the elbow forward), weighted by `naturalWeight`: a bend the other way is read
 * as the joint past straight, not as the limb turned half a turn (the memory breaks the tie when
 * the bend is sideways). So the thigh or upper arm no longer spins whenever the knee or elbow
 * straightens and bends again.
 */
function solveLimb(parentW, restDir, restHinge, a, b, c, mem = null, natural = null, naturalWeight = 1, maxTurn = Infinity) {
  const dA = normalize(sub(b, a));
  const dB = normalize(sub(c, b));
  const swing = qmul(qfromUnitVectors(normalize(qrotate(parentW, restDir)), dA), parentW);
  const bend = angle(dA, dB);
  const ortho = (v) => {
    const p = sub(v, scale(dA, dot(v, dA)));
    const l = length(p);
    return l > 1e-6 ? scale(p, 1 / l) : null;
  };
  const nat = (natural && ortho(natural)) || qrotate(swing, restHinge);
  // What the hinge was, carried along with the limb's swing since the last frame, and eased back
  // toward the natural hinge a little.
  let hinge = mem?.h ? ortho(qrotate(qfromUnitVectors(mem.dA, dA), mem.h)) : null;
  const first = !hinge;
  if (first) hinge = nat;
  else hinge = qrotate(qfromAxisAngle(dA, HINGE_RELAX * naturalWeight * angleAbout(hinge, nat, dA)), hinge);
  const seen = cross(dA, dB);
  if (length(seen) > 1e-6) {
    let h = normalize(seen);
    // A small bend the unnatural way is the joint past straight (the joint limits deal with it),
    // not the limb turned half a turn; the memory breaks the tie for a sideways bend. A big bend's
    // plane is believed as it is.
    const natural = naturalWeight * (1 - smoothstep(30 * DEGREE, 60 * DEGREE, bend));
    if (bend < 60 * DEGREE && natural * dot(h, nat) + 0.7 * dot(h, hinge) < 0) h = scale(h, -1);
    // While the bend is small, no bone twists faster than HINGE_SPEED: a change of reading turns
    // it over a few frames. A big bend's plane is followed at once (lagging behind it would leave
    // the elbow or knee looking bent backward).
    let turn = hingeTrust(bend) * angleAbout(hinge, h, dA);
    const cap = maxTurn + Math.PI * smoothstep(40 * DEGREE, 70 * DEGREE, bend);
    if (!first) turn = Math.max(-cap, Math.min(cap, turn));
    hinge = qrotate(qfromAxisAngle(dA, turn), hinge);
  }
  if (mem) {
    mem.h = hinge;
    mem.dA = dA;
  }
  const upper = mapFrame(restDir, restHinge, dA, hinge);
  const lower = qmul(qfromUnitVectors(normalize(qrotate(upper, restDir)), dB), upper);
  return [upper, lower];
}

/**
 * Solve one frame. `P` = 33 landmark positions in rig coordinates (no nulls).
 * Returns local rotations, one per bone (BONES order).
 */
export function solveFrame(P, state = null) {
  const W = new Array(BONES.length);
  const forearmTwist = {};
  const set = (name, q) => (W[BONE_INDEX[name]] = qnormalize(q));
  const get = (name) => W[BONE_INDEX[name]];

  const midHip = mid(P[LM.LEFT_HIP], P[LM.RIGHT_HIP]);
  const midSh = mid(P[LM.LEFT_SHOULDER], P[LM.RIGHT_SHOULDER]);
  const up = sub(midSh, midHip);
  const hips = qfromAxes("x", sub(P[LM.LEFT_HIP], P[LM.RIGHT_HIP]), "y", up);
  const shoulderLine = sub(P[LM.LEFT_SHOULDER], P[LM.RIGHT_SHOULDER]);
  let chest = qfromAxes("x", shoulderLine, "y", up);
  // The hips→shoulders line is a chord across the curved spine, not the chest's own up axis:
  // with a bent back the chest is turned further. Correct it until the rig's spine (bend spread
  // over 3 bones) puts the shoulders where the landmarks are. Converges in a few steps.
  for (let k = 0; k < 4; k++) {
    const sp = qslerp(hips, chest, 1 / 3);
    const sp1 = qslerp(hips, chest, 2 / 3);
    let pos = qrotate(hips, [0, 0.05 + OFFSETS[1][1], 0]);           // mid-hip → Spine joint
    pos = add(pos, qrotate(sp, OFFSETS[2]));
    pos = add(pos, qrotate(sp1, OFFSETS[3]));
    pos = add(pos, qrotate(chest, [0, OFFSETS[6][1], 0]));          // Spine2 → shoulder line
    const fix = qfromUnitVectors(normalize(pos), normalize(up));
    chest = qfromAxes("x", shoulderLine, "y", qrotate(qmul(fix, chest), [0, 1, 0]));
  }
  set("Hips", hips);
  set("Spine", qslerp(hips, chest, 1 / 3));
  set("Spine1", qslerp(hips, chest, 2 / 3));
  set("Spine2", chest);

  const midEar = mid(P[LM.LEFT_EAR], P[LM.RIGHT_EAR]);
  let head = qfromAxes("x", sub(P[LM.LEFT_EAR], P[LM.RIGHT_EAR]), "z", sub(P[LM.NOSE], midEar));
  head = qmul(head, qfromAxisAngle([1, 0, 0], -HEAD_PITCH_OFFSET));
  set("Neck", qslerp(chest, head, 0.5));
  set("Head", head);

  for (const side of ["Left", "Right"]) {
    const L = side === "Left";
    const s = L ? 1 : -1;
    const i = (left, right) => P[L ? left : right];
    set(`${side}Shoulder`, chest);
    // Arm: rest along ±X; the elbow bends forward (+Z) → hinge = restDir × +Z.
    const armDir = [s, 0, 0];
    const hinges = state ? (state.hinge ||= {}) : null;
    const maxTurn = HINGE_SPEED / (state?.fps || 30);
    // The elbow's natural hinge: hanging, it bends forward; pointing elsewhere, as a hanging arm
    // swung there (the forearm folds up from an arm held out in front). Overhead that says little.
    const shoulderPt = i(LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER), elbowPt = i(LM.LEFT_ELBOW, LM.RIGHT_ELBOW);
    const upperDir = normalize(sub(elbowPt, shoulderPt));
    const down = qrotate(chest, [0, -1, 0]);
    const elbowNatural = qrotate(qfromUnitVectors(down, upperDir), qrotate(chest, [-1, 0, 0]));
    const raised = Math.asin(Math.max(-1, Math.min(1, -dot(upperDir, down))));
    const [upperArm, foreArm] = solveLimb(chest, armDir, cross(armDir, [0, 0, 1]),
      shoulderPt, elbowPt, i(LM.LEFT_WRIST, LM.RIGHT_WRIST),
      hinges ? (hinges[`${side}Arm`] ||= {}) : null, elbowNatural, 1 - smoothstep(50 * DEGREE, 80 * DEGREE, raised), maxTurn);
    // Hand: points at the knuckles; thumb side (index→pinky reversed) faces +Z in the T-pose.
    const wrist = i(LM.LEFT_WRIST, LM.RIGHT_WRIST);
    const knuckles = mid(i(LM.LEFT_INDEX, LM.RIGHT_INDEX), i(LM.LEFT_PINKY, LM.RIGHT_PINKY));
    const hand = mapFrame(armDir, [0, 0, 1], sub(knuckles, wrist), sub(i(LM.LEFT_INDEX, LM.RIGHT_INDEX), i(LM.LEFT_PINKY, LM.RIGHT_PINKY)));
    // A real wrist can't bend or twist arbitrarily: keep the hand within its range relative to
    // the forearm (stops flips when the small hand landmarks are noisy).
    const handRel = clampRotation(qmul(qconj(foreArm), hand), WRIST_LIMITS);
    const handW = qmul(foreArm, handRel);
    // Give the forearm half of the wrist twist (like a real forearm), keeping the hand's world rotation.
    // The twist angle is unwrapped against the previous frame: +179° and −179° are the same hand
    // but would give the forearm opposite halves, a 180° spin in one frame.
    const tw = qtwist(handRel, armDir);
    let theta = 2 * Math.atan2(dot([tw[0], tw[1], tw[2]], armDir), tw[3]);
    theta = Math.atan2(Math.sin(theta), Math.cos(theta));
    const prev = state?.twist?.[side];
    if (prev !== undefined) theta += 2 * Math.PI * Math.round((prev - theta) / (2 * Math.PI));
    if (state) (state.twist ||= {})[side] = theta;
    const halfTwist = qfromAxisAngle(armDir, theta / 2);
    forearmTwist[side] = halfTwist;
    set(`${side}Arm`, upperArm);
    set(`${side}ForeArm`, qmul(foreArm, halfTwist));
    set(`${side}Hand`, handW);
    // Leg: rest straight down; the knee bends backward (−Z) → hinge = (−Y) × (−Z) = +X.
    const legDir = [0, -1, 0];
    const [thigh, shin] = solveLimb(hips, legDir, cross(legDir, [0, 0, -1]),
      i(LM.LEFT_HIP, LM.RIGHT_HIP), i(LM.LEFT_KNEE, LM.RIGHT_KNEE), i(LM.LEFT_ANKLE, LM.RIGHT_ANKLE),
      hinges ? (hinges[`${side}Leg`] ||= {}) : null, null, 1, maxTurn);
    set(`${side}UpLeg`, thigh);
    set(`${side}Leg`, shin);
    const heel = i(LM.LEFT_HEEL, LM.RIGHT_HEEL);
    const footRaw = qfromAxes("z", sub(i(LM.LEFT_FOOT_INDEX, LM.RIGHT_FOOT_INDEX), heel), "y", sub(i(LM.LEFT_ANKLE, LM.RIGHT_ANKLE), heel));
    const foot = qmul(shin, clampRotation(qmul(qconj(shin), footRaw), ANKLE_LIMITS)); // ankle range
    set(`${side}Foot`, foot);
    set(`${side}ToeBase`, foot);
  }

  // World → local: local = parentWorld⁻¹ · world.
  const local = W.map((w, b) => (PARENT_INDEX[b] < 0 ? w : qnormalize(qmul(qconj(W[PARENT_INDEX[b]]), w))));
  local.forearmTwist = forearmTwist; // the share of the wrist twist each forearm took (see applyVisibility)
  return local;
}

const DEGREE = Math.PI / 180;
/** Joint ranges as rotation-vector limits per rest axis [min, max] (radians). */
const WRIST_LIMITS = [[-Math.PI, Math.PI], [-35 * DEGREE, 35 * DEGREE], [-80 * DEGREE, 80 * DEGREE]]; // twist (kept continuous instead), side to side, up/down
const ANKLE_LIMITS = [[-50 * DEGREE, 55 * DEGREE], [-30 * DEGREE, 30 * DEGREE], [-30 * DEGREE, 30 * DEGREE]]; // toes up/down, turn, roll

/** Keep a rotation within per-axis limits (rotation-vector components, in its parent's frame). */
export function clampRotation(q, limits) {
  let [x, y, z, w] = q[3] < 0 ? q.map((v) => -v) : q;
  const s = Math.hypot(x, y, z);
  if (s < 1e-9) return [0, 0, 0, 1];
  const ang = 2 * Math.atan2(s, w);
  const rv = [x / s * ang, y / s * ang, z / s * ang];
  const c = rv.map((v, i) => Math.min(limits[i][1], Math.max(limits[i][0], v)));
  if (c.every((v, i) => v === rv[i])) return [x, y, z, w];
  const a = Math.hypot(c[0], c[1], c[2]);
  if (a < 1e-9) return [0, 0, 0, 1];
  return qfromAxisAngle([c[0] / a, c[1] / a, c[2] / a], a);
}

/**
 * Remove one- to three-frame glitches in each bone's rotation: a stretch that jumps away and
 * comes straight back (far more than the motion around it) is replaced by a smooth blend.
 */
export function despikeRotations(local, maxSpan = 3) {
  const n = local.length;
  const bones = local[0]?.length || 0;
  let fixed = 0;
  for (let b = 0; b < bones; b++) {
    for (let span = 1; span <= maxSpan; span++) {
      for (let a = 0; a + span + 1 < n; a++) {
        const e = a + span + 1;
        const qa = local[a][b];
        const qe = local[e][b];
        const across = qangle(qa, qe);
        let away = Infinity;
        for (let f = a + 1; f < e; f++) away = Math.min(away, Math.max(qangle(local[f][b], qa), qangle(local[f][b], qe)));
        if (away > Math.max(25 * DEGREE, 3 * across)) {
          for (let f = a + 1; f < e; f++) local[f][b] = qslerp(qa, qe, (f - a) / (e - a));
          fixed++;
        }
      }
    }
  }
  return fixed;
}

/**
 * Hands and feet are turned by a few small landmarks (knuckles, heel, toes) a few centimetres
 * apart, so a little noise in them is a lot of rotation: the hands especially flicker even when
 * the positions are smooth. After solving, their rotations (relative to the forearm or shin) are
 * smoothed once more, slightly more strongly than the landmarks, and so is the forearms' twist
 * about their own axis (it comes from the hands; the hands keep their world rotation). None of
 * this moves a joint, so the body's motion is unchanged. Measured in tools/accuracy_bench.mjs
 * (rotation jitter of the hands drops about 3×, the feet's about 20%, with no loss of accuracy).
 */
export function smoothEnds(local, fps, smoothing) {
  if (local.length < 3) return;
  const B = BONE_INDEX;
  const amount = Math.min(1, smoothing + 0.1);
  // Forearm twist: one angle per frame, unwrapped, smoothed; the hand takes back the change.
  for (const side of ["Left", "Right"]) {
    const axis = [side === "Left" ? 1 : -1, 0, 0];
    const fa = B[`${side}ForeArm`], hand = B[`${side}Hand`];
    let prev = null;
    const ang = local.map((q) => {
      const tw = qtwist(q[fa], axis);
      let th = 2 * Math.atan2(dot([tw[0], tw[1], tw[2]], axis), tw[3]);
      th = Math.atan2(Math.sin(th), Math.cos(th));
      if (prev !== null) th += 2 * Math.PI * Math.round((prev - th) / (2 * Math.PI));
      prev = th;
      return [th, 0, 0];
    });
    const sm = predictTrack(ang, fps, smoothing, { sigma: 0.05 }).track;
    local.forEach((q, f) => {
      const fix = qfromAxisAngle(axis, sm[f][0] - ang[f][0]);
      q[fa] = qnormalize(qmul(q[fa], fix));
      q[hand] = qnormalize(qmul(qconj(fix), q[hand]));
      if (q.forearmTwist?.[side]) q.forearmTwist[side] = qmul(q.forearmTwist[side], fix); // the forearm's share (applyVisibility)
    });
  }
  // Hands and feet: their local rotations as rotation vectors (relative to the first frame; past
  // 180° the vector is continued the long way round, so it never jumps).
  smoothRotations(local, fps, amount, [B.LeftHand, B.RightHand, B.LeftFoot, B.RightFoot, B.LeftToeBase, B.RightToeBase], 0.02);
}

/** The bones smoothBody smooths: the torso, more strongly, and the rest but the hands, feet and toes
 *  (smoothEnds does those). */
const TORSO_BONES = ["Hips", "Spine", "Spine1", "Spine2"].map((n) => BONE_INDEX[n]);
const LIMB_BONES = ["Neck", "Head", "LeftShoulder", "RightShoulder", "LeftArm", "RightArm",
  "LeftForeArm", "RightForeArm", "LeftUpLeg", "RightUpLeg", "LeftLeg", "RightLeg"].map((n) => BONE_INDEX[n]);

/** Each listed bone's local rotation smoothed through the clip (predictTrack on its rotation
 *  vector relative to the first frame, continued the long way round past 180° so it never jumps). */
export function smoothRotations(local, fps, amount, bones, sigma = 0.02) {
  for (const b of bones) {
    const ref = local[0][b];
    let prev = [0, 0, 0];
    const rv = local.map((q) => {
      let r = qmul(qconj(ref), q[b]);
      if (r[3] < 0) r = r.map((v) => -v);
      const s = Math.hypot(r[0], r[1], r[2]);
      const a = 2 * Math.atan2(s, r[3]);
      let v = s < 1e-9 ? [0, 0, 0] : [(r[0] / s) * a, (r[1] / s) * a, (r[2] / s) * a];
      if (s > 1e-9) {
        const alt = scale(v, 1 - (2 * Math.PI) / a); // the same rotation, the other way round
        if (length(sub(alt, prev)) < length(sub(v, prev))) v = alt;
      }
      prev = v;
      return v;
    });
    const sm = predictTrack(rv, fps, amount, { sigma }).track;
    local.forEach((q, f) => {
      const v = sm[f];
      const a = Math.hypot(v[0], v[1], v[2]);
      q[b] = qnormalize(qmul(ref, a < 1e-9 ? [0, 0, 0, 1] : qfromAxisAngle([v[0] / a, v[1] / a, v[2] / a], a)));
    });
  }
}

/** Height of the lowest point of the soles above the hips' level, from an FK pose (m). */
export function lowestSole(fk) {
  const pts = [];
  for (const side of ["Left", "Right"]) {
    pts.push(fk.pos[BONE_INDEX[`${side}Foot`]][1] - 0.05); // heel under the ankle
    pts.push(fk.pos[BONE_INDEX[`${side}ToeBase`]][1] - 0.01);
    pts.push(endSitePosition(fk, `${side}ToeBase`)[1] - 0.01);
  }
  return Math.min(...pts);
}

/** The four limbs as [upper joint, middle joint, end joint] landmark indices, and the limb's
 *  full length relative to the torso (shoulders→hips) on the rig: legs ≈ 1.73, arms ≈ 1.1. */
const RIG_TORSO = OFFSETS[1][1] + OFFSETS[2][1] + OFFSETS[3][1] + OFFSETS[6][1] + 0.05;
const LEG_RATIO = (0.43 + 0.42) / RIG_TORSO;
const ARM_RATIO = (0.28 + 0.26) / RIG_TORSO;
const LIMBS = [
  [LM.LEFT_HIP, LM.LEFT_KNEE, LM.LEFT_ANKLE, LEG_RATIO], [LM.RIGHT_HIP, LM.RIGHT_KNEE, LM.RIGHT_ANKLE, LEG_RATIO],
  [LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST, ARM_RATIO], [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST, ARM_RATIO],
];

/**
 * Depth is the least reliable part of the detector's 3D output: on straight legs and arms it
 * typically invents a 20–35° bend toward or away from the camera. The 2D image is more
 * trustworthy, so where a limb looks straight in the image, isn't strongly foreshortened, and the
 * 3D bend is only moderate, we pull the middle joint back onto the straight line.
 * Real bends survive: seen from the side they aren't straight in 2D; seen from the front, a squat
 * or punch shows up as a large 3D bend (60°+) and/or a foreshortened limb.
 * Modifies the rig-space tracks in place.
 */
function straightenLimbs(frames, tracks, aspect) {
  const img = (f, k) => [frames[f].image[k][0] * aspect, frames[f].image[k][1]];
  const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  for (const [ia, ib, ic, ratio] of LIMBS) {
    // Limb extent in the image relative to the torso, per frame. "Full length" is the longest
    // the limb looks in this clip, but never less than 70% of the rig's proportions (people and
    // camera heights vary a lot), so strongly foreshortened limbs are never "full length".
    const extent = frames.map((fr, f) => {
      if (!fr.image) return NaN;
      const torso = d2(mid(img(f, LM.LEFT_SHOULDER), img(f, LM.RIGHT_SHOULDER)), mid(img(f, LM.LEFT_HIP), img(f, LM.RIGHT_HIP)));
      return torso > 1e-6 ? d2(img(f, ia), img(f, ic)) / torso : NaN;
    });
    const full = Math.max(percentile(extent, 0.9), 0.7 * ratio);
    if (!(full > 0)) continue;
    for (let f = 0; f < frames.length; f++) {
      const A = tracks[ia][f];
      const B = tracks[ib][f];
      const C = tracks[ic][f];
      if (!A || !B || !C || !frames[f].image) continue;
      const a2 = img(f, ia);
      const b2 = img(f, ib);
      const c2 = img(f, ic);
      const collinear = d2(a2, c2) / Math.max(1e-9, d2(a2, b2) + d2(b2, c2)); // 1 = straight in 2D
      const fullness = extent[f] / full;                                       // 1 = not foreshortened
      const bend3D = angle(sub(B, A), sub(C, B));                              // rad
      const w = smoothstep(0.965, 0.995, collinear) * smoothstep(0.85, 0.95, fullness) * (1 - smoothstep(0.7, 1.05, bend3D));
      if (w <= 0) continue;
      const ac = sub(C, A);
      const t = Math.min(1, Math.max(0, dot(sub(B, A), ac) / Math.max(1e-9, dot(ac, ac))));
      const onLine = add(A, scale(ac, t));
      tracks[ib][f] = add(B, scale(sub(onLine, B), w));
    }
  }
}

const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
const percentile = (xs, p) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0;
};

/**
 * Solve a whole take.
 * @param {object} take  { fps, aspect (width/height), frames: [{ world: [[x,y,z]...]|null,
 *                         image: [[x,y]...]|null, vis: [..]|null }] }
 * @param {object} opts  { smoothing 0..1, root: "inplace" | "track", start, end (frame range),
 *                         place: also return clip.place = { x[], z[] }, the hips' position in the
 *                         camera's view (metres, camera at the origin looking along −z) }
 * @returns {{ fps, frameCount, local: number[][][], root: number[][], stats, place? }}
 */
export function solveTake(take, opts = {}) {
  const smoothing = opts.smoothing ?? 0.5;
  const rootMode = opts.root ?? "inplace";
  const start = Math.max(0, opts.start ?? 0);
  const end = Math.min(take.frames.length, opts.end ?? take.frames.length);
  // Glitch rejection and depth (the slow part) don't depend on the editor's settings: done once
  // per take over the whole clip, then trimmed.
  const prep = prepareTake(take, opts);
  const frames = prep.frames.slice(start, end);
  const n = frames.length;
  const flips = prep.flips.filter((i) => i >= start && i < end);
  if (n === 0) return { fps: take.fps, frameCount: 0, local: [], root: [], stats: { detected: 0 } };

  // 1. One track per landmark, in rig coordinates.
  const aspect = take.aspect || 1;
  const seenTracks = [];
  for (let k = 0; k < LANDMARK_COUNT; k++) seenTracks.push(frames.map((f) => (landmarkSeen(f, k) ? fromMediaPipe(f.world[k]) : null)));
  let worstGap = 0;
  for (let k = 0; k < LANDMARK_COUNT; k++) worstGap = Math.max(worstGap, fillGaps(seenTracks[k]).longestGap);
  const tracks = [];
  let rejected = 0;
  if (opts.predictor !== false) {
    // Every detection is used, weighted by how sure the detector was (faint or out-of-picture
    // points count for very little), and a Kalman filter + smoother predicts through gaps and
    // rejects glitches (filters.js predictTrack).
    // Depth is rebuilt from the picture (depth.js) unless opts.depth === false (the detector's 3D).
    let raw = [];
    if (prep.lifted) raw = prep.lifted.map((t) => t.slice(start, end));
    else for (let k = 0; k < LANDMARK_COUNT; k++) raw.push(frames.map((f) => (f.world ? fromMediaPipe(f.world[k]) : null)));
    // (With depth from the picture, straight limbs are straightened there, by their real length.)
    if (opts.straighten !== false && opts.depth === false) straightenLimbs(frames, raw, aspect);
    for (let k = 0; k < LANDMARK_COUNT; k++) {
      const conf = frames.map((f) => landmarkConfidence(f, k));
      const r = predictTrack(raw[k], take.fps, smoothing, { conf, tune: opts.tune });
      rejected += r.rejected;
      tracks.push(r.track);
    }
  } else {
    // Previous method: drop unseen points, fill gaps with straight lines, One Euro smoothing.
    const raw = seenTracks.map((t) => t.slice());
    for (let k = 0; k < LANDMARK_COUNT; k++) {
      if (raw[k].every((p) => !p)) raw[k] = frames.map((f) => (f.world ? fromMediaPipe(f.world[k]) : null));
    }
    if (opts.straighten !== false) straightenLimbs(frames, raw, aspect);
    for (let k = 0; k < LANDMARK_COUNT; k++) tracks.push(smoothTrack(fillGaps(raw[k]).track, take.fps, smoothing));
  }
  const detected = frames.filter((f) => f.world).length;
  if (detected === 0) return { fps: take.fps, frameCount: 0, local: [], root: [], stats: { detected: 0 } };
  if (opts.shinPrior !== false) guessHiddenShins(frames, tracks, take.fps);

  // 2. Solve every frame; keep quaternions in a consistent hemisphere frame to frame.
  const local = [];
  const state = { fps: take.fps }; // carried frame to frame (continuous wrist twist, remembered hinges)
  for (let f = 0; f < n; f++) {
    const P = tracks.map((t) => t[f]);
    let q = null;
    try {
      if (P.every((p) => p && p.every(Number.isFinite))) q = solveFrame(P, state);
    } catch {
      q = null;
    }
    // Never leave a hole: an unsolvable frame holds the previous pose (or the rest pose).
    if (!q || q.some((r) => !r.every(Number.isFinite))) q = f > 0 ? local[f - 1].map((r) => r.slice()) : BONE_NAMES.map(() => [0, 0, 0, 1]);
    if (f > 0) {
      for (let b = 0; b < q.length; b++) {
        const p = local[f - 1][b];
        if (p[0] * q[b][0] + p[1] * q[b][1] + p[2] * q[b][2] + p[3] * q[b][3] < 0) q[b] = q[b].map((v) => -v);
      }
    }
    local.push(q);
  }

  // Rotation glitches the position filter can't see (e.g. a hand flipping for a frame).
  const despiked = opts.predictor !== false ? despikeRotations(local) : 0;

  // 3. Parts out of view hold a neutral pose (blended in and out over a few frames).
  const parts = partVisibility(frames, take.fps);
  if (opts.visibleOnly !== false) applyVisibility(local, parts);

  // Human joint limits (settings.humanLimits): a depth misread can't bend a knee backward or
  // twist a forearm past what the bones allow. Before the root, so the soles are measured on the
  // final pose.
  const limited = opts.humanLimits ? limitFrames(local) : 0;

  // Last, the rotations themselves are smoothed once more: what the limits and the visibility
  // blends changed, and what the remembered hinges turned, can leave small kinks the landmark
  // filter never saw (smoothBody: the limbs at about 2 Hz at the default smoothing; the pelvis and
  // spine, which never move fast but rock with depth noise, at about 0.8 Hz; then smoothEnds on
  // the hands and feet). Measured in tools/accuracy_bench.mjs: steadier and no less accurate.
  if (opts.predictor !== false && opts.smoothBody !== false) {
    smoothRotations(local, take.fps, Math.min(1, smoothing + 0.2), TORSO_BONES, 0.02);
    smoothRotations(local, take.fps, Math.max(0, smoothing - 0.2), LIMB_BONES, 0.02);
  }
  if (opts.predictor !== false && opts.smoothEnds !== false) smoothEnds(local, take.fps, smoothing);

  // 4. Root (Hips) position.
  // The lowest point of the feet switches from one foot to the other at every step, a sharp corner
  // that jolted the hips up or down: smoothed lightly (a 0.2 s spline), so the feet still meet the
  // floor within a few millimetres.
  const rawSoles = local.map((q) => lowestSole(forwardKinematics(q, [0, REST_HIPS_HEIGHT, 0])));
  const soles = opts.predictor !== false ? smoothFit(rawSoles, rawSoles.map(() => 1), splineMu(take.fps, 0.2)) : rawSoles;
  const root = [];
  let place = null; // where the person stands in the camera's view (several people: their scene)
  if (rootMode === "track" || opts.place) {
    // Follow the hips across the image (the shoulders when the hips are out of view). Image
    // units → metres from a body length seen in the image versus the same length on the rig
    // (legs when visible, else the torso, else the shoulder width), so any size of person fits.
    const img = (f, k) => [f.image[k][0] * aspect, f.image[k][1]];
    const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const seenAll = (ks) => frames.map((f) => !!f.image && ks.every((k) => landmarkSeen(f, k)));
    const share = (ok) => ok.filter(Boolean).length / n;
    const hipsOK = seenAll([LM.LEFT_HIP, LM.RIGHT_HIP]);
    const legsOK = seenAll([LM.LEFT_HIP, LM.RIGHT_HIP, LM.LEFT_ANKLE, LM.RIGHT_ANKLE]);
    const torsoOK = seenAll([LM.LEFT_HIP, LM.RIGHT_HIP, LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER]);
    const anchor = share(hipsOK) >= 0.5 ? [LM.LEFT_HIP, LM.RIGHT_HIP] : [LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER];
    const anchorImg = frames.map((f) => (f.image ? [...mid(img(f, anchor[0]), img(f, anchor[1])), 0] : null));
    const R = REST_POSITIONS;
    const B = BONE_INDEX;
    let measure;
    let rigLength;
    if (share(legsOK) >= 0.5) {
      measure = frames.map((f, i) => (legsOK[i] ? (d2(img(f, LM.LEFT_HIP), img(f, LM.LEFT_ANKLE)) + d2(img(f, LM.RIGHT_HIP), img(f, LM.RIGHT_ANKLE))) / 2 : NaN));
      rigLength = R[B.LeftUpLeg][1] - R[B.LeftFoot][1];
    } else if (share(torsoOK) >= 0.5) {
      measure = frames.map((f, i) => (torsoOK[i] ? d2(mid(img(f, LM.LEFT_HIP), img(f, LM.RIGHT_HIP)), mid(img(f, LM.LEFT_SHOULDER), img(f, LM.RIGHT_SHOULDER))) : NaN));
      rigLength = R[B.LeftArm][1] - R[B.LeftUpLeg][1];
    } else {
      measure = frames.map((f) => (f.image ? d2(img(f, LM.LEFT_SHOULDER), img(f, LM.RIGHT_SHOULDER)) : NaN));
      rigLength = R[B.LeftArm][0] - R[B.RightArm][0];
    }
    // Perspective: how big the person looks gives their distance from the camera (a phone's
    // main camera sees about 66° across its long side), so walking toward or away from the
    // camera moves the character in depth instead of up and down, and sideways travel is scaled
    // by the distance at each moment.
    const focal = Math.max(aspect, 1) / 2 / Math.tan(33 * DEGREE); // in image-height units
    const med = median(measure) || 1;
    const filled = measure.map((m) => (Number.isFinite(m) && m > 0 ? [Math.log(m), 0, 0] : null));
    const logM = filled.some(Boolean) ? predictTrack(filled, take.fps, Math.max(smoothing, 0.7), { sigma: 0.03 }).track.map((t) => t[0]) : frames.map(() => Math.log(med));
    let dist = logM.map((lm) => (rigLength * focal) / Math.exp(lm));
    // How the distance changes is better read from the whole body's size in the picture (depth.js;
    // legs change their picture size as they bend and step), kept at the same overall scale: the
    // one the legs give when they look longest (straight, not mid-stride).
    if (prep.lifted?.distance) {
      const body = prep.lifted.distance.slice(start, end);
      const k = percentile(body.map((d, f) => (measure[f] > 0 ? (rigLength * focal) / measure[f] / d : NaN)), 0.1);
      if (Number.isFinite(k) && k > 0) dist = body.map((d) => d * k);
    }
    const hips = opts.predictor !== false
      ? predictTrack(anchorImg, take.fps, Math.max(smoothing, 0.3), { sigma: 0.004 }).track
      : smoothTrack(fillGaps(anchorImg).track, take.fps, Math.max(smoothing, 0.3));
    const cx = aspect / 2;
    const worldX = hips.map((h, f) => ((h[0] - cx) * dist[f]) / focal);
    // Height: the feet rest on the floor (as in place), plus real jumps, read from the lowest
    // foot in the picture rising quickly above where it has been (slow drifts are perspective).
    const jump = new Array(n).fill(0);
    if (share(legsOK) >= 0.5) {
      const feetK = [LM.LEFT_ANKLE, LM.RIGHT_ANKLE, LM.LEFT_HEEL, LM.RIGHT_HEEL];
      const low = frames.map((f) => {
        const ys = feetK.filter((k) => f.image && landmarkSeen(f, k)).map((k) => f.image[k][1]);
        return ys.length ? Math.max(...ys) : null;
      });
      // How far a track rises above the chord between where it was shortly before and where it
      // is shortly after (a bump, in metres). Steady drifts, such as walking toward or away from
      // the camera, lie on the chord and don't count.
      const rise = (ys) => {
        const y = fillGaps(ys.map((v) => (v === null ? null : [v, 0, 0]))).track.map((t) => t?.[0] ?? 0);
        return y.map((v, f) => {
          let best = 0;
          for (const sec of [0.2, 0.3, 0.45]) {
            const r = Math.max(2, Math.round(take.fps * sec));
            if (f - r < 0 || f + r >= n) continue;
            best = Math.max(best, (((y[f - r] + y[f + r]) / 2 - v) * dist[f]) / focal);
          }
          return best;
        });
      };
      // A jump lifts the feet AND the hips; a walking step lifts one foot while the hips barely bob.
      const feetUp = rise(low);
      const hipsUp = rise(anchorImg.map((a) => (a ? a[1] : null)));
      for (let f = 0; f < n; f++) {
        const j = Math.min(feetUp[f], hipsUp[f]);
        jump[f] = Math.max(0, j - 0.03) * smoothstep(0.04, 0.07, j); // eased in: no step where it starts
      }
      // Smoothed (the rises are read from single frames): a one-frame blip while walking becomes
      // a few millimetres, a real jump keeps its arc.
      jump.splice(0, n, ...smoothFit(jump, jump.map(() => 1), splineMu(take.fps, 0.15)).map((v) => Math.max(0, v)));
    }
    if (rootMode === "track") for (let f = 0; f < n; f++) root.push([worldX[f] - worldX[0], REST_HIPS_HEIGHT - soles[f] + jump[f], -(dist[f] - dist[0])]);
    if (opts.place) place = { x: worldX, z: dist.map((d) => -d) };
  }
  if (rootMode !== "track") {
    // In place: the lowest foot rests on the floor every frame (crouches, kneels and leans work).
    for (let f = 0; f < n; f++) root.push([0, REST_HIPS_HEIGHT - soles[f], 0]);
  }

  const seen = Object.fromEntries(SUMMARY.map(([key, part]) => [key, parts[part].share]));
  const swapped = prep.swaps.filter((i) => i >= start && i < end).length;
  const clip = { fps: take.fps, frameCount: n, local, root, stats: { detected, frames: n, longestGap: worstGap, seen, rejected, despiked, flipped: flips.length, swapped, limited } };
  if (place) clip.place = place;
  return clip;
}

/** How far a guessed shin outside the picture is turned toward hanging straight down (0..1). */
export const SHIN_PRIOR = 0.8;

/**
 * Guessing shins the camera can't see. With the feet out of the picture (a close-up, a phone held
 * at chest height) the detector's guess for the ankles is poor: it typically sweeps the shins 20–30°
 * backward or forward. A shin mostly hangs roughly straight down (standing, walking, squatting), so
 * an ankle outside the picture is pulled toward "below the knee", by how far outside it is. The
 * knee keeps the detector's guess (it's usually near the picture's edge, and fairly good), and so
 * does a shin the detector sees as near horizontal (kneeling, sitting): that guess is deliberate.
 * Within half a second of a frame where the ankle is in the picture the filter's bridge (from what
 * was really seen) is better than this, so the pull fades in over that time.
 * Measured on the close-up set of tools/accuracy_bench.mjs. Modifies the rig-space tracks in place.
 */
function guessHiddenShins(frames, tracks, fps) {
  const down = [0, -1, 0];
  const outside = (f, k) => {
    const p = frames[f].image?.[k];
    return p ? smoothstep(-0.02, 0.08, Math.max(p[1] - 1, -p[1], p[0] - 1, -p[0])) : 0;
  };
  const r = Math.max(1, Math.round(0.1 * fps));
  const ease = (xs) => xs.map((_, i) => {
    let sum = 0, cnt = 0;
    for (let k = Math.max(0, i - r); k <= Math.min(xs.length - 1, i + r); k++, cnt++) sum += xs[k];
    return sum / cnt;
  });
  const n = frames.length;
  for (const s of ["LEFT", "RIGHT"]) {
    const [knee, ank, heel, toe] = ["KNEE", "ANKLE", "HEEL", "FOOT_INDEX"].map((n) => LM[`${s}_${n}`]);
    const raw = frames.map((_, f) => outside(f, ank));
    // Frames since (or until) the ankle was last in the picture.
    const away = new Array(n).fill(Infinity);
    for (let f = 0, last = -Infinity; f < n; f++) {
      if (landmarkSeen(frames[f], ank)) last = f;
      away[f] = f - last;
    }
    for (let f = n - 1, next = Infinity; f >= 0; f--) {
      if (landmarkSeen(frames[f], ank)) next = f;
      away[f] = Math.min(away[f], next - f);
    }
    const out = ease(raw.map((o, f) => o * smoothstep(0.1 * fps, 0.5 * fps, away[f])));
    for (let f = 0; f < frames.length; f++) {
      const K = tracks[knee][f], A = tracks[ank][f];
      if (!K || !A || out[f] <= 0) continue;
      const dir = normalize(sub(A, K));
      const w = SHIN_PRIOR * out[f] * (1 - smoothstep(45 * DEGREE, 80 * DEGREE, angle(dir, down)));
      if (w <= 0) continue;
      const moved = add(K, scale(normalize(add(scale(dir, 1 - w), scale(down, w))), length(sub(A, K))));
      const t = sub(moved, A);
      tracks[ank][f] = moved;
      for (const k of [heel, toe]) if (tracks[k][f]) tracks[k][f] = add(tracks[k][f], t);
    }
  }
}

const PREPARED = new WeakMap(); // take.frames → Map(options key → prepared frames)

/**
 * The take's frames with upside-down tracking glitches dropped (they're the detector losing
 * track, not a handstand; the filter bridges them), and the landmarks with depth rebuilt from
 * the picture (depth.js). Cached per take and options.
 * With opts.place (several people in one scene) the detector's 3D points are first turned into
 * the camera's frame (cameraFrame), so everyone's facing agrees with where they stand.
 */
function prepareTake(take, opts) {
  const key = JSON.stringify([opts.rejectFlips !== false, opts.fixSwaps !== false, opts.predictor !== false && opts.depth !== false, opts.straighten !== false, opts.depthTune || null, !!opts.place]);
  let byKey = PREPARED.get(take.frames);
  if (!byKey) PREPARED.set(take.frames, (byKey = new Map()));
  if (byKey.has(key)) return byKey.get(key);
  const aspect = take.aspect || 1;
  const source = opts.place ? cameraFrame(take.frames, aspect) : take.frames;
  const flips = opts.rejectFlips === false ? [] : flippedFrames(source, aspect);
  const bad = new Set(flips);
  let frames = flips.length ? source.map((f, i) => (bad.has(i) ? { world: null, image: null, vis: null } : f)) : source;
  const swaps = opts.fixSwaps === false ? [] : swappedFrames(frames, aspect);
  if (swaps.length) {
    const sw = new Set(swaps);
    frames = frames.map((f, i) => (sw.has(i) ? swapSides(f) : f));
  }
  const lifted = opts.predictor !== false && opts.depth !== false
    ? liftDepth(frames, aspect, { fps: take.fps, conf: landmarkConfidence, tune: { straighten: opts.straighten !== false, ...opts.depthTune } })
    : null;
  const out = { frames, flips, swaps, lifted };
  byKey.set(key, out);
  return out;
}

/**
 * The detector reports every person as if they stood straight ahead of the camera (it looks at a
 * crop centred on them). Someone off to the side is seen along a slanted ray, so their 3D points
 * are turned about the vertical by that ray's angle (from the hips' place in the picture and the
 * phone camera's 66° view): two people facing each other then face each other in the scene.
 * (One person on their own keeps the detector's view: an animation that faces the camera.)
 */
export function cameraFrame(frames, aspect) {
  const focal = Math.max(aspect, 1) / 2 / Math.tan(33 * DEGREE);
  return frames.map((f) => {
    if (!f.world || !f.image) return f;
    const hx = (f.image[LM.LEFT_HIP][0] + f.image[LM.RIGHT_HIP][0]) / 2;
    const a = -Math.atan2((hx - 0.5) * aspect, focal);
    const c = Math.cos(a), s = Math.sin(a);
    // MediaPipe coordinates (x right, y down, z away): a turn about y.
    return { ...f, world: f.world.map(([x, y, z]) => [x * c - z * s, y, x * s + z * c]) };
  });
}

/** Each landmark's mirror partner (left ↔ right); centre landmarks map to themselves. */
export const MIRROR = Array.from({ length: LANDMARK_COUNT }, (_, k) => {
  if (k === 0) return 0;
  if (k <= 10) return k <= 6 ? (k <= 3 ? k + 3 : k - 3) : k % 2 ? k + 1 : k - 1; // eyes 1-3 ↔ 4-6, ears, mouth
  return k % 2 ? k + 1 : k - 1;
});

/**
 * The detector's mirror mistake, with left and right exchanged: it saw a person facing away as
 * facing the camera (the picture looks the same; only the depth is reflected). Swapping the
 * names back and reflecting the depth gives the body seen from behind.
 */
export function swapSides(frame) {
  if (!frame.world) return frame;
  const out = { ...frame, world: MIRROR.map((m) => [frame.world[m][0], frame.world[m][1], -frame.world[m][2]]) };
  if (frame.image) out.image = MIRROR.map((m) => frame.image[m].slice());
  if (frame.vis) out.vis = MIRROR.map((m) => frame.vis[m]);
  return out;
}

/**
 * Frames where the detector has exchanged the person's left and right: a person facing away is
 * read as facing the camera for a while (or the other way round), so in the picture the shoulders
 * and hips suddenly swap places. A two-state search over the clip (names as given, or exchanged)
 * picks the labelling that moves the torso least from frame to frame. Each exchanged frame costs a
 * little, so the detector's own labelling wins whenever motion can't tell (side-on, both sides
 * overlap), and so does each change of labelling, so the detector's half-way frames during a
 * mix-up don't make it flicker. Limbs don't count: they cross over each other all the time (a
 * stride seen side-on). A real turn is continuous and never triggers it.
 * Returns the frame indices to swap.
 */
export function swappedFrames(frames, aspect) {
  const PAIRS = [[LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER], [LM.LEFT_HIP, LM.RIGHT_HIP]];
  const img = (f, k) => [f.image[k][0] * aspect, f.image[k][1]];
  const torso = (f) => {
    const sh = mid(img(f, LM.LEFT_SHOULDER), img(f, LM.RIGHT_SHOULDER));
    const hp = mid(img(f, LM.LEFT_HIP), img(f, LM.RIGHT_HIP));
    return Math.max(0.02, Math.hypot(sh[0] - hp[0], sh[1] - hp[1]));
  };
  const det = [];
  frames.forEach((f, i) => f.world && f.image && PAIRS.flat().every((k) => landmarkConfidence(f, k) > 0.5) && det.push(i));
  if (det.length < 3) return [];
  // Cost of going from frame a to frame b keeping the names (same) or exchanging them (cross).
  const step = (a, b) => {
    const s2 = ((torso(a) + torso(b)) / 2) ** 2;
    let same = 0, cross = 0;
    for (const [l, r] of PAIRS) {
      const d = (p, q) => ((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2) / s2;
      same += d(img(a, l), img(b, l)) + d(img(a, r), img(b, r));
      cross += d(img(a, l), img(b, r)) + d(img(a, r), img(b, l));
    }
    return [same, cross];
  };
  const SWAPPED = 0.01; // per exchanged frame
  const CHANGE = 0.15;  // per change of labelling
  let cost = [0, SWAPPED];
  const back = [];
  for (let t = 1; t < det.length; t++) {
    const [same, cross] = step(frames[det[t - 1]], frames[det[t]]);
    const to0 = [cost[0] + same, cost[1] + cross + CHANGE]; // reach "as given" from as given / exchanged
    const to1 = [cost[0] + cross + CHANGE, cost[1] + same];
    back.push([to0[0] <= to0[1] ? 0 : 1, to1[0] <= to1[1] ? 0 : 1]);
    cost = [Math.min(...to0), Math.min(...to1) + SWAPPED];
  }
  let state = cost[0] <= cost[1] ? 0 : 1;
  const out = [];
  for (let t = det.length - 1; t >= 0; t--) {
    if (state) out.push(det[t]);
    if (t > 0) state = back[t - 1][state];
  }
  return out.reverse();
}

/**
 * Frames where the detector has the body upside down because it lost track: the torso's
 * direction in the picture jumps by more than 120° from one detection to the next and stays
 * pointing downward. A real inversion (a handstand, a cartwheel) turns gradually, so an
 * upside-down stretch only counts as a glitch when it begins or ends with such a jump.
 */
export function flippedFrames(frames, aspect) {
  const n = frames.length;
  const ks = [LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER, LM.LEFT_HIP, LM.RIGHT_HIP];
  const dir = frames.map((f) => {
    if (!f.image || !f.world) return null;
    if (f.vis && ks.some((k) => !(f.vis[k] >= 0.3))) return null;
    const sh = mid(f.image[ks[0]], f.image[ks[1]]);
    const hp = mid(f.image[ks[2]], f.image[ks[3]]);
    const v = [(sh[0] - hp[0]) * aspect, hp[1] - sh[1]]; // picture y points down; this is "up"
    const l = Math.hypot(v[0], v[1]);
    return l > 1e-6 ? [v[0] / l, v[1] / l] : null;
  });
  // Split the clip where the direction jumps between consecutive detections.
  const segs = [];
  let cur = null;
  let last = null;
  for (let i = 0; i < n; i++) {
    if (!dir[i]) continue;
    const jump = last !== null && dir[i][0] * dir[last][0] + dir[i][1] * dir[last][1] < -0.5;
    if (!cur || jump) {
      if (cur) cur.jumpAfter = true;
      cur = { frames: [], jumpBefore: jump, jumpAfter: false };
      segs.push(cur);
    }
    cur.frames.push(i);
    last = i;
  }
  const out = [];
  for (const seg of segs) {
    if (!seg.jumpBefore && !seg.jumpAfter) continue;
    const down = seg.frames.filter((i) => dir[i][1] < -0.5).length;
    if (down > seg.frames.length / 2) {
      // Every frame from the first to the last of the stretch (including undecided ones).
      for (let i = seg.frames[0]; i <= seg.frames[seg.frames.length - 1]; i++) out.push(i);
    }
  }
  return out;
}

// ---- what the camera sees ------------------------------------------------------------------

/** How far outside the picture (fraction of its size) a landmark may sit and still count as seen. */
const IN_FRAME_MARGIN = 0.02;

/** Is landmark k seen in this frame: detected, confident, and inside the picture? */
export function landmarkSeen(frame, k) {
  if (!frame.world) return false;
  if (frame.vis && !(frame.vis[k] >= (k >= 11 ? HIDDEN_VISIBILITY : MIN_VISIBILITY))) return false;
  const p = frame.image?.[k];
  if (!p) return true;
  return p[0] >= -IN_FRAME_MARGIN && p[0] <= 1 + IN_FRAME_MARGIN && p[1] >= -IN_FRAME_MARGIN && p[1] <= 1 + IN_FRAME_MARGIN;
}

/**
 * How much to trust landmark k in this frame (0..1) for the predictive filter: the detector's
 * visibility, and very little for points outside the picture (those are the detector's guesses).
 */
export function landmarkConfidence(frame, k) {
  if (!frame.world) return 0;
  const v = frame.vis ? frame.vis[k] : 1;
  const p = frame.image?.[k];
  const inside = !p || (p[0] >= -IN_FRAME_MARGIN && p[0] <= 1 + IN_FRAME_MARGIN && p[1] >= -IN_FRAME_MARGIN && p[1] <= 1 + IN_FRAME_MARGIN);
  return Math.max(0.02, Math.min(1, inside ? v : v * 0.15));
}

const DEG = Math.PI / 180;
/** Pose for a part the camera can't see: standing relaxed, arms resting at the sides. */
const NEUTRAL = (() => {
  const q = BONE_NAMES.map(() => [0, 0, 0, 1]);
  q[BONE_INDEX.LeftArm] = qfromAxisAngle([0, 0, 1], -75 * DEG);
  q[BONE_INDEX.RightArm] = qfromAxisAngle([0, 0, 1], 75 * DEG);
  q[BONE_INDEX.LeftForeArm] = qfromAxisAngle([0, -1, 0], 10 * DEG);
  q[BONE_INDEX.RightForeArm] = qfromAxisAngle([0, 1, 0], 10 * DEG);
  return q;
})();
export { NEUTRAL as NEUTRAL_POSE };

/** Body parts, the bones each drives, and what must be seen for it to be animated. */
const PARTS = (() => {
  const seen = (f, ...ks) => ks.every((k) => landmarkSeen(f, k));
  const any = (f, ...ks) => ks.some((k) => landmarkSeen(f, k));
  const parts = {
    head: { bones: ["Neck", "Head"], need: (f) => [LM.NOSE, LM.LEFT_EAR, LM.RIGHT_EAR].filter((k) => landmarkSeen(f, k)).length >= 2 },
    chest: { bones: ["Spine", "Spine1", "Spine2"], need: (f) => seen(f, LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER) },
    hips: { bones: [], need: (f) => seen(f, LM.LEFT_HIP, LM.RIGHT_HIP) },
  };
  for (const [S, s] of [["Left", "LEFT"], ["Right", "RIGHT"]]) {
    const L = (name) => LM[`${s}_${name}`];
    parts[`${S}UpperArm`] = { bones: [`${S}Arm`], need: (f) => seen(f, L("SHOULDER"), L("ELBOW")) };
    parts[`${S}Forearm`] = { bones: [`${S}ForeArm`], need: (f) => seen(f, L("SHOULDER"), L("ELBOW"), L("WRIST")) };
    parts[`${S}Hand`] = { bones: [`${S}Hand`], need: (f) => seen(f, L("ELBOW"), L("WRIST")) && any(f, L("INDEX"), L("PINKY")) };
    parts[`${S}Thigh`] = { bones: [`${S}UpLeg`], need: (f) => seen(f, L("HIP"), L("KNEE")) };
    parts[`${S}Shin`] = { bones: [`${S}Leg`], need: (f) => seen(f, L("HIP"), L("KNEE"), L("ANKLE")) };
    parts[`${S}Foot`] = { bones: [`${S}Foot`, `${S}ToeBase`], need: (f) => seen(f, L("KNEE"), L("ANKLE")) && any(f, L("HEEL"), L("FOOT_INDEX")) };
  }
  return parts;
})();

/** Parts reported to the user (stats.seen): label key → part. */
const SUMMARY = [["head", "head"], ["torso", "chest"], ["hips", "hips"], ["leftArm", "LeftUpperArm"], ["rightArm", "RightUpperArm"],
  ["leftHand", "LeftHand"], ["rightHand", "RightHand"], ["leftLeg", "LeftThigh"], ["rightLeg", "RightThigh"], ["leftFoot", "LeftFoot"], ["rightFoot", "RightFoot"]];

/**
 * Per part: a weight per frame (1 = seen and animated, 0 = out of view, neutral) and the share of
 * frames it was seen in. Frames with nobody detected follow their neighbours; gaps up to 0.4 s
 * count as seen (the landmarks are bridged there); changes ease over ~0.25 s.
 */
export function partVisibility(frames, fps) {
  const n = frames.length;
  const maxGap = Math.max(1, Math.round(0.4 * fps));
  const ease = Math.max(1, Math.round(0.2 * fps)); // changes take about 0.4 s
  const out = {};
  for (const [name, part] of Object.entries(PARTS)) {
    const state = frames.map((f) => (f.world ? part.need(f) : null));
    const share = state.filter((v) => v === true).length / Math.max(1, state.filter((v) => v !== null).length);
    // Frames without a detection take the state around them.
    for (let i = 0; i < n; i++) {
      if (state[i] !== null) continue;
      let a = i - 1;
      while (a >= 0 && state[a] === null) a--;
      let b = i + 1;
      while (b < n && state[b] === null) b++;
      const prev = a >= 0 ? state[a] : null;
      const next = b < n ? state[b] : null;
      state[i] = prev === null ? next === true : next === null ? prev === true : prev && next;
    }
    // Short unseen stretches are bridged.
    const seen = state.slice();
    for (let i = 0; i < n;) {
      if (seen[i]) { i++; continue; }
      let j = i;
      while (j < n && !seen[j]) j++;
      if (j - i <= maxGap && (i > 0 || j < n)) for (let k = i; k < j; k++) seen[k] = true;
      i = j;
    }
    // ...and so are short glimpses: a knee showing at the picture's edge for a few frames would
    // swing the leg out of its neutral pose and straight back.
    for (let i = 0; i < n;) {
      if (!seen[i]) { i++; continue; }
      let j = i;
      while (j < n && seen[j]) j++;
      if (j - i < maxGap && (i > 0 || j < n)) for (let k = i; k < j; k++) seen[k] = false;
      i = j;
    }
    // Ease in/out: average over a short window.
    const w = seen.map((_, i) => {
      let sum = 0;
      let cnt = 0;
      for (let k = Math.max(0, i - ease); k <= Math.min(n - 1, i + ease); k++, cnt++) sum += seen[k] ? 1 : 0;
      const t = sum / cnt;
      return t * t * (3 - 2 * t);
    });
    out[name] = { weight: w, share };
  }
  return out;
}

/** Blend out the parts the camera doesn't see (in place on `local`). */
function applyVisibility(local, parts) {
  const B = BONE_INDEX;
  const spine = [B.Spine, B.Spine1, B.Spine2];
  for (let f = 0; f < local.length; f++) {
    const q = local[f];
    // Hips out of view (upper-body shot): keep the torso's facing, but upright.
    const wh = parts.hips.weight[f];
    if (wh < 1) {
      const chestW = qmul(qmul(qmul(q[B.Hips], q[B.Spine]), q[B.Spine1]), q[B.Spine2]);
      const fwd = qrotate(chestW, [0, 0, 1]);
      const hipsAlt = qfromAxisAngle([0, 1, 0], Math.atan2(fwd[0], fwd[2]));
      const third = qpow(qmul(qconj(hipsAlt), chestW), 1 / 3);
      q[B.Hips] = qslerp(hipsAlt, q[B.Hips], wh);
      for (const b of spine) q[b] = qslerp(third, q[b], wh);
    }
    // A hand out of view mustn't twist the forearm either: take back the forearm's share.
    for (const side of ["Left", "Right"]) {
      const wHand = parts[`${side}Hand`].weight[f];
      const tw = q.forearmTwist?.[side];
      if (wHand < 1 && tw) q[B[`${side}ForeArm`]] = qmul(q[B[`${side}ForeArm`]], qconj(qpow(tw, 1 - wHand)));
    }
    for (const [name, part] of Object.entries(PARTS)) {
      const w = parts[name].weight[f];
      if (w >= 1) continue;
      for (const bone of part.bones) q[B[bone]] = qslerp(NEUTRAL[B[bone]], q[B[bone]], w);
    }
  }
}

/** World joint positions for a solved frame (for drawing and tests). */
export function framePose(clip, f) {
  return forwardKinematics(clip.local[f], clip.root[f]);
}

// Re-exported for the synthetic-landmark tests.
export { add, dot, scale };
