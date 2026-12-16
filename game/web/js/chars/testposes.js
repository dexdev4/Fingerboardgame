// Poses for checking how a sculpt deforms (the preview and the tests use them). Each is a
// list of [bone, axis, degrees] applied in order on top of the T-pose; a bone listed twice
// gets the later rotation applied first (so "arm down, then swing forward" reads top to bottom).
// Rig axes: X = the character's left, Y = up, Z = forward.

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];

export const TEST_POSES = {
  t: [],
  bind: [["LeftArm", Z, -42], ["RightArm", Z, 42]],
  down: [["LeftArm", Z, -76], ["RightArm", Z, 76], ["LeftForeArm", Y, -18], ["RightForeArm", Y, 18]],
  stride: [
    ["Hips", X, 4], ["Spine1", Y, -8],
    ["LeftArm", X, 32], ["LeftArm", Z, -74], ["LeftForeArm", Y, -30],
    ["RightArm", X, -34], ["RightArm", Z, 74], ["RightForeArm", Y, 55],
    ["LeftUpLeg", X, -34], ["LeftLeg", X, 22], ["LeftFoot", X, -8],
    ["RightUpLeg", X, 26], ["RightLeg", X, 48], ["RightFoot", X, 20],
    ["Head", Y, 6],
  ],
  reach: [
    ["Spine", X, -6], ["Spine2", X, -8], ["Head", X, -18],
    ["LeftArm", Z, 62], ["LeftForeArm", Z, 10], ["RightArm", Z, -30], ["RightArm", X, -40], ["RightForeArm", Y, 70],
    ["LeftUpLeg", Z, 6], ["RightUpLeg", Z, -6],
  ],
  crouch: [
    ["Hips", X, 18], ["Spine", X, 14], ["Spine1", X, 12], ["Neck", X, -18], ["Head", X, -12],
    ["LeftUpLeg", X, -88], ["LeftLeg", X, 108], ["LeftFoot", X, -22],
    ["RightUpLeg", X, -78], ["RightLeg", X, 112], ["RightFoot", X, -28],
    ["LeftArm", X, -30], ["LeftArm", Z, -58], ["LeftForeArm", Y, -70],
    ["RightArm", X, -30], ["RightArm", Z, 58], ["RightForeArm", Y, 70],
  ],
  twist: [
    ["Spine", Y, 14], ["Spine1", Y, 14], ["Spine2", Y, 14], ["Neck", Y, 20], ["Head", Y, 28], ["Head", Z, 10],
    ["LeftArm", Z, -30], ["LeftForeArm", Y, -95], ["RightArm", Z, 80], ["RightArm", X, 28],
  ],
};

const RIG = new Set(["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head", "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "RightShoulder",
  "RightArm", "RightForeArm", "RightHand", "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"]);

/**
 * Pose a figure ({bones}) from a TEST_POSES entry (THREE passed in to keep this file free of
 * imports). "extras" and "extras2" are the arms-down pose with every extra bone (jaw, cape,
 * tail, ears...) turned 30° about X (or −30° / about Z), to see what each one moves.
 */
export function applyTestPose(THREE, figure, name) {
  for (const b of Object.values(figure.bones)) b.quaternion.identity();
  const q = new THREE.Quaternion(), axis = new THREE.Vector3();
  const extras = name === "extras" || name === "extras2";
  for (const [bone, ax, deg] of TEST_POSES[extras ? "down" : name] || []) {
    const b = figure.bones[bone];
    if (!b) continue;
    q.setFromAxisAngle(axis.set(...ax), (deg * Math.PI) / 180);
    b.quaternion.multiply(q);
  }
  if (extras) {
    for (const [bone, b] of Object.entries(figure.bones)) {
      if (RIG.has(bone)) continue;
      q.setFromAxisAngle(name === "extras" ? axis.set(1, 0, 0) : axis.set(0, 0, 1), ((name === "extras" ? 30 : -30) * Math.PI) / 180);
      b.quaternion.multiply(q);
    }
  }
}
