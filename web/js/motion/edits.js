// Animation tweaks applied on top of a solved clip, in order. They come from the prompt box in the
// editor (prompt.js turns words into these) and are stored with the take (settings.edits), so the
// raw capture is never changed and every tweak can be removed again. Exports use the edited clip.
//
// Ops (plain objects, saved as JSON):
//   { type: "speed", factor }                    play faster (>1) or slower (<1)
//   { type: "reverse" }                          play backwards
//   { type: "mirror" }                           swap left and right
//   { type: "loop", seconds }                    blend the end into the start for a seamless loop
//   { type: "hold", where: "start"|"end", seconds }   pause on the first/last pose
//   { type: "trim", where: "start"|"end", seconds }   cut time off the start/end
//   { type: "aim", bones, dir, degrees }         swing bones toward up/down/forward/back/out/in
//   { type: "bend", bones, degrees }             bend hinge joints (knees, elbows) more (+) or less (−)
//   { type: "rotate", bones, axis, degrees, spread }  extra local rotation (lean, head tilt/turn)
//   { type: "relax", bones, amount }             ease bones toward their neutral pose (0..1)
//   { type: "turn", degrees }                    turn the whole character (yaw)
//   { type: "amplify", bones, factor }           exaggerate (>1) or tone down (<1) the movement
//   { type: "shift", axis, metres }              move the whole character (e.g. up/down)
// Pose ops (aim, bend, rotate, relax, amplify, shift) can carry range: { from, to } in seconds of
// the clip as it is at that point in the list; the tweak then applies only in that window, fading
// in and out over WINDOW_EASE seconds at its edges.

import { angle, cross, dot, length, normalize, qconj, qfromAxisAngle, qmul, qnormalize, qrotate, qslerp, scale } from "./math.js";
import { BONE_INDEX, BONE_NAMES, CHILDREN, END_SITES, OFFSETS, PARENT_INDEX, REST_HIPS_HEIGHT, forwardKinematics } from "./skeleton.js";
import { lowestSole } from "./solver.js";

const DEG = Math.PI / 180;
const ID = [0, 0, 0, 1];
const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** Left ↔ Right bone index map. */
const MIRROR = BONE_NAMES.map((n) => BONE_INDEX[n.startsWith("Left") ? `Right${n.slice(4)}` : n.startsWith("Right") ? `Left${n.slice(5)}` : n]);

/** Elbow/knee hinge axis in the bone's local frame (positive = bend). Same as the solver's. */
const HINGE = { LeftLeg: [1, 0, 0], RightLeg: [1, 0, 0], LeftForeArm: [0, -1, 0], RightForeArm: [0, 1, 0] };

/** Apply a list of edit ops to a solved clip. Returns a new clip (the input is not changed). */
export function applyEdits(clip, edits = []) {
  let c = {
    ...clip,
    local: clip.local.map((f) => f.map((q) => q.slice())),
    root: clip.root.map((r) => r.slice()),
    source: clip.source ? clip.source.slice() : clip.local.map((_, i) => i),
  };
  for (const op of edits || []) {
    if (!c.frameCount) break;
    const fn = OPS[op?.type];
    if (!fn) continue;
    c = op.range && WINDOWED.has(op.type) ? inWindow(c, op, fn) : fn(c, op) || c;
  }
  c.frameCount = c.local.length;
  return c;
}

// ---- helpers ---------------------------------------------------------------------------------

/** Ops that change poses in place (same frame count), so they can be limited to a time window. */
export const WINDOWED = new Set(["aim", "bend", "rotate", "relax", "amplify", "shift"]);
export const WINDOW_EASE = 0.2;

/** How much a windowed tweak applies at time t (seconds): 1 inside [from, to], easing to 0 outside. */
export function windowWeight(t, { from = -Infinity, to = Infinity }) {
  const e = WINDOW_EASE / 2;
  const ramp = (x) => {
    const u = Math.max(0, Math.min(1, x));
    return u * u * (3 - 2 * u);
  };
  return ramp((t - (from - e)) / (2 * e)) * ramp(((to + e) - t) / (2 * e));
}

/** Run a pose op, then blend it in only over op.range. */
function inWindow(c, op, fn) {
  const before = { local: c.local.map((f) => f.map((q) => q.slice())), root: c.root.map((r) => r.slice()) };
  const after = fn(c, op) || c;
  // A window reaching the clip's start or end doesn't fade out there.
  const T = (after.local.length - 1) / after.fps;
  const range = { from: op.range.from <= 1e-3 ? -Infinity : op.range.from, to: op.range.to >= T - 1e-3 ? Infinity : op.range.to };
  for (let f = 0; f < after.local.length; f++) {
    const w = windowWeight(f / after.fps, range);
    if (w >= 1) continue;
    after.local[f] = before.local[f].map((q, b) => qslerp(q, after.local[f][b], w));
    after.root[f] = before.root[f].map((v, i) => v + (after.root[f][i] - v) * w);
  }
  return after;
}

const frames = (c, seconds) => Math.max(0, Math.round((seconds || 0) * c.fps));
const boneIds = (bones) => (bones && bones.length ? bones.map((b) => BONE_INDEX[b]).filter((i) => i !== undefined) : BONE_NAMES.map((_, i) => i));
const solePose = (local) => lowestSole(forwardKinematics(local, [0, REST_HIPS_HEIGHT, 0]));

/** Change poses frame by frame and keep the feet where they were relative to the floor. */
function modifyPoses(c, fn) {
  for (let f = 0; f < c.local.length; f++) {
    const before = solePose(c.local[f]);
    c.local[f] = fn(c.local[f], f).map(qnormalize);
    c.root[f][1] -= solePose(c.local[f]) - before;
  }
  return c;
}

/** A pose between frames a and b (fractional sampling). */
function samplePose(c, t) {
  const n = c.local.length;
  const t0 = Math.max(0, Math.min(n - 1, Math.floor(t)));
  const t1 = Math.min(n - 1, t0 + 1);
  const u = Math.max(0, Math.min(1, t - t0));
  return {
    local: c.local[t0].map((q, b) => qslerp(q, c.local[t1][b], u)),
    root: c.root[t0].map((v, i) => v + (c.root[t1][i] - v) * u),
    source: c.source[t0] + (c.source[t1] - c.source[t0]) * u,
  };
}

/** Bone's pointing direction (toward its child or end site) in world space. */
function boneDir(fk, b) {
  const child = CHILDREN[b][0];
  const off = child !== undefined ? OFFSETS[child] : END_SITES[BONE_NAMES[b]] || [0, 0.1, 0];
  return normalize(qrotate(fk.rot[b], off));
}

function horizontal(v) {
  const h = [v[0], 0, v[2]];
  return length(h) > 1e-6 ? normalize(h) : [0, 0, 1];
}

/** Average rotation of a list of quaternions (fine for the spread of one bone over a take). */
function meanQuat(qs) {
  const ref = qs[0];
  const s = [0, 0, 0, 0];
  for (const q of qs) {
    const sign = q[0] * ref[0] + q[1] * ref[1] + q[2] * ref[2] + q[3] * ref[3] < 0 ? -1 : 1;
    for (let i = 0; i < 4; i++) s[i] += q[i] * sign;
  }
  return qnormalize(s);
}

// ---- operations ------------------------------------------------------------------------------

const OPS = {
  speed(c, { factor }) {
    const k = Math.max(0.05, Math.min(20, +factor || 1));
    const n = c.local.length;
    const m = Math.max(2, Math.round((n - 1) / k) + 1);
    const out = { local: [], root: [], source: [] };
    for (let i = 0; i < m; i++) {
      const s = samplePose(c, Math.min(n - 1, i * k));
      out.local.push(s.local);
      out.root.push(s.root);
      out.source.push(s.source);
    }
    return { ...c, ...out };
  },

  reverse(c) {
    return { ...c, local: c.local.reverse(), root: c.root.reverse(), source: c.source.reverse() };
  },

  mirror(c) {
    // Reflect across the character's YZ plane: x → −x, and swap left/right bones.
    const refl = (q) => [q[0], -q[1], -q[2], q[3]];
    c.local = c.local.map((f) => f.map((_, b) => refl(f[MIRROR[b]])));
    c.root = c.root.map((r) => [-r[0], r[1], r[2]]);
    return c;
  },

  loop(c, { seconds = 0.3 }) {
    const n = c.local.length;
    const k = Math.min(Math.floor(n / 2), Math.max(1, frames(c, seconds)));
    const first = c.local[0];
    const r0 = c.root[0];
    for (let j = 0; j < k; j++) {
      const f = n - k + j;
      const w = (j + 1) / (k + 1);
      const s = w * w * (3 - 2 * w); // ease in
      c.local[f] = c.local[f].map((q, b) => qslerp(q, first[b], s));
      c.root[f][1] += (r0[1] - c.root[f][1]) * s; // travel (x/z) is kept so walk cycles still move
    }
    return c;
  },

  hold(c, { where = "end", seconds = 0.5 }) {
    const k = frames(c, seconds);
    if (!k) return c;
    const i = where === "start" ? 0 : c.local.length - 1;
    const pad = (arr) => Array.from({ length: k }, () => (Array.isArray(arr[i]) && Array.isArray(arr[i][0]) ? arr[i].map((q) => q.slice()) : Array.isArray(arr[i]) ? arr[i].slice() : arr[i]));
    if (where === "start") {
      c.local = [...pad(c.local), ...c.local];
      c.root = [...pad(c.root), ...c.root];
      c.source = [...pad(c.source), ...c.source];
    } else {
      c.local.push(...pad(c.local));
      c.root.push(...pad(c.root));
      c.source.push(...pad(c.source));
    }
    return c;
  },

  trim(c, { where = "start", seconds = 0.5 }) {
    const n = c.local.length;
    const k = Math.min(n - 2, frames(c, seconds));
    if (k <= 0) return c;
    const [a, b] = where === "start" ? [k, n] : [0, n - k];
    return { ...c, local: c.local.slice(a, b), root: c.root.slice(a, b), source: c.source.slice(a, b) };
  },

  aim(c, { bones, dir, degrees = 15 }) {
    const ids = boneIds(bones).sort((a, b) => a - b); // parents first
    const theta = Math.abs(degrees) * DEG;
    return modifyPoses(c, (local, f) => {
      for (const b of ids) {
        const fk = forwardKinematics(local, c.root[f]);
        const d = boneDir(fk, b);
        const hips = fk.rot[0];
        const fwd = horizontal(qrotate(hips, [0, 0, 1]));
        const left = horizontal(qrotate(hips, [1, 0, 0]));
        const side = BONE_NAMES[b].startsWith("Left") ? left : BONE_NAMES[b].startsWith("Right") ? scale(left, -1) : null;
        const targets = { up: [0, 1, 0], down: [0, -1, 0], forward: fwd, back: scale(fwd, -1), out: side, in: side && scale(side, -1) };
        const target = targets[dir];
        if (!target) continue;
        let axis = cross(d, target);
        if (length(axis) < 1e-3) {
          // Pointing straight away from the target: swing out to the side (arms) or forward (the rest).
          const isArm = /Arm|Hand/.test(BONE_NAMES[b]);
          axis = cross(d, isArm && side ? side : fwd);
          if (length(axis) < 1e-3) continue;
        }
        const t = Math.min(theta, angle(d, target)); // never swing past the target direction
        const r = qfromAxisAngle(normalize(axis), t);
        const parent = PARENT_INDEX[b] >= 0 ? fk.rot[PARENT_INDEX[b]] : ID;
        local[b] = qmul(qconj(parent), qmul(r, fk.rot[b]));
      }
      return local;
    });
  },

  bend(c, { bones, degrees = 15 }) {
    const ids = boneIds(bones).filter((b) => HINGE[BONE_NAMES[b]]);
    const theta = degrees * DEG;
    return modifyPoses(c, (local) => {
      for (const b of ids) {
        const q = local[b];
        if (theta >= 0) {
          local[b] = qmul(q, qfromAxisAngle(HINGE[BONE_NAMES[b]], theta));
        } else {
          const a = 2 * Math.acos(Math.min(1, Math.abs(q[3])));
          if (a > 1e-4) local[b] = qslerp(ID, q, Math.max(0, a + theta) / a);
        }
      }
      return local;
    });
  },

  rotate(c, { bones, axis = "x", degrees = 10, spread = false }) {
    const ids = boneIds(bones);
    const per = (degrees * DEG) / (spread ? ids.length : 1);
    const r = qfromAxisAngle(AXES[axis] || AXES.x, per);
    return modifyPoses(c, (local) => {
      for (const b of ids) local[b] = qmul(local[b], r);
      return local;
    });
  },

  relax(c, { bones, amount = 0.5 }) {
    const ids = boneIds(bones);
    const a = Math.max(0, Math.min(1, amount));
    return modifyPoses(c, (local) => {
      for (const b of ids) local[b] = qslerp(local[b], ID, a);
      return local;
    });
  },

  turn(c, { degrees = 90 }) {
    const r = qfromAxisAngle([0, 1, 0], degrees * DEG);
    const o = c.root[0];
    c.local = c.local.map((f) => f.map((q, b) => (b === 0 ? qmul(r, q) : q)));
    c.root = c.root.map((p) => {
      const d = qrotate(r, [p[0] - o[0], 0, p[2] - o[2]]);
      return [o[0] + d[0], p[1], o[2] + d[2]];
    });
    return c;
  },

  amplify(c, { bones, factor = 1.3 }) {
    const ids = boneIds(bones);
    const k = Math.max(0, Math.min(3, +factor));
    const means = ids.map((b) => meanQuat(c.local.map((f) => f[b])));
    modifyPoses(c, (local) => {
      ids.forEach((b, i) => {
        const m = means[i];
        let d = qmul(qconj(m), local[b]);
        if (d[3] < 0) d = d.map((v) => -v);
        local[b] = qmul(m, qslerp(ID, d, k));
      });
      return local;
    });
    if (!bones || !bones.length) {
      // Whole body: the travel and bounce of the root grow/shrink too.
      const mean = [0, 1, 2].map((i) => c.root.reduce((s, r) => s + r[i], 0) / c.root.length);
      const floor = Math.min(...c.root.map((r) => r[1]));
      c.root = c.root.map((r) => [mean[0] + (r[0] - mean[0]) * k, floor + (r[1] - floor) * k, mean[2] + (r[2] - mean[2]) * k]);
    }
    return c;
  },

  shift(c, { axis = "y", metres = 0 }) {
    const i = { x: 0, y: 1, z: 2 }[axis] ?? 1;
    c.root.forEach((r) => (r[i] += +metres || 0));
    return c;
  },
};

export const EDIT_TYPES = Object.keys(OPS);

// Used by tests to compare directions.
export const _internal = { boneDir, dot };
