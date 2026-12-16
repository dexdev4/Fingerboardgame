// Clean-up options applied to a solved clip, before the prompt tweaks (take.settings):
//
//   levelHips       the pelvis stays level: no side-to-side or forward tilt, it keeps its facing.
//                   The spine and legs keep their own orientation, so only the pelvis changes.
//   levelShoulders  the shoulder line stays horizontal (no roll). The roll is taken out across the
//                   three spine bones so the back bends smoothly. Arms and head are unchanged.
//   levelHead       the head stays level (no sideways tilt). It keeps where it looks (yaw and
//                   nod), and the correction is shared with the neck.
//   footLock        with follow-movement root motion, a foot that is on the floor stays put: no
//                   sliding or sinking while it carries the weight. The overall path still
//                   follows the video (the foot is pinned to its average spot over each contact).
//                   The root then goes through a smoothing spline (planted frames weigh 20x),
//                   so the body glides from step to step instead of jerking at each contact.
//
// Level locks work on world rotations: the chosen bones get new world rotations and every other
// bone keeps its world rotation, so the change doesn't spread down the body. The feet are kept on
// the floor afterwards (same height as before).

import { cross, normalize, qconj, qfromAxisAngle, qfromBasis, qmul, qnormalize, qrotate, qslerp } from "./math.js";
import { BONE_INDEX as B, PARENT_INDEX, REST_HIPS_HEIGHT, forwardKinematics } from "./skeleton.js";
import { lowestSole } from "./solver.js";
import { smoothFit, splineMu } from "./filters.js";

const ID = [0, 0, 0, 1];
const UP = [0, 1, 0];

/** Apply the clean-up options in `s` to a clip (a new clip is returned when anything changes). */
export function applyCleanup(clip, s = {}) {
  if (!clip?.frameCount) return clip;
  let c = clip;
  if (s.levelHips || s.levelShoulders || s.levelHead) c = levelBones(c, { hips: !!s.levelHips, shoulders: !!s.levelShoulders, head: !!s.levelHead });
  if (s.footLock !== false && s.root === "track") c = lockFeet(c);
  return c;
}

/** World rotation with the same facing (its +Z) but no roll: its left-right axis kept horizontal. */
function withoutRoll(w) {
  const f = qrotate(w, [0, 0, 1]);
  const x = cross(UP, f);
  const len = Math.hypot(...x);
  if (len < 0.2) return w; // facing straight up/down: roll is undefined, leave it
  const xn = normalize(x);
  const target = qfromBasis(xn, cross(f, xn), f);
  // Fade the correction out as the facing approaches vertical (lying down, bending double).
  return qslerp(w, target, Math.min(1, (len - 0.2) / 0.3));
}

/** World rotation turned only about the vertical: no tilt at all, same facing direction. */
function yawOnly(w) {
  const f = qrotate(w, [0, 0, 1]);
  const h = Math.hypot(f[0], f[2]);
  if (h < 0.2) return withoutRoll(w);
  return qslerp(w, qfromAxisAngle(UP, Math.atan2(f[0], f[2])), Math.min(1, (h - 0.2) / 0.3));
}

/** Locals from world rotations. */
function toLocal(world) {
  return world.map((w, b) => qnormalize(PARENT_INDEX[b] < 0 ? w : qmul(qconj(world[PARENT_INDEX[b]]), w)));
}

/** Share a world-space correction D = target·W⁻¹ along a chain: bone i gets slerp(1, D, t_i). */
function spread(world, bones, target) {
  const last = bones[bones.length - 1];
  const D = qmul(target, qconj(world[last]));
  bones.forEach((b, i) => {
    world[b] = qmul(qslerp(ID, D, (i + 1) / bones.length), world[b]);
  });
}

export function levelBones(clip, { hips = false, shoulders = false, head = false } = {}) {
  const local = [];
  const root = clip.root.map((r) => r.slice());
  for (let f = 0; f < clip.frameCount; f++) {
    const fk = forwardKinematics(clip.local[f], [0, REST_HIPS_HEIGHT, 0]);
    const before = lowestSole(fk);
    const world = fk.rot.map((q) => q.slice());
    if (hips) world[B.Hips] = yawOnly(world[B.Hips]);
    if (shoulders) spread(world, [B.Spine, B.Spine1, B.Spine2], withoutRoll(world[B.Spine2]));
    if (head) spread(world, [B.Neck, B.Head], withoutRoll(world[B.Head]));
    const q = toLocal(world);
    local.push(q);
    const after = lowestSole(forwardKinematics(q, [0, REST_HIPS_HEIGHT, 0]));
    root[f][1] -= after - before; // keep the feet at the same height
  }
  return { ...clip, local, root };
}

/**
 * Stop planted feet from sliding (follow-movement root motion). A foot is planted while it is the
 * lowest foot (or near the floor) and isn't moving fast; while planted, the root is shifted so the
 * foot holds still, and the shift blends from one contact to the next.
 */
export function lockFeet(clip, opts = {}) {
  const n = clip.frameCount;
  if (n < 3) return clip;
  const fps = clip.fps || 30;
  const feet = ["Left", "Right"].map((s) => [B[`${s}Foot`], B[`${s}ToeBase`]]);
  const pts = []; // per frame, per foot: [x, soleHeight, z] of the foot's centre on the floor
  for (let f = 0; f < n; f++) {
    const fk = forwardKinematics(clip.local[f], clip.root[f]);
    pts.push(feet.map(([a, t]) => {
      const p = fk.pos[a], q = fk.pos[t];
      return [(p[0] + q[0]) / 2, Math.min(p[1] - 0.05, q[1] - 0.01), (p[2] + q[2]) / 2];
    }));
  }
  const floor = Math.min(...pts.map((pp) => Math.min(pp[0][1], pp[1][1])));
  const heightTol = opts.height ?? 0.04;
  // Contact per foot: it is (about) the lowest foot this frame, or near the floor, and it isn't
  // flying across the room. Runs shorter than 3 frames are dropped.
  const maxSpeed = (opts.speed ?? 3) / fps;
  const contact = feet.map((_, k) => {
    const on = pts.map((pp, f) => {
      const lowest = Math.min(pp[0][1], pp[1][1]);
      const prev = pts[Math.max(0, f - 1)][k], next = pts[Math.min(n - 1, f + 1)][k];
      const v = Math.hypot(next[0] - prev[0], next[2] - prev[2]) / (f > 0 && f < n - 1 ? 2 : 1);
      return (pp[k][1] - lowest < heightTol || pp[k][1] - floor < heightTol) && v < maxSpeed;
    });
    for (let f = 0; f < n;) {
      if (!on[f]) { f++; continue; }
      let e = f;
      while (e < n && on[e]) e++;
      if (e - f < 3) for (let i = f; i < e; i++) on[i] = false;
      f = e;
    }
    return on;
  });
  // Root offset that holds each planted foot still: during a contact the foot is pinned to where
  // it stood on average over that contact, so the overall path still follows the video (step
  // lengths from a single camera are less reliable than where the person is in the picture).
  // Between contacts the offset blends from one step to the next.
  const want = Array.from({ length: n }, () => ({ x: 0, z: 0, w: 0 }));
  contact.forEach((on, k) => {
    for (let f = 0; f < n;) {
      if (!on[f]) { f++; continue; }
      let e = f;
      while (e < n && on[e]) e++;
      // Pin to the foot's average spot over the contact, or over ±0.4 s for long contacts, so a
      // slow, steady shuffle is still followed instead of freezing and then catching up.
      const r = Math.max(2, Math.round(fps * 0.4));
      for (let i = f; i < e; i++) {
        let mx = 0, mz = 0, cnt = 0;
        for (let j = Math.max(f, i - r); j <= Math.min(e - 1, i + r); j++) {
          mx += pts[j][k][0];
          mz += pts[j][k][2];
          cnt++;
        }
        want[i].x += mx / cnt - pts[i][k][0];
        want[i].z += mz / cnt - pts[i][k][2];
        want[i].w++;
      }
      f = e;
    }
  });
  const known = want.map((d, f) => (d.w ? f : -1)).filter((f) => f >= 0);
  const off = want.map((d, f) => {
    if (d.w) return [d.x / d.w, d.z / d.w];
    // Blend between the nearest planted frames (zero offset beyond the first/last contact).
    const nextI = known.find((i) => i > f);
    const prevI = [...known].reverse().find((i) => i < f);
    const val = (i) => (i === undefined ? [0, 0] : [want[i].x / want[i].w, want[i].z / want[i].w]);
    if (prevI === undefined || nextI === undefined) return val(prevI ?? nextI).map((v) => v * 0.5);
    const t = (f - prevI) / (nextI - prevI);
    const st = t * t * (3 - 2 * t);
    const a = val(prevI), b = val(nextI);
    return [a[0] + (b[0] - a[0]) * st, a[1] + (b[1] - a[1]) * st];
  });
  // Planted feet also stay on the floor (no sinking or floating while they carry the weight).
  const target = clip.root.map((rt, f) => {
    const planted = [0, 1].filter((k) => contact[k][f]);
    const dy = planted.length ? Math.min(...planted.map((k) => pts[f][k][1])) - floor : 0;
    return [rt[0] + off[f][0], rt[1] - dy, rt[2] + off[f][1]];
  });
  // The body itself moves smoothly: the root follows those targets as closely as a smooth path
  // can (a smoothing spline, weighted to the planted frames). The targets jump where one foot
  // takes over from the other; followed exactly, that jerked the whole body at every step.
  const wPlanted = target.map((_, f) => (contact[0][f] || contact[1][f] ? 1 : 0.05));
  const muXZ = splineMu(fps, opts.smooth ?? 0.4), muY = splineMu(fps, 0.15);
  const xs = smoothFit(target.map((t) => t[0]), wPlanted, muXZ);
  const zs = smoothFit(target.map((t) => t[2]), wPlanted, muXZ);
  const ys = smoothFit(target.map((t) => t[1]), target.map(() => 1), muY);
  const root = target.map((_, f) => [xs[f], ys[f], zs[f]]);
  const planted = contact.map((on) => on.filter(Boolean).length / n);
  return { ...clip, root, stats: { ...clip.stats, footContact: planted } };
}

