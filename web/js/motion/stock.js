// Stock animations: ready-made poses (sitting, lying down, kneeling, ...) and loops (walk, run,
// jump, wave, ...) generated in code on the same 22-bone rig as captured takes. They open in the
// editor like any take, so trimming, prompt tweaks ("raise the arms", "make it loop", "slower"),
// clean-up and every exporter work on them too.
//
// Poses are authored with directions: an upper arm/forearm (or thigh/shin) points along a given
// direction in its parent's frame (arms: the chest, legs: the pelvis) and the elbow/knee hinges
// in the plane of the two. Loops are short functions of the phase. Every clip loops seamlessly
// (its last frame leads straight back into its first) and rests on the floor.

import { add, cross, dot, normalize, qconj, qfromAxisAngle, qfromBasis, qmul, qrotate, scale, sub } from "./math.js";
import { BONES, BONE_INDEX as B, REST_HIPS_HEIGHT, endSitePosition, forwardKinematics } from "./skeleton.js";
import { softClamp } from "./limits.js";
import { lowestSole } from "./solver.js";

const DEG = Math.PI / 180;
const FPS = 30;
const X = (d) => qfromAxisAngle([1, 0, 0], d * DEG);
const Y = (d) => qfromAxisAngle([0, 1, 0], d * DEG);
const Z = (d) => qfromAxisAngle([0, 0, 1], d * DEG);
const mul = (...qs) => qs.reduce((a, b) => qmul(a, b));
const lerp = (a, b, t) => a + (b - a) * t;
const lerpV = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));
const smooth = (t) => t * t * (3 - 2 * t);
const wave = (t) => (1 - Math.cos(2 * Math.PI * t)) / 2; // 0 → 1 → 0 over one cycle
/** Bump of height 1 at `c` (cyclic phase), width w. */
const bump = (p, c, w) => {
  let d = Math.abs(p - c) % 1;
  d = Math.min(d, 1 - d);
  return Math.exp(-((d / w) ** 2));
};
/** Piecewise-smooth curve through [t, value] keys over 0..1 (cyclic: the last key should match the first). */
function keys(t, ks) {
  for (let i = 0; i < ks.length - 1; i++) {
    const [t0, v0] = ks[i], [t1, v1] = ks[i + 1];
    if (t >= t0 && t <= t1) return lerp(v0, v1, smooth((t - t0) / Math.max(1e-9, t1 - t0)));
  }
  return ks[ks.length - 1][1];
}
const mirror = (v) => [-v[0], v[1], v[2]];

/**
 * Rotation for a two-bone limb whose first bone points along `restAxis` at rest and should point
 * along `a`, with the second bone along `b`. The joint between them bends toward `bendAxis` of the
 * first bone's frame. Returns [upper local rotation, lower local rotation].
 */
function aimLimb(restAxis, bendAxis, hingeSign, a, b, hint, fallback) {
  a = normalize(a);
  b = normalize(b);
  // The way the joint bends: the plane of the two bones, with the hint (the way it naturally
  // bends) taking over smoothly as the limb straightens and that plane becomes unreliable (a
  // nearly straight knee keeps facing forward instead of turning toward a slight sideways bend).
  let h = sub(hint, scale(a, dot(hint, a)));
  // A limb pointing along the hint (a leg stretched forward): use the fallback hint.
  if (Math.hypot(...h) < 0.3) h = sub(fallback, scale(a, dot(fallback, a)));
  const bend = normalize(add(sub(b, scale(a, dot(b, a))), scale(normalize(h), 0.05)));
  // Basis: the rest axis → a, the bend axis → bend, the third completes it.
  const toWorld = (rest, bendRest) => {
    const third = cross(rest, bendRest);
    return [rest, bendRest, third];
  };
  const [r0, b0, t0] = toWorld(restAxis, bendAxis);
  const t1 = cross(a, bend);
  // Matrix M with M·r0 = a, M·b0 = bend, M·t0 = t1: M = [a bend t1]·[r0 b0 t0]ᵀ
  const Mcols = [0, 1, 2].map((j) => [0, 1, 2].map((i) => a[i] * r0[j] + bend[i] * b0[j] + t1[i] * t0[j]));
  const upper = qfromBasis(Mcols[0], Mcols[1], Mcols[2]);
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) / DEG;
  const hingeAxis = cross(restAxis, bendAxis); // rotating about it takes rest toward bend
  const lower = qfromAxisAngle(hingeAxis, hingeSign * angle * DEG);
  return [upper, lower];
}

/**
 * A pose from a spec:
 *   hips: [pitch, yaw, roll] degrees (pitch + leans forward)    spine: [bend, twist, side]
 *   neck: [nod, turn, tilt]
 *   L / R: { u, f } upper arm and forearm directions in the chest frame, plus hand: [x, y, z] degrees
 *   LL / RL: { t, s, foot } thigh and shin directions in the pelvis frame; foot "flat" (level with
 *            the floor) or degrees (+ toes down)
 */
export function poseFrom(spec) {
  const q = BONES.map(() => [0, 0, 0, 1]);
  const [hp = 0, hy = 0, hr = 0] = spec.hips || [];
  q[B.Hips] = mul(Y(hy), X(hp), Z(hr));
  const [sb = 0, st = 0, ss = 0] = spec.spine || [];
  for (const b of [B.Spine, B.Spine1, B.Spine2]) q[b] = mul(Y(st / 3), X(sb / 3), Z(ss / 3));
  const [nn = 0, nt = 0, nl = 0] = spec.neck || [];
  q[B.Neck] = mul(Y(nt / 2), X(nn / 2), Z(nl / 2));
  q[B.Head] = q[B.Neck].slice();
  for (const [side, key, s] of [["Left", "L", 1], ["Right", "R", -1]]) {
    const arm = spec[key];
    if (arm?.u) {
      // Arm rest axis ±X; the elbow bends toward +Z (the front) in the T-pose.
      const [up, lo] = aimLimb([s, 0, 0], [0, 0, 1], 1, arm.u, arm.f || arm.u, arm.hint || [0, 0, 1], [0, 1, 0]);
      q[B[`${side}Arm`]] = up;
      q[B[`${side}ForeArm`]] = lo;
    }
    if (arm?.hand) q[B[`${side}Hand`]] = mul(X(s * arm.hand[0]), Y(arm.hand[1] || 0), Z(s * (arm.hand[2] || 0)));
    const leg = spec[key + "L"];
    if (leg?.t) {
      // Leg rest axis -Y; the knee bends the shin toward -Z (backward).
      const [up, lo] = aimLimb([0, -1, 0], [0, 0, -1], 1, leg.t, leg.s || leg.t, leg.hint || [0, 0, -1], [0, -1, 0]);
      q[B[`${side}UpLeg`]] = up;
      q[B[`${side}Leg`]] = lo;
    }
  }
  // Feet: level with the floor (facing where the shin's yaw points) or a fixed ankle angle.
  const fk = forwardKinematics(q, [0, REST_HIPS_HEIGHT, 0]);
  for (const [side, key] of [["Left", "LL"], ["Right", "RL"]]) {
    const foot = spec[key]?.foot ?? "flat";
    const fb = B[`${side}Foot`];
    if (foot === "flat") {
      const legW = fk.rot[B[`${side}Leg`]];
      const fwd = qrotate(fk.rot[B.Hips], [0, 0, 1]);
      const yaw = Math.atan2(fwd[0], fwd[2]);
      q[fb] = qmul(qconj(legW), qfromAxisAngle([0, 1, 0], yaw));
    } else q[fb] = X(foot);
  }
  return q;
}

/** Radius of the body around each joint (for resting on the floor when lying or sitting down). */
const RADIUS = {
  Hips: 0.1, Spine: 0.1, Spine1: 0.1, Spine2: 0.1, Neck: 0.05, Head: 0.1, Shoulder: 0.06, Arm: 0.05, ForeArm: 0.04,
  Hand: 0.03, UpLeg: 0.07, Leg: 0.05,
};
/** Root height that puts the lowest part of the body (soles, or any joint's surface) on the floor. */
export function groundY(local) {
  const fk = forwardKinematics(local, [0, REST_HIPS_HEIGHT, 0]);
  let low = lowestSole(fk);
  BONES.forEach(([name], b) => {
    const r = RADIUS[name.replace(/^(Left|Right)/, "")];
    if (r) low = Math.min(low, fk.pos[b][1] - r);
  });
  // Fingertips (a hand pressed on the floor), and the head's centre above the Head joint.
  for (const side of ["Left", "Right"]) low = Math.min(low, endSitePosition(fk, `${side}Hand`)[1] - 0.015);
  const head = fk.pos[B.Head], up = qrotate(fk.rot[B.Head], [0, 0.1, 0]);
  low = Math.min(low, head[1] + up[1] - 0.1);
  return REST_HIPS_HEIGHT - low;
}

// ---- Walking and running -------------------------------------------------------------------

const GAITS = {
  walk: { cycle: 1.1, hipMean: 4, hipAmp: 22, knee: 5, kneeStance: 12, kneeSwing: 58, stanceEnd: 0.6, lean: 3, arms: 20, armDown: 82, elbow: 15, yaw: 5, flight: 0 },
  run: { cycle: 0.72, hipMean: 16, hipAmp: 36, knee: 16, kneeStance: 22, kneeSwing: 95, stanceEnd: 0.38, lean: 11, arms: 38, armDown: 72, elbow: 88, yaw: 8, flight: 0.05 },
  sprint: { cycle: 0.6, hipMean: 24, hipAmp: 46, knee: 18, kneeStance: 20, kneeSwing: 115, stanceEnd: 0.32, lean: 17, arms: 58, armDown: 70, elbow: 85, yaw: 9, flight: 0.08 },
  sneak: { cycle: 1.5, hipMean: 34, hipAmp: 20, knee: 50, kneeStance: 8, kneeSwing: 35, stanceEnd: 0.65, lean: 24, arms: 8, armDown: 76, armFwd: 30, elbow: 75, yaw: 4, flight: 0 },
};

function gaitPose(g, p) {
  const q = BONES.map(() => [0, 0, 0, 1]);
  const legs = { Left: p, Right: (p + 0.5) % 1 };
  for (const [side, ph] of Object.entries(legs)) {
    const hip = g.hipMean + g.hipAmp * Math.cos(2 * Math.PI * (ph + 0.05));
    const swingPeak = g.stanceEnd + 0.3 * (1 - g.stanceEnd);
    const knee = g.knee + g.kneeStance * bump(ph, 0.15 * g.stanceEnd, 0.08) + g.kneeSwing * bump(ph, swingPeak, 0.35 * (1 - g.stanceEnd));
    // Foot flat on the floor in stance, heel strike, toe-off, toes up in swing.
    const extra = -8 * bump(ph, 0, 0.05) + 25 * bump(ph, g.stanceEnd, 0.06) - 6 * (ph > g.stanceEnd + 0.08 ? 1 : 0);
    q[B[`${side}UpLeg`]] = X(-hip);
    q[B[`${side}Leg`]] = X(knee);
    // Level with the floor (the pelvis leans forward by lean·0.4), within the ankle's range: in
    // the swing the foot hangs from the shin instead of staying level.
    q[B[`${side}Foot`]] = X(softClamp((hip - knee + extra - g.lean * 0.4) * DEG, -35 * DEG, 50 * DEG) / DEG);
  }
  const c = Math.cos(2 * Math.PI * (p + 0.05)); // +1 when the left leg is forward
  q[B.Hips] = mul(Y(-g.yaw * c), X(g.lean * 0.4));
  for (const b of [B.Spine, B.Spine1, B.Spine2]) q[b] = mul(Y((g.yaw * 1.6 * c) / 3), X((g.lean * 0.6) / 3));
  q[B.Neck] = X(-g.lean * 0.4);
  q[B.Head] = X(-g.lean * 0.3);
  for (const [side, s] of [["Left", 1], ["Right", -1]]) {
    const swing = -s * g.arms * c; // arms swing opposite to the legs
    q[B[`${side}Arm`]] = mul(X(-(swing + (g.armFwd || 0))), Z(-s * g.armDown));
    q[B[`${side}ForeArm`]] = Y(-s * (g.elbow + Math.max(0, swing) * 0.3));
    q[B[`${side}Hand`]] = X(s * 10);
  }
  return q;
}

function gaitClip(key) {
  const g = GAITS[key];
  const n = Math.round(g.cycle * FPS);
  const local = [], ys = [];
  for (let f = 0; f < n; f++) {
    const p = f / n;
    const q = gaitPose(g, p);
    local.push(q);
    // Lowest foot on the floor, plus a little flight between steps when running.
    const lift = g.flight * (bump(p, g.stanceEnd / 2 + 0.25 + 0.0, 0.08) + bump(p, g.stanceEnd / 2 + 0.75, 0.08));
    ys.push(REST_HIPS_HEIGHT - lowestSole(forwardKinematics(q, [0, REST_HIPS_HEIGHT, 0])) + lift);
  }
  // Travel that matches the steps: the root moves forward exactly as far as the planted (lowest)
  // foot moves back under the body, so it doesn't slide. In flight it keeps the average speed.
  const footZ = (f, side) => forwardKinematics(local[f], [0, ys[f], 0]).pos[B[`${side}Foot`]];
  const dz = [];
  for (let f = 0; f < n; f++) {
    const g = (f + 1) % n;
    const side = footZ(f, "Left")[1] < footZ(f, "Right")[1] ? "Left" : "Right";
    const a = footZ(f, side), b = footZ(g, side);
    dz.push(a[1] < 0.08 && b[1] < 0.08 ? Math.max(0, a[2] - b[2]) : null);
  }
  const known = dz.filter((v) => v !== null);
  const mean = known.length ? known.reduce((x, y) => x + y, 0) / known.length : 0.03;
  const steps = dz.map((v) => v ?? mean);
  const speed = (steps.reduce((x, y) => x + y, 0) / n) * FPS;
  return { local, ys, speed, steps };
}

// ---- The catalog ---------------------------------------------------------------------------

const down = [0, -1, 0];
const relaxed = { L: { u: [0.14, -1, 0.02], f: [0.1, -1, 0.14] }, R: { u: mirror([0.14, -1, 0.02]), f: mirror([0.1, -1, 0.14]) } };
const both = (u, f, extra = {}) => ({ L: { u, f, ...extra }, R: { u: mirror(u), f: mirror(f), ...extra } });
const legs = (t, s = t, foot = "flat") => ({ LL: { t, s, foot }, RL: { t: mirror(t), s: mirror(s), foot } });
const pose = (spec) => () => spec;

const SIT_CHAIR = { spine: [6], neck: [-4], ...both([0.12, -1, 0.35], [0.05, -0.45, 1]), ...legs([0.06, 0, 1], [0.02, -1, 0.06]) };

/**
 * key → { label, group, description, seconds, loop, pose(t) | gait }. pose(t) returns a spec for
 * phase t in 0..1; `root(t)` may add [x, y, z] to the root.
 */
export const STOCK = {
  // Poses
  tpose: { label: "T-pose", group: "Poses", description: "Arms straight out. The rig's rest pose, for binding and retargeting.", pose: pose({}) },
  apose: { label: "A-pose", group: "Poses", description: "Arms angled down at 45°, the other common bind pose.", pose: pose(both([1, -1, 0], [1, -1, 0])) },
  stand: { label: "Standing", group: "Poses", description: "Relaxed standing, arms at the sides.", pose: pose({ ...relaxed }) },
  handsHips: { label: "Hands on hips", group: "Poses", description: "Confident stance, fists on the hips.", pose: pose({ ...both([0.75, -0.65, -0.3], [-0.55, -0.8, 0.25], { hint: [0, 0, -1] }), ...legs([0.12, -1, 0]) }) },
  armsCrossed: { label: "Arms crossed", group: "Poses", description: "Standing with the arms folded across the chest.", pose: pose({ neck: [-3],
    L: { u: [0.25, -0.9, 0.35], f: [-0.95, 0.25, 0.35] }, R: { u: mirror([0.25, -0.9, 0.3]), f: mirror([-0.95, 0.15, 0.2]) }, ...legs([0.06, -1, 0]) }) },
  cheer: { label: "Arms up (cheer)", group: "Poses", description: "Both arms raised in a V: winning, celebrating.", pose: pose({ neck: [-12], ...both([0.5, 1, 0.05], [0.35, 1, 0.1]) }) },
  handsUp: { label: "Hands up", group: "Poses", description: "Surrender: elbows out, forearms straight up.", pose: pose({ ...both([1, 0.1, 0.05], [0.05, 1, 0.05]) }) },
  point: { label: "Pointing", group: "Poses", description: "Pointing ahead with the right arm.", pose: pose({ hips: [0, -10], neck: [0, 8], L: relaxed.L, R: { u: mirror([0.15, 0.12, 1]), f: mirror([0.1, 0.12, 1]) } }) },
  sitChair: { label: "Sitting (chair)", group: "Poses", description: "Seated upright at chair height, hands on the thighs. Place a seat under it in your scene.", pose: pose(SIT_CHAIR) },
  sitFloor: { label: "Sitting cross-legged", group: "Poses", description: "On the floor with crossed legs, hands on the knees.", pose: pose({ spine: [12], neck: [-8],
    ...both([0.25, -1, 0.4], [0.35, -0.35, 1]),
    LL: { t: [0.75, -0.1, 0.65], s: [-0.85, -0.12, 0.45], foot: 30 }, RL: { t: mirror([0.75, -0.1, 0.65]), s: mirror([-0.85, -0.05, 0.3]), foot: 30 } }) },
  sitLegsOut: { label: "Sitting, legs out", group: "Poses", description: "On the floor, legs stretched out, leaning back on the hands.", pose: pose({ hips: [-22], spine: [-4], neck: [16],
    ...both([0.2, -0.6, -0.78], [0.18, -0.62, -0.76], { hand: [0, 0, 60] }), ...legs([0.07, -0.4, 0.92], [0.06, -0.42, 0.9], 15) }) },
  kneel: { label: "Kneeling", group: "Poses", description: "Upright on both knees.", pose: pose({ ...relaxed, ...legs([0.04, -1, 0.04], [0, -0.05, -1], 70) }) },
  kneelOne: { label: "Kneeling on one knee", group: "Poses", description: "Left foot forward, right knee down: proposing, taking a knee.", pose: pose({ spine: [4], ...both([0.15, -1, 0.3], [0.1, -0.6, 1]),
    LL: { t: [0.08, -0.05, 1], s: [0, -1, 0.05] }, RL: { t: mirror([0.06, -1, -0.15]), s: mirror([0, -0.15, -1]), foot: 55 } }) },
  crouch: { label: "Crouching", group: "Poses", description: "Low squat on the heels, arms forward for balance.", pose: pose({ spine: [35], neck: [-25], ...both([0.3, -0.55, 0.8], [0.15, -0.2, 1]),
    ...legs([0.3, -0.35, 1], [0.05, -1, -0.45]) }) },
  lieBack: { label: "Lying on the back", group: "Poses", description: "Flat on the back, face up, arms at the sides.", pose: pose({ hips: [-90], ...both([0.2, -1, 0], [0.2, -1, 0]), ...legs([0.06, -1, 0], [0.06, -1, 0], 25) }) },
  lieFront: { label: "Lying face down", group: "Poses", description: "Face down, head turned to the side, arms bent up by the head.", pose: pose({ hips: [90], neck: [-20, 70],
    ...both([1, 0.35, 0], [0.05, 1, 0], { hand: [90, 0, 0] }), ...legs([0.06, -1, 0], [0.06, -1, 0], 75) }) },
  lieSide: { label: "Lying on the side", group: "Poses", description: "On the right side, knees bent, head resting on the lower arm.", pose: pose({ hips: [0, 0, 90], spine: [10], neck: [10, 0, -20],
    L: { u: [0.15, -1, 0.35], f: [0.05, -0.4, 1] }, R: { u: mirror([0, 1, 0.3]), f: mirror([0, 0.3, 1]) },
    LL: { t: [0.02, -0.75, 0.7], s: [0, -1, -0.3], foot: 25 }, RL: { t: mirror([0.02, -0.85, 0.55]), s: mirror([0, -1, -0.45]), foot: 25 } }) },
  plank: { label: "Push-up plank", group: "Poses", description: "Straight body, held up on the hands and toes.", pose: pose({ hips: [74], neck: [-30], ...both([0.14, -0.28, 1], [0.14, -0.28, 1], { hand: [0, 0, 70] }), ...legs([0.05, -1, 0], [0.05, -1, 0], 70) }) },

  // Loops
  idle: { label: "Idle (breathing)", group: "Moves", description: "Standing still with breathing and a little weight shift.", loop: true, seconds: 4, pose: (t) => {
    const b = Math.sin(2 * Math.PI * t * 2), s = Math.sin(2 * Math.PI * t);
    return { hips: [0, 2 * s, 1.5 * s], spine: [1.5 * b, -2 * s, -1.5 * s], neck: [-1 * b, 6 * Math.sin(2 * Math.PI * (t + 0.2)), 0],
      L: { u: [0.14, -1, 0.02 + 0.02 * b], f: [0.1, -1, 0.14] }, R: { u: mirror([0.14, -1, 0.02 + 0.02 * b]), f: mirror([0.1, -1, 0.14]) },
      LL: { t: [0.06 + 0.02 * s, -1, 0], s: [0.06, -1, 0] }, RL: { t: mirror([0.06 - 0.02 * s, -1, 0]), s: mirror([0.06, -1, 0]) } };
  }, root: (t) => [0.02 * Math.sin(2 * Math.PI * t), 0, 0] },
  walk: { label: "Walk", group: "Moves", description: "A relaxed walking cycle.", loop: true, gait: "walk", travel: true },
  run: { label: "Run", group: "Moves", description: "A jogging/running cycle with arms pumping.", loop: true, gait: "run", travel: true },
  sprint: { label: "Sprint", group: "Moves", description: "Fast sprint, leaning forward, long strides.", loop: true, gait: "sprint", travel: true },
  sneak: { label: "Sneak", group: "Moves", description: "Crouched, careful sneaking walk.", loop: true, gait: "sneak", travel: true },
  jump: { label: "Jump", group: "Moves", description: "Crouch, jump straight up, land and recover.", loop: true, seconds: 1.6, pose: (t) => {
    const k = keys(t, [[0, 0], [0.22, 1], [0.33, -0.1], [0.45, 0.25], [0.62, 0.15], [0.72, 0.9], [0.85, 0.5], [1, 0]]);
    const arms = keys(t, [[0, 0], [0.22, -0.6], [0.36, 1], [0.6, 0.8], [0.72, 0.1], [1, 0]]);
    const a = arms >= 0 ? lerpV([0.14, -1, 0.05], [0.25, 1, 0.15], arms) : lerpV([0.14, -1, 0.05], [0.1, -0.6, -0.8], -arms);
    return { spine: [25 * Math.max(0, k)], neck: [-15 * Math.max(0, k)], ...both(a, a),
      ...legs([0.1, -Math.cos(Math.max(0, k) * 80 * DEG), Math.sin(Math.max(0, k) * 80 * DEG)], [0.08, -1, -0.95 * Math.max(0, k)], k < 0 ? 35 : "flat") };
  }, root: (t) => [0, Math.max(0, 0.38 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.33) / 0.37)))), 0], floor: "feetOnce" },
  jacks: { label: "Jumping jacks", group: "Moves", description: "Arms overhead and feet apart, back together.", loop: true, seconds: 1, pose: (t) => {
    const w = wave(t), phi = lerp(-78, 75, w) * DEG;
    const u = [Math.cos(phi), Math.sin(phi), 0.05];
    return { neck: [0], ...both(u, [u[0] * 0.9 - 0.1 * w, u[1], 0.1]), ...legs([Math.sin(lerp(3, 16, w) * DEG), -1, 0], [Math.sin(lerp(3, 14, w) * DEG), -1, 0]) };
  }, root: (t) => [0, 0.05 * Math.abs(Math.sin(2 * Math.PI * t)), 0] },
  squat: { label: "Squats", group: "Moves", description: "Bodyweight squats, arms out front.", loop: true, seconds: 2, pose: (t) => {
    const w = wave(t), hip = 100 * w * DEG, knee = 115 * w * DEG;
    return { spine: [30 * w], neck: [-25 * w], ...both([0.15, lerp(-1, -0.05, w), lerp(0.05, 1, w)], [0.12, lerp(-1, -0.05, w), lerp(0.1, 1, w)]),
      ...legs([0.14, -Math.cos(hip), Math.sin(hip)], [0.12, -Math.cos(hip - knee), Math.sin(hip - knee)]) };
  } },
  wave: { label: "Wave", group: "Moves", description: "Friendly wave with the right hand.", loop: true, seconds: 2, pose: (t) => {
    const sw = Math.sin(2 * Math.PI * t * 2);
    return { neck: [0, -6, 6], hips: [0, 5], L: relaxed.L, R: { u: mirror([0.95, 0.45, 0.15]), f: mirror([0.35 * sw - 0.05, 1, 0.12]), hand: [0, 0, -10 * sw] } };
  } },
  clap: { label: "Clap", group: "Moves", description: "Clapping in front of the chest.", loop: true, seconds: 1, pose: (t) => {
    const c = keys((t * 2) % 1, [[0, 0], [0.35, 1], [0.5, 1], [1, 0]]);
    return { neck: [4], ...both([0.45, -0.55, 0.7], lerpV([0.65, 0.1, 0.75], [-0.35, 0.15, 0.95], c), { hand: [80, 0, 0] }) };
  } },
  punch: { label: "Punch combo", group: "Moves", description: "Boxing guard, left jab then right cross.", loop: true, seconds: 1.6, pose: (t) => {
    const jab = bump(t, 0.22, 0.07), cross = bump(t, 0.62, 0.08);
    const guard = { u: [0.35, -0.75, 0.45], f: [-0.25, 0.85, 0.5] };
    const hit = { u: [0.05, 0.08, 1], f: [0.02, 0.08, 1] };
    const arm = (k) => ({ u: lerpV(guard.u, hit.u, k), f: lerpV(guard.f, hit.f, k) });
    const L = arm(jab), R = arm(cross);
    return { hips: [5, 18 - 30 * cross + 8 * jab], spine: [8, -12 * cross + 10 * jab], neck: [-6, -10 + 25 * cross], L, R: { u: mirror(R.u), f: mirror(R.f) },
      LL: { t: [0.12, -1, 0.25], s: [0.1, -1, 0.1] }, RL: { t: mirror([0.12, -1, -0.2]), s: mirror([0.1, -1, -0.3]) } };
  } },
  dance: { label: "Dance (bounce)", group: "Moves", description: "A simple groove: knees bounce on the beat, hips sway, arms swing.", loop: true, seconds: 2, pose: (t) => {
    const beat = wave((t * 4) % 1), sway = Math.sin(2 * Math.PI * t), k = 25 * beat * DEG;
    const armL = lerpV([0.4, -0.6, 0.6], [0.6, 0.6, 0.4], wave((t * 2) % 1)), armR = lerpV([0.4, -0.6, 0.6], [0.6, 0.6, 0.4], wave((t * 2 + 0.5) % 1));
    return { hips: [5, 10 * sway, 6 * sway], spine: [5, -14 * sway, -8 * sway], neck: [8 * beat - 4, 10 * sway, 0],
      L: { u: armL, f: [armL[0] - 0.5, armL[1] + 0.6, 0.6] }, R: { u: mirror(armR), f: mirror([armR[0] - 0.5, armR[1] + 0.6, 0.6]) },
      ...legs([0.14, -Math.cos(k), Math.sin(k)], [0.12, -Math.cos(k * 1.2 - 2 * k), Math.sin(-k)]) };
  }, root: (t) => [0.05 * Math.sin(2 * Math.PI * t), 0, 0] },
  sitIdle: { label: "Sitting idle", group: "Moves", description: "Seated on a chair, breathing and looking around.", loop: true, seconds: 4, pose: (t) => {
    const b = Math.sin(2 * Math.PI * t * 2);
    return { ...SIT_CHAIR, spine: [6 + 1.5 * b], neck: [-4 - b, 25 * Math.sin(2 * Math.PI * t), 0] };
  } },
};

export const STOCK_GROUPS = ["Poses", "Moves"];

/**
 * Build a stock clip. opts.root "track" makes walks and runs travel forward (+Z) at the speed of
 * their steps; "inplace" keeps them on the spot. Static poses are 1 s long.
 */
export function buildStock(key, opts = {}) {
  const def = STOCK[key];
  if (!def) throw new Error(`Unknown stock animation ${key}`);
  const local = [];
  const root = [];
  if (def.gait) {
    const { local: l, ys, speed, steps } = gaitClip(def.gait);
    const cycles = 2;
    let z = 0;
    for (let c = 0; c < cycles; c++) {
      l.forEach((q, f) => {
        local.push(q.map((r) => r.slice()));
        root.push([0, ys[f], opts.root === "track" ? z : 0]);
        z += steps[f];
      });
    }
    return { fps: FPS, frameCount: local.length, local, root, stats: { stock: key, speed } };
  }
  const n = def.loop ? Math.round((def.seconds || 2) * FPS) : FPS;
  let baseY = null;
  for (let f = 0; f < n; f++) {
    const t = def.loop ? f / n : 0;
    const q = poseFrom(def.pose(t));
    const extra = def.root ? def.root(t) : [0, 0, 0];
    // Jumps keep the standing floor height (the root curve lifts them); others rest on the floor.
    const y = def.floor === "feetOnce" ? REST_HIPS_HEIGHT - lowestSole(forwardKinematics(q, [0, REST_HIPS_HEIGHT, 0])) : groundY(q);
    if (baseY === null) baseY = y;
    local.push(q);
    root.push([extra[0], y + extra[1], extra[2]]);
  }
  return { fps: FPS, frameCount: n, local, root, stats: { stock: key } };
}

// ---- Blending a stock animation under a capture ----------------------------------------------
//
// A captured take can sit on a stock animation (take.settings.blend = { stock, parts }): the
// body parts in `parts` come from the stock clip and the rest from the video. Each kind of stock
// animation has a sensible default, e.g. sitting keeps the seated legs and hips while the video
// drives the torso, arms and head; lying down keeps the whole body horizontal while the video
// moves the arms and head; an arm pose (arms crossed, hands on hips) keeps the arms only.

/** Body parts that can be taken from either source, and their bones. */
export const BLEND_PARTS = {
  root: { label: "Position", bones: [] },
  hips: { label: "Hips", bones: ["Hips"] },
  legs: { label: "Legs", bones: ["LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"] },
  spine: { label: "Torso", bones: ["Spine", "Spine1", "Spine2"] },
  arms: { label: "Arms", bones: ["LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "RightShoulder", "RightArm", "RightForeArm", "RightHand"] },
  head: { label: "Head", bones: ["Neck", "Head"] },
};

/** Kinds of stock animation → the parts the stock keeps by default, with a plain explanation. */
export const BLEND_RULES = {
  lower: { parts: ["root", "hips", "legs"], text: "keeps the legs, hips and position; your video moves the torso, arms and head" },
  lying: { parts: ["root", "hips", "spine", "legs"], text: "keeps the body lying flat; your video moves the arms and head" },
  hold: { parts: ["root", "hips", "spine", "legs", "arms"], text: "holds the body; your video moves the head" },
  arms: { parts: ["arms"], text: "keeps the arms; your video moves everything else" },
};
const LAYER = {
  lying: ["lieBack", "lieFront", "lieSide"],
  hold: ["plank"],
  arms: ["tpose", "apose", "handsHips", "armsCrossed", "cheer", "handsUp", "point", "wave", "clap", "punch"],
};
/** The blend rule key of a stock animation (anything not listed keeps the lower body). */
export function blendRule(key) {
  return Object.keys(LAYER).find((k) => LAYER[k].includes(key)) || "lower";
}
/** Default blend settings for a stock animation. */
export function defaultBlend(key) {
  return { stock: key, parts: BLEND_RULES[blendRule(key)].parts.slice() };
}

/**
 * Combine a solved capture clip with a stock animation. The stock clip loops in time with the
 * capture (still poses hold). opts.root "track" lets stock walks travel. Returns a new clip.
 */
export function blendWithStock(clip, blend, opts = {}) {
  if (!blend?.stock || !STOCK[blend.stock] || !clip?.frameCount) return clip;
  const parts = new Set(blend.parts || defaultBlend(blend.stock).parts);
  const stock = buildStock(blend.stock, { root: opts.root });
  const fromStock = new Set();
  for (const p of parts) for (const name of BLEND_PARTS[p]?.bones || []) fromStock.add(B[name]);
  const ratio = stock.fps / (clip.fps || 30);
  const stockLen = stock.frameCount;
  const cycleTravel = stock.root[stockLen - 1].map((v, i) => v - stock.root[0][i] + (stock.root[1]?.[i] ?? v) - stock.root[0][i]);
  const local = [], root = [];
  for (let f = 0; f < clip.frameCount; f++) {
    const sf = STOCK[blend.stock].loop || STOCK[blend.stock].gait ? Math.floor(f * ratio) % stockLen : 0;
    const laps = STOCK[blend.stock].gait ? Math.floor((f * ratio) / stockLen) : 0;
    const cap = clip.local[f], st = stock.local[sf];
    const q = cap.map((r, b) => (fromStock.has(b) ? st[b].slice() : r.slice()));
    // Stock hips under a video torso: the video's lean (its hips' tilt, without the turn) goes
    // into the spine, so bending forward or sideways still shows.
    if (parts.has("hips") && !parts.has("spine")) {
      const H = cap[B.Hips];
      const fwd = qrotate(H, [0, 0, 1]);
      const yaw = qfromAxisAngle([0, 1, 0], Math.atan2(fwd[0], fwd[2]));
      const tilt = qmul(qconj(yaw), H);
      q[B.Spine] = qmul(tilt, q[B.Spine]);
    }
    local.push(q);
    if (parts.has("root")) {
      const r = stock.root[sf];
      // Walks keep travelling lap after lap.
      root.push([r[0] + laps * cycleTravel[0], r[1], r[2] + laps * cycleTravel[2]]);
    } else if (parts.has("legs") || parts.has("hips")) {
      // Video position, stock legs: keep the stock height so the feet stay on the floor.
      root.push([clip.root[f][0], stock.root[sf][1], clip.root[f][2]]);
    } else {
      root.push(clip.root[f].slice());
    }
  }
  return { ...clip, local, root, stats: { ...clip.stats, blend: blend.stock } };
}
