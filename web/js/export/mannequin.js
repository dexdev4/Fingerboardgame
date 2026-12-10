// The mannequin: a clean, segmented figure in the style of the stand-in characters that game
// engines and mocap tools ship with. Light-grey shell pieces, dark graphite ball joints and a few
// orange accents (chest badge, backs of the hands, heel tabs) that make the facing and left/right
// easy to read. Each piece is rigidly bound to one bone (weight 1), so it never stretches or
// pinches and imports cleanly into any engine. Exported with the skeleton (FBX, GLB) and used by
// the in-app preview. Built in the rest pose (T-pose), in metres, with smooth normals per piece.

import { add, cross, dot, normalize, scale, sub } from "../motion/math.js";
import { BONE_INDEX as B, REST_POSITIONS as R } from "../motion/skeleton.js";

/** Material slots (shared by the preview, GLB and FBX). Colours are linear-ish sRGB 0..1. */
export const MANNEQUIN_MATERIALS = [
  { name: "Shell", color: [0.87, 0.89, 0.91], roughness: 0.42, metalness: 0.0, clearcoat: 0.35 },
  { name: "Joints", color: [0.16, 0.18, 0.21], roughness: 0.5, metalness: 0.25, clearcoat: 0.1 },
  { name: "Accent", color: [0.42, 0.43, 0.45], roughness: 0.38, metalness: 0.0, clearcoat: 0.3 },
];
const SHELL = 0, JOINT = 1, ACCENT = 2;

/**
 * Colours per person when a take has several people (null = the house colours): person 2 is a
 * dark mannequin with light joints, so the two are easy to tell apart in the app and in exports.
 */
export const PERSON_COLOURS = [null, { shell: [0.25, 0.27, 0.3], joints: [0.8, 0.82, 0.85] }];

const SEG = 24; // points around each ring

/** Points of a superellipse ring: centre c, axes u (half-width rw) and v (half-depth rd). */
function ring(c, u, v, rw, rd, p = 2, n = SEG) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const x = Math.sign(ca) * Math.abs(ca) ** (2 / p);
    const y = Math.sign(sa) * Math.abs(sa) ** (2 / p);
    pts.push(add(c, add(scale(u, x * rw), scale(v, y * rd))));
  }
  return pts;
}

/** Side axes for a direction d: u is horizontal-ish (or `hint`), v completes the frame. */
function frame(d, hint) {
  let u = hint ? sub(hint, scale(d, dot(hint, d))) : null;
  if (!u || Math.hypot(...u) < 1e-6) u = cross(Math.abs(d[1]) > 0.7 ? [0, 0, 1] : [0, 1, 0], d);
  u = normalize(u);
  return [u, cross(d, u)];
}

export function buildMannequin() {
  const positions = [];
  const normals = [];
  const joints = [];
  const material = [];
  const tris = []; // [a, b, c, materialId]
  const parts = [];

  /** Add a closed piece from rings of equal size, with a pole vertex at each end. */
  function piece(name, bone, mat, rings, pole0, pole1) {
    const base = positions.length / 3;
    const verts = [];
    const push = (p) => {
      verts.push(p);
      positions.push(...p);
      joints.push(bone);
      material.push(mat);
      return base + verts.length - 1;
    };
    const n = rings[0].length;
    const rIdx = rings.map((r) => r.map(push));
    const i0 = push(pole0);
    const i1 = push(pole1);
    const local = [];
    for (let k = 0; k + 1 < rIdx.length; k++) {
      for (let i = 0; i < n; i++) {
        const a = rIdx[k][i], b = rIdx[k][(i + 1) % n], c = rIdx[k + 1][(i + 1) % n], d = rIdx[k + 1][i];
        local.push([a, b, c], [a, c, d]);
      }
    }
    for (let i = 0; i < n; i++) {
      local.push([i0, rIdx[0][(i + 1) % n], rIdx[0][i]]);
      local.push([i1, rIdx[rIdx.length - 1][i], rIdx[rIdx.length - 1][(i + 1) % n]]);
    }
    // Orient outward: the enclosed volume must come out positive.
    const P = (i) => positions.slice(i * 3, i * 3 + 3);
    let vol = 0;
    for (const [a, b, c] of local) vol += dot(P(a), cross(P(b), P(c)));
    if (vol < 0) local.forEach((t) => t.reverse());
    // Smooth normals within the piece (area weighted).
    const acc = verts.map(() => [0, 0, 0]);
    for (const [a, b, c] of local) {
      const w = cross(sub(P(b), P(a)), sub(P(c), P(a)));
      for (const i of [a, b, c]) acc[i - base] = add(acc[i - base], w);
    }
    for (const v of acc) normals.push(...normalize(v));
    for (const t of local) tris.push([...t, mat]);
    parts.push({ name, bone, material: mat });
  }

  /**
   * A rounded tube from a to b. `prof` lists rings as [t, halfWidth, halfDepth, offsetU, offsetV]
   * along the axis (t in 0..1); the ends are closed with rounded caps reaching `cap` metres past
   * the first/last ring. `p` is the superellipse exponent (2 round, 3–4 rounded box).
   */
  function tube(name, bone, mat, a, b, prof, { p = 2, cap = [0.5, 0.5], hint = null, capRings = 4 } = {}) {
    const axis = sub(b, a);
    const len = Math.hypot(...axis);
    const d = scale(axis, 1 / len);
    const [u, v] = frame(d, hint);
    const at = (t, du = 0, dv = 0) => add(add(a, scale(d, t * len)), add(scale(u, du), scale(v, dv)));
    const rings = [];
    const [f0, fl] = [prof[0], prof[prof.length - 1]];
    const capLen = (r, k) => (Array.isArray(cap) ? cap[k] : cap) * Math.min(r[1], r[2]);
    // Start cap (from the pole side inward).
    const c0 = capLen(f0, 0);
    for (let i = capRings - 1; i >= 1; i--) {
      const ph = (i / capRings) * (Math.PI / 2);
      const s = Math.cos(ph);
      rings.push(ring(add(at(f0[0], f0[3] || 0, f0[4] || 0), scale(d, -c0 * Math.sin(ph))), u, v, f0[1] * s, f0[2] * s, p));
    }
    for (const [t, rw, rd, du = 0, dv = 0] of prof) rings.push(ring(at(t, du, dv), u, v, rw, rd, p));
    const c1 = capLen(fl, 1);
    for (let i = 1; i < capRings; i++) {
      const ph = (i / capRings) * (Math.PI / 2);
      const s = Math.cos(ph);
      rings.push(ring(add(at(fl[0], fl[3] || 0, fl[4] || 0), scale(d, c1 * Math.sin(ph))), u, v, fl[1] * s, fl[2] * s, p));
    }
    const pole0 = add(at(f0[0], f0[3] || 0, f0[4] || 0), scale(d, -c0));
    const pole1 = add(at(fl[0], fl[3] || 0, fl[4] || 0), scale(d, c1));
    piece(name, bone, mat, rings, pole0, pole1);
  }

  /** An ellipsoid (radii along x, y, z) at c, optionally squared off with exponent p. */
  function ellipsoid(name, bone, mat, c, r, { p = 2, axis = [0, 1, 0], hint = null } = {}) {
    const d = normalize(axis);
    const [u, v] = frame(d, hint);
    const ra = Math.abs(dot(r, d.map(Math.abs))) || r[1];
    const ru = Math.abs(dot(r, u.map(Math.abs)));
    const rv = Math.abs(dot(r, v.map(Math.abs)));
    const rings = [];
    const N = 12;
    for (let i = 1; i < N; i++) {
      const ph = -Math.PI / 2 + (i / N) * Math.PI;
      const s = Math.cos(ph);
      rings.push(ring(add(c, scale(d, ra * Math.sin(ph))), u, v, ru * s, rv * s, p));
    }
    piece(name, bone, mat, rings, add(c, scale(d, -ra)), add(c, scale(d, ra)));
  }

  const J = (name) => R[B[name]];
  const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];

  // ---- Torso -------------------------------------------------------------------------------
  const hips = J("Hips");
  tube("Pelvis", B.Hips, SHELL, [0, hips[1] - 0.105, 0.0], [0, hips[1] + 0.07, 0],
    [[0, 0.11, 0.085], [0.3, 0.155, 0.1], [0.7, 0.16, 0.1], [1, 0.145, 0.092]], { p: 2.6, cap: [0.45, 0.25], hint: X });
  ellipsoid("Waist", B.Spine, JOINT, add(J("Spine"), [0, 0.0, 0]), [0.125, 0.045, 0.085], { p: 2.4, hint: X });
  tube("Abdomen", B.Spine, SHELL, add(J("Spine"), [0, 0.025, 0]), add(J("Spine1"), [0, 0.0, 0]),
    [[0, 0.125, 0.085], [0.5, 0.13, 0.09], [1, 0.135, 0.092]], { p: 2.6, cap: 0.25, hint: X });
  ellipsoid("MidSpine", B.Spine1, JOINT, J("Spine1"), [0.13, 0.03, 0.088], { p: 2.4, hint: X });
  tube("Ribs", B.Spine1, SHELL, add(J("Spine1"), [0, 0.015, 0]), add(J("Spine2"), [0, 0.01, 0]),
    [[0, 0.135, 0.092], [0.6, 0.152, 0.104], [1, 0.16, 0.108]], { p: 2.6, cap: 0.25, hint: X });
  tube("Chest", B.Spine2, SHELL, add(J("Spine2"), [0, 0.0, 0]), add(J("Neck"), [0, 0.01, -0.005]),
    [[0, 0.16, 0.108], [0.35, 0.172, 0.115, 0, 0.004], [0.75, 0.175, 0.108, 0, 0.0], [1, 0.15, 0.09]], { p: 2.8, cap: [0.2, 0.35], hint: X });
  // Chest badge: a rounded orange plate on the sternum (shows which way the character faces).
  tube("ChestBadge", B.Spine2, ACCENT, [0, J("Spine2")[1] + 0.065, 0.098], [0, J("Spine2")[1] + 0.065, 0.122],
    [[0, 0.034, 0.022], [1, 0.03, 0.019]], { p: 3.2, cap: [0.1, 0.25], hint: X });
  // Clavicle pads over the shoulder joints.
  for (const s of ["Left", "Right"]) {
    const sg = s === "Left" ? 1 : -1;
    const sh = J(`${s}Shoulder`), arm = J(`${s}Arm`);
    tube(`${s}Clavicle`, B[`${s}Shoulder`], SHELL, add(sh, [sg * 0.02, 0.0, -0.005]), add(arm, [-sg * 0.025, 0.012, -0.005]),
      [[0, 0.04, 0.05], [0.6, 0.052, 0.058], [1, 0.05, 0.055]], { p: 2.4, cap: 0.5, hint: Z });
  }

  // ---- Neck and head -----------------------------------------------------------------------
  const neck = J("Neck"), head = J("Head");
  tube("Neck", B.Neck, JOINT, add(neck, [0, -0.01, 0]), add(head, [0, 0.01, 0.005]),
    [[0, 0.05, 0.048], [0.5, 0.043, 0.043], [1, 0.045, 0.045]], { cap: 0.3, hint: X });
  // Egg-shaped head, slightly forward of the neck, fuller at the back of the skull.
  tube("Head", B.Head, SHELL, add(head, [0, 0.02, 0.015]), add(head, [0, 0.215, 0.0]),
    [[0, 0.058, 0.07, 0, 0.012], [0.2, 0.07, 0.088, 0, 0.004], [0.5, 0.083, 0.1, 0, -0.004], [0.8, 0.08, 0.095, 0, -0.008], [1, 0.07, 0.083, 0, -0.008]],
    { cap: [0.55, 0.75], hint: X, capRings: 6 });
  // Small ear bumps (shell colour, so the head reads as faceless from the side too).
  for (const sg of [1, -1]) {
    ellipsoid(sg > 0 ? "LeftEar" : "RightEar", B.Head, SHELL, add(head, [sg * 0.08, 0.105, -0.006]), [0.014, 0.026, 0.02], { axis: X });
  }

  // ---- Arms --------------------------------------------------------------------------------
  for (const s of ["Left", "Right"]) {
    const sg = s === "Left" ? 1 : -1;
    const arm = J(`${s}Arm`), fore = J(`${s}ForeArm`), hand = J(`${s}Hand`);
    const handEnd = add(hand, [sg * 0.18, 0, 0]);
    const dir = [sg, 0, 0];
    const along = (p, t) => add(p, scale(dir, t));
    ellipsoid(`${s}ShoulderBall`, B[`${s}Arm`], JOINT, arm, [0.056, 0.056, 0.056]);
    tube(`${s}UpperArm`, B[`${s}Arm`], SHELL, along(arm, 0.045), along(fore, -0.035),
      [[0, 0.05, 0.052], [0.3, 0.052, 0.054], [0.75, 0.044, 0.045], [1, 0.039, 0.04]], { cap: 0.35, hint: Z });
    ellipsoid(`${s}Elbow`, B[`${s}ForeArm`], JOINT, fore, [0.038, 0.038, 0.038]);
    tube(`${s}Forearm`, B[`${s}ForeArm`], SHELL, along(fore, 0.03), along(hand, -0.025),
      [[0, 0.039, 0.039], [0.25, 0.043, 0.04], [0.7, 0.034, 0.03], [1, 0.03, 0.025]], { cap: 0.35, hint: Z });
    ellipsoid(`${s}Wrist`, B[`${s}Hand`], JOINT, hand, [0.027, 0.024, 0.03]);
    // Mitten hand: palm faces down in the T-pose, width front-to-back, fingers together.
    tube(`${s}Palm`, B[`${s}Hand`], SHELL, along(hand, 0.018), along(hand, 0.105),
      [[0, 0.036, 0.018], [0.5, 0.045, 0.02], [1, 0.046, 0.018]], { p: 2.6, cap: 0.3, hint: Z });
    tube(`${s}Fingers`, B[`${s}Hand`], SHELL, along(hand, 0.108), along(handEnd, -0.012),
      [[0, 0.044, 0.016, 0, -0.002], [0.6, 0.042, 0.014, 0, -0.004], [1, 0.036, 0.011, 0, -0.006]], { p: 2.4, cap: [0.3, 0.8], hint: Z });
    // Thumb: from the front of the palm, angled forward and out.
    const tb = add(along(hand, 0.03), [0, -0.006, 0.03]);
    tube(`${s}Thumb`, B[`${s}Hand`], SHELL, tb, add(tb, [sg * 0.045, -0.008, 0.035]),
      [[0, 0.014, 0.013], [1, 0.011, 0.01]], { cap: 0.8, hint: Y });
    // Accent dot on the back of the hand (up in the T-pose).
    tube(`${s}HandDot`, B[`${s}Hand`], ACCENT, add(along(hand, 0.06), [0, 0.012, 0]), add(along(hand, 0.06), [0, 0.024, 0]),
      [[0, 0.013, 0.013], [1, 0.011, 0.011]], { cap: [0.1, 0.3], hint: X });
  }

  // ---- Legs --------------------------------------------------------------------------------
  for (const s of ["Left", "Right"]) {
    const up = J(`${s}UpLeg`), leg = J(`${s}Leg`), foot = J(`${s}Foot`), toe = J(`${s}ToeBase`);
    const down = (p, t) => add(p, [0, -t, 0]);
    ellipsoid(`${s}HipBall`, B[`${s}UpLeg`], JOINT, add(up, [0, 0.005, 0]), [0.068, 0.068, 0.068]);
    tube(`${s}Thigh`, B[`${s}UpLeg`], SHELL, down(up, 0.05), down(leg, -0.045),
      [[0, 0.074, 0.076], [0.25, 0.075, 0.078, 0, 0.004], [0.7, 0.06, 0.062, 0, 0.004], [1, 0.05, 0.052]], { cap: 0.35, hint: X });
    ellipsoid(`${s}Knee`, B[`${s}Leg`], JOINT, leg, [0.047, 0.047, 0.05]);
    tube(`${s}Shin`, B[`${s}Leg`], SHELL, down(leg, 0.04), down(foot, -0.035),
      [[0, 0.049, 0.05], [0.25, 0.053, 0.056, 0, -0.008], [0.65, 0.04, 0.04, 0, -0.002], [1, 0.033, 0.033]], { cap: 0.35, hint: X });
    ellipsoid(`${s}Ankle`, B[`${s}Foot`], JOINT, foot, [0.034, 0.032, 0.034]);
    // Shoe: heel to the ball of the foot (Foot bone), toe cap (ToeBase), dark soles under both.
    const sole = 0.014;
    tube(`${s}Shoe`, B[`${s}Foot`], SHELL, [foot[0], 0.04, -0.06], [foot[0], 0.034, toe[2] + 0.01],
      [[0, 0.036, 0.026, 0, 0.0], [0.25, 0.04, 0.034, 0, 0.004], [0.6, 0.045, 0.033, 0, 0.0], [1, 0.047, 0.022, 0, -0.008]],
      { p: 3, cap: [0.6, 0.2], hint: X });
    tube(`${s}SoleHeel`, B[`${s}Foot`], JOINT, [foot[0], sole / 2, -0.07], [foot[0], sole / 2, toe[2] + 0.005],
      [[0, 0.036, sole / 2], [0.5, 0.044, sole / 2], [1, 0.048, sole / 2]], { p: 4, cap: [0.9, 0.2], hint: X });
    tube(`${s}ToeCap`, B[`${s}ToeBase`], SHELL, [toe[0], 0.03, toe[2] + 0.005], [toe[0], 0.026, toe[2] + 0.075],
      [[0, 0.047, 0.021], [0.6, 0.045, 0.018], [1, 0.038, 0.014]], { p: 3, cap: [0.2, 0.9], hint: X });
    tube(`${s}SoleToe`, B[`${s}ToeBase`], JOINT, [toe[0], sole / 2, toe[2] + 0.008], [toe[0], sole / 2, toe[2] + 0.085],
      [[0, 0.048, sole / 2], [0.6, 0.045, sole / 2], [1, 0.037, sole / 2]], { p: 4, cap: [0.2, 0.9], hint: X });
    // Orange heel tab.
    tube(`${s}HeelTab`, B[`${s}Foot`], ACCENT, [foot[0], 0.03, -0.08], [foot[0], 0.075, -0.075],
      [[0, 0.014, 0.008], [1, 0.012, 0.007]], { p: 3, cap: 0.4, hint: X });
  }

  // Triangles grouped by material, so the preview and exporters can draw one batch per slot.
  const indices = [];
  const groups = [];
  for (let m = 0; m < MANNEQUIN_MATERIALS.length; m++) {
    const start = indices.length;
    for (const t of tris) if (t[3] === m) indices.push(t[0], t[1], t[2]);
    groups.push({ material: m, start, count: indices.length - start });
  }
  const colors = [];
  for (const m of material) colors.push(...MANNEQUIN_MATERIALS[m].color);
  return { positions, normals, indices, joints, material, colors, groups, parts, materials: MANNEQUIN_MATERIALS };
}
