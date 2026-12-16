// Dressing a loaded character model: its materials (one shared uniform set per figure, so the
// game can drive the character's look in one place), its props on their sockets, and how it
// casts its shadow. Everything here reads the model's extras (extras.hollowHarvest), written by
// game/tools/sculpt.py:
//   shading   the pattern region table and palette        glow      glow channel names -> ids
//   sockets   name -> {bone, position, quaternion}        props     name -> {socket, triangles}
//   anchors   name -> {bone, position, rest}               bounce    the light inside {rest, radius, colour}
//   shadow    "proxy" when a shadow-only mesh stands in for the body's own shadow
//
// The returned object is the figure's look API (figure.dress), e.g.
//   dress.setGlow("pipL", { colour: 0x7a2a18, mix: 1, gain: 0.5 })   a pip guttering to a coal
//   dress.setBounce(0.8)                                             the candle's light on the ribs
//   dress.setPatches(0b111)                                          earned patches 1-3 revealed
//   dress.setGround(0)                                               hems fold on this world height
//   dress.setDim(1)                                                  a companion overlapping the hero
//   dress.attach("pole", "held")                                     move a prop to another socket

import * as THREE from "three";
import { characterMaterial, figureUniforms, glowMaterial, shadowMaterial } from "../render/materials.js";

const tmp = new THREE.Vector3();

/**
 * @param {THREE.Object3D} root   the cloned model scene
 * @param {object} info           extras.hollowHarvest of the model
 * @param {object} bones          {name: Bone} of this clone
 * @param {{rim?: number, castShadow?: boolean}} opts
 */
export function dressFigure(root, info, bones, { rim = 0x8fa3ff, castShadow = true } = {}) {
  const uniforms = figureUniforms(info, { rim });
  const meshes = [];
  const props = {};
  const proxy = info.shadow === "proxy";
  const ownShadow = castShadow && info.castShadow !== false && !proxy;
  root.traverse((o) => {
    if (o.userData?.prop) props[o.userData.prop] = o;
    if (!o.isMesh) return;
    o.frustumCulled = false; // the skinned pose leaves the bind-pose bounds
    const slot = o.material.name;
    o.userData.slot = slot;
    if (slot === "shadow") {
      o.material = shadowMaterial();
      o.castShadow = castShadow && proxy;
      o.receiveShadow = false;
      o.renderOrder = -1;
      return; // not one of the drawn meshes
    }
    o.material = slot === "glow" ? glowMaterial(uniforms) : characterMaterial(slot, { uniforms });
    o.castShadow = ownShadow && slot !== "glow";
    meshes.push(o);
  });
  const sockets = info.sockets || {};
  const glow = info.glow || {};
  const bounce = info.bounce;

  /** Put a prop on a socket (its own by default). */
  function attach(prop, socket = info.props?.[prop]?.socket || prop) {
    const obj = props[prop], s = sockets[socket];
    if (!obj || !s || !bones[s.bone]) return false;
    bones[s.bone].add(obj);
    obj.position.fromArray(s.position);
    obj.quaternion.fromArray(s.quaternion);
    obj.scale.setScalar(1);
    obj.userData.socket = socket;
    return true;
  }
  for (const name of Object.keys(props)) attach(name);

  return {
    uniforms,
    meshes,
    props,
    attach,
    /** Recolour a glow channel: mix toward `colour` by `mix`, then multiply by `gain`. */
    setGlow(name, { colour = null, mix = 0, gain = 1 } = {}) {
      const ch = glow[name];
      if (!ch) return false;
      const a = uniforms.uGlowA.value[ch], b = uniforms.uGlowB.value[ch];
      if (colour !== null) {
        const c = new THREE.Color(colour);
        a.set(c.r, c.g, c.b, mix);
      } else a.w = mix;
      if (typeof gain === "number") b.set(gain, gain, gain, 1);
      else b.set(gain[0], gain[1], gain[2], 1);
      return true;
    },
    /** The light inside the character (0 = off): tints everything near its anchor. */
    setBounce(strength) {
      const c = bounce?.colour || [0, 0, 0];
      uniforms.uBounceColour.value.set(c[0] * strength, c[1] * strength, c[2] * strength);
    },
    /** Earned patchwork slots: bit k reveals slot k + 1. */
    setPatches(mask) {
      uniforms.uPatches.value = mask | 0;
    },
    /** The ground's world height under the character; hems, trains and tails fold on it. */
    setGround(worldY) {
      root.updateWorldMatrix(true, false);
      tmp.set(0, worldY, 0);
      root.worldToLocal(tmp.setX(root.matrixWorld.elements[12]).setZ(root.matrixWorld.elements[14]));
      uniforms.uGroundY.value = tmp.y;
    },
    /** 0..1: a value step darker and no rim light (a companion overlapping the hero). */
    setDim(v) {
      uniforms.uDim.value = v;
    },
  };
}
