// Stook's own clips: the staff (draw, stow, guard, the attack string, parry, dodge), the scarecrow
// hide on his staff or on a post, the hits he takes and the lamp work (contract §2.1). clips.js
// calls `moveClips` while it builds a clip set whose profile has `moves` (profiles.js, hero), and
// adds what it returns to the set; a clip of the same name as a built-in one replaces it (the
// rebuilt `signature`).
//
// This file is a stub until the moves are written: it makes no clips.
//
// How a maker builds a clip (the kit, clips.js `makeClips`):
//   const { st, stand, finish, arm, reachTo, reachHips, feet, sec, lerp, smooth } = kit;
//   return {
//     jab: {
//       name: "jab", loop: false, duration: sec(26), marks: { active: sec(8) }, snaps: [[sec(6), sec(11)]],
//       sample(t, pose) {
//         stand(st);                                  // the profile's posture
//         st.pz += 0.15 * smooth(t / sec(8));         // intentions, as the built-in clips write them
//         reachHips(st, 1, 1, -0.15, 0.95, 0.05);     // hands to points (frames: chest, level, head, hips)
//         st.act[kit.A.draw] = 1;
//         return finish(st, pose);                    // IK, then any carry layer over this clip
//       },
//     },
//   };
// A clip may give `fill(t)` (fill kit.st, from stand) instead of `sample`; the kit then
// finishes it. Nothing a clip does per sample may allocate.
//
// Everything here is pure (no three.js).

/**
 * Stook's clips for a profile with `moves` (none yet).
 * @param {object} kit the clip kit (clips.js makeClips)
 * @param {object} profile the profile being built (its `moves` holds the options)
 * @returns {Object<string, object>} clip definitions by name
 */
export function moveClips(kit, profile) {
  return {};
}
