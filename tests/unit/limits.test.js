// Human joint limits: impossible poses come back human, human poses (every stock animation) are
// left alone, limited hands and feet stay where they were, and motion through a limit stays smooth.

import assert from "node:assert/strict";
import test from "node:test";

import { normalize, qangle, qfromAxisAngle, qmul, qrotate, qtwist, sub } from "../../web/js/motion/math.js";
import { BONE_INDEX as B, BONES, REST_HIPS_HEIGHT, endSitePosition, forwardKinematics } from "../../web/js/motion/skeleton.js";
import { NEUTRAL_POSE, lowestSole, solveTake } from "../../web/js/motion/solver.js";
import { HUMAN_LIMITS, limitClip, limitFrames, limitPose, softClamp } from "../../web/js/motion/limits.js";
import { STOCK, buildStock } from "../../web/js/motion/stock.js";
import { DEFAULT_SETTINGS, createStockTake, solveWithSettings } from "../../web/js/motion/take.js";
import { poseLandmarks, toImage, toMediaPipeWorld } from "./synthetic.js";

const DEG = Math.PI / 180;
const idPose = () => BONES.map(() => [0, 0, 0, 1]);
const ax = (a, deg) => qfromAxisAngle(a, deg * DEG);
const angle = (u, v) => Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))) / DEG;
const fk = (q) => forwardKinematics(q, [0, 1, 0]);
const dirOf = (k, a, b) => normalize(sub(k.pos[B[b]], k.pos[B[a]]));
/** Knee bend (degrees, + forward flexion, - bent backward) from the local shin rotation. */
const kneeBend = (q, side = "Left") => {
  const d = qrotate(side === "Right" ? [q[B.RightLeg][0], -q[B.RightLeg][1], -q[B.RightLeg][2], q[B.RightLeg][3]] : q[B.LeftLeg], [0, -1, 0]);
  return Math.atan2(-d[2], -d[1]) / DEG;
};
/** Elbow bend (degrees, + forward) from the local forearm rotation (left arm). */
const elbowBend = (q) => {
  const d = qrotate(q[B.LeftForeArm], [1, 0, 0]);
  return Math.atan2(d[2], d[0]) / DEG;
};
const twistX = (r) => {
  const t = qtwist(r, [1, 0, 0]);
  return (2 * Math.atan2(t[0], t[3])) / DEG;
};

test("soft limits: unchanged well inside, ease into the limit and never pass it", () => {
  assert.equal(softClamp(0.2, -1, 1), 0.2);
  let prev = -Infinity;
  for (let i = -300; i <= 300; i++) {
    const y = softClamp(i / 100, -1, 1);
    assert.ok(y > -1 && y < 1, `${i / 100} stays inside`);
    if (i > -300) assert.ok(y >= prev - 1e-12 && y - prev <= 0.01 + 1e-9, "monotonic, never steeper than the input");
    prev = y;
  }
  // A range that contains the rest pose never touches it (5° past straight is allowed).
  assert.equal(softClamp(0, -5 * DEG, 150 * DEG), 0);
});

test("impossible joints come back within human limits", () => {
  let p = idPose();
  p[B.LeftLeg] = ax([1, 0, 0], -40); // knee bent backward
  assert.ok(kneeBend(limitPose(p)) >= -5.01, "left knee straightened");
  p = idPose();
  p[B.RightLeg] = ax([1, 0, 0], -40);
  assert.ok(kneeBend(limitPose(p), "Right") >= -5.01, "right knee straightened");
  p = idPose();
  p[B.LeftLeg] = ax([1, 0, 0], 175);
  assert.ok(kneeBend(limitPose(p)) <= 155, "knee folded past its range");
  p = idPose();
  p[B.LeftLeg] = ax([0, 0, 1], 40); // knee bending sideways
  const sd = qrotate(limitPose(p)[B.LeftLeg], [0, -1, 0]);
  assert.ok(Math.asin(sd[0]) / DEG <= HUMAN_LIMITS.knee.side[1] + 0.01, "knee's sideways play");
  p = idPose();
  p[B.LeftForeArm] = ax([0, 1, 0], 60); // elbow bent backward
  assert.ok(elbowBend(limitPose(p)) >= -5.01, "elbow straightened");
  // The head can't turn 150° (neck and head together about 85°).
  p = idPose();
  p[B.Neck] = ax([0, 1, 0], 75);
  p[B.Head] = ax([0, 1, 0], 75);
  const face = qrotate(fk(limitPose(p)).rot[B.Head], [0, 0, 1]);
  assert.ok(Math.abs(Math.atan2(face[0], face[2]) / DEG) < 86, "head turn");
  // The spine can't fold backward in half.
  p = idPose();
  for (const b of [B.Spine, B.Spine1, B.Spine2]) p[b] = ax([1, 0, 0], -60);
  const up = qrotate(fk(limitPose(p)).rot[B.Spine2], [0, 1, 0]);
  assert.ok(Math.atan2(-up[2], up[1]) / DEG <= 45.01, "spine bends back 45° at most");
  // An arm straight out behind the back at shoulder height.
  p = idPose();
  p[B.LeftArm] = ax([0, 1, 0], 110);
  const ad = dirOf(fk(limitPose(p)), "LeftArm", "LeftForeArm");
  assert.ok(Math.atan2(ad[2], ad[0]) / DEG >= -60.01, "arm behind the back");
  // A thigh far behind the body (hip extension 30° at most).
  p = idPose();
  p[B.LeftUpLeg] = ax([1, 0, 0], 60);
  const td = dirOf(fk(limitPose(p)), "LeftUpLeg", "LeftLeg");
  assert.ok(Math.atan2(td[2], -td[1]) / DEG >= -30.01, "hip extension");
  // A bent elbow can't twist the forearm half a turn: pronation/supination about 90°.
  p = idPose();
  p[B.LeftForeArm] = qmul(ax([0, 1, 0], -90), ax([1, 0, 0], 120));
  p[B.LeftHand] = ax([1, 0, 0], 60);
  const l = limitPose(p);
  assert.ok(twistX(l[B.LeftForeArm]) + twistX(l[B.LeftHand]) <= 90.01, "forearm twist");
  // A flexed hip turned 120° (the shin swung out sideways) turns back within its range.
  p = idPose();
  p[B.LeftUpLeg] = qmul(ax([1, 0, 0], -90), ax([0, -1, 0], 120));
  p[B.LeftLeg] = ax([1, 0, 0], 90);
  const s = dirOf(fk(limitPose(p)), "LeftLeg", "LeftFoot");
  assert.ok(Math.atan2(s[0], -s[1]) / DEG <= HUMAN_LIMITS.hip.twist[1] + 0.01, "hip twist");
});

test("human poses are left alone: rest, neutral and every stock animation", () => {
  for (const pose of [idPose(), NEUTRAL_POSE]) {
    limitPose(pose).forEach((q, b) => assert.ok(qangle(q, pose[b]) < 1e-6, `${BONES[b][0]} unchanged`));
  }
  const ends = ["LeftHand", "RightHand", "LeftToeBase", "RightToeBase", "Head"];
  for (const key of Object.keys(STOCK)) {
    const clip = buildStock(key);
    let worst = 0;
    for (const pose of clip.local) {
      const a = forwardKinematics(pose, [0, 0, 0]), b = forwardKinematics(limitPose(pose), [0, 0, 0]);
      for (let j = 0; j < BONES.length; j++) worst = Math.max(worst, Math.hypot(...sub(a.pos[j], b.pos[j])));
      for (const e of ends) worst = Math.max(worst, Math.hypot(...sub(endSitePosition(a, e), endSitePosition(b, e))));
    }
    assert.ok(worst < 0.015, `${key}: limits move a joint ${(worst * 100).toFixed(1)} cm`);
  }
});

test("a straightened knee or elbow keeps the foot or hand where it pointed", () => {
  const p = idPose();
  p[B.LeftUpLeg] = ax([1, 0, 0], -20);
  p[B.LeftLeg] = ax([1, 0, 0], -25); // bent backward: the knee is behind the hip-ankle line
  p[B.LeftForeArm] = ax([0, 1, 0], 30);
  const a = fk(p), b = fk(limitPose(p));
  assert.ok(angle(dirOf(a, "LeftUpLeg", "LeftFoot"), dirOf(b, "LeftUpLeg", "LeftFoot")) < 0.5, "ankle direction from the hip");
  assert.ok(angle(dirOf(a, "LeftArm", "LeftHand"), dirOf(b, "LeftArm", "LeftHand")) < 0.5, "wrist direction from the shoulder");
  assert.ok(kneeBend(limitPose(p)) >= -5.01 && elbowBend(limitPose(p)) >= -5.01);
});

test("moving through a limit stays smooth, and noise at a limit doesn't flicker", () => {
  const sweep = (make, measure, from, to) => {
    let prev = null, worst = 0;
    const step = (to - from) / 200;
    for (let x = from; step > 0 ? x <= to : x >= to; x += step) {
      const m = measure(limitPose(make(x)));
      if (prev !== null) worst = Math.max(worst, Math.abs(m - prev));
      prev = m;
    }
    return worst / Math.abs(step);
  };
  const knee = (x) => Object.assign(idPose(), { [B.LeftLeg]: ax([1, 0, 0], x) });
  assert.ok(sweep(knee, kneeBend, 30, -80) <= 1.001, "knee into hyperextension");
  const head = (x) => Object.assign(idPose(), { [B.Neck]: ax([0, 1, 0], x / 2), [B.Head]: ax([0, 1, 0], x / 2) });
  const yaw = (q) => { const f = qrotate(fk(q).rot[B.Head], [0, 0, 1]); return Math.atan2(f[0], f[2]) / DEG; };
  assert.ok(sweep(head, yaw, 0, 170) <= 1.001, "head turning past its range");
  // A hanging arm whose elbow bend the tracker reads as pointing backward, wobbling across the
  // back: through a clip, the arm doesn't jump from one side to the other with the noise.
  const local = [];
  for (let f = 0; f < 40; f++) {
    const q = idPose();
    const turn = 180 + 6 * Math.sin(f * 2.1); // shoulder turned about half a turn, ±6° of noise
    q[B.LeftArm] = qmul(ax([0, 0, 1], -80), ax([1, 0, 0], turn));
    q[B.LeftForeArm] = ax([0, 1, 0], -50);
    local.push(q);
  }
  const out = local.map((q) => q.map((r) => r.slice()));
  assert.equal(limitFrames(out), 40);
  const jump = (clip) => {
    let worst = 0;
    for (let f = 1; f < clip.length; f++) worst = Math.max(worst, Math.hypot(...sub(fk(clip[f - 1]).pos[B.LeftHand], fk(clip[f]).pos[B.LeftHand])));
    return worst;
  };
  // The limited arm is nearly straight (it can't bend backward) and wobbles no more than the input.
  assert.ok(Math.abs(elbowBend(out[20])) < 25, "the backward bend straightens");
  assert.ok(jump(out) <= jump(local) * 1.5, `wrist jumps ${(jump(out) * 100).toFixed(1)} cm (input ${(jump(local) * 100).toFixed(1)} cm)`);
  // Frame by frame without the clip's memory, the noise would flip it from side to side.
  assert.ok(jump(local.map((q) => limitPose(q))) > jump(out) * 1.5, "memory through the clip prevents flicker");
});

test("limitClip keeps the soles on the floor and counts the frames it changed", () => {
  const local = [], root = [];
  for (let f = 0; f < 10; f++) {
    const q = idPose();
    if (f >= 5) for (const s of ["Left", "Right"]) q[B[`${s}Leg`]] = ax([1, 0, 0], -30);
    local.push(q);
    root.push([0, REST_HIPS_HEIGHT - lowestSole(forwardKinematics(q, [0, REST_HIPS_HEIGHT, 0])), 0]);
  }
  const out = limitClip({ fps: 30, frameCount: 10, local, root, stats: {} });
  assert.equal(out.stats.limited, 5);
  for (let f = 0; f < 10; f++) assert.ok(Math.abs(lowestSole(forwardKinematics(out.local[f], out.root[f]))) < 0.003, `frame ${f} on the floor`);
});

test("solving: humanLimits stops a misread knee bending backward; on by default for takes", () => {
  const ASPECT = 16 / 9;
  const pose = () => {
    const q = idPose();
    for (const s of ["Left", "Right"]) {
      q[B[`${s}UpLeg`]] = ax([1, 0, 0], -25);
      q[B[`${s}Leg`]] = ax([1, 0, 0], -50); // knees bent backward 50°: a depth misread
    }
    return q;
  };
  const frames = Array.from({ length: 20 }, () => {
    const { P } = poseLandmarks(pose(), [0, 0.95, 0]);
    return { world: toMediaPipeWorld(P), image: toImage(P, ASPECT, [0, 0, 0]), vis: P.map(() => 0.99) };
  });
  const take = { fps: 30, aspect: ASPECT, frames };
  // How far the knee sticks out behind the hip-ankle line (m, toward the back of the pelvis).
  const kneeBack = (clip, f) => {
    const k = forwardKinematics(clip.local[f], [0, 1, 0]);
    const hip = k.pos[B.LeftUpLeg], knee = k.pos[B.LeftLeg], ankle = k.pos[B.LeftFoot];
    const line = normalize(sub(ankle, hip)), v = sub(knee, hip);
    const t = v[0] * line[0] + v[1] * line[1] + v[2] * line[2];
    const off = v.map((x, i) => x - line[i] * t);
    const fwd = qrotate(k.rot[B.Hips], [0, 0, 1]);
    return -(off[0] * fwd[0] + off[1] * fwd[1] + off[2] * fwd[2]);
  };
  const off = solveTake(take, { depth: false });
  const on = solveTake(take, { depth: false, humanLimits: true });
  assert.ok(kneeBack(off, 10) > 0.04, `without limits the knee points backward (${(kneeBack(off, 10) * 100).toFixed(0)} cm behind)`);
  // (A knee may go 5° past straight: at most about 2 cm behind the line.)
  assert.ok(kneeBack(on, 10) < 0.02, `with limits it doesn't (${(kneeBack(on, 10) * 100).toFixed(1)} cm)`);
  assert.ok(on.stats.limited >= 18);
  assert.equal(DEFAULT_SETTINGS.humanLimits, true);
});

test("tweaks can't push a joint past its limit unless the limits are off", () => {
  const turnHead = { type: "rotate", bones: ["Neck", "Head"], axis: "y", degrees: 150, spread: true, label: "Head turned left 150°" };
  const take = createStockTake("stand");
  const yaw = (clip) => { const f = qrotate(forwardKinematics(clip.local[0], clip.root[0]).rot[B.Head], [0, 0, 1]); return Math.atan2(f[0], f[2]) / DEG; };
  take.settings = { ...take.settings, edits: [turnHead] };
  const limited = solveWithSettings(take);
  assert.ok(Math.abs(yaw(limited)) < 86, `limited head turn ${yaw(limited).toFixed(0)}°`);
  assert.ok(Math.abs(lowestSole(forwardKinematics(limited.local[0], limited.root[0]))) < 0.003, "feet stay on the floor");
  take.settings = { ...take.settings, humanLimits: false };
  assert.ok(Math.abs(yaw(solveWithSettings(take))) > 140, "limits off: the tweak goes all the way");
});
