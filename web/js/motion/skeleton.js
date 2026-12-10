// The humanoid rig every take is solved onto and exported with.
//
// 22 bones with Mixamo-style names (Hips, Spine, LeftArm, LeftForeArm, ...), which Unity's
// Humanoid avatar maps automatically and Unreal's IK Retargeter / Blender tools recognise.
// Rest pose: T-pose, character facing +Z, up +Y, its LEFT side toward +X, every bone's rest
// rotation = identity (bone axes aligned with the world). Offsets are in metres, relative to
// the parent joint; the character is about 1.75 m tall.

import { add, IDENTITY, qmul, qrotate } from "./math.js";

/** [name, parent, offset from parent (m)]. Parents come before children. */
export const BONES = [
  ["Hips", null, [0, 0.95, 0]],
  ["Spine", "Hips", [0, 0.1, 0]],
  ["Spine1", "Spine", [0, 0.12, 0]],
  ["Spine2", "Spine1", [0, 0.12, 0]],
  ["Neck", "Spine2", [0, 0.14, 0]],
  ["Head", "Neck", [0, 0.1, 0]],
  ["LeftShoulder", "Spine2", [0.04, 0.1, 0]],
  ["LeftArm", "LeftShoulder", [0.13, 0, 0]],
  ["LeftForeArm", "LeftArm", [0.28, 0, 0]],
  ["LeftHand", "LeftForeArm", [0.26, 0, 0]],
  ["RightShoulder", "Spine2", [-0.04, 0.1, 0]],
  ["RightArm", "RightShoulder", [-0.13, 0, 0]],
  ["RightForeArm", "RightArm", [-0.28, 0, 0]],
  ["RightHand", "RightForeArm", [-0.26, 0, 0]],
  ["LeftUpLeg", "Hips", [0.09, -0.05, 0]],
  ["LeftLeg", "LeftUpLeg", [0, -0.43, 0]],
  ["LeftFoot", "LeftLeg", [0, -0.42, 0]],
  ["LeftToeBase", "LeftFoot", [0, -0.04, 0.13]],
  ["RightUpLeg", "Hips", [-0.09, -0.05, 0]],
  ["RightLeg", "RightUpLeg", [0, -0.43, 0]],
  ["RightFoot", "RightLeg", [0, -0.42, 0]],
  ["RightToeBase", "RightFoot", [0, -0.04, 0.13]],
];

/** End sites (tips of the bones without children): used by BVH and the mannequin mesh. */
export const END_SITES = {
  Head: [0, 0.2, 0],
  LeftHand: [0.18, 0, 0],
  RightHand: [-0.18, 0, 0],
  LeftToeBase: [0, 0, 0.07],
  RightToeBase: [0, 0, 0.07],
};

export const BONE_NAMES = BONES.map((b) => b[0]);
export const BONE_INDEX = Object.fromEntries(BONES.map((b, i) => [b[0], i]));
export const PARENT_INDEX = BONES.map((b) => (b[1] === null ? -1 : BONE_INDEX[b[1]]));
export const OFFSETS = BONES.map((b) => b[2]);

/** Children of each bone (indices). */
export const CHILDREN = BONES.map((_, i) => PARENT_INDEX.map((p, j) => (p === i ? j : -1)).filter((j) => j >= 0));

/** Rest pose world positions of every joint (m). */
export const REST_POSITIONS = (() => {
  const out = [];
  for (let i = 0; i < BONES.length; i++) {
    const p = PARENT_INDEX[i];
    out.push(p < 0 ? OFFSETS[i].slice() : add(out[p], OFFSETS[i]));
  }
  return out;
})();

/** Rest height of the hips above the floor (m). */
export const REST_HIPS_HEIGHT = OFFSETS[0][1];

/**
 * Forward kinematics. `local` = local rotation (quat) per bone, `root` = Hips position (m).
 * Returns { pos: world position per joint, rot: world rotation per bone }.
 */
export function forwardKinematics(local, root) {
  const pos = new Array(BONES.length);
  const rot = new Array(BONES.length);
  for (let i = 0; i < BONES.length; i++) {
    const p = PARENT_INDEX[i];
    const q = local[i] || IDENTITY;
    if (p < 0) {
      pos[i] = root.slice();
      rot[i] = q.slice();
    } else {
      pos[i] = add(pos[p], qrotate(rot[p], OFFSETS[i]));
      rot[i] = qmul(rot[p], q);
    }
  }
  return { pos, rot };
}

/** World position of an end site for bone i, given FK world rotations/positions. */
export function endSitePosition(fk, name) {
  const i = BONE_INDEX[name];
  return add(fk.pos[i], qrotate(fk.rot[i], END_SITES[name]));
}
