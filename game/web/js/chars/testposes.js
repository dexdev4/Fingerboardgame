// Poses for checking how a sculpt deforms (the preview and the tests use them). Each is a
// list of [bone, axis, degrees] applied in order on top of the T-pose; a bone listed twice
// gets the later rotation applied first (so "arm down, then swing forward" reads top to bottom).
// Rig axes: X = the character's left, Y = up, Z = forward.
//
// "rest" is each character's own stance: "down" with the model's info.posture layered on
// (restPose below), so sheets show how they really stand: Stook hung forward from the nape,
// Pomp leaning back with his chin up, Woolgather hunched with his muzzle thrust out.

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];

export const TEST_POSES = {
  t: [],
  rest: [], // per character: restPose(info.posture) (see applyTestPose)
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

/**
 * The rest pose for a character: TEST_POSES.down with its posture (extras.hollowHarvest.posture)
 * layered on. The posture's keys:
 *   <Bone>: [x, y, z]   Euler degrees on that bone (+x pitches forward), e.g. Spine2: [18, 0, 0]
 *   armsOut             the arms' angle out from hanging (down's is 14)
 *   armsBehind          the arms swung back (degrees)
 *   elbows              the elbows' bend (down's is 18)
 *   shoulderHitch       the shoulders raised (metres at the arm joint)
 *   knees               soft knees (degrees): thigh forward by half, shin back, foot flat
 *   toeIn, toeOut, pawsOut   the legs turned in or out (degrees)
 * Anything else (notes, "mitts clasped on the belly shelf") is left to the animation.
 * @param {object} [posture]
 * @param {object} [rest]  rest offsets ({x, y, z} or [x, y, z]) per bone, for the shoulder hitch
 * @returns {{ list: [string, number[], number][], drop: number }}  drop: how far the hips
 *   come down (m) so the soles stay on the floor with the knees bent
 */
export function restPose(posture = {}, rest = {}) {
  const P = posture || {};
  const len = (v) => (v ? Math.hypot(...(Array.isArray(v) ? v : [v.x, v.y, v.z])) : 0);
  const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const list = [];
  // Shoulders hitched up: the shoulder bone turns so the arm joint rises that far.
  const hitch = num(P.shoulderHitch, 0);
  const lift = hitch ? (Math.asin(Math.min(1, hitch / (len(rest.LeftArm) || 0.13))) * 180) / Math.PI : 0;
  if (lift) list.push(["LeftShoulder", Z, lift], ["RightShoulder", Z, -lift]);
  // Arms: out from hanging (less the shoulders' lift), swung back, elbows bent.
  const down = 90 - num(P.armsOut, 14) + lift;
  const back = num(P.armsBehind, 0);
  if (back) list.push(["LeftArm", X, back], ["RightArm", X, back]);
  const elbow = num(P.elbows, 18);
  list.push(["LeftArm", Z, -down], ["RightArm", Z, down], ["LeftForeArm", Y, -elbow], ["RightForeArm", Y, elbow]);
  // Legs: turned out (or in) about the vertical, then soft knees with the feet under the hips.
  const turn = num(P.toeOut, 0) + num(P.pawsOut, 0) - num(P.toeIn, 0);
  if (turn) list.push(["LeftUpLeg", Y, turn], ["RightUpLeg", Y, -turn]);
  const knees = num(P.knees, 0);
  let drop = 0;
  if (knees) {
    for (const side of ["Left", "Right"]) list.push([`${side}UpLeg`, X, -knees / 2], [`${side}Leg`, X, knees], [`${side}Foot`, X, -knees / 2]);
    drop = (len(rest.LeftLeg) + len(rest.LeftFoot)) * (1 - Math.cos((knees * Math.PI) / 360));
  }
  // Bones given as Euler degrees.
  for (const [bone, v] of Object.entries(P)) {
    if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => typeof x === "number")) continue;
    [X, Y, Z].forEach((axis, k) => v[k] && list.push([bone, axis, v[k]]));
  }
  return { list, drop };
}

const RIG = new Set(["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head", "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "RightShoulder",
  "RightArm", "RightForeArm", "RightHand", "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"]);

/**
 * Pose a figure ({bones, rest?, info?}) from a TEST_POSES entry (THREE passed in to keep this
 * file free of imports). "extras" and "extras2" are the arms-down pose with every extra bone
 * (jaw, cape, tail, ears...) turned 30° about X (or −30° / about Z), to see what each one moves.
 * "rest" is the character's own stance (restPose from figure.info.posture); its hips come down
 * with soft knees so the soles stay on the floor (every other pose puts them back), and a hand
 * with a held prop takes the grip the info gives (holdGrips).
 */
export function applyTestPose(THREE, figure, name) {
  for (const b of Object.values(figure.bones)) b.quaternion.identity();
  const hips = figure.bones.Hips, hipsRest = figure.rest?.Hips;
  if (hips && hipsRest) Array.isArray(hipsRest) ? hips.position.fromArray(hipsRest) : hips.position.copy(hipsRest);
  const q = new THREE.Quaternion(), axis = new THREE.Vector3();
  const extras = name === "extras" || name === "extras2";
  let list = TEST_POSES[extras ? "down" : name] || [];
  if (name === "rest") {
    const r = restPose(figure.info?.posture, figure.rest);
    list = r.list;
    if (hips && hipsRest) hips.position.y -= r.drop;
  }
  for (const [bone, ax, deg] of list) {
    const b = figure.bones[bone];
    if (!b) continue;
    q.setFromAxisAngle(axis.set(...ax), (deg * Math.PI) / 180);
    b.quaternion.multiply(q);
  }
  if (name === "rest") holdGrips(THREE, figure);
  if (extras) {
    for (const [bone, b] of Object.entries(figure.bones)) {
      if (RIG.has(bone)) continue;
      q.setFromAxisAngle(name === "extras" ? axis.set(1, 0, 0) : axis.set(0, 0, 1), ((name === "extras" ? 30 : -30) * Math.PI) / 180);
      b.quaternion.multiply(q);
    }
  }
}

/**
 * Props held at rest: an info entry with { hand, uprightHand } (Pomp's ladle, held like a
 * sceptre) gives that hand's rotation relative to the figure. The forearm takes it (pointing
 * forward, rolled) and the hand follows straight on, so the wrist doesn't kink.
 */
function holdGrips(THREE, figure) {
  const bones = new Set(Object.values(figure.bones));
  const inRig = (b) => {
    const q = new THREE.Quaternion();
    for (let p = b; p && bones.has(p); p = p.parent) q.premultiply(p.quaternion);
    return q;
  };
  for (const v of Object.values(figure.info || {})) {
    if (!v || typeof v.hand !== "string" || !Array.isArray(v.uprightHand) || v.uprightHand.length !== 4) continue;
    const hand = figure.bones[v.hand], fore = figure.bones[v.hand.replace("Hand", "ForeArm")];
    if (!hand || !fore || hand.parent !== fore) continue;
    fore.quaternion.copy(inRig(fore.parent).invert().multiply(new THREE.Quaternion().fromArray(v.uprightHand)));
    hand.quaternion.identity();
  }
}
