// Stook's bo staff on his real model (stook.glb, baked from game/tools/characters/_stook_pole.py
// and the sling in _stook_cloth.py) against the numbers the rest of the game uses
// (chars/staff.js STAFF):
//   - its shape: 1.82 ± 0.01 m from the ferrule cap to the bell's button, the hook's throat at
//     most 0.16 below the tip and on the hook, the two grip bands where STAFF.grips says, and
//     info.pole.bo carrying STAFF's numbers;
//   - slung: the `stowed` socket on Spine2 puts the foot and tip within 2 cm of STAFF.stow at rest;
//   - clearance from the real mesh: the staff as slung (on the socket, plus the stabiliser that
//     counters 1 − pitchFollow of the chest's pitch about the pivot, as arms.test.js models it),
//     taken as discs 2.5 mm thick round each of its pieces (the bent shaft, cap, bands, bell, hook,
//     clamp, nail; the irons shoe too, as when it is earned; against the exact distance to its
//     triangles they are never farther, and 3 mm nearer on average), stays at least 1 cm from every skinned
//     vertex of his arms, legs, skull and hat, and in profile (the game's camera) at least 4 cm from
//     the skull. His straw wisps (out of the sleeves, boots, hat and coat) may brush it but never
//     pass 5 mm into it. Checked in every clip the staff stays slung in (fade 0) and in the 18
//     scripted moments arms.test.js drives him through with the troupe's fades. The sling's loops
//     are his (skinned to Spine2 and Hips), so they are not part of the staff here;
//   - the budget: Stook ≤ 28,400 triangles, the staff ≤ 1,550, the sling loops ≤ 300, the irons
//     ≤ 300 and hidden at rest.
// Skipped when stook.glb is not baked. Nothing here allocates per frame in the game; these are
// set-up checks.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createAnimator } from "../../web/js/chars/animator.js";
import { castEntry, figureFromModel } from "../../web/js/chars/cast.js";
import { PROFILES } from "../../web/js/chars/profiles.js";
import { STAFF, slingPitch } from "../../web/js/chars/staff.js";
import { Actor } from "../../web/js/ui/troupe.js";

const FILE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "assets", "characters", "stook.glb");
const skip = existsSync(FILE) ? false : "stook.glb is not baked yet";
const DEG = Math.PI / 180;
const cm = (m) => (m * 100).toFixed(1);

let bytes = null;
/** A fresh parse of the model (each figure needs its own scene graph): { gltf, info }. */
async function model() {
  bytes ??= readFileSync(FILE);
  const gltf = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), "");
  return { gltf, info: gltf.parser.json.extras?.hollowHarvest || {} };
}
/** The GLB's own JSON (triangle counts per mesh). */
function glbJson() {
  bytes ??= readFileSync(FILE);
  const n = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + n).toString("utf8"));
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const v3 = (a) => new THREE.Vector3().fromArray(a);

// ---- the staff as a stack of discs ------------------------------------------------------------------------

const SLICE = 0.0025, // the discs' thickness along the staff (m)
  CAP = 0.08; // gaps are measured exactly up to this; a larger one reads as "≥ 8 cm"
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Splits triangles (9 numbers each) into their connected pieces (vertices welded to 0.1 mm). */
function connected(tris) {
  const ids = new Map(), parent = [], first = [];
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const vertex = (t, c) => {
    const key = `${Math.round(tris[9 * t + 3 * c] * 1e4)},${Math.round(tris[9 * t + 3 * c + 1] * 1e4)},${Math.round(tris[9 * t + 3 * c + 2] * 1e4)}`;
    let id = ids.get(key);
    if (id === undefined) ids.set(key, (id = parent.length)), parent.push(id);
    return id;
  };
  for (let t = 0; t < tris.length / 9; t++) {
    const a = vertex(t, 0);
    for (const c of [1, 2]) parent[find(vertex(t, c))] = find(a);
    first.push(a);
  }
  const pieces = new Map();
  first.forEach((v, t) => {
    const r = find(v);
    if (!pieces.has(r)) pieces.set(r, []);
    pieces.get(r).push(...tris.slice(9 * t, 9 * t + 9));
  });
  return [...pieces.values()];
}

/** Calls fn(p) for points every 2 mm or closer over each triangle (9 numbers each). */
function surface(tris, fn) {
  const p = [0, 0, 0];
  for (let t = 0; t < tris.length; t += 9) {
    const A = tris.slice(t, t + 3), B = tris.slice(t + 3, t + 6), C = tris.slice(t + 6, t + 9);
    const n = Math.max(1, Math.ceil(Math.max(Math.hypot(...sub(B, A)), Math.hypot(...sub(C, B)), Math.hypot(...sub(A, C))) / 0.002));
    for (let i = 0; i <= n; i++) {
      for (let j = 0; i + j <= n; j++) {
        for (let k = 0; k < 3; k++) p[k] = A[k] + ((B[k] - A[k]) * i + (C[k] - A[k]) * j) / n;
        fn(p);
      }
    }
  }
}

/**
 * Stook's staff as discs SLICE thick across its foot → tip line (in the pole's frame: s along it from
 * the foot, a and b across it on the axes e1 and e2), one per connected piece per slice: each piece's
 * surface, sampled every 2 mm, gives in every slice it crosses the disc round its section (centred on
 * the section's box). Round pieces (the bent shaft, the bands, the cap, the bell) come out within a
 * millimetre or two; the hook, clamp and nail as discs round their bars' sections. The irons' discs
 * are flagged (kind 1). Returns { u, e1, e2, s0, n, start, discs: [a, b, r, kind] per disc, reach:
 * the largest |centre| + r, sMin, sMax, ironsTop: where the irons end }.
 */
function staffDiscs(fig) {
  const P = fig.info.pole, foot = P.foot, u = norm(sub(P.tip, foot)), e1 = norm(cross(u, [0, 0, 1])), e2 = cross(e1, u);
  const s0 = -0.05, n = Math.ceil((Math.hypot(...sub(P.tip, foot)) + 0.1) / SLICE);
  const pieces = [], pole = fig.props.pole;
  fig.root.updateMatrixWorld(true);
  const toPole = new THREE.Matrix4().copy(pole.matrixWorld).invert(), m = new THREE.Matrix4(), q = new THREE.Vector3();
  (function walk(o) {
    if (o === fig.props.tether) return; // the tether swings from the nail on its own
    if (o.isMesh) {
      m.multiplyMatrices(toPole, o.matrixWorld);
      const pos = o.geometry.attributes.position, idx = o.geometry.index, tris = [];
      for (let i = 0; i < idx.count; i++) tris.push(...q.fromBufferAttribute(pos, idx.getX(i)).applyMatrix4(m).toArray());
      for (const t of connected(tris)) pieces.push([t, o === fig.props.irons ? 1 : 0]);
    }
    for (const c of o.children) walk(c);
  })(pole);
  const perSlice = Array.from({ length: n }, () => []);
  const lo = new Float64Array(2 * n), hi = new Float64Array(2 * n), r = new Float64Array(n);
  const coords = (p) => {
    const d = sub(p, foot);
    return [Math.round((dot(d, u) - s0) / SLICE), dot(d, e1), dot(d, e2)];
  };
  for (const [tris, kind] of pieces) {
    lo.fill(Infinity), hi.fill(-Infinity), r.fill(-1);
    surface(tris, (p) => {
      const [k, a, b] = coords(p);
      if (k < 0 || k >= n) return;
      lo[2 * k] = Math.min(lo[2 * k], a), hi[2 * k] = Math.max(hi[2 * k], a);
      lo[2 * k + 1] = Math.min(lo[2 * k + 1], b), hi[2 * k + 1] = Math.max(hi[2 * k + 1], b);
    });
    surface(tris, (p) => {
      const [k, a, b] = coords(p);
      if (k >= 0 && k < n) r[k] = Math.max(r[k], Math.hypot(a - (lo[2 * k] + hi[2 * k]) / 2, b - (lo[2 * k + 1] + hi[2 * k + 1]) / 2));
    });
    for (let k = 0; k < n; k++) if (r[k] >= 0) perSlice[k].push([(lo[2 * k] + hi[2 * k]) / 2, (lo[2 * k + 1] + hi[2 * k + 1]) / 2, r[k], kind]);
  }
  const start = new Int32Array(n + 1), discs = [];
  let reach = 0, first = -1, last = -1, ironsTop = -Infinity;
  perSlice.forEach((list, k) => {
    start[k + 1] = start[k] + list.length;
    for (const d of list) {
      discs.push(...d);
      reach = Math.max(reach, Math.hypot(d[0], d[1]) + d[2]);
      if (d[3] === 0) (first = first < 0 ? k : first), (last = k);
      if (d[3] === 1) ironsTop = s0 + k * SLICE;
    }
  });
  return { u, e1, e2, s0, n, start, discs: Float64Array.from(discs), reach, sMin: s0 + first * SLICE, sMax: s0 + last * SLICE, ironsTop };
}

/** The largest disc radius of the staff's own pieces (kind 0) in the slices within 5 mm of `s`. */
function radiusAt(st, s) {
  const k0 = Math.round((s - st.s0) / SLICE);
  let r = 0;
  for (let k = k0 - 2; k <= k0 + 2; k++) for (let i = st.start[k]; i < st.start[k + 1]; i++) if (st.discs[4 * i + 3] === 0) r = Math.max(r, st.discs[4 * i + 2]);
  return r;
}

/**
 * The distance (m) from a point (s along the staff, a and b across it) to the staff's discs, or
 * `best` if none is nearer; < 0 inside one. `only` 1 takes just the irons, otherwise all but them.
 */
function gap3(st, s, a, b, best, only = 0) {
  const { s0, n, start, discs } = st, k0 = Math.round((s - s0) / SLICE);
  let out = best;
  for (let dk = 0; (dk - 1) * SLICE < out && (k0 + dk < n || k0 - dk >= 0); dk++) {
    for (const k of dk ? [k0 - dk, k0 + dk] : [k0]) {
      if (k < 0 || k >= n) continue;
      const along = Math.max(0, Math.abs(s - (s0 + k * SLICE)) - SLICE / 2);
      for (let i = start[k]; i < start[k + 1]; i++) {
        if ((discs[4 * i + 3] === 1) !== (only === 1)) continue;
        const across = Math.hypot(a - discs[4 * i], b - discs[4 * i + 1]) - discs[4 * i + 2];
        const g = along === 0 && across < 0 ? across : Math.hypot(along, Math.max(0, across));
        if (g < out) out = g;
      }
    }
  }
  return out;
}

// ---- his skinned vertices, part by part -------------------------------------------------------------------

/**
 * Which part a vertex belongs to: the straw (its shading region, whatever bone carries it), else by
 * the bone that weighs most on it. The trunk's own vertices (and the sling's loops on them) are not
 * checked: the staff rides on his back.
 */
const PART = (name) =>
  /^(Left|Right)(Arm|ForeArm|Hand)$/.test(name) ? "arms"
  : /^(Left|Right)(UpLeg|Leg|Foot|ToeBase)$/.test(name) ? "legs"
  : /^(Head|Jaw|EyeL|EyeR)$/.test(name) ? "skull"
  : name === "Hat" ? "hat"
  : null;
const PARTS = ["arms", "legs", "skull", "hat", "straw"];

/**
 * The figure's drawn skinned vertices by part, in bind space (bindMatrix applied), with their
 * joints and weights: { skeleton, parts: { arms: { n, pos, j, w, bone }, ... } }.
 * The straw is told by the region in each vertex's _pattern (info.shading.regions).
 */
function skinParts(fig) {
  const meshes = fig.meshes.filter((m) => m.isSkinnedMesh);
  const skeleton = meshes[0].skeleton;
  assert.ok(meshes.every((m) => m.skeleton === skeleton), "one skeleton for the whole figure (cast.js shareSkeleton)");
  const lists = Object.fromEntries(PARTS.map((p) => [p, { pos: [], j: [], w: [], bone: [] }]));
  const p = new THREE.Vector3(), straw = fig.info.shading.regions.indexOf("straw");
  assert.ok(straw > 0, "a straw region");
  for (const mesh of meshes) {
    const g = mesh.geometry, P = g.attributes.position, J = g.attributes.skinIndex, W = g.attributes.skinWeight, R = g.attributes._pattern;
    for (let i = 0; i < P.count; i++) {
      let best = 0;
      for (let k = 1; k < 4; k++) if (W.getComponent(i, k) > W.getComponent(i, best)) best = k;
      const bone = skeleton.bones[J.getComponent(i, best)].name, part = R.getX(i) === straw ? "straw" : PART(bone);
      if (!part) continue;
      const L = lists[part];
      L.pos.push(...p.fromBufferAttribute(P, i).applyMatrix4(mesh.bindMatrix).toArray());
      for (let k = 0; k < 4; k++) {
        L.j.push(J.getComponent(i, k));
        L.w.push(W.getComponent(i, k));
      }
      L.bone.push(bone);
    }
  }
  const parts = {};
  for (const [name, L] of Object.entries(lists)) {
    parts[name] = { n: L.bone.length, pos: Float64Array.from(L.pos), j: Uint16Array.from(L.j), w: Float64Array.from(L.w), bone: L.bone, at: new Float64Array(L.pos.length) };
  }
  return { skeleton, parts };
}

/** Pose every part's vertices into the figure's root space (as the GPU skins them) from the bones as they are now. */
function skin(fig, sk) {
  const { skeleton } = sk, bones = skeleton.bones, nb = bones.length;
  fig.root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(fig.root.matrixWorld).invert(), m = new THREE.Matrix4();
  const M = (sk.M ??= new Float64Array(16 * nb));
  for (let b = 0; b < nb; b++) {
    m.multiplyMatrices(inv, bones[b].matrixWorld).multiply(skeleton.boneInverses[b]);
    M.set(m.elements, 16 * b);
  }
  for (const part of Object.values(sk.parts)) {
    const { n, pos, j, w, at } = part;
    for (let i = 0; i < n; i++) {
      const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
      let ox = 0, oy = 0, oz = 0;
      for (let k = 0; k < 4; k++) {
        const wk = w[4 * i + k];
        if (!wk) continue;
        const e = 16 * j[4 * i + k];
        ox += wk * (M[e] * x + M[e + 4] * y + M[e + 8] * z + M[e + 12]);
        oy += wk * (M[e + 1] * x + M[e + 5] * y + M[e + 9] * z + M[e + 13]);
        oz += wk * (M[e + 2] * x + M[e + 6] * y + M[e + 10] * z + M[e + 14]);
      }
      at[3 * i] = ox;
      at[3 * i + 1] = oy;
      at[3 * i + 2] = oz;
    }
  }
}

// ---- the staff as slung ------------------------------------------------------------------------------------

/** The chest's pitch (radians, + forward) in the root's frame, from Spine2's world turn. */
function chestPitch(fig) {
  fig.root.updateMatrixWorld(true);
  const q = new THREE.Quaternion(), r = new THREE.Quaternion();
  fig.bones.Spine2.getWorldQuaternion(q);
  fig.root.getWorldQuaternion(r);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q.premultiply(r.invert()));
  return Math.atan2(up.z, up.y);
}

/**
 * Where the slung staff is now, in root space: on the `stowed` socket of the chest bone, then turned
 * back about its pivot by slingPitch (the stabiliser) from the rest pitch. { F: the foot, d: the
 * unit line to the tip, e1, e2: the axes across it }.
 */
function slung(fig, st, restPitch) {
  const s = fig.info.sockets[fig.info.pole.sockets.stowed], P = fig.info.pole;
  fig.root.updateMatrixWorld(true);
  const m = new THREE.Matrix4().copy(fig.root.matrixWorld).invert().multiply(fig.bones[s.bone].matrixWorld);
  m.multiply(new THREE.Matrix4().compose(v3(s.position), new THREE.Quaternion().fromArray(s.quaternion), new THREE.Vector3(1, 1, 1)));
  const F = v3(P.foot).applyMatrix4(m).toArray(), pivot = P.bo.pivot;
  const a = slingPitch(chestPitch(fig), restPitch, P.bo.pitchFollow), c = Math.cos(a), sn = Math.sin(a);
  const [d0, d, e1, e2] = [st.u, st.u, st.e1, st.e2].map((v, i) => {
    const w = v3(v).transformDirection(m).toArray();
    return i ? [w[0], w[1] * c - w[2] * sn, w[1] * sn + w[2] * c] : w;
  });
  return { F: [0, 1, 2].map((k) => F[k] + (d0[k] - d[k]) * pivot), d, e1, e2 };
}

/**
 * The worst gaps this frame (m, up to CAP), kept in worst[""] (the staff as he carries it now) and
 * worst[" (irons on)"] (with the shoe on its foot): per part in 3D, and the skull in profile.
 */
function measure(fig, sk, st, restPitch, worst, where) {
  skin(fig, sk);
  const { F, d, e1, e2 } = slung(fig, st, restPitch);
  for (const name of PARTS) {
    const { n, at, bone } = sk.parts[name];
    let best = CAP, who = -1, bestI = CAP, whoI = -1;
    for (let i = 0; i < n; i++) {
      const x = at[3 * i] - F[0], y = at[3 * i + 1] - F[1], z = at[3 * i + 2] - F[2];
      const s = x * d[0] + y * d[1] + z * d[2], a = x * e1[0] + y * e1[1] + z * e1[2], b = x * e2[0] + y * e2[1] + z * e2[2];
      // nothing nearer than `best` can be this far off the line or past the ends (the irons' best is never larger)
      if (Math.hypot(a, b) - st.reach >= best || s < st.sMin - best - SLICE || s > st.sMax + best + SLICE) continue;
      const g = gap3(st, s, a, b, best);
      if (g < best) (best = g), (who = i);
      const gi = s < st.ironsTop + bestI + SLICE ? Math.min(g, gap3(st, s, a, b, bestI, 1)) : g;
      if (gi < bestI) (bestI = gi), (whoI = i);
    }
    if (best < worst[""][name].g) worst[""][name] = { g: best, where: `${bone[who]} ${where}` };
    if (bestI < worst[" (irons on)"][name].g) worst[" (irons on)"][name] = { g: bestI, where: `${bone[whoI]} ${where}` };
  }
  // In profile (the root's y–z plane, as the game's camera sees him): each disc of the staff's own
  // pieces (not the irons on the foot, far below his head) lies within the circle of its radius
  // round its centre's projection; the skull's vertices stay CAP or more from the band they make.
  const { n, at, bone } = sk.parts.skull, PY = (sk.PY ??= new Float64Array(st.discs.length / 4)), PZ = (sk.PZ ??= new Float64Array(PY.length));
  let yLo = Infinity, yHi = -Infinity;
  for (let i = 0; i < n; i++) (yLo = Math.min(yLo, at[3 * i + 1])), (yHi = Math.max(yHi, at[3 * i + 1]));
  const list = (sk.list ??= new Int32Array(PY.length));
  let m = 0, zLo = Infinity, zHi = -Infinity;
  for (let k = 0; k < st.n; k++) {
    const s = st.s0 + k * SLICE;
    for (let i = st.start[k]; i < st.start[k + 1]; i++) {
      const D = st.discs, a = D[4 * i], b = D[4 * i + 1], r = D[4 * i + 2];
      if (D[4 * i + 3] === 1) continue;
      PY[i] = F[1] + s * d[1] + a * e1[1] + b * e2[1];
      PZ[i] = F[2] + s * d[2] + a * e1[2] + b * e2[2];
      if (PY[i] + r < yLo - CAP || PY[i] - r > yHi + CAP) continue;
      list[m++] = i;
      (zLo = Math.min(zLo, PZ[i] - r)), (zHi = Math.max(zHi, PZ[i] + r));
    }
  }
  let best = CAP, who = -1;
  for (let j = 0; j < n; j++) {
    const y = at[3 * j + 1], z = at[3 * j + 2];
    if (z < zLo - best || z > zHi + best) continue;
    for (let l = 0; l < m; l++) {
      const i = list[l], g = Math.hypot(y - PY[i], z - PZ[i]) - st.discs[4 * i + 2];
      if (g < best) (best = g), (who = j);
    }
  }
  for (const w of Object.values(worst)) if (best < w.profile.g) w.profile = { g: best, where: `${bone[who]} ${where}` };
}
const fresh = () => Object.fromEntries([...PARTS, "profile"].map((p) => [p, { g: Infinity, where: "" }]));
const worstPair = () => ({ "": fresh(), " (irons on)": fresh() });

// ---- the 18 scripted moments (arms.test.js's harness: the stroll's controller driving the troupe's Actor) ----

const FPS = 60, DT = 1 / FPS, STAND_YAW = 1.12, HERO_JUMP = 6.4;
function makeHero(actor) {
  const h = { facing: 1, still: 0, dir: 0, running: false, jumpAt: -1, time: 0 };
  h.step = (dt) => {
    h.time += dt;
    if (h.jumpAt >= 0) {
      if (h.time - h.jumpAt > 0.2) h.jumpAt = -1;
      else if (actor.jump(HERO_JUMP)) h.jumpAt = -1;
    }
    let target = 0, brake = 8;
    if (h.dir && h.dir !== h.facing) {
      if (actor.mode === "air") {
        h.facing = h.dir;
        actor.speed *= 0.4;
      } else if (actor.speed < 0.4) h.facing = h.dir;
      else brake = 15;
    }
    if (h.dir === h.facing) target = h.running ? actor.gaitSpeed.run : actor.gaitSpeed.walk;
    if (actor.action && h.dir) actor.cancel();
    actor.x += actor.locomote(dt, target, h.running ? 5.5 : 4.5, brake) * h.facing;
    h.still = actor.speed < 0.05 && actor.mode === "ground" && !h.dir ? h.still + dt : 0;
    actor.turnTo(h.facing * (h.still > 0.6 ? STAND_YAW : Math.PI / 2), 16, dt, false);
    actor.update(dt);
  };
  return h;
}
const at = (t, when) => Math.abs(t - when) < DT / 2;
const SCENARIOS = {
  idle: [8.5, (h, t, a) => { a.showClip = "idle"; }, { pre: 0.5 }],
  walk: [2.32, (h) => { h.dir = 1; }, { pre: 3 }],
  run: [2.1, (h) => { h.dir = 1; h.running = true; }, { pre: 3 }],
  sneak: [3.6, (h, t, a) => { a.showClip = "sneak"; }],
  "start-walk": [1.5, (h, t) => { h.dir = t > 0.2 ? 1 : 0; }],
  "walk-run": [1.6, (h, t) => { h.dir = 1; h.running = t > 0.2; }, { pre: 3 }],
  "start-run": [2.0, (h, t) => { h.dir = t > 0.2 ? 1 : 0; h.running = true; }],
  "run-stop": [1.6, (h, t) => { h.dir = t < 0.3 ? 1 : 0; h.running = true; }, { pre: 3 }],
  "walk-stop": [1.6, (h, t) => { h.dir = t < 0.3 ? 1 : 0; }, { pre: 3 }],
  "run-walk": [1.6, (h, t) => { h.dir = 1; h.running = t < 0.3; }, { pre: 3 }],
  "run-turn": [2.0, (h, t) => { h.dir = t < 0.3 ? 1 : -1; h.running = true; }, { pre: 3 }],
  "stand-jump": [2.0, (h, t) => { if (at(t, 0.2)) h.jumpAt = h.time; }],
  "run-jump": [2.0, (h, t) => { h.dir = 1; h.running = true; if (at(t, 0.3)) h.jumpAt = h.time; }, { pre: 3 }],
  "walk-jump": [2.0, (h, t) => { h.dir = 1; if (at(t, 0.3)) h.jumpAt = h.time; }, { pre: 3 }],
  fall: [1.6, () => {}, { pre: 0.3, setup: (a) => { a.anim.play("fall", { fade: 0 }); a.mode = "air"; } }],
  hurt: [1.6, (h, t, a) => { if (at(t, 0.2)) a.act("hurt"); }],
  "run-hurt": [2.0, (h, t, a) => { h.dir = t < 0.3 ? 1 : 0; h.running = true; if (t > 0.3 && !h.hurt && a.speed < 0.06) { h.hurt = 1; a.act("hurt"); } }, { pre: 3 }],
  cheer: [2.0, (h, t, a) => { if (at(t, 0.2)) a.act("cheer"); }],
};
const FROM_STILL = new Set(["start-walk", "start-run", "stand-jump", "hurt", "cheer"]);

/** The clips the staff stays slung through (the signature's hand takes it: U5 rebuilds that move). */
const SLUNG_CLIPS = ["idle", "walk", "run", "sneak", "jump", "fall", "land", "hurt", "cheer"];

// ---- set-up shared by the clearance tests --------------------------------------------------------------------

let setup = null;
/** Measured once: the staff's discs, and the rest pitch (the idle's mean chest pitch, which the stow was fitted for). */
async function shared() {
  if (setup) return setup;
  const fig = figureFromModel("stook", await model()), st = staffDiscs(fig);
  const anim = createAnimator(fig, PROFILES[castEntry("stook").profile]);
  anim.play("idle", { fade: 0, restart: true });
  let sum = 0;
  for (let i = 0; i < 240; i++) {
    anim.update(DT);
    sum += chestPitch(fig);
  }
  setup = { st, restPitch: sum / 240 };
  return setup;
}

/** "arms 4.1 cm (LeftHand walk@0.16); …", gaps of CAP or more as "≥ 8 cm". */
const report = (w) => Object.entries(w).map(([k, v]) => (v.g >= CAP ? `${k} ≥ ${cm(CAP)} cm` : `${k} ${cm(v.g)} cm (${v.where})`)).join("; ");
/** The least gap each part keeps (m): the straw may brush the staff, but not pass 5 mm into it. */
const LEAST = { arms: 0.01, legs: 0.01, skull: 0.01, hat: 0.01, straw: -0.005, profile: 0.04 };
/** The gaps under LEAST. */
const failures = (w, label) =>
  Object.entries(w)
    .filter(([k, v]) => v.g < LEAST[k])
    .map(([k, v]) => `${k}${label}: ${cm(v.g)} cm at ${v.where}`);

// ---- the tests ---------------------------------------------------------------------------------------------

test("staff: the baked staff's shape and numbers are chars/staff.js STAFF's", { skip }, async () => {
  const fig = figureFromModel("stook", await model()), P = fig.info.pole, bo = P.bo;
  assert.ok(P && bo, "info.pole.bo: the bo staff's numbers (it selects the staff behaviour)");
  // info.pole.bo is the bake's copy of STAFF (metres from the foot along the staff).
  assert.ok(Math.abs(bo.length - STAFF.length) < 1e-6 && Math.abs(bo.radius - STAFF.radius) < 1e-6, "length and radius");
  assert.deepEqual(bo.grips, { ...STAFF.grips }, "grips");
  for (const k of ["hookBelowTip", "plantDepth"]) assert.ok(Math.abs(bo[k] - STAFF[k]) < 1e-6, k);
  for (const k of ["pivot", "pitchFollow", "spring"]) assert.ok(Math.abs(bo[k] - STAFF.stow[k]) < 1e-6, `stow.${k}`);
  // The length: 1.82 ± 0.01 as designed, from the info's foot and tip and from the mesh itself.
  const { st } = await shared(), L = Math.hypot(...sub(P.tip, P.foot));
  assert.ok(Math.abs(L - 1.82) <= 0.01 && Math.abs(L - STAFF.length) <= 0.005, `foot to tip ${L.toFixed(4)} m`);
  const meshLen = st.sMax - st.sMin;
  assert.ok(Math.abs(meshLen - L) < 0.012, `the mesh runs ${meshLen.toFixed(3)} m along its line`);
  // The hook's throat: ≤ 0.16 below the tip, on the hook (a metal vertex within the bar's reach).
  const u = norm(sub(P.tip, P.foot)), below = dot(sub(P.tip, P.hookThroat), u);
  assert.ok(below > 0.13 && below <= 0.16, `the throat is ${below.toFixed(3)} m below the tip`);
  assert.ok(Math.abs(below - STAFF.hookBelowTip) < 0.005, "STAFF.hookBelowTip");
  let near = Infinity;
  const pole = fig.props.pole, p = new THREE.Vector3();
  pole.updateWorldMatrix(true, true);
  const toPole = new THREE.Matrix4().copy(pole.matrixWorld).invert();
  for (const o of pole.children) {
    if (!o.isMesh || o.userData.slot !== "metal" || o === fig.props.irons) continue;
    const m = new THREE.Matrix4().multiplyMatrices(toPole, o.matrixWorld), pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) near = Math.min(near, p.fromBufferAttribute(pos, i).applyMatrix4(m).distanceTo(v3(P.hookThroat)));
  }
  assert.ok(near < 0.012, `the throat point is on the hook (${cm(near)} cm from its metal)`);
  // The grip bands stand proud of the shaft where STAFF.grips says, and nowhere else near them.
  for (const g of [STAFF.grips.rear, STAFF.grips.front]) {
    assert.ok(radiusAt(st, g) > 0.0238 && radiusAt(st, g) < 0.03, `a wrapped band at ${g} m (r ${cm(radiusAt(st, g))} cm)`);
    assert.ok(radiusAt(st, g - 0.1) < 0.0236 && radiusAt(st, g + 0.1) < 0.0236, `a plain shaft 10 cm either side of ${g} m`);
  }
  const r85 = radiusAt(st, 0.85);
  assert.ok(r85 > 0.019 && r85 < 0.0236, `the shaft between them is about ${STAFF.radius} thick (r ${cm(r85)} cm)`);
  assert.ok(Math.abs(dot(sub(P.gripFront, P.gripRear), u) - (STAFF.grips.front - STAFF.grips.rear)) < 0.003, "info's grip points");
  assert.ok(Math.abs(dot(sub(P.gripRear, P.foot), u) - STAFF.grips.rear) < 0.003, "the frame's origin is the rear grip");
});

test("staff: slung on Spine2, the stowed socket puts its foot and tip within 2 cm of STAFF.stow; the held socket is the right hand's", { skip }, async () => {
  const fig = figureFromModel("stook", await model()), P = fig.info.pole, S = fig.info.sockets;
  assert.equal(S[P.sockets.stowed].bone, STAFF.stow.bone, "the stowed socket is on the chest bone");
  assert.equal(S[fig.info.props.pole.socket].bone, STAFF.stow.bone, "and so is the staff's own socket (where it starts)");
  assert.ok(fig.props.pole.parent === fig.bones.Spine2, "the staff starts slung on Spine2");
  assert.equal(S[P.sockets.held].bone, "RightHand", "held in the right hand's C-hook");
  // The figure starts in the rest pose (the T-pose), so the root space is STAFF.stow's.
  fig.root.updateMatrixWorld(true);
  const m = fig.props.pole.matrixWorld, foot = v3(P.foot).applyMatrix4(m), tip = v3(P.tip).applyMatrix4(m);
  const df = foot.distanceTo(v3(STAFF.stow.foot)), dt = tip.distanceTo(v3(STAFF.stow.tip));
  assert.ok(df < 0.02 && dt < 0.02, `foot ${cm(df)} cm and tip ${cm(dt)} cm from STAFF.stow`);
  // Its read from behind: about 43° from vertical, head end over his right shoulder (−x) and
  // above the hat; in profile it leans a few degrees back.
  const d = tip.clone().sub(foot);
  const fromBehind = Math.atan2(-d.x, d.y) / DEG, back = Math.atan2(-d.z, d.y) / DEG;
  assert.ok(fromBehind > 40 && fromBehind < 46, `${fromBehind.toFixed(1)}° from vertical seen from behind, tip to his right`);
  assert.ok(back > 0 && back < 8, `${back.toFixed(1)}° back in profile`);
  assert.ok(tip.y > fig.info.anchors.hatTop.rest[1] + 0.03, "the head end rides above the hat's crown, behind it");
  // The rear grip (the frame's origin) lies on its line, STAFF.grips.rear up from the foot.
  const o = new THREE.Vector3().setFromMatrixPosition(m);
  assert.ok(Math.abs(o.clone().sub(foot).dot(d.clone().normalize()) - STAFF.grips.rear) < 0.003, "the rear grip");
});

test("staff: the budget: Stook ≤ 28,400 triangles, the staff ≤ 1,550, the sling ≤ 300, the irons ≤ 300 and hidden at rest", { skip }, async () => {
  const json = glbJson(), info = json.extras.hollowHarvest;
  let total = 0;
  for (const m of json.meshes) for (const p of m.primitives) total += json.accessors[p.indices].count / 3;
  assert.equal(total, info.triangles, "the info's count is the file's");
  assert.ok(total <= 28400, `Stook: ${total} triangles`);
  assert.ok(info.props.pole.triangles <= 1550, `the staff: ${info.props.pole.triangles}`);
  assert.ok(info.props.irons.triangles <= 300, `the irons: ${info.props.irons.triangles}`);
  assert.ok(info.sling && info.sling.triangles > 0 && info.sling.triangles <= 300, `the sling's loops: ${info.sling?.triangles}`);
  assert.deepEqual([...info.sling.pieces].sort(), info.pieces.filter((n) => n.startsWith("sling")).sort(), "the sling's pieces");
  assert.ok(!info.pieces.includes("pole_loop"), "the old belt-back loop is gone");
  const fig = figureFromModel("stook", await model());
  assert.equal(fig.props.irons.visible, false, "the irons are hidden at rest");
  // Drawn at rest (what a renderer counts): everything but the irons.
  let drawn = 0;
  fig.root.traverseVisible((o) => o.isMesh && (drawn += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3));
  assert.equal(drawn, total - info.props.irons.triangles, `drawn at rest: ${drawn}`);
});

test("staff: slung, it stays 1 cm clear of his real arms, legs, skull and hat (the straw may brush it) and 4 cm from the skull in profile, in every clip it stays slung in", { skip }, async (t) => {
  const { st, restPitch } = await shared();
  assert.ok(Math.abs(restPitch / DEG - 18.2) < 1, `the idle's chest pitch (the stabiliser's rest) is ${(restPitch / DEG).toFixed(1)}°`);
  const fig = figureFromModel("stook", await model()), sk = skinParts(fig);
  const anim = createAnimator(fig, PROFILES[castEntry("stook").profile]);
  const worst = worstPair();
  for (const clip of SLUNG_CLIPS) {
    const info = anim.info(clip);
    anim.play(clip, { fade: 0, restart: true, once: !info.loop });
    const n = Math.round((info.loop ? Math.max(info.duration, 2) : info.duration + 0.2) * FPS);
    for (let i = 0; i < n; i++) {
      anim.update(DT);
      measure(fig, sk, st, restPitch, worst, `${clip}@${anim.time.toFixed(2)}`);
    }
  }
  const fails = [];
  for (const [label, w] of Object.entries(worst)) {
    t.diagnostic(`clips${label}: ${report(w)}`);
    fails.push(...failures(w, label));
  }
  assert.deepEqual(fails, []);
});

test("staff: slung, it stays 1 cm clear of his real arms, legs, skull and hat (the straw may brush it) and 4 cm from the skull in profile, through the 18 scripted moments", { skip }, async (t) => {
  const { st, restPitch } = await shared();
  const fails = [], all = worstPair();
  for (const [name, [len, script, o = {}]] of Object.entries(SCENARIOS)) {
    const fig = figureFromModel("stook", await model()), sk = skinParts(fig);
    const actor = new Actor(castEntry("stook"), fig, 0);
    actor.control = "manual";
    actor.place(0, 0, Math.PI / 2);
    o.setup?.(actor);
    const h = makeHero(actor);
    const pre = Math.round((o.pre ?? 1) * FPS), total = pre + Math.round(len * FPS);
    const worst = worstPair();
    for (let i = 0; i < total; i++) {
      const tt = (i - pre) * DT;
      if (tt >= -1e-9) script(h, tt, actor);
      else if (!FROM_STILL.has(name)) script(h, 0, actor);
      if (name === "fall") {
        actor.y = 50;
        actor.vy = 0;
      }
      h.step(DT);
      if (tt >= -1e-9) measure(fig, sk, st, restPitch, worst, `${name} ${actor.anim.current}@${actor.anim.time.toFixed(2)}`);
    }
    t.diagnostic(`${name}: ${report(worst[""])}; irons on: arms ${cm(worst[" (irons on)"].arms.g)}, legs ${cm(worst[" (irons on)"].legs.g)}`);
    for (const [label, w] of Object.entries(worst)) {
      for (const k of Object.keys(w)) if (w[k].g < all[label][k].g) all[label][k] = w[k];
      fails.push(...failures(w, label));
    }
  }
  for (const [label, w] of Object.entries(all)) t.diagnostic(`worst${label}: ${report(w)}`);
  assert.deepEqual(fails, []);
});
