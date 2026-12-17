// Stook's staff (the "large stick"): the numbers every part of the game shares about it.
//
// Pure: no three.js. Positions are in metres, in the rig's rest root space unless a comment
// says otherwise (Y up, the figure facing +Z, his left +X). The staff is a straight pole of
// `length` from its foot (the planted end) to its tip (the end with the collar hook).
//
// - grips: where the hands hold it, in metres from the foot (rear = right hand, front = left).
// - hookBelowTip: the hook's throat, this far below the tip; plantDepth: how far the foot goes
//   into the ground when he plants it; plantBehind: the post stands this far behind the lane he
//   walks on.
// - stow: slung across his back on the chest bone (Spine2), foot low at his left hip and tip
//   high over his right shoulder. The sling is stabilised: it turns back against the chest's
//   pitch about the point `pivot` metres up the staff (the upper sling loop), so a pitched run
//   does not swing the foot into his legs or the tip into his head. pitchFollow 0.4 means the
//   staff follows 40% of the chest's pitch (the sling counters 60% of it); `spring` is the most
//   its cone spring wobbles about that (degrees). The foot sits 1 cm out, 4 cm back and 0.5 cm
//   down from the first design: with the run's arms and the jump's wind-up retuned, that keeps
//   ≥ 2.4 cm between the staff and his arms.
// - guard: held in both hands in front of him (hips frame): the rear grip's point and the
//   staff's direction (head end forward, 8° up).
// - nape: the collar point that the hook takes when he hangs himself on the post (standing);
//   postRise: how high his root hangs there (the sim's NUMBERS.hide.postRise).
//
// These numbers are the baked model's (stook.glb, from game/tools/characters/_stook_pole.py):
// info.pole.bo carries the same length, radius, grips, hook, plant depth, pivot, pitchFollow and
// spring, and the `stowed` socket on Spine2 puts the staff's foot and tip within 1 mm of
// stow.foot / stow.tip at rest (the staff is 1.825 m from the foot's end to the bell's button).
// tests/unit/staff.test.js checks them against the GLB, so change both together.
//
// - hold: how the right fist holds it: the held socket on RightHand (the C-hook channel), its
//   point `at` (the rear grip sits there) and turn `q` (the staff's frame in the hand's: its
//   +y, toward the head end, along the hand's +z); the left mitt holds the front grip at the
//   mirror image of `at`.
// - hookOut: how far the hook's throat stands off the shaft's axis (toward his back when the
//   staff is planted behind him, hook toward him).
//
// postFit: where his root goes so that the posted pose's nape sits on the planted staff's hook
// throat (FK of the posted pose: the cross pose straightens his stoop, so the rise is not just
// throat − nape standing). moves.js fits the posted pose to it at build time.

import { qmul, qrot, qrotInv } from "./quat.js";

/** The staff's shared numbers (see the header). */
export const STAFF = Object.freeze({
  length: 1.825,
  radius: 0.022,
  grips: Object.freeze({ rear: 0.62, front: 1.10 }),
  hookBelowTip: 0.15,
  plantDepth: 0.08,
  plantBehind: 0.15,
  stow: Object.freeze({
    bone: "Spine2",
    foot: Object.freeze([0.47, 0.565, -0.28]),
    tip: Object.freeze([-0.77, 1.90, -0.38]),
    // The stabiliser turns about this point (m up from the foot); the staff follows 40% of the
    // chest's pitch, i.e. the sling counters 60% of it; the spring's wobble is at most 5°.
    pivot: 1.0,
    pitchFollow: 0.4,
    spring: 5,
    // Which way its hook faces as slung (the `stowed` socket's −z at rest): straight back.
    hook: Object.freeze([0.0373, -0.0402, -0.9985]),
  }),
  guard: Object.freeze({ rear: Object.freeze([-0.15, 0.95, 0.05]), dir: Object.freeze([0.25, 0.14, 0.958]) }),
  nape: Object.freeze([0, 1.42, -0.14]),
  hold: Object.freeze({ at: Object.freeze([-0.116, -0.043, 0]), q: Object.freeze([0, Math.SQRT1_2, Math.SQRT1_2, 0]) }),
  hookOut: 0.053,
  // How high his root hangs on the post (the sim's NUMBERS.hide.postRise): moves.js fits the
  // posted pose to it (postFit gives the same rise).
  postRise: 0.17,
});

/** Spine bones from the hips to the chest (clips.js B: Spine, Spine1, Spine2). */
const SPINE = [1, 2, 3];
/** The chest joint's place and turn in the root's space (pose.hips, pose.q, rig.off). */
function chestOf(rig, pose, pos, rot) {
  const h = pose ? pose.hips : rig.off[0], q0 = pose ? pose.q[0] : null;
  pos[0] = h[0]; pos[1] = h[1]; pos[2] = h[2];
  if (q0) { rot[0] = q0[0]; rot[1] = q0[1]; rot[2] = q0[2]; rot[3] = q0[3]; } else { rot[0] = rot[1] = rot[2] = 0; rot[3] = 1; }
  const v = [0, 0, 0];
  for (const i of SPINE) {
    qrot(v, rot, rig.off[i]);
    pos[0] += v[0]; pos[1] += v[1]; pos[2] += v[2];
    if (pose) qmul(rot, rot, pose.q[i]);
  }
  return pos;
}

/**
 * The post fit: where his root must be, from the planted staff, for the posted pose's nape to
 * sit on the hook's throat. The nape (STAFF.nape, measured standing) rides on the chest (the
 * coat's collar): its place in the chest's frame is taken from `standing` (the pose STAFF.nape
 * was measured in; default the rig at rest), then carried by the posted pose's chest. The staff
 * stands plumb, sunk plantDepth, the hook toward his back (STAFF.hookOut off the axis).
 * Set-up only (allocates).
 * @param {object} rig       clips.js makeRig
 * @param {object} posted    the posted pose (clips.js makePose), root on the ground
 * @param {object} [standing] a standing pose (the idle's first frame)
 * @returns {{ rise: number, fwd: number, nape: number[] }} rise: the root's height above the
 *   ground; fwd: the root's z in front of the post's axis; nape: the posted nape (root space,
 *   root on the ground)
 */
export function postFit(rig, posted, standing = null) {
  const cs = [0, 0, 0], qs = [0, 0, 0, 1], cp = [0, 0, 0], qp = [0, 0, 0, 1], local = [0, 0, 0], nape = [0, 0, 0];
  chestOf(rig, standing, cs, qs);
  const n = STAFF.nape;
  qrotInv(local, qs, [n[0] - cs[0], n[1] - cs[1], n[2] - cs[2]]);
  chestOf(rig, posted, cp, qp);
  qrot(nape, qp, local);
  nape[0] += cp[0]; nape[1] += cp[1]; nape[2] += cp[2];
  const throat = STAFF.length - STAFF.hookBelowTip - STAFF.plantDepth;
  return { rise: throat - nape[1], fwd: STAFF.hookOut - nape[2], nape };
}

/**
 * The stabiliser's counter-turn (radians, about the chest's side axis through `stow.pivot`):
 * the slung staff follows `follow` of the chest's pitch away from its rest pitch, so it turns
 * back by the rest. With follow 0.4 the sling counters 60% of the pitch.
 * @param {number} chestPitch the chest's pitch now (radians)
 * @param {number} restPitch the chest's pitch in the pose the stow was fitted in (radians)
 * @param {number} [follow] how much of the pitch the staff follows (0..1)
 * @returns {number}
 */
export function slingPitch(chestPitch, restPitch, follow = STAFF.stow.pitchFollow) {
  return -(1 - follow) * (chestPitch - restPitch);
}
