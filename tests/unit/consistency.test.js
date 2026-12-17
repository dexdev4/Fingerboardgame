// Consistency: nothing pops from one frame to the next unless the person really moved like that.
// Covers the smoothing spline (filters.js smoothFit), the foot lock's smooth root, the remembered
// knee/elbow hinges (no thigh or upper-arm spin as a limb straightens), twist readings folded
// back at the joint limits (no flip between the two ends), and short glimpses of a part.

import assert from "node:assert/strict";
import test from "node:test";

import { qconj, qfromAxisAngle, qmul, qrotate, qtwist } from "../../web/js/motion/math.js";
import { BONE_INDEX as B, BONES, REST_HIPS_HEIGHT, forwardKinematics } from "../../web/js/motion/skeleton.js";
import { smoothFit, splineMu } from "../../web/js/motion/filters.js";
import { lockFeet } from "../../web/js/motion/cleanup.js";
import { lowestSole, partVisibility, solveTake } from "../../web/js/motion/solver.js";
import { limitFrames } from "../../web/js/motion/limits.js";
import { buildStock } from "../../web/js/motion/stock.js";
import { poseLandmarks, rng, toImage, toMediaPipeWorld } from "./synthetic.js";

const DEG = Math.PI / 180;
const ASPECT = 16 / 9;
const idPose = () => BONES.map(() => [0, 0, 0, 1]);
const ax = (a, d) => qfromAxisAngle(a, d * DEG);
const acc = (xs, f) => xs[f] - 2 * xs[f - 1] + xs[f - 2];

test("smoothFit: keeps straight lines, bridges gaps smoothly and takes out noise", () => {
  const line = Array.from({ length: 30 }, (_, i) => 0.5 + 0.1 * i);
  smoothFit(line, line.map(() => 1), 50).forEach((v, i) => assert.ok(Math.abs(v - line[i]) < 1e-6));
  // No data in the middle: the curve carries on (here: the straight line through both ends).
  const w = line.map((_, i) => (i >= 10 && i < 20 ? 0 : 1));
  smoothFit(line, w, 5).forEach((v, i) => assert.ok(Math.abs(v - line[i]) < 1e-4, `bridged at ${i}`));
  // Noise on a slow wave: much closer to the wave afterwards.
  const rand = rng(3);
  const wave = Array.from({ length: 200 }, (_, i) => Math.sin(i / 15));
  const noisy = wave.map((v) => v + (rand() - 0.5) * 0.2);
  const fit = smoothFit(noisy, noisy.map(() => 1), splineMu(30, 0.3));
  const err = (xs) => Math.sqrt(xs.reduce((s, v, i) => s + (v - wave[i]) ** 2, 0) / xs.length);
  assert.ok(err(fit) < err(noisy) * 0.6, `noise ${err(noisy).toFixed(3)} → ${err(fit).toFixed(3)}`);
});

test("foot lock: the body moves smoothly from step to step, planted feet still hold", () => {
  // A walk on the spot whose tracked root wobbles (noise) and drifts in a different step at each
  // footfall, as the solved legs do: holding each planted foot exactly would jerk the body there.
  const stock = buildStock("walk", { root: "inplace" });
  const n = stock.frameCount;
  const rand = rng(5);
  const root = stock.root.map((r, f) => [r[0] + 0.015 * Math.sin(f * 1.9) + 0.03 * Math.floor(f / 15), r[1], r[2] + (rand() - 0.5) * 0.02]);
  const clip = { ...stock, root };
  const locked = lockFeet(clip);
  const xs = locked.root.map((r) => r[0]), zs = locked.root.map((r) => r[2]);
  let worst = 0;
  for (let f = 2; f < n; f++) worst = Math.max(worst, Math.hypot(acc(xs, f), acc(zs, f)));
  const slide = (c) => {
    let s = 0;
    for (let f = 1; f < n; f++) {
      const a = forwardKinematics(c.local[f], c.root[f]).pos, b = forwardKinematics(c.local[f - 1], c.root[f - 1]).pos;
      const k = a[B.LeftFoot][1] < a[B.RightFoot][1] ? B.LeftFoot : B.RightFoot;
      s += Math.hypot(a[k][0] - b[k][0], a[k][2] - b[k][2]);
    }
    return s / (n - 1);
  };
  // (Following each planted foot exactly, as before, gave 52 mm/frame² here.)
  assert.ok(worst < 0.025, `root acceleration at most ${(worst * 1000).toFixed(1)} mm/frame²`);
  assert.ok(slide(locked) < slide(clip) * 0.8, `planted foot slide ${(slide(clip) * 1000).toFixed(1)} → ${(slide(locked) * 1000).toFixed(1)} mm/frame`);
});

/** Frames of a synthetic take from local poses (a camera straight ahead). */
const takeOf = (poses) => ({
  fps: 30,
  aspect: ASPECT,
  frames: poses.map((q) => {
    const { P } = poseLandmarks(q, [0, 0.95, 0]);
    return { world: toMediaPipeWorld(P), image: toImage(P, ASPECT, [0, 0, 0]), vis: P.map(() => 0.99) };
  }),
});

/** The thigh's turn about its own axis relative to the plain swing from the rest pose (degrees). */
function thighTwist(local) {
  const T = local[B.LeftUpLeg];
  const d = qrotate(T, [0, -1, 0]);
  const swing = (() => {
    const a = [0, -1, 0];
    const c = [a[1] * d[2] - a[2] * d[1], a[2] * d[0] - a[0] * d[2], a[0] * d[1] - a[1] * d[0]];
    const s = Math.hypot(...c), cosA = a[0] * d[0] + a[1] * d[1] + a[2] * d[2];
    return s < 1e-9 ? [0, 0, 0, 1] : qfromAxisAngle(c.map((v) => v / s), Math.atan2(s, cosA));
  })();
  const t = qtwist(qmul(qconj(swing), T), [0, -1, 0]);
  return (-2 * Math.atan2(t[1], t[3])) / DEG;
}

test("a knee straightening and bending again doesn't spin the thigh", () => {
  // The thigh turned in 30° (the knee bends a little sideways), the knee bending and straightening
  // with straight stretches in between, where the plane of the bend can't be seen.
  // Bent over frames 0-30 and 60-90, straight in between and after.
  const poses = Array.from({ length: 120 }, (_, f) => {
    const q = idPose();
    const bend = 50 * Math.max(0, Math.sin((f / 120) * 4 * Math.PI)) ** 2;
    q[B.LeftUpLeg] = qmul(ax([1, 0, 0], -bend / 2), ax([0, -1, 0], 30));
    q[B.LeftLeg] = ax([1, 0, 0], bend);
    return q;
  });
  const clip = solveTake(takeOf(poses), { humanLimits: true });
  const tw = clip.local.map(thighTwist);
  let step = 0;
  for (let f = 20; f < tw.length; f++) step = Math.max(step, Math.abs(tw[f] - tw[f - 1])); // once the first bend has shown the turn
  // (Without the hinge memory it snapped 29° → 20° → 0° as the knee straightened.)
  assert.ok(step < 5, `thigh twist changes at most ${step.toFixed(1)}°/frame`);
  // Through the straight stretch it keeps (most of) the turn it had while bent.
  assert.ok(tw[50] > 18, `still turned in ${tw[50].toFixed(0)}° while straight`);
  // A knee read as bent 15° backward is a knee past straight, not a thigh turned half a turn.
  const back = Array.from({ length: 20 }, () => Object.assign(idPose(), { [B.LeftLeg]: ax([1, 0, 0], -15) }));
  const bc = solveTake(takeOf(back), { depth: false });
  assert.ok(Math.abs(thighTwist(bc.local[10])) < 20, `thigh twist ${thighTwist(bc.local[10]).toFixed(0)}°`);
});

test("a forearm twist reading that keeps turning bounces off the limit instead of flipping", () => {
  // The hand landmarks spin the reading round twice (noise on a blurry hand); the elbow is bent,
  // so the shoulder can't take any of it.
  const local = Array.from({ length: 120 }, (_, f) => {
    const q = idPose();
    q[B.LeftArm] = ax([0, 0, 1], -60);
    const t = f * 6; // degrees, two whole turns
    q[B.LeftForeArm] = qmul(ax([0, -1, 0], 60), ax([1, 0, 0], t / 2));
    q[B.LeftHand] = ax([1, 0, 0], t / 2);
    return q;
  });
  const out = local.map((q) => q.map((r) => r.slice()));
  limitFrames(out);
  const turn = (q) => {
    const fa = qtwist(qmul(qconj(ax([0, -1, 0], 60)), q[B.LeftForeArm]), [1, 0, 0]);
    const h = qtwist(q[B.LeftHand], [1, 0, 0]);
    return (2 * Math.atan2(fa[0], fa[3]) + 2 * Math.atan2(h[0], h[3])) / DEG;
  };
  const wrap = (v) => ((((v + 180) % 360) + 360) % 360) - 180;
  const tw = out.map(turn).map(wrap);
  let step = 0;
  for (let f = 1; f < tw.length; f++) step = Math.max(step, Math.abs(wrap(tw[f] - tw[f - 1])));
  assert.ok(step < 12, `twist changes at most ${step.toFixed(1)}°/frame (the reading turns 6°)`);
  assert.ok(Math.max(...tw.map(Math.abs)) < 92, "within the forearm's range");
});

test("a part glimpsed for a few frames stays neutral", () => {
  const { P } = poseLandmarks(Object.assign(idPose(), { [B.LeftUpLeg]: ax([1, 0, 0], -60) }), [0, 0.95, 0]);
  const frames = Array.from({ length: 60 }, (_, f) => ({
    world: toMediaPipeWorld(P),
    image: toImage(P, ASPECT, [0, 0, 0]),
    // The left knee is hidden except for three frames.
    vis: P.map((_, k) => (k === 25 && (f < 30 || f > 32) ? 0.05 : 0.99)),
  }));
  const parts = partVisibility(frames, 30);
  assert.ok(Math.max(...parts.LeftThigh.weight) < 1e-9, "the glimpse is ignored");
  assert.ok(Math.min(...parts.RightThigh.weight) > 0.999, "the other leg is seen throughout");
  assert.equal(lowestSole(forwardKinematics(idPose(), [0, REST_HIPS_HEIGHT, 0])) < 0.01, true);
});
