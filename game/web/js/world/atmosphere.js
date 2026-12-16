// The air of the place: mist that drifts on upright cards between everything, and every soft
// light (lantern halos, the pools they throw on the ground, fireflies, the eyes in the tree) as
// one instanced draw. Both are see-through and never write depth.

import * as THREE from "three";
import { PALETTE } from "../render/palette.js";
import { rng } from "./build.js";
import { heightAt } from "./ground.js";
import { fogMaterial, glintMaterial, GLINT, col, displayCol } from "./shading.js";

// Mist cards from the far hills to the camera: z, bottom and top, half-width, opacity, drift
// (noise cells per second), noise cells per metre, and whether the low tier keeps it. Far ones
// take the backdrop's mist colour, near ones the paler ground mist. The band right behind the
// lane is what lets the cast stand out from the props.
const CARDS = [
  { z: -76, y: [2, 17], half: 190, a: 0.5, drift: 0.006, cells: 0.03, far: true, low: false },
  { z: -64, y: [2, 14], half: 160, a: 0.45, drift: -0.007, cells: 0.035, far: true, low: true },
  { z: -48, y: [1.5, 12], half: 125, a: 0.5, drift: 0.009, cells: 0.04, far: true, low: false },
  { z: -32, y: [0.8, 8.5], half: 100, a: 0.5, drift: -0.011, cells: 0.05, far: true, low: true },
  { z: -20, y: [0.6, 6], half: 80, a: 0.5, drift: 0.014, cells: 0.07, far: true, low: true },
  { z: -12.6, y: [0.6, 4], half: 60, a: 0.5, drift: -0.018, cells: 0.1, low: false },
  { z: -8.7, y: [0.2, 2.9], half: 55, a: 0.42, drift: 0.022, cells: 0.12, low: true },
  { z: -5.3, y: [0, 2.0], half: 50, a: 0.36, drift: -0.026, cells: 0.15, low: false },
  { z: -2.9, y: [-0.06, 1.35], half: 46, a: 0.3, drift: 0.03, cells: 0.19, low: true },
  { z: -1.6, y: [-0.05, 0.7], half: 44, a: 0.2, drift: -0.034, cells: 0.24, low: false },
  { z: 2.5, y: [-0.35, 0.35], half: 40, a: 0.14, drift: 0.04, cells: 0.26, low: false },
];

/** The mist cards as one mesh, ordered far to near so they blend correctly from the lane's side. */
export function buildFog(time, low) {
  const near = col(PALETTE.mist), far = col(PALETTE.flatsMist);
  const pos = [], uv = [], card = [], colour = [], index = [];
  let n = 0;
  for (const c of CARDS) {
    if (low && !c.low) continue;
    const tint = c.far ? far : near, a = low ? c.a * 1.25 : c.a;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      pos.push((u * 2 - 1) * c.half, c.y[v], c.z);
      uv.push(u, v);
      card.push(a, c.drift, n * 7.31, c.cells);
      colour.push(tint.r, tint.g, tint.b);
    }
    index.push(n * 4, n * 4 + 1, n * 4 + 2, n * 4, n * 4 + 2, n * 4 + 3);
    n++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aUv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("aCard", new THREE.Float32BufferAttribute(card, 4));
  g.setAttribute("aColor", new THREE.Float32BufferAttribute(colour, 3));
  g.setIndex(index);
  const mesh = new THREE.Mesh(g, fogMaterial(time));
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

/** Fireflies (and a few paler wisps over the graves) to add to a glint list. */
export function scatterFireflies(list, count) {
  const rand = rng(31337);
  const fly = displayCol(PALETTE.glow.firefly), wisp = displayCol(PALETTE.glow.wisp);
  for (let i = 0; i < count; i++) {
    const grave = i % 6 === 0;
    const x = grave ? rand.range(-24, -8) : rand.range(-22, 22);
    // Mostly out in the field behind the lane; a few near the camera.
    const z = grave ? rand.range(-11, -3.5) : rand() < 0.78 ? rand.range(-9.5, -1.8) : rand.range(1.6, 3.6);
    const size = grave ? rand.range(0.07, 0.11) : rand.range(0.035, 0.065);
    list.push({
      kind: GLINT.firefly, x, y: heightAt(x, z) + rand.range(0.3, grave ? 1.6 : 2.2), z, w: size, h: size,
      color: (grave ? wisp : fly).clone().multiplyScalar(grave ? 0.6 : rand.range(0.7, 1)), phase: rand.range(0, 10), flicker: 0, wander: rand.range(0.35, 0.85), sway: 0,
    });
  }
}

/** All the glints in `list` (see props.js) as one instanced mesh. */
export function buildGlints(time, list) {
  const n = list.length;
  const pos = new Float32Array(n * 3), colour = new Float32Array(n * 3), size = new Float32Array(n * 2), anim = new Float32Array(n * 4), sway = new Float32Array(n * 2);
  list.forEach((s, i) => {
    pos.set([s.x, s.y, s.z], i * 3);
    colour.set([s.color.r, s.color.g, s.color.b], i * 3);
    size.set([s.w, s.h], i * 2);
    anim.set([s.phase, s.flicker, s.wander, s.kind], i * 4);
    sway.set([s.sway, s.phase], i * 2);
  });
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute("iPos", new THREE.InstancedBufferAttribute(pos, 3));
  g.setAttribute("iColor", new THREE.InstancedBufferAttribute(colour, 3));
  g.setAttribute("iSize", new THREE.InstancedBufferAttribute(size, 2));
  g.setAttribute("iAnim", new THREE.InstancedBufferAttribute(anim, 4));
  g.setAttribute("iSway", new THREE.InstancedBufferAttribute(sway, 2));
  g.instanceCount = n;
  const material = glintMaterial(time);
  material.side = THREE.DoubleSide; // pools lie on the ground, wound either way
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}
