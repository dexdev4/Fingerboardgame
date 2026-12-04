// Clean-up options (level hips/shoulders/head, foot lock) and follow-movement root motion seen
// through a perspective camera: walking away moves the character back, not up; jumps go up.

import assert from "node:assert/strict";
import test from "node:test";

import { qfromAxisAngle, qmul, qrotate } from "../../web/js/motion/math.js";
import { BONE_INDEX as B, BONES, REST_HIPS_HEIGHT, forwardKinematics } from "../../web/js/motion/skeleton.js";
import { lowestSole, solveTake } from "../../web/js/motion/solver.js";
import { applyCleanup, levelBones, lockFeet } from "../../web/js/motion/cleanup.js";
import { poseLandmarks, toMediaPipeWorld } from "./synthetic.js";

const DEG = Math.PI / 180;
const ASPECT = 16 / 9;
const idPose = () => BONES.map(() => [0, 0, 0, 1]);
const roll = (w) => Math.abs(Math.asin(qrotate(w, [1, 0, 0])[1])) / DEG; // left-right axis tilt, degrees

/** A clip from local poses (feet on the floor) with a given root xz path. */
function clipOf(poses, xz = () => [0, 0]) {
  const root = poses.map((q, f) => {
    const s = lowestSole(forwardKinematics(q, [0, REST_HIPS_HEIGHT, 0]));
    const [x, z] = xz(f);
    return [x, REST_HIPS_HEIGHT - s, z];
  });
  return { fps: 30, frameCount: poses.length, local: poses, root, stats: {} };
}

test("level locks take the roll out of the hips, shoulders and head, feet stay on the floor", () => {
  const poses = Array.from({ length: 20 }, (_, f) => {
    const q = idPose();
    const t = Math.sin(f / 3);
    q[B.Hips] = qmul(qfromAxisAngle([0, 1, 0], 0.4), qfromAxisAngle([0, 0, 1], 12 * DEG * t)); // turned and tilted
    q[B.Spine1] = qfromAxisAngle([0, 0, 1], -20 * DEG * t);
    q[B.Head] = qmul(qfromAxisAngle([1, 0, 0], 15 * DEG), qfromAxisAngle([0, 0, 1], 18 * DEG * t)); // nodding, tilted
    q[B.LeftArm] = qfromAxisAngle([0, 0, 1], -60 * DEG);
    return q;
  });
  const clip = clipOf(poses);
  const out = levelBones(clip, { hips: true, shoulders: true, head: true });
  for (let f = 0; f < clip.frameCount; f++) {
    const a = forwardKinematics(clip.local[f], clip.root[f]);
    const b = forwardKinematics(out.local[f], out.root[f]);
    assert.ok(roll(b.rot[B.Hips]) < 0.5 && roll(b.rot[B.Spine2]) < 0.5 && roll(b.rot[B.Head]) < 0.5, `frame ${f} still rolls`);
    // Facing (yaw) is kept, and the nod of the head too.
    const fa = qrotate(a.rot[B.Hips], [0, 0, 1]), fb = qrotate(b.rot[B.Hips], [0, 0, 1]);
    assert.ok(Math.abs(Math.atan2(fa[0], fa[2]) - Math.atan2(fb[0], fb[2])) < 0.02, "hips keep their facing");
    const na = qrotate(a.rot[B.Head], [0, 0, 1])[1], nb = qrotate(b.rot[B.Head], [0, 0, 1])[1];
    assert.ok(Math.abs(na - nb) < 0.03, "head keeps its nod");
    // Arms keep their world orientation (only the chosen bones change).
    assert.ok(Math.abs(qrotate(a.rot[B.LeftArm], [1, 0, 0])[1] - qrotate(b.rot[B.LeftArm], [1, 0, 0])[1]) < 1e-6);
    assert.ok(Math.abs(lowestSole(b)) < 1e-6, "feet stay on the floor");
  }
  // Each option only touches its own bones.
  const hipsOnly = levelBones(clip, { hips: true });
  const f = 5;
  const w = forwardKinematics(hipsOnly.local[f], hipsOnly.root[f]).rot;
  assert.ok(roll(w[B.Hips]) < 0.5);
  assert.ok(roll(w[B.Head]) > 3, "head untouched by the hips lock");
  // Off by default.
  assert.equal(applyCleanup(clip, { root: "inplace" }), clip);
});

test("foot lock keeps a planted foot still while the root wobbles", () => {
  // Standing still, but the tracked root jitters side to side by a few cm (typical tracking noise).
  const n = 40;
  const poses = Array.from({ length: n }, () => idPose());
  const noisy = clipOf(poses, (f) => [0.03 * Math.sin(f * 1.7), 0.02 * Math.cos(f * 2.3)]);
  const slide = (c) => {
    let s = 0;
    for (let f = 1; f < n; f++) {
      const a = forwardKinematics(c.local[f], c.root[f]).pos[B.LeftFoot], b = forwardKinematics(c.local[f - 1], c.root[f - 1]).pos[B.LeftFoot];
      s += Math.hypot(a[0] - b[0], a[2] - b[2]);
    }
    return s / (n - 1);
  };
  const locked = lockFeet(noisy);
  assert.ok(locked.stats.footContact[0] > 0.9 && locked.stats.footContact[1] > 0.9, "both feet are planted");
  assert.ok(slide(locked) < slide(noisy) * 0.4, `slide ${slide(noisy)} → ${slide(locked)}`);
  for (let f = 0; f < n; f++) assert.ok(Math.abs(lowestSole(forwardKinematics(locked.local[f], locked.root[f]))) < 0.01);
  // A long walk still ends near where it was tracked.
  const walk = clipOf(poses, (f) => [f * 0.03, 0]);
  const lw = lockFeet(walk);
  assert.ok(Math.abs(lw.root[n - 1][0] - walk.root[n - 1][0]) < 0.25);
});

/** A take seen by a perspective camera at (0, 1, 4) looking down -Z (a phone on a tripod). */
function perspectiveTake(n, root) {
  const focal = Math.max(ASPECT, 1) / 2 / Math.tan(33 * DEG);
  const cam = [0, 1, 4];
  return {
    fps: 30,
    aspect: ASPECT,
    frames: Array.from({ length: n }, (_, f) => {
      const { P } = poseLandmarks(idPose().map((q, b) => (b === B.LeftArm || b === B.RightArm ? qfromAxisAngle([0, 0, 1], (b === B.LeftArm ? -1 : 1) * 70 * DEG) : q)), root(f));
      const image = P.map((p) => {
        const d = cam[2] - p[2];
        return [(ASPECT / 2 + (focal * (p[0] - cam[0])) / d) / ASPECT, 0.5 - (focal * (p[1] - cam[1])) / d];
      });
      return { world: toMediaPipeWorld(P), image, vis: P.map(() => 0.99) };
    }),
  };
}

test("follow movement: walking away goes back (not up), sideways is in metres, jumps go up", () => {
  const away = solveTake(perspectiveTake(60, (f) => [0, 0.95, -f * 0.03]), { root: "track", smoothing: 0.3 });
  const end = away.root[59];
  assert.ok(end[2] < -1.4 && end[2] > -2.2, `walked ~1.8 m away, got z ${end[2].toFixed(2)}`);
  assert.ok(Math.max(...away.root.map((r) => Math.abs(r[1] - away.root[0][1]))) < 0.05, "stays on the floor");

  const side = solveTake(perspectiveTake(60, (f) => [f * 0.02, 0.95, 0]), { root: "track", smoothing: 0.3 });
  assert.ok(Math.abs(side.root[59][0] - 1.18) < 0.25, `sideways ~1.2 m, got ${side.root[59][0].toFixed(2)}`);
  assert.ok(Math.abs(side.root[59][2]) < 0.2);

  const hop = (f) => (f >= 25 && f < 35 ? 0.3 * Math.sin(((f - 25) / 10) * Math.PI) : 0);
  const jump = solveTake(perspectiveTake(60, (f) => [0, 0.95 + hop(f), 0]), { root: "track", smoothing: 0.3 });
  const peak = Math.max(...jump.root.map((r) => r[1])) - jump.root[0][1];
  assert.ok(peak > 0.12, `jump detected (${peak.toFixed(2)} m)`);
  assert.ok(Math.abs(jump.root[10][1] - jump.root[0][1]) < 0.03 && Math.abs(jump.root[50][1] - jump.root[0][1]) < 0.03, "flat before and after");
});
