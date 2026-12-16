// The cast: who they are, and loading their sculpted models (game/tools/bake_characters.py →
// assets/characters/*.glb). Every model is skinned to the same 22-bone humanoid rig as
// PocketMocap (so moves recorded there can drive them) plus a few extra bones of its own
// (jaw, cape, tail, crow). Posing every rig bone to the identity gives the T-pose.

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { dressFigure } from "./dress.js";

/**
 * The three playable characters, in order: the hero, then the two who follow him. Names, roles,
 * stories, abilities and heights follow game/docs/character-bible.md (section 3).
 *   key       model file assets/characters/<key>.glb and the name the rest of the code uses
 *             (profiles.js maps it to an animation profile); kept from before the bible
 *   name, role, blurb, abilities[3]   what the cast gallery shows; `card` is the blurb in at
 *             most 190 characters (the same joke, fewer words) for short phone screens
 *   innerLight  how strongly the light inside them glows (the hero's hearth flame; 0 = none)
 *   profile   the animation personality (chars/profiles.js PROFILES key)
 *   rim       the moonlit rim light on the silhouette (0xRRGGBB)
 *   standIn   used only while the sculpted model is missing and the test puppet stands in:
 *             the designed height (m, the bible's top of the figure) it is scaled to and a
 *             tint, so the line-up still reads as three different people (tints stay off the
 *             night's blue-violet, or they melt into the mist)
 */
export const CAST = [
  {
    key: "rattlecrow",
    name: "Stook",
    role: "Scarecrow lamplighter · the hero",
    profile: "hero",
    blurb:
      "The valley's dead lamplighter, hung up as its scarecrow, who climbed down with the last hearth flame burning in his ribs to relight a country gone dark. Gentle, dutiful and still afraid of the dark. He never speaks: he clacks his jaw and tips his hat.",
    card: "The valley's dead lamplighter, hung up as its scarecrow, climbed down with the last hearth flame in his ribs to relight the dark. He never speaks: he clacks his jaw and tips his hat.",
    abilities: ["The Hearth-end", "Strike a Light", "Lamp-pole"],
    rim: 0xffb36b,
    innerLight: 1,
    standIn: { height: 1.82, tint: 0xfff0d2 },
  },
  {
    key: "count",
    name: "Pomp",
    role: "Acting Count Dwindle · support",
    profile: "vampire",
    blurb:
      "Pompiliu Ciorbă was the castle cook until a dying Count bit him in a hurry. Now he is drowning in a Dracula suit that waits for him to grow into it. Manners of a head waiter, the most dangerous thing in the valley. He cooks beetroot soup for everyone and eats nothing.",
    card: "The castle cook, bitten by a dying Count in a hurry, now drowning in a Dracula suit he has yet to grow into. Manners of a head waiter. He cooks beetroot soup for everyone and eats nothing.",
    abilities: ["Ladle and soup", "The suit carries him", "Full Height"],
    rim: 0xff6b8a,
    standIn: { height: 1.08, tint: 0xe8b8b0 },
  },
  {
    key: "bramble",
    name: "Old Woolgather",
    role: "Shepherd and wolf · support",
    profile: "werewolf",
    blurb:
      "A shepherd who woke up as the wolf and hung his lost flock's eleven bells on himself, so that nothing would ever again fail to hear him coming. Gentle, fastidious, forever apologising and forever hungry. He is still looking for Thistle, the twelfth ewe.",
    card: "A shepherd who woke up as the wolf and hung his lost flock's eleven bells on himself. Gentle, forever apologising, forever hungry, and still looking for Thistle, the twelfth ewe.",
    abilities: ["The Toll", "Beast of burden", "The Lull"],
    rim: 0x9fd0ff,
    standIn: { height: 2.06, tint: 0xe6cfb4 },
  },
];

/** The CAST entry for a key (undefined for the test puppet and drafts). */
export const castEntry = (key) => CAST.find((c) => c.key === key);

/** The model every character falls back to while its own is missing. */
export const FALLBACK_MODEL = "dummy";

const cache = new Map();

/** Load a model file once (assets/characters/<key>.glb; draft = the quick bake in draft/). */
export function loadModel(key, { base = "", draft = false } = {}) {
  const url = `${base}assets/characters/${draft ? "draft/" : ""}${key}.glb`;
  if (!cache.has(url)) {
    cache.set(
      url,
      new Promise((resolve, reject) => {
        new GLTFLoader().load(url, (gltf) => resolve({ gltf, info: gltf.parser.json.extras?.hollowHarvest || {} }), undefined, reject);
      }),
    );
  }
  return cache.get(url);
}

/**
 * Make every skinned mesh of a figure share one Skeleton. GLTFLoader gives each primitive of a
 * skin its own Skeleton object (and SkeletonUtils.clone keeps them apart), so three.js would
 * compute and upload the same bone matrices once per material slot every frame. Meshes are only
 * rebound when they really use the same bones with the same inverse bind matrices.
 * @returns {number} how many skeletons the figure is left with
 */
export function shareSkeleton(root) {
  const kept = [];
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const same = kept.find((k) => k.bones.length === o.skeleton.bones.length && k.bones.every((b, i) => b === o.skeleton.bones[i]) && k.boneInverses.every((m, i) => m.equals(o.skeleton.boneInverses[i])));
    if (!same) kept.push(o.skeleton);
    else if (same !== o.skeleton) o.bind(same, o.bindMatrix);
  });
  return kept.length;
}

/**
 * A posable figure: { key, root, bones: {name: Bone}, rest: {name: Vector3}, meshes, props, dress,
 * info, fallback }. `dress` drives its look (glow channels, inner light, earned patches, ground,
 * overlap dim, props between sockets: see chars/dress.js); `props` are rigid meshes on sockets.
 * It starts in the T-pose (every bone rotation the identity). Each call makes its own copy, with
 * one Skeleton for all its skinned meshes. Options: `castShadow` (default true; the game passes
 * false and draws blob shadows), `rim`, `base`, `draft`.
 * If the character's model file cannot be loaded, the test puppet (FALLBACK_MODEL) stands in
 * with a console warning, and `fallback` is true (`key` stays the character's own).
 */
export async function makeFigure(key, opts = {}) {
  let model, fallback = false;
  try {
    model = await loadModel(key, opts);
  } catch (err) {
    if (key === FALLBACK_MODEL) throw err;
    console.warn(`The Unlit Fallows: no model for "${key}" (${err?.message || err}); the "${FALLBACK_MODEL}" puppet stands in.`);
    model = await loadModel(FALLBACK_MODEL, { base: opts.base });
    fallback = true;
  }
  const { gltf, info } = model;
  const root = cloneSkinned(gltf.scene);
  shareSkeleton(root);
  const bones = {};
  const rest = {};
  const rim = opts.rim ?? castEntry(key)?.rim ?? 0x8fa3ff;
  root.traverse((o) => {
    if (o.isBone) {
      bones[o.name] = o;
      rest[o.name] = o.position.clone();
      o.quaternion.identity();
    }
  });
  // Materials (one shared uniform set), props on their sockets, shadow mode: chars/dress.js.
  const dress = dressFigure(root, info, bones, { rim, castShadow: opts.castShadow ?? true });
  return { key, root, bones, rest, meshes: dress.meshes, props: dress.props, dress, info, fallback };
}
