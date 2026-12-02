// A simple mannequin mesh for the rig: one box per body segment, each rigidly bound to its
// bone (weight 1). Exported with the skeleton so engines that want a skinned mesh (Unreal
// imports animation onto a Skeletal Mesh) get one, and used by the in-app preview.
// Built in the rest pose (T-pose), in metres.

import { add, cross, normalize, scale, sub } from "../motion/math.js";
import { BONE_INDEX, CHILDREN, END_SITES, REST_POSITIONS } from "../motion/skeleton.js";

/** [bone, from, to, half-width, half-depth] segments; from/to are joint names or "end". */
const SEGMENTS = [
  ["Hips", [0, -0.06, 0], [0, 0.1, 0], 0.15, 0.1],
  ["Spine", [0, 0, 0], [0, 0.12, 0], 0.14, 0.09],
  ["Spine1", [0, 0, 0], [0, 0.12, 0], 0.15, 0.095],
  ["Spine2", [0, 0, 0], [0, 0.17, 0], 0.17, 0.1],
  ["Neck", [0, 0, 0], [0, 0.1, 0], 0.045, 0.045],
  ["Head", [0, 0, 0.01], [0, 0.22, 0.01], 0.085, 0.1],
];
const LIMBS = [
  ["Arm", 0.05, 0.05], ["ForeArm", 0.04, 0.04], ["Hand", 0.045, 0.018],
  ["UpLeg", 0.075, 0.075], ["Leg", 0.055, 0.055],
];

/** Rest-pose segment end for a bone: its first child joint, or its end site. */
function boneEnd(b, name) {
  if (END_SITES[name]) return add(REST_POSITIONS[b], END_SITES[name]);
  return REST_POSITIONS[CHILDREN[b][0]];
}

/**
 * Build the mesh. Returns { positions: number[] (xyz), normals, indices, joints (bone index per
 * vertex), boxes } — 24 vertices per box (flat-shaded faces), triangles counter-clockwise.
 */
export function buildMannequin() {
  const positions = [];
  const normals = [];
  const indices = [];
  const joints = [];
  const boxes = [];

  const addBox = (bone, a, b, hw, hd) => {
    const axis = sub(b, a);
    const len = Math.hypot(...axis);
    const d = normalize(axis);
    // Side axes: prefer world X/Z for vertical bones, Y/Z for arms.
    const ref = Math.abs(d[1]) > 0.7 ? [0, 0, 1] : [0, 1, 0];
    const u = normalize(cross(ref, d)); // width direction
    const v = cross(d, u);              // depth direction
    const corners = [];
    for (const t of [0, 1]) for (const sv of [-1, 1]) for (const su of [-1, 1]) {
      corners.push(add(add(add(a, scale(d, t * len)), scale(u, su * hw)), scale(v, sv * hd)));
    }
    // Faces as corner indices with their outward normals.
    const faces = [
      [[0, 1, 3, 2], scale(d, -1)], [[4, 6, 7, 5], d],
      [[0, 4, 5, 1], scale(v, -1)], [[2, 3, 7, 6], v],
      [[0, 2, 6, 4], scale(u, -1)], [[1, 5, 7, 3], u],
    ];
    for (const [faceQuad, n] of faces) {
      // Make the winding counter-clockwise as seen from outside (along the face normal).
      const [c0, c1, c2] = faceQuad.map((c) => corners[c]);
      const w = cross(sub(c1, c0), sub(c2, c0));
      const quad = w[0] * n[0] + w[1] * n[1] + w[2] * n[2] >= 0 ? faceQuad : faceQuad.slice().reverse();
      const base = positions.length / 3;
      for (const c of quad) {
        positions.push(...corners[c]);
        normals.push(...n);
        joints.push(bone);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    boxes.push({ bone, a, b, hw, hd });
  };

  for (const [name, from, to, hw, hd] of SEGMENTS) {
    const b = BONE_INDEX[name];
    addBox(b, add(REST_POSITIONS[b], from), add(REST_POSITIONS[b], to), hw, hd);
  }
  for (const side of ["Left", "Right"]) {
    for (const [part, hw, hd] of LIMBS) {
      const b = BONE_INDEX[side + part];
      addBox(b, REST_POSITIONS[b], boneEnd(b, side + part), hw, hd);
    }
    // Foot: heel to toe tip, sitting on the floor.
    const foot = BONE_INDEX[`${side}Foot`];
    const toe = BONE_INDEX[`${side}ToeBase`];
    const ankle = REST_POSITIONS[foot];
    addBox(foot, add(ankle, [0, -0.025, -0.06]), add(REST_POSITIONS[toe], [0, 0.0, 0]), 0.045, 0.025);
    addBox(toe, REST_POSITIONS[toe], boneEnd(toe, `${side}ToeBase`), 0.045, 0.012);
  }
  return { positions, normals, indices, joints, boxes };
}
