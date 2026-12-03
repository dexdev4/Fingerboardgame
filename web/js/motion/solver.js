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
//    elbow/knee bends in (they're hinges), blended out when the limb is nearly straight (no
//    reliable plane). The lower bone then bends about that hinge to point at the end joint.
//  - Hands: wrist→knuckles direction and the index→pinky line; half the twist goes to the forearm.
//  - Feet: heel→toe and heel→ankle.

import {
  add, angle, cross, dot, length, mid, normalize, qconj, qfromAxes, qfromAxisAngle,
  qfromUnitVectors, qmul, qnormalize, qpow, qrotate, qslerp, qtwist, scale, sub,
} from "./math.js";
import { fillGaps, smoothTrack } from "./filters.js";
import { BONE_INDEX, BONE_NAMES, BONES, OFFSETS, PARENT_INDEX, REST_HIPS_HEIGHT, endSitePosition, forwardKinematics } from "./skeleton.js";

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

/**
 * Solve a two-bone limb (upper arm + forearm, or thigh + shin).
 * `parentW` world rotation of the parent bone; `restDir` the limb's rest direction; `restHinge`
 * the hinge axis in rest (cross of the rest direction and the rest bend direction).
 */
function solveLimb(parentW, restDir, restHinge, a, b, c) {
  const dA = normalize(sub(b, a));
  const dB = normalize(sub(c, b));
  const swing = qmul(qfromUnitVectors(normalize(qrotate(parentW, restDir)), dA), parentW);
  const bend = angle(dA, dB);
  let upper = swing;
  const h = cross(dA, dB);
  if (length(h) > 1e-6) {
    const hinge = mapFrame(restDir, restHinge, dA, normalize(h));
    upper = qslerp(swing, hinge, smoothstep(0.17, 0.44, bend)); // 10°..25°: trust the bend plane
  }
  const lower = qmul(qfromUnitVectors(normalize(qrotate(upper, restDir)), dB), upper);
  return [upper, lower];
}

/**
 * Solve one frame. `P` = 33 landmark positions in rig coordinates (no nulls).
 * Returns local rotations, one per bone (BONES order).
 */
export function solveFrame(P) {
  const W = new Array(BONES.length);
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
    const [upperArm, foreArm] = solveLimb(chest, armDir, cross(armDir, [0, 0, 1]),
      i(LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER), i(LM.LEFT_ELBOW, LM.RIGHT_ELBOW), i(LM.LEFT_WRIST, LM.RIGHT_WRIST));
    // Hand: points at the knuckles; thumb side (index→pinky reversed) faces +Z in the T-pose.
    const wrist = i(LM.LEFT_WRIST, LM.RIGHT_WRIST);
    const knuckles = mid(i(LM.LEFT_INDEX, LM.RIGHT_INDEX), i(LM.LEFT_PINKY, LM.RIGHT_PINKY));
    const hand = mapFrame(armDir, [0, 0, 1], sub(knuckles, wrist), sub(i(LM.LEFT_INDEX, LM.RIGHT_INDEX), i(LM.LEFT_PINKY, LM.RIGHT_PINKY)));
    // Give the forearm half of the wrist twist (like a real forearm), keeping the hand's world rotation.
    const twist = qtwist(qmul(qconj(foreArm), hand), armDir);
    set(`${side}Arm`, upperArm);
    set(`${side}ForeArm`, qmul(foreArm, qpow(twist, 0.5)));
    set(`${side}Hand`, hand);
    // Leg: rest straight down; the knee bends backward (−Z) → hinge = (−Y) × (−Z) = +X.
    const legDir = [0, -1, 0];
    const [thigh, shin] = solveLimb(hips, legDir, cross(legDir, [0, 0, -1]),
      i(LM.LEFT_HIP, LM.RIGHT_HIP), i(LM.LEFT_KNEE, LM.RIGHT_KNEE), i(LM.LEFT_ANKLE, LM.RIGHT_ANKLE));
    set(`${side}UpLeg`, thigh);
    set(`${side}Leg`, shin);
    const heel = i(LM.LEFT_HEEL, LM.RIGHT_HEEL);
    const foot = qfromAxes("z", sub(i(LM.LEFT_FOOT_INDEX, LM.RIGHT_FOOT_INDEX), heel), "y", sub(i(LM.LEFT_ANKLE, LM.RIGHT_ANKLE), heel));
    set(`${side}Foot`, foot);
    set(`${side}ToeBase`, foot);
  }

  // World → local: local = parentWorld⁻¹ · world.
  return W.map((w, b) => (PARENT_INDEX[b] < 0 ? w : qnormalize(qmul(qconj(W[PARENT_INDEX[b]]), w))));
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
 * @param {object} opts  { smoothing 0..1, root: "inplace" | "track", start, end (frame range) }
 * @returns {{ fps, frameCount, local: number[][][], root: number[][], stats }}
 */
export function solveTake(take, opts = {}) {
  const smoothing = opts.smoothing ?? 0.5;
  const rootMode = opts.root ?? "inplace";
  const start = Math.max(0, opts.start ?? 0);
  const end = Math.min(take.frames.length, opts.end ?? take.frames.length);
  const frames = take.frames.slice(start, end);
  const n = frames.length;
  if (n === 0) return { fps: take.fps, frameCount: 0, local: [], root: [], stats: { detected: 0 } };

  // 1. One track per landmark, in rig coordinates, missing where not visible enough.
  const raw = [];
  for (let k = 0; k < LANDMARK_COUNT; k++) {
    raw.push(frames.map((f) => (f.world && (!f.vis || f.vis[k] >= MIN_VISIBILITY) ? fromMediaPipe(f.world[k]) : null)));
  }
  // A landmark that is never confidently seen (face turned away, feet out of frame) would leave
  // a hole in every frame: use MediaPipe's best guess for it instead of nothing.
  for (let k = 0; k < LANDMARK_COUNT; k++) {
    if (raw[k].every((p) => !p)) raw[k] = frames.map((f) => (f.world ? fromMediaPipe(f.world[k]) : null));
  }
  if (opts.straighten !== false) straightenLimbs(frames, raw, take.aspect || 1);
  const tracks = [];
  let worstGap = 0;
  for (let k = 0; k < LANDMARK_COUNT; k++) {
    const g = fillGaps(raw[k]);
    worstGap = Math.max(worstGap, g.longestGap);
    tracks.push(smoothTrack(g.track, take.fps, smoothing));
  }
  const detected = frames.filter((f) => f.world).length;
  if (detected === 0) return { fps: take.fps, frameCount: 0, local: [], root: [], stats: { detected: 0 } };

  // 2. Solve every frame; keep quaternions in a consistent hemisphere frame to frame.
  const local = [];
  for (let f = 0; f < n; f++) {
    const P = tracks.map((t) => t[f]);
    let q = null;
    try {
      if (P.every((p) => p && p.every(Number.isFinite))) q = solveFrame(P);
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

  // 3. Root (Hips) position.
  const soles = local.map((q) => lowestSole(forwardKinematics(q, [0, REST_HIPS_HEIGHT, 0])));
  const root = [];
  if (rootMode === "track") {
    // Follow the hips across the image. Image units → metres using the leg length (hip→ankle)
    // seen in the image versus the rig's leg (so a smaller or larger person maps onto the rig).
    const aspect = take.aspect || 1;
    const hipImg = frames.map((f) => (f.image ? [(f.image[LM.LEFT_HIP][0] + f.image[LM.RIGHT_HIP][0]) / 2 * aspect,
      (f.image[LM.LEFT_HIP][1] + f.image[LM.RIGHT_HIP][1]) / 2, 0] : null));
    const legImg = frames.map((f) => {
      if (!f.image) return NaN;
      const leg = (h, a) => Math.hypot((f.image[h][0] - f.image[a][0]) * aspect, f.image[h][1] - f.image[a][1]);
      return (leg(LM.LEFT_HIP, LM.LEFT_ANKLE) + leg(LM.RIGHT_HIP, LM.RIGHT_ANKLE)) / 2;
    });
    const rigLeg = 0.43 + 0.42 + 0.05;
    const metresPerUnit = rigLeg / (median(legImg) || 1);
    const hips = smoothTrack(fillGaps(hipImg).track, take.fps, Math.max(smoothing, 0.3));
    const v = hips.map((h) => -(h[1] - hips[0][1]) * metresPerUnit);
    const ground = percentile(soles.map((s, f) => s + v[f]), 0.1);
    for (let f = 0; f < n; f++) root.push([(hips[f][0] - hips[0][0]) * metresPerUnit, REST_HIPS_HEIGHT + v[f] - ground, 0]);
  } else {
    // In place: the lowest foot rests on the floor every frame (crouches, kneels and leans work).
    for (let f = 0; f < n; f++) root.push([0, REST_HIPS_HEIGHT - soles[f], 0]);
  }

  return { fps: take.fps, frameCount: n, local, root, stats: { detected, frames: n, longestGap: worstGap } };
}

/** World joint positions for a solved frame (for drawing and tests). */
export function framePose(clip, f) {
  return forwardKinematics(clip.local[f], clip.root[f]);
}

// Re-exported for the synthetic-landmark tests.
export { add, dot, scale };
