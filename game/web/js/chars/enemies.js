// The Unburied: the valley's unburied dead, the placeholder enemies (sculpted by
// game/tools/characters/laidout.py, thresher.py and gleaner.py on the shared kit _undead.py, baked
// to assets/characters/<key>.glb). Kept apart from CAST (chars/cast.js): the gallery and the
// stroll never see them; the play screen makes them with makeEnemy.
//
// Every one is the shared 22-bone rig plus a Jaw (and at most one cloth spring), in at most three
// material slots, with a blob shadow and two eye pips on glow channels (pipL, pipR: corpse violet
// at low gain, the right one bigger). The model's info (extras.hollowHarvest) carries what the
// game reads: posture (the rest stance), jaw (the one hinge that opens too far, only after the
// head tips back), alertEyes (the pips' colour and gain per alert level, rest = the unaware row),
// anchors head/chest/handL/handR, halfWidth, palette, shadow "blob".

import { makeFigure } from "./cast.js";

/**
 * The three kinds, common, heavy and fast (combat design section 8).
 *   key       model file assets/characters/<key>.glb
 *   name      what the game calls them
 *   profile   the animation personality (chars/undead.js, U6)
 *   rim       the moonlit rim on the silhouette (0xRRGGBB); rimPower its strength. Cool and
 *             low, so they part from the mist without outshining the hero
 *   standIn   only while the sculpted model is missing and the test puppet stands in: the
 *             designed height (m, the top of the figure) and a tint, as CAST's
 * @type {{key: string, name: string, profile: string, rim: number, rimPower: number,
 *         standIn: {height: number, tint: number}}[]}
 */
export const ENEMIES = [
  { key: "laidout", name: "Laid-Out", profile: "laidout", rim: 0x7d86a8, rimPower: 0.45, standIn: { height: 1.85, tint: 0x6b6e5e } },
  { key: "thresher", name: "Thresher", profile: "thresher", rim: 0x7d86a8, rimPower: 0.45, standIn: { height: 1.65, tint: 0x5e5648 } },
  { key: "gleaner", name: "Gleaner", profile: "gleaner", rim: 0x7d86a8, rimPower: 0.45, standIn: { height: 1.70, tint: 0x5a5040 } },
];

/** The strength of the cast key light on the Unburied (dress.setKey(PALETTE.light.castKey, ENEMY_KEY)): dimmer than the cast's 0.7, so Stook wins the read. */
export const ENEMY_KEY = 0.45;

/** The registry entry for an enemy key (undefined for anyone else). */
export const enemyEntry = (key) => ENEMIES.find((e) => e.key === key);

/**
 * A posable enemy figure (chars/cast.js makeFigure: its own copy per call, the test puppet with
 * `fallback` true if the model is missing). It gets its entry's rim, no inner light and no
 * shadow-map casting (the play screen draws its blob); `opts` override any of these.
 * @param {string} key   an ENEMIES key
 * @param {object} [opts]  makeFigure's options
 */
export async function makeEnemy(key, opts = {}) {
  const entry = enemyEntry(key);
  if (!entry) throw new Error(`The Unlit Fallows: "${key}" is not one of the Unburied`);
  return makeFigure(key, { rim: entry.rim, rimPower: entry.rimPower, castShadow: false, innerLight: 0, ...opts });
}
