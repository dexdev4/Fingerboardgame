// Human joint limits: every joint stays within what a real body can do.
//
// Tracking from one camera mostly fails in depth: an elbow read as bent the wrong way, a knee
// bending sideways, a forearm twisted past what the bones allow, a head turned 150°. With
// settings.humanLimits (on by default) each bone's rotation is kept inside a generous human
// range (roughly a flexible adult's). Limits are soft: a joint moves freely until it is close to
// its limit, then slows into it, so a motion that pushes past a limit eases to a stop instead of
// hitting a wall (no jolt in the animation).
//
// Joints and how they're measured (local rotations, rest = T-pose, the left side; the right side
// is the mirror image):
//  - Spine (3 bones), neck, head: bend forward/back, sideways and turn, each within a range.
//  - Shoulder (upper arm): where the arm points, as the direction around the body (forward,
//    across the chest, behind) and the height. Behind the back and across behind the body are
//    out of reach, more so at shoulder height than with the arm raised or hanging. Plus its
//    turn about its own axis, counted from the arm hanging with the elbow bending forward
//    (internal/external rotation), free once the arm is raised overhead.
//  - Elbow and knee: hinges. They bend one way only, a few degrees past straight at most, with
//    a little sideways play, up to 150° (elbow) / 155° (knee). The bone above turns to keep the
//    hand or foot where it pointed (tracking places hands and feet better than the bends).
//  - Forearm twist (pronation/supination) about ±90° from the T-pose's palm-down. With the
//    elbow nearly straight a bigger twist is real (the shoulder turns too), so the excess moves
//    to the shoulder's own twist instead of being lost; the same along a straight leg.
//  - Wrist: bend up/down and side to side. Ankle: toes up/down, turn and roll.
//  - Hip (thigh): forward/back (flexion 130°, extension 30°), out/in (60°/35°), and its turn.
//    A turn the hip (or shoulder) can't make straightens the knee (or elbow) instead.
//
// Through a clip, angles that wrap around keep to the side they were on, so tracking noise at a
// limit can't flick a limb from one side to the other.
//
// Tests: tests/unit/limits.test.js (impossible poses come back human, human poses, including
// every stock animation, are left alone, soles stay on the floor, motion stays smooth).

import { dot, qconj, qfromAxisAngle, qfromUnitVectors, qmul, qnormalize, qrotate, qtwist } from "./math.js";
import { BONE_INDEX, forwardKinematics } from "./skeleton.js";

const D = Math.PI / 180;
const X = [1, 0, 0];
const DOWN = [0, -1, 0];
/** How far before a limit the soft slow-down starts (rad). */
const KNEE = 12 * D;
/** Lower bone length over upper (rig proportions), for keeping a hand or foot in place. */
const FOREARM = 0.26 / 0.28;
const SHIN = 0.42 / 0.43;

/**
 * The ranges (degrees). Rotation-vector limits are [min, max] per axis of the bone's parent
 * frame (x: bend forward +, y: turn, z: sideways). Left-side bones; the right side mirrors them.
 */
export const HUMAN_LIMITS = {
  Spine: { x: [-15, 30], y: [-20, 20], z: [-15, 15] },
  Spine1: { x: [-15, 30], y: [-20, 20], z: [-15, 15] },
  Spine2: { x: [-15, 30], y: [-20, 20], z: [-15, 15] },
  Neck: { x: [-35, 30], y: [-40, 40], z: [-25, 25] },
  Head: { x: [-35, 35], y: [-45, 45], z: [-25, 25] },
  shoulder: {
    back: -60,       // direction around the body at shoulder height: 0 = out to the side, 90 = forward, -60 = behind
    across: 140,     // ...across the front of the chest
    twist: [-100, 100], // external (-) / internal (+) rotation, from the arm hanging with the elbow bending forward
  },
  elbow: { bend: [-5, 150], side: [-12, 12] },
  forearmTwist: [-90, 90], // supination (-) / pronation (+), forearm and hand together
  wrist: { y: [-25, 35], z: [-85, 85] }, // y: toward the thumb (-) / little finger (+); z: palm side (-) / back (+)
  hip: { forward: [-30, 130], out: [-35, 60], twist: [-100, 60] }, // twist: external (-) / internal (+)
  knee: { bend: [-5, 155], side: [-8, 8], twist: [-30, 30] },
  ankle: { x: [-45, 85], y: [-30, 30], z: [-25, 25] }, // x: toes up (-) / down (+)
};

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const clamp1 = (v) => Math.min(1, Math.max(-1, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Where the slow-down starts below hi and above lo (rad). It never reaches the rest pose (0)
 * when the range contains it: a straight elbow allows 5° past straight, so its slow-down starts
 * at 2° past straight, not before straight. */
function knees(lo, hi, knee = KNEE) {
  const room = lo < 0 && hi > 0 ? 0.6 : Infinity;
  return [Math.min(knee, (hi - lo) / 4, room * -lo), Math.min(knee, (hi - lo) / 4, room * hi)];
}
function softClampK(x, lo, hi, kLo, kHi) {
  if (x > hi - kHi) return hi - kHi * Math.exp(-(x - (hi - kHi)) / kHi);
  if (x < lo + kLo) return lo + kLo * Math.exp((x - (lo + kLo)) / kLo);
  return x;
}

/**
 * Soft limit: x unchanged inside [lo + k, hi - k]; beyond that it slows smoothly (same value and
 * slope at the start of the slow-down) and never passes lo or hi.
 */
export function softClamp(x, lo, hi, knee = KNEE) {
  const [kLo, kHi] = knees(lo, hi, knee);
  return softClampK(x, lo, hi, kLo, kHi);
}

/**
 * Twist can move along a chain of bones that line up (a straight leg: hip, knee and ankle all
 * turn about the same line), so a twist past one joint's range is handed to its neighbours
 * before anything is cut off: the look stays the same. `values` (rad) per joint, `ranges`
 * [lo, hi] (rad), `links[i]` how freely twist passes between joint i and i + 1 (0..1).
 */
function shareTwist(values, ranges, links) {
  const v = values.slice();
  // What lies past the start of the joint's slow-down moves on, so the soft limit afterwards
  // only touches what no joint along the chain can take.
  const free = ranges.map(([lo, hi]) => hi - lo >= 2 * Math.PI - 1e-6); // a whole turn: no limit
  const over = (i) => {
    if (free[i]) return 0;
    const [lo, hi] = ranges[i];
    const [kLo, kHi] = knees(lo, hi);
    return v[i] - Math.min(hi - kHi, Math.max(lo + kLo, v[i]));
  };
  for (let i = 0; i < v.length - 1; i++) {
    const m = over(i) * links[i];
    v[i] -= m;
    v[i + 1] += m;
  }
  for (let i = v.length - 1; i > 0; i--) {
    const m = over(i) * links[i - 1];
    v[i] -= m;
    v[i - 1] += m;
  }
  return v.map((x, i) => (free[i] ? x : softClamp(x, ranges[i][0], ranges[i][1])));
}

/** The mirror image of a rotation across the body's midline (x → -x). */
export const mirror = (q) => [q[0], -q[1], -q[2], q[3]];

/** Angle of q's twist about a unit axis (rad, -π..π). */
function twistAngle(q, axis) {
  const t = qtwist(q, axis);
  return wrap(2 * Math.atan2(dot([t[0], t[1], t[2]], axis), t[3]));
}

function toRV(q) {
  const r = q[3] < 0 ? q.map((v) => -v) : q;
  const s = Math.hypot(r[0], r[1], r[2]);
  if (s < 1e-9) return [0, 0, 0];
  const a = 2 * Math.atan2(s, r[3]);
  return [(r[0] / s) * a, (r[1] / s) * a, (r[2] / s) * a];
}
function fromRV(v) {
  const a = Math.hypot(v[0], v[1], v[2]);
  return a < 1e-9 ? [0, 0, 0, 1] : qfromAxisAngle([v[0] / a, v[1] / a, v[2] / a], a);
}

/** Rotation-vector limits per axis (degrees): spine, neck, head, ankle. */
function limitAxes(q, lim) {
  const v = toRV(q);
  return fromRV([softClamp(v[0], lim.x[0] * D, lim.x[1] * D), softClamp(v[1], lim.y[0] * D, lim.y[1] * D), softClamp(v[2], lim.z[0] * D, lim.z[1] * D)]);
}

/**
 * The turn of angle `a` to limit (rad). Through a clip (`st`, keyed per joint) it's the turn
 * nearest the previous frame's result while the angle moves smoothly, so one that wanders deep
 * into the forbidden arc stays at the end it reached instead of jumping between the two ends as
 * noise crosses the arc's middle. After a sudden jump (a bend plane flipping as an arm goes
 * straight or folds right up) or in a single pose, it's the turn nearest the middle of the range.
 */
function unwrapAngle(a, mid, st, key) {
  const last = st?.[key];
  const ref = last && Math.abs(wrap(a - last.raw)) < Math.PI / 2 ? last.out : mid;
  return ref + wrap(a - ref);
}
const remember = (st, key, raw, out) => {
  if (st) st[key] = { raw, out };
};

/** Soft limit on an angle that wraps around: the allowed arc [lo, hi] (rad). */
function limitAngle(a, lo, hi, st, key) {
  if (hi - lo >= 2 * Math.PI - 1e-6) return a;
  const [kLo, kHi] = knees(lo, hi);
  const out = softClampK(unwrapAngle(a, (lo + hi) / 2, st, key), lo, hi, kLo, kHi);
  remember(st, key, a, out);
  return out;
}

/**
 * A twist reading kept continuous all the way round: within reach it is unchanged (the soft limit
 * comes after), and the arc no joint can reach is folded back, so a reading past the end turns
 * back toward the middle and meets the other end's reading at the far side. Unlike clamping to
 * the nearer end, a reading that keeps turning (noisy hand landmarks spin it) never makes the
 * result jump from one end to the other: it just turns back.
 */
function foldAngle(a, lo, hi) {
  if (hi - lo >= 2 * Math.PI - 1e-6) return a;
  const c = (lo + hi) / 2;
  const h = (hi - lo) / 2;
  // Where it turns back: a little past the end (for a range nearly all the way round, the two
  // ends are almost the same rotation, so the fold shrinks away and the reading is kept).
  const P = Math.max(90 * D, h + (10 * D * (Math.PI - h)) / (80 * D));
  const u = wrap(a - c);
  const m = Math.abs(u);
  return c + (m > P ? (Math.sign(u) * P * (Math.PI - m)) / (Math.PI - P) : u);
}

/**
 * A twist reading ready to be limited. Within a range up to half a turn (forearm, hip, knee,
 * ankle) it is folded back: the two ends are far apart as rotations, so jumping between them would
 * be a big flip. The shoulder's wider range (it opens right up as the arm rises) has ends that come
 * close together as rotations, where a fold would swing the bone through the middle: there the
 * reading is taken nearest the last frame's result (while it moves under 90° a frame), as
 * limitAngle does.
 */
function twistIn(a, [lo, hi], st, key) {
  if (hi - lo >= 2 * Math.PI - 1e-6) return a;
  if (hi - lo <= Math.PI + 1e-6) return foldAngle(a, lo, hi);
  return unwrapAngle(a, (lo + hi) / 2, st, key);
}

/**
 * A hinge's bend after the bone above it was turned back by `cut` (rad) about its own axis: the
 * lower bone points as close as it can to where it pointed, so a bend aimed the wrong way (a
 * forearm bending backward from a hanging arm) straightens instead of swinging round to the
 * other side. Bends of 90° and more stay (folded right up, the plane of the bend is unreliable);
 * the change fades out from 50° so there is no step at 90°.
 */
function bendAfterCut(bend, cut) {
  if (!cut || bend <= 0 || bend >= Math.PI / 2) return bend;
  const kept = Math.atan2(Math.sin(bend) * Math.max(0, Math.cos(cut)), Math.cos(bend));
  return kept + (bend - kept) * smoothstep(50 * D, 85 * D, bend); // eased out toward 90°: no step there
}

/**
 * The upper bone turned so the limb's end keeps its direction from the limb's root after the
 * middle joint's bend changed from `d0` to `d1` (lower-bone directions in the upper bone's frame):
 * a knee bent backward is straightened by moving the knee onto the hip–ankle line, not by
 * swinging the foot forward. `axis` is the upper bone's direction at rest, `r` = lower/upper length.
 */
function keepEnd(Q, axis, d0, d1, r) {
  if (Math.abs(dot(d0, d1)) > 1 - 1e-12 && dot(d0, d1) > 0) return Q;
  const v0 = axis.map((a, i) => a + r * d0[i]);
  const v1 = axis.map((a, i) => a + r * d1[i]);
  const n0 = Math.hypot(...v0), n1 = Math.hypot(...v1);
  if (n0 < 1e-6 || n1 < 1e-6) return Q;
  return qnormalize(qmul(Q, qfromUnitVectors(v1.map((v) => v / n1), v0.map((v) => v / n0))));
}

/** Split a local rotation into its pointing direction (where `axis` goes) and twist about it. */
function swingTwist(q, axis) {
  const d = qrotate(q, axis);
  const sw = qfromUnitVectors(axis, d);
  return { d, twist: twistAngle(qmul(qconj(sw), q), axis) };
}
const fromSwingTwist = (axis, d, twist) => qnormalize(qmul(qfromUnitVectors(axis, d), qfromAxisAngle(axis, twist)));

/** The T-pose arm hanging at the side (x → -y), its elbow still bending forward: where the
 * shoulder's turn about the arm is counted from (the T-pose itself would count a forearm dropped
 * behind the head as half a turn). */
const HANG = qfromAxisAngle([0, 0, 1], -Math.PI / 2);
/** The upper arm's turn about its own axis: from the hanging arm swung straight to where it points
 * (+ internal: the forearm across the belly; - external). */
const armTwist = (U, d) => twistAngle(qmul(qconj(qfromUnitVectors(DOWN, d)), qmul(U, qconj(HANG))), DOWN);
const armFrom = (d, twist) => qnormalize(qmul(qmul(qfromUnitVectors(DOWN, d), qfromAxisAngle(DOWN, twist)), HANG));

/**
 * The arm (left side, local rotations of upper arm U, forearm F and hand H). Returns new [U, F, H].
 * `st`/`k`: per-clip state and its key prefix (see limitAngle).
 */
function limitArm(U, F, H, L, st, k) {
  const S = L.shoulder;
  const f = swingTwist(F, X);
  const h = swingTwist(H, X);
  // Elbow: a hinge bending forward (toward +z), a few degrees past straight at most. The wrist
  // keeps its direction from the shoulder (the upper arm turns to make up the change).
  let bend = Math.atan2(f.d[2], f.d[0]);
  let side = Math.asin(clamp1(f.d[1]));
  bend = limitAngle(bend, L.elbow.bend[0] * D, L.elbow.bend[1] * D, st, k + "elbow");
  side = softClamp(side, L.elbow.side[0] * D, L.elbow.side[1] * D);
  U = keepEnd(U, X, f.d, [Math.cos(side) * Math.cos(bend), Math.sin(side), Math.cos(side) * Math.sin(bend)], FOREARM);
  const ud0 = qrotate(U, X);
  // Shoulder direction: around the body (g: 0 side, +90 forward, -90 behind) and height (e).
  const e = Math.asin(clamp1(ud0[1]));
  let g = Math.atan2(ud0[2], ud0[0]);
  // Raised high or hanging low, the arm can reach further back and across.
  const open = Math.max(smoothstep(55 * D, 80 * D, e), smoothstep(15 * D, 45 * D, -e));
  const gMin = S.back * D - (180 * D + S.back * D) * open;
  const gMax = S.across * D + (180 * D - S.across * D) * smoothstep(40 * D, 70 * D, Math.abs(e));
  g = limitAngle(g, gMin, gMax, st, k + "around");
  const ud = [Math.cos(e) * Math.cos(g), Math.sin(e), Math.cos(e) * Math.sin(g)];
  // Twist: the shoulder's and the forearm's (with the hand's share). With the elbow nearly
  // straight they turn about the same line, so either can take the other's excess. Raised
  // overhead, the shoulder's turn is free (how it got there decides it).
  const up = smoothstep(30 * D, 70 * D, e);
  const sRange = S.twist.map((v) => (v + (Math.sign(v) * 180 - v) * up) * D);
  const fRange = L.forearmTwist.map((v) => v * D);
  const raw = [armTwist(U, ud0), f.twist + h.twist];
  const ranges = [sRange, fRange];
  const wrapped = raw.map((a, i) => (ranges[i][1] - ranges[i][0] >= 2 * Math.PI - 1e-6 ? a : wrap(a)));
  const keys = [k + "twist", k + "forearm"];
  const inp = wrapped.map((a, i) => twistIn(a, ranges[i], st, keys[i]));
  const straight = 1 - smoothstep(3 * D, 20 * D, Math.max(0, bend));
  const [shoulderTwist, kept] = shareTwist(inp, ranges, [straight]);
  remember(st, keys[0], raw[0], shoulderTwist);
  remember(st, keys[1], raw[1], kept);
  // What the shoulder couldn't turn, the elbow makes up by straightening (see bendAfterCut).
  bend = bendAfterCut(bend, wrapped[0] - shoulderTwist);
  const fd = [Math.cos(side) * Math.cos(bend), Math.sin(side), Math.cos(side) * Math.sin(bend)];
  // Forearm and hand each take half of the twist they keep, as the solver shares it (plus however
  // much more one had than the other).
  const diff = wrap(f.twist - h.twist) / 2;
  // Wrist: bend within its range (its twist is the hand's share of the forearm twist).
  const hv = toRV(qfromUnitVectors(X, h.d));
  const hd = qrotate(fromRV([0, softClamp(hv[1], L.wrist.y[0] * D, L.wrist.y[1] * D), softClamp(hv[2], L.wrist.z[0] * D, L.wrist.z[1] * D)]), X);
  return [armFrom(ud, shoulderTwist), fromSwingTwist(X, fd, kept / 2 + diff), fromSwingTwist(X, hd, kept / 2 - diff)];
}

/**
 * The leg (left side, local rotations of thigh T, shin S, foot F). Returns new [T, S, F].
 * The thigh's direction is forward/back (a) then out/in (b), and its twist is measured from that
 * (flex, then abduct, then turn: how hip rotation is measured), not from the T-pose.
 */
function limitLeg(T, S, F, L, st, k) {
  const hipFrame = (a, b) => qmul(qfromAxisAngle(X, -a), qfromAxisAngle([0, 0, 1], b));
  // Knee: a hinge bending backward (toward -z). The ankle keeps its direction from the hip.
  const s = swingTwist(S, DOWN);
  let bend = Math.atan2(-s.d[2], -s.d[1]);
  let side = Math.asin(clamp1(s.d[0]));
  bend = limitAngle(bend, L.knee.bend[0] * D, L.knee.bend[1] * D, st, k + "knee");
  side = softClamp(side, L.knee.side[0] * D, L.knee.side[1] * D);
  const shinDir = (bend) => [Math.sin(side), -Math.cos(side) * Math.cos(bend), -Math.cos(side) * Math.sin(bend)];
  T = keepEnd(T, DOWN, s.d, shinDir(bend), SHIN);
  const td0 = qrotate(T, DOWN);
  let a = Math.atan2(td0[2], -td0[1]);
  let b = Math.asin(clamp1(td0[0]));
  const thighTwist = twistAngle(qmul(qconj(hipFrame(a, b)), T), DOWN);
  // The foot's turn about the shin's line (toes in/out), then the rest of its rotation (toes
  // up/down and roll about the turned foot's own axes), so a turn handed up the leg carries the
  // ankle's axes with it and the foot keeps its look.
  const footTurn = twistAngle(F, DOWN);
  const footRest = toRV(qmul(qfromAxisAngle(DOWN, -footTurn), F));
  // Twist shared along the leg: knee and ankle always turn about the shin's line; the hip joins
  // in when the knee is straight.
  const straight = 1 - smoothstep(15 * D, 40 * D, Math.max(0, bend));
  const ranges = [L.hip.twist, L.knee.twist, L.ankle.y].map((r) => r.map((v) => v * D));
  const raw = [thighTwist, s.twist, footTurn]; // each within ±180°
  const inp = raw.map((v, i) => foldAngle(v, ...ranges[i]));
  const [tw, kt, ft] = shareTwist(inp, ranges, [straight, 1]);
  const cut = raw[0] - tw; // the thigh's turn it couldn't keep (the knee straightens for it)
  // Hip: forward/back and out/in.
  a = limitAngle(a, L.hip.forward[0] * D, L.hip.forward[1] * D, st, k + "hip");
  b = softClamp(b, L.hip.out[0] * D, L.hip.out[1] * D);
  const thigh = qnormalize(qmul(hipFrame(a, b), qfromAxisAngle(DOWN, tw)));
  // Knee: what the thigh couldn't turn, the knee makes up by straightening.
  const shin = fromSwingTwist(DOWN, shinDir(bendAfterCut(bend, cut)), kt);
  // Ankle: toes up/down and roll, plus its share of the turn.
  const rest = fromRV([softClamp(footRest[0], L.ankle.x[0] * D, L.ankle.x[1] * D), 0, softClamp(footRest[2], L.ankle.z[0] * D, L.ankle.z[1] * D)]);
  return [thigh, shin, qnormalize(qmul(qfromAxisAngle(DOWN, ft), rest))];
}

const B = BONE_INDEX;

/**
 * One frame's local rotations (BONES order) kept within human limits. Returns a new array; bones
 * without limits (hips, shoulders, toes) are copied. Children keep their local rotations, so a
 * limited joint carries everything below it along.
 */
export function limitPose(local, L = HUMAN_LIMITS, st = null) {
  const q = local.map((r) => r.slice());
  for (const name of ["Spine", "Spine1", "Spine2", "Neck", "Head"]) q[B[name]] = limitAxes(q[B[name]], L[name]);
  for (const side of ["Left", "Right"]) {
    const m = side === "Right" ? mirror : (r) => r; // the right side is limited as its mirror image
    const [U, F, H] = limitArm(m(q[B[`${side}Arm`]]), m(q[B[`${side}ForeArm`]]), m(q[B[`${side}Hand`]]), L, st, side);
    q[B[`${side}Arm`]] = m(U);
    q[B[`${side}ForeArm`]] = m(F);
    q[B[`${side}Hand`]] = m(H);
    const [T, S, Ft] = limitLeg(m(q[B[`${side}UpLeg`]]), m(q[B[`${side}Leg`]]), m(q[B[`${side}Foot`]]), L, st, side);
    q[B[`${side}UpLeg`]] = m(T);
    q[B[`${side}Leg`]] = m(S);
    q[B[`${side}Foot`]] = m(Ft);
  }
  // Keep each rotation in the same hemisphere as the input (continuity frame to frame).
  return q.map((r, b) => (r[0] * local[b][0] + r[1] * local[b][1] + r[2] * local[b][2] + r[3] * local[b][3] < 0 ? r.map((v) => -v) : r));
}

/** Height of the lowest sole point relative to the root, for keeping feet on the floor. */
function soleHeight(local) {
  const fk = forwardKinematics(local, [0, 0, 0]);
  let low = Infinity;
  for (const side of ["Left", "Right"]) {
    low = Math.min(low, fk.pos[B[`${side}Foot`]][1] - 0.05, fk.pos[B[`${side}ToeBase`]][1] - 0.01);
  }
  return low;
}

/** A rotation that changed by more than 0.5° counts as limited. */
const MOVED = Math.cos(0.25 * D);
const moved = (a, b) => a.some((r, i) => Math.abs(r[0] * b[i][0] + r[1] * b[i][1] + r[2] * b[i][2] + r[3] * b[i][3]) < MOVED);

/** Every frame of `local` (frames of local rotations) within human limits, in place. Returns
 * how many frames changed noticeably. */
export function limitFrames(local, L = HUMAN_LIMITS) {
  let limited = 0;
  const st = {};
  for (let f = 0; f < local.length; f++) {
    const q = limitPose(local[f], L, st);
    if (moved(q, local[f])) limited++;
    local[f] = q;
  }
  return limited;
}

/**
 * A whole clip within human limits (after tweaks, which may push a joint past them). The lowest
 * sole keeps its height above the floor each frame, as pose tweaks do. Returns a new clip; the
 * frames changed here are added to stats.limited.
 */
export function limitClip(clip, L = HUMAN_LIMITS) {
  if (!clip?.frameCount) return clip;
  let limited = 0;
  const local = [];
  const root = [];
  const st = {};
  for (let f = 0; f < clip.frameCount; f++) {
    const before = clip.local[f];
    const after = limitPose(before, L, st);
    const r = clip.root[f].slice();
    if (moved(after, before)) {
      limited++;
      r[1] += soleHeight(before) - soleHeight(after);
    }
    local.push(after);
    root.push(r);
  }
  return { ...clip, local, root, stats: { ...clip.stats, limited: Math.max(clip.stats?.limited || 0, limited) } };
}
