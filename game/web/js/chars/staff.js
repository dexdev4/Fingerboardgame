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
// - nape: the collar point that the hook takes when he hangs himself on the post (standing).
//
// These numbers are the baked model's (stook.glb, from game/tools/characters/_stook_pole.py):
// info.pole.bo carries the same length, radius, grips, hook, plant depth, pivot, pitchFollow and
// spring, and the `stowed` socket on Spine2 puts the staff's foot and tip within 1 mm of
// stow.foot / stow.tip at rest (the staff is 1.825 m from the foot's end to the bell's button).
// tests/unit/staff.test.js checks them against the GLB, so change both together.
//
// The post fit (postFit: where his root goes so the posted pose's nape sits on the hook) is
// built with the staff moves; it needs the posted pose.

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
  }),
  guard: Object.freeze({ rear: Object.freeze([-0.15, 0.95, 0.05]), dir: Object.freeze([0.25, 0.14, 0.958]) }),
  nape: Object.freeze([0, 1.42, -0.14]),
});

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
