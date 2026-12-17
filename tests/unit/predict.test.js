// The predictive filter (Kalman + RTS smoother) that cleans landmark tracks before solving,
// plus the rotation clean-up after solving: gap bridging, glitch rejection, confidence
// weighting, wrist-twist continuity, despiking, and the whole pipeline against the old filter.

import assert from "node:assert/strict";
import test from "node:test";

import { qangle, qfromAxisAngle, qmul } from "../../web/js/motion/math.js";
import { predictTrack, smoothTrack } from "../../web/js/motion/filters.js";
import { BONE_INDEX as B, BONES, forwardKinematics } from "../../web/js/motion/skeleton.js";
import { despikeRotations, solveTake } from "../../web/js/motion/solver.js";
import { poseLandmarks, rng, toImage, toMediaPipeWorld } from "./synthetic.js";

const DEG = Math.PI / 180;
const FPS = 30;
const wave = (i) => [0.3 * Math.sin(i / 8), 0.1 * Math.cos(i / 11), 0];

test("a gap is bridged along the motion's curve, with no kink in speed at its ends", () => {
  const truth = Array.from({ length: 90 }, (_, i) => wave(i));
  const track = truth.map((p, i) => (i >= 40 && i < 52 ? null : p)); // 0.4 s missing
  const { track: out } = predictTrack(track, FPS, 0.3);
  assert.ok(out.every((p) => p && p.every(Number.isFinite)), "every frame filled");
  const maxErr = Math.max(...out.slice(40, 52).map((p, i) => Math.hypot(p[0] - truth[40 + i][0], p[1] - truth[40 + i][1])));
  const linear = Math.max(...truth.slice(40, 52).map((p, i) => {
    const t = (i + 1) / 13, a = truth[39], b = truth[52];
    return Math.hypot(p[0] - (a[0] + t * (b[0] - a[0])), p[1] - (a[1] + t * (b[1] - a[1])));
  }));
  assert.ok(maxErr < linear * 0.7, `follows the curve (${(maxErr * 100).toFixed(1)} cm vs straight line ${(linear * 100).toFixed(1)} cm)`);
  const vel = out.slice(1).map((p, i) => p[0] - out[i][0]);
  const acc = vel.slice(1).map((v, i) => Math.abs(v - vel[i]));
  const kink = Math.max(...acc.slice(37, 53));
  const real = 0.3 / 64; // the wave's own peak acceleration per frame²
  // A straight-line fill would turn sharply at both ends (several times the real acceleration).
  assert.ok(kink < real * 1.5, `no speed kink at the gap's ends (${(kink * 1000).toFixed(2)} vs real ${(real * 1000).toFixed(2)} mm/frame²)`);
});

test("a one-frame glitch is rejected; a real jump that persists is followed", () => {
  const track = Array.from({ length: 60 }, (_, i) => wave(i));
  track[30] = [track[30][0] + 0.5, track[30][1], 0]; // 50 cm spike
  const { track: out, rejected } = predictTrack(track, FPS, 0.3);
  assert.ok(rejected >= 1, "the spike is flagged");
  assert.ok(Math.abs(out[30][0] - wave(30)[0]) < 0.02, `the spike is ignored (${(Math.abs(out[30][0] - wave(30)[0]) * 100).toFixed(1)} cm off)`);
  const step = Array.from({ length: 60 }, (_, i) => [i < 30 ? 0 : 0.4, 0, 0]);
  const { track: s } = predictTrack(step, FPS, 0.3);
  assert.ok(Math.abs(s[45][0] - 0.4) < 0.01, "a jump that stays is real and is followed");
});

test("faint detections count for less than confident ones", () => {
  const rand = rng(3);
  const truth = Array.from({ length: 120 }, (_, i) => wave(i));
  const conf = truth.map((_, i) => (i % 2 ? 0.1 : 1));
  const track = truth.map((p, i) => (i % 2 ? p.map((v) => v + (rand() - 0.5) * 0.12) : p.map((v) => v + (rand() - 0.5) * 0.01)));
  const err = (o) => o.reduce((s, p, i) => s + Math.hypot(p[0] - truth[i][0], p[1] - truth[i][1]), 0) / o.length;
  const weighted = err(predictTrack(track, FPS, 0.3, { conf }).track);
  const flat = err(predictTrack(track, FPS, 0.3).track);
  assert.ok(weighted < flat * 0.6, `confidence weighting helps (${(weighted * 100).toFixed(2)} vs ${(flat * 100).toFixed(2)} cm)`);
});

test("smoother and more accurate than the old One Euro filter on noisy motion", () => {
  const rand = rng(5);
  const truth = Array.from({ length: 150 }, (_, i) => wave(i));
  const noisy = truth.map((p) => p.map((v) => v + (rand() - 0.5) * 0.04));
  const err = (o) => o.reduce((s, p, i) => s + Math.hypot(p[0] - truth[i][0], p[1] - truth[i][1]), 0) / o.length;
  const jank = (o) => o.slice(2).reduce((s, p, i) => s + Math.hypot(p[0] - 2 * o[i + 1][0] + o[i][0], p[1] - 2 * o[i + 1][1] + o[i][1]), 0);
  const kf = predictTrack(noisy, FPS, 0.5).track;
  const old = smoothTrack(noisy, FPS, 0.5);
  assert.ok(err(kf) < err(old), `error ${(err(kf) * 100).toFixed(2)} vs ${(err(old) * 100).toFixed(2)} cm`);
  assert.ok(jank(kf) < jank(old) * 0.5, `jank ${jank(kf).toFixed(3)} vs ${jank(old).toFixed(3)}`);
});

test("despike removes a 1-3 frame rotation glitch but keeps real motion", () => {
  const n = 40;
  const local = Array.from({ length: n }, (_, f) => BONES.map((_, b) => (b === B.LeftArm ? qfromAxisAngle([0, 0, 1], f * 0.02) : [0, 0, 0, 1])));
  for (const f of [15, 16]) local[f][B.LeftArm] = qfromAxisAngle([1, 0, 0], 2.5);
  const fixed = despikeRotations(local);
  assert.ok(fixed >= 1);
  for (const f of [15, 16]) assert.ok(qangle(local[f][B.LeftArm], qfromAxisAngle([0, 0, 1], f * 0.02)) < 2 * DEG, `frame ${f} restored`);
  assert.ok(qangle(local[30][B.LeftArm], qfromAxisAngle([0, 0, 1], 0.6)) < 1e-6, "real motion untouched");
});

/** A synthetic take: the hand twisting steadily through ±180°, and the arm waving. */
function twistTake(n, noise = 0) {
  const rand = rng(9);
  return {
    fps: FPS,
    aspect: 16 / 9,
    frames: Array.from({ length: n }, (_, f) => {
      const q = BONES.map(() => [0, 0, 0, 1]);
      q[B.LeftArm] = qfromAxisAngle([0, 0, 1], -0.5 + 0.3 * Math.sin(f / 6));
      q[B.LeftForeArm] = qfromAxisAngle([0, 1, 0], -0.6); // elbow bent forward
      q[B.LeftHand] = qfromAxisAngle([1, 0, 0], 2.0 + f * 0.06); // twists past 180°
      const { P } = poseLandmarks(q, [0, 0.95, 0]);
      const Pn = P.map((p) => p.map((v) => v + (rand() - 0.5) * noise));
      return { world: toMediaPipeWorld(Pn), image: toImage(Pn, 16 / 9, [0, 0, 0]), vis: P.map(() => 0.99) };
    }),
  };
}

test("wrist twist stays continuous through ±180° (no hand flip)", () => {
  const clip = solveTake(twistTake(60), { smoothing: 0.3 });
  for (const b of ["LeftHand", "LeftForeArm"]) {
    const steps = clip.local.slice(1).map((q, f) => qangle(q[B[b]], clip.local[f][B[b]]) / DEG);
    assert.ok(Math.max(...steps) < 15, `${b}: largest step ${Math.max(...steps).toFixed(1)}°/frame`);
  }
});

test("on noisy landmarks the new pipeline is smoother and closer to the truth than the old one", () => {
  const n = 90;
  const rand = rng(11);
  const pose = (f) => {
    const q = BONES.map(() => [0, 0, 0, 1]);
    q[B.LeftArm] = qfromAxisAngle([0, 0, 1], -0.6 + 0.5 * Math.sin(f / 7));
    q[B.RightArm] = qfromAxisAngle([0, 0, 1], 0.6 - 0.4 * Math.sin(f / 9));
    q[B.LeftForeArm] = qfromAxisAngle([0, 1, 0], 0.5 + 0.3 * Math.sin(f / 5));
    for (const [s, ph] of [["Left", 0], ["Right", Math.PI]]) {
      const k = 0.4 + 0.3 * Math.sin(f / 8 + ph);
      q[B[`${s}UpLeg`]] = qfromAxisAngle([1, 0, 0], -k / 2);
      q[B[`${s}Leg`]] = qfromAxisAngle([1, 0, 0], k);
    }
    return q;
  };
  const t = {
    fps: FPS,
    aspect: 16 / 9,
    frames: Array.from({ length: n }, (_, f) => {
      const { P } = poseLandmarks(pose(f), [0, 0.95, 0]);
      const vis = P.map(() => 0.5 + 0.5 * rand());
      const Pn = P.map((p, k) => p.map((v) => v + (rand() - 0.5) * 0.05 / vis[k]));
      if (f === 40) Pn[15] = Pn[15].map((v) => v + 0.3); // a wrist glitch
      return { world: toMediaPipeWorld(Pn), image: toImage(P, 16 / 9, [0, 0, 0]), vis: vis.map((v) => Math.max(v, 0.51)) };
    }),
  };
  const JOINTS = [B.LeftHand, B.RightHand, B.LeftForeArm, B.LeftFoot, B.RightFoot, B.LeftLeg, B.RightLeg];
  const score = (clip) => {
    let err = 0, jank = 0;
    const pos = clip.local.map((q) => forwardKinematics(q, [0, 0.95, 0]).pos);
    pos.forEach((p, f) => {
      const tp = forwardKinematics(pose(f), [0, 0.95, 0]).pos;
      for (const j of JOINTS) err += Math.hypot(...p[j].map((v, i) => v - tp[j][i]));
      if (f >= 2) for (const j of JOINTS) jank += Math.hypot(...p[j].map((v, i) => v - 2 * pos[f - 1][j][i] + pos[f - 2][j][i]));
    });
    return { err: err / (n * JOINTS.length), jank: jank / ((n - 2) * JOINTS.length) };
  };
  const now = score(solveTake(t, { smoothing: 0.5 }));
  const old = score(solveTake(t, { smoothing: 0.5, predictor: false }));
  assert.ok(now.err < old.err, `error ${(now.err * 100).toFixed(2)} vs ${(old.err * 100).toFixed(2)} cm`);
  assert.ok(now.jank < old.jank * 0.7, `jank ${(now.jank * 1000).toFixed(2)} vs ${(old.jank * 1000).toFixed(2)} mm/frame²`);
});
