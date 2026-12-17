// The moonlit stage: a harvested field on the edge of a crooked village, under a huge low moon.
// It is the backdrop of the title screen, the cast gallery and the stroll, built like a
// stop-motion set: a lane to walk on, hand-made props either side of it, the distance as
// paper-cut layers, and a painted sky. Everything is generated here; there are no asset files.
//
//   const stage = createStage({ quality, layout });   // "high" | "low" (no shadow map, less of everything);
//     layout "stroll" (the title, the gallery and the stroll) or "fallow" (the first level, world/fallow.js)
//   scene.add(...) is not needed: stage.scene has the sky, moon, lights, fog, ground and props
//   stage.update(dt, camera) every frame: wind, mist, candles, embers, fireflies, bats, the
//     windmill, and the lights and shadow box that follow the camera (no allocations)
//   stage.shadowMoves         counts the shadow box's moves: the renderer draws the shadow map
//     only when this changes (everything that casts a shadow here stands still)
//   stage.spots.lineup / .hero, stage.walk: where the cast stands and walks (y = 0 there)
//   stage.frame(camera, "front" | "side" | "wide", x): the three composed views
//   stage.keyLight            the direction toward the moon (unit Vector3)
//   stage.shadowLight         the direction the figures' planar shadows are thrown along (unit
//     Vector3): the moon's side but from the front, so they fall behind the lane
//
// The fallow layout builds the same sky, distance, ground, stubble and verge round the level's
// props (play/level.js LEVEL1) and adds what the play screen drives:
//   stage.beacons[i]          { x, z, height, radius, end, lit, k }: the level's lamps
//   stage.setBeacon(i, k)     0 dead (dark iron, a cold wick) ... 1 relit, up to 1.5 for a flare:
//     the flame's size, its light (the stage's lamps go to the nearest lit ones) and its halos
//   stage.gate                { x, open, lift, latch (where his hands go), hinge, ... } or null
//   stage.setGate(open, lift) the gate's leaf swings open 0..1; while shut, its bar rises 0..1
//   stage.spots               { start, lamps, posts, decoys, gate, lych, shoe, lineup, hero }
//   stage.posts               [{ x, z, kind, hook (the hook's throat, world), radius }]
// The stroll layout has none of these (beacons [], gate null, no-op setters) and is exactly what
// it always was.
//
// Layout (metres; the camera always looks from +Z): the lane is z in -1.3..1.3 and dead flat;
// in front of it a rough dark verge with low props (z 1.6..4, kept under the stroll camera's
// view of the cast's feet); props behind are z -1.6..-12; the ground ends at z = -14.6 and the
// paper layers stand at z = -15..-82. Mist thickens behind the lane so the band behind the cast
// stays calm and lighter than they are. The look is tuned for ACES filmic tone mapping at
// exposure 1.15 (STAGE_RENDER), like the character preview.
//
// Cost (high tier): ~45k triangles in 16 meshes; a view draws 12-14 calls / 35-44k triangles,
// and the moon's shadow pass adds 4 calls / 16-22k, but only on the frames where the shadow box
// moves (every 2 m of camera travel). The low tier has no shadow map, fewer mist cards,
// fireflies, bats and less stubble.

import * as THREE from "three";
import { PALETTE } from "../render/palette.js";
import { Batch, Strands, rng } from "./build.js";
import { buildGround, plantStubble, plantVerge, heightAt, LANE_HALF } from "./ground.js";
import { buildProps, PLACES, POLE } from "./props.js";
import { buildFallow } from "./fallow.js";
import { LEVEL1 } from "../play/level.js";
import { buildSky, buildStars, buildFlats, MOON } from "./backdrop.js";
import { buildFog, buildGlints, buildBats, scatterFireflies } from "./atmosphere.js";
import { litMaterial, groundMaterial, glowMaterial, flatsMaterial, swayAt, flickerAt } from "./shading.js";

/** What the renderer should be set to for the stage to look as designed. */
export const STAGE_RENDER = { toneMapping: "ACESFilmic", exposure: 1.15, shadowMapSize: 1024 };

/** The composed camera views: vertical field of view, where the camera is and what it looks at (x follows). */
export const STAGE_VIEWS = {
  front: { fov: 34, position: [0, 1.25, 6.2], target: [0, 0.95, 0] }, // the gallery: the line-up from the front
  side: { fov: 34, position: [0, 1.5, 9], target: [0, 1.05, 0] }, // the stroll: slides along x
  wide: { fov: 36, position: [0.4, 1.7, 15], target: [0, 2.4, 0] }, // the title: the whole set, sky above for the name
};

const FOG_DENSITY = 0.02;
const MOON_LIGHT = new THREE.Vector3(-0.52, 0.66, -0.54).normalize(); // towards the light: upper back-left
/**
 * The light the figures' planar shadows are thrown along (Woolgather's wolf): the moon's side,
 * but from in front, so the shadow falls behind the far lane (away from the camera and from the
 * companions in the nearer lanes; along the moon it reached right under Pomp, who casts none).
 */
const FIGURE_SHADOW_LIGHT = new THREE.Vector3(-0.45, 0.8, 0.4).normalize();
const LAMP = { intensity: 4.2, distance: 9, decay: 1.7 }; // tallow light, a step under the hero's (palette.js)
const SHADOW_STEP = 2; // the shadow box follows the camera in steps, so shadow edges do not crawl

/**
 * Build the stage.
 * @param {{ quality?: "high" | "low", layout?: "stroll" | "fallow" }} [options]
 * @returns {{ scene: THREE.Scene, update(dt: number, camera?: THREE.Camera): void,
 *   spots: { lineup: THREE.Vector3[], hero: THREE.Vector3, pole: THREE.Vector3, tree: THREE.Vector3, gate: THREE.Vector3,
 *            poleCross: THREE.Box3 (the scarecrow pole's crossbar, what hangs from it and its crow) },
 *   walk: { minX: number, maxX: number, z: number, halfDepth: number }, dispose(): void, quality: string,
 *   lights: { moon: THREE.DirectionalLight, fill: THREE.HemisphereLight, lamps: THREE.PointLight[] },
 *   frame(camera: THREE.PerspectiveCamera, view: string, x?: number): void, heightAt(x: number, z: number): number,
 *   stats: { triangles: number, meshes: number }, keyLight: THREE.Vector3, shadowLight: THREE.Vector3, readonly shadowMoves: number,
 *   layout: "stroll" | "fallow",
 *   beacons: { x: number, z: number, height: number, radius: number, end: boolean, lit: boolean, k: number }[],
 *   setBeacon(i: number, k: number): void,
 *   gate: { x: number, z: number, open: number, lift: number, height: number, skew: number, hinge: THREE.Vector3, latch: THREE.Vector3 } | null,
 *   setGate(open?: number, lift?: number): void,
 *   posts: { x: number, z: number, kind: string, hook: THREE.Vector3, radius: number }[] }}
 *   The fallow's spots are { start, lamps, posts, decoys, gate, lych, shoe, lineup, hero } instead
 *   of the stroll's; its beacons, gate and posts are empty, null and no-ops in the stroll.
 */
export function createStage({ quality = "high", layout = "stroll" } = {}) {
  const low = quality === "low";
  const level = layout === "fallow" ? LEVEL1 : null;
  const time = { value: 0 };
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(PALETTE.sky.horizon);
  scene.fog = new THREE.FogExp2(PALETTE.fog, FOG_DENSITY);

  const owned = [];
  let triangles = 0;
  const add = (object, { cast = false, receive = false } = {}) => {
    object.castShadow = cast;
    object.receiveShadow = receive;
    object.matrixAutoUpdate = false;
    object.updateMatrix();
    scene.add(object);
    owned.push(object);
    const g = object.geometry;
    triangles += ((g.index ? g.index.count : g.attributes.position.count) / 3) * (g.isInstancedBufferGeometry ? g.instanceCount : object.isInstancedMesh ? object.count : 1);
    return object;
  };

  // Sky and distance.
  add(buildSky(time));
  const stars = add(buildStars(time, low ? 220 : 420));
  triangles -= stars.geometry.attributes.position.count / 3; // points, not triangles
  const flats = buildFlats();
  const flatsMat = flatsMaterial(time);
  add(new THREE.Mesh(flats.geometry, flatsMat));
  const rotor = add(new THREE.Mesh(flats.rotor.geometry, flatsMat));
  rotor.position.copy(flats.rotor.position);
  rotor.matrixAutoUpdate = true;

  // The field and what stands in it.
  add(new THREE.Mesh(buildGround(), groundMaterial()), { receive: true });
  const c = { lit: new Batch(), glow: new Batch({ chunked: false }), strands: new Strands(), glints: [], sources: [], clear: [] };
  const fallow = level ? buildFallow(c, level, { low }) : null;
  if (!fallow) buildProps(c);
  const keep = (x, z) => !c.clear.some((k) => (x - k.x) ** 2 + (z - k.z) ** 2 < k.r * k.r);
  plantStubble(c.strands, rng(99), { density: low ? 0.55 : 1, keep });
  plantVerge(c.strands, rng(77), { density: low ? 0.5 : 1, keep });
  const lit = litMaterial(time);
  for (const g of c.lit.build()) add(new THREE.Mesh(g, lit), { cast: true, receive: true });
  add(new THREE.Mesh(c.strands.build(), lit), { receive: true });
  for (const g of c.glow.build()) add(new THREE.Mesh(g, glowMaterial(time)));
  if (fallow) {
    // The lamps' flames (one instanced draw) and the gate's two moving parts (they cast no
    // shadow: the shadow map is only redrawn when the shadow box moves).
    add(fallow.flames(time));
    for (const part of fallow.gateMeshes(lit)) add(part, { receive: true });
  }

  // The air.
  add(buildFog(time, low));
  scatterFireflies(c.glints, low ? 22 : 46);
  const glints = add(buildGlints(time, c.glints));
  if (fallow) fallow.bindGlints(glints.geometry.attributes.iColor);
  const bats = add(buildBats(time, low ? 3 : 5));
  const batCentre = bats.material.uniforms.uCentre.value;

  // Light: the moon from the upper back-left (it rims the cast), a violet fill from the sky,
  // and a few warm lamps that are handed to whichever lanterns and candles are near the camera.
  const fill = new THREE.HemisphereLight(PALETTE.light.sky, PALETTE.light.ground, 1.45);
  const moon = new THREE.DirectionalLight(PALETTE.light.moon, 2.5);
  moon.castShadow = !low;
  moon.shadow.mapSize.set(STAGE_RENDER.shadowMapSize, STAGE_RENDER.shadowMapSize);
  moon.shadow.bias = -0.0006;
  moon.shadow.normalBias = 0.03;
  Object.assign(moon.shadow.camera, { left: -12, right: 12, bottom: -8, top: 12.5, near: 18, far: 56 });
  moon.shadow.camera.updateProjectionMatrix();
  scene.add(fill, moon, moon.target);
  const sources = c.sources.sort((a, b) => a.x - b.x);
  const lamps = Array.from({ length: low ? 2 : 3 }, () => new THREE.PointLight(PALETTE.light.lantern, 0, LAMP.distance, LAMP.decay));
  const groups = lamps.map((_, i) => sources.filter((_, k) => k % lamps.length === i));
  const lanternColour = new THREE.Color(PALETTE.light.lantern), candleColour = new THREE.Color(PALETTE.light.candle);
  for (const lamp of lamps) scene.add(lamp);

  let shadowX = NaN, shadowMoves = 0;
  const offset = new THREE.Vector3();

  function update(dt, camera) {
    time.value += dt;
    const t = time.value, cx = camera ? camera.position.x : 0;

    // The bats keep to the moon's side of the sky wherever the camera is (they are far off,
    // so they drift a little against it).
    batCentre.set(cx * 0.85 - 15, 11.5, -36);

    // The sails creak round, surging and hanging back.
    rotor.rotation.z = 0.4 + t * 0.05 + 0.14 * Math.sin(t * 0.41);

    // The shadow box follows the camera along the lane.
    const sx = Math.round(cx / SHADOW_STEP) * SHADOW_STEP;
    if (sx !== shadowX) {
      shadowX = sx;
      shadowMoves++;
      moon.target.position.set(sx, 0, -2);
      moon.position.copy(moon.target.position).addScaledVector(MOON_LIGHT, 40);
      moon.target.updateMatrixWorld();
    }

    // Each lamp takes the nearest source of its own set and dims to nothing at the point
    // where it would change to the next one, so the hand-over is never seen. Sources without
    // power (the level's dead lamps) are passed over.
    for (let i = 0; i < lamps.length; i++) {
      const set = groups[i], lamp = lamps[i];
      let best = null, d1 = Infinity, d2 = Infinity;
      for (let k = 0; k < set.length; k++) {
        if (!(set[k].power > 0)) continue;
        const d = Math.abs(set[k].x - cx);
        if (d < d1) (d2 = d1), (d1 = d), (best = set[k]);
        else if (d < d2) d2 = d;
      }
      if (!best) {
        lamp.intensity = 0;
        continue;
      }
      const share = Math.min(1, (d2 - d1) / 2.5);
      swayAt(offset, best.sway, best.phase, t);
      lamp.position.set(best.x + offset.x, best.y, best.z + offset.z);
      lamp.color.copy(best.candle > 0.2 ? candleColour : lanternColour);
      lamp.intensity = LAMP.intensity * best.power * share * share * (3 - 2 * share) * (1 - best.candle * flickerAt(t, best.phase));
    }
  }

  /** Put a camera on one of STAGE_VIEWS, following x along the lane. */
  function frame(camera, view = "front", x = 0) {
    const v = STAGE_VIEWS[view] || STAGE_VIEWS.front;
    camera.fov = v.fov;
    camera.position.set(v.position[0] + x, v.position[1], v.position[2]);
    camera.lookAt(v.target[0] + x, v.target[1], v.target[2]);
    camera.updateProjectionMatrix();
  }

  function dispose() {
    const materials = new Set();
    for (const o of owned) {
      o.geometry.dispose();
      materials.add(o.material);
    }
    for (const m of materials) m.dispose();
    moon.shadow.map?.dispose();
    scene.clear();
  }

  const lineup = [new THREE.Vector3(-1.3, 0, -0.1), new THREE.Vector3(0, 0, 0.2), new THREE.Vector3(1.3, 0, -0.1)];
  let spots, walk;
  if (fallow) {
    const sx = fallow.spots.start.x;
    for (const p of lineup) p.x += sx + 1.3;
    spots = { ...fallow.spots, lineup, hero: lineup[1] };
    walk = { minX: level.lane.minX, maxX: level.lane.maxX, z: level.lane.z, halfDepth: LANE_HALF };
  } else {
    const spot = ([x, z]) => new THREE.Vector3(x, heightAt(x, z), z);
    const pole = spot(PLACES.pole);
    const poleCross = new THREE.Box3(new THREE.Vector3(pole.x + POLE.cross.x[0], pole.y + POLE.cross.y[0], pole.z - 0.15), new THREE.Vector3(pole.x + POLE.cross.x[1], pole.y + POLE.cross.y[1], pole.z + 0.2));
    spots = { lineup, hero: lineup[1], pole, poleCross, tree: spot(PLACES.tree), gate: spot(PLACES.gate) };
    walk = { minX: -14, maxX: 14, z: 0, halfDepth: LANE_HALF };
  }
  update(0, null);

  return {
    scene,
    update,
    layout: fallow ? "fallow" : "stroll",
    spots,
    walk,
    beacons: fallow ? fallow.beacons : [],
    setBeacon: fallow ? fallow.setBeacon : () => {},
    gate: fallow ? fallow.gate : null,
    setGate: fallow ? fallow.setGate : () => {},
    posts: fallow ? fallow.posts : [],
    dispose,
    quality,
    lights: { moon, fill, lamps },
    moon: MOON,
    frame,
    heightAt,
    stats: { triangles: Math.round(triangles), meshes: owned.length },
    keyLight: MOON_LIGHT.clone(),
    shadowLight: FIGURE_SHADOW_LIGHT.clone(),
    get shadowMoves() {
      return shadowMoves;
    },
  };
}
