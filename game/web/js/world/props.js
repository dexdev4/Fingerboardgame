// Everything that stands in the field: the reaching tree, the empty scarecrow pole and its
// crows, lantern posts, pumpkins (some carved, with candles), the churchyard wall, gate and
// gravestones, picket fences with slats missing, a broken cart, hay bales, corn shocks, weeds
// and stones. Each builder adds crooked hand-made parts to the collectors in `c`:
//
//   c.lit      Batch   lit solids (cast shadows)
//   c.glow     Batch   unlit glowing solids (candle-lit cut-outs, lantern panes)
//   c.strands  Strands straw, weeds, rags (lit, no shadows)
//   c.glints   []      soft lights: { kind, x, y, z, w, h, color, phase, flicker, wander, sway } (kinds: GLINT)
//   c.sources  []      where real light comes from: { x, y, z, sway, phase, candle, power }
//   c.clear    []      { x, z, r } circles where no stubble grows
//
// Nothing stands on the lane (|z| < 1.5) except the two field gates shut across its ends
// (x = ±GATE_X), just past where the walk stops (stage.walk: x ±14), so the lane visibly ends.
//
// buildProps(c) is the stroll's field (the title, the gallery and the stroll stand in it). The
// builders are exported for the first level's field (world/fallow.js), which reuses them with
// its own seeds; their defaults are exactly what buildProps has always drawn.

import * as THREE from "three";
import { PALETTE } from "../render/palette.js";
import { rng, place, plank, post, tube, slab, warp, roughen, footTint, smooth, lerp, windPhase } from "./build.js";
import { heightAt } from "./ground.js";
import { GLINT, displayCol } from "./shading.js";

const P = PALETTE;
const hex = (h) => new THREE.Color(h);
const C = {
  bark: hex(P.wood.bark), woodDark: hex(P.wood.dark), wood: hex(P.wood.mid), woodPale: hex(P.wood.pale), rope: hex(P.wood.rope),
  iron: hex(P.iron), stone: hex(P.ground.stone), moss: hex(P.ground.moss), earth: hex(P.ground.furrow),
  straw: hex(P.ground.straw), stubble: hex(P.ground.stubble), weed: hex(P.ground.weed), cloth: hex(P.cloth),
  crow: hex(P.crow), crowEye: hex(P.crowEye),
  pumpkin: hex(P.pumpkin.skin), pumpkinDeep: hex(P.pumpkin.deep), pumpkinRust: hex(P.pumpkin.rust), pumpkinPale: hex(P.pumpkin.pale), pumpkinGhost: hex(P.pumpkin.ghost), stem: hex(P.pumpkin.stem),
  candle: hex(P.glow.candle), hot: hex(P.glow.hot), ember: hex(P.glow.ember),
};
/** The props' colours, from the palette (linear, as the lit material takes them). */
export const COLOURS = C;
const TAU = Math.PI * 2;

/** matrix × a local placement (see place()). */
const at = (m, ...local) => m.clone().multiply(place(...local));

export function glint(c, kind, x, y, z, size, colour, { strength = 1, flicker = 0, wander = 0, phase = 0, sway = 0, height = size } = {}) {
  c.glints.push({ kind, x, y, z, w: size, h: height, color: displayCol(colour).multiplyScalar(strength), phase, flicker, wander, sway });
}

// ---------------------------------------------------------------- trees

// A gnarled limb that wanders from `start` along `dir`, thins out, and sprouts smaller ones.
function grow(c, rand, start, dir, len, r, depth, o) {
  const steps = depth > 0 ? 4 : 3;
  const pts = [start.clone()];
  const d = dir.clone().normalize(), p = start.clone();
  for (let i = 0; i < steps; i++) {
    d.x += rand.range(-1, 1) * o.gnarl;
    d.y += rand.range(-0.5, 1) * o.gnarl * 0.7 + o.lift;
    d.z = d.z * 0.8 + rand.range(-1, 1) * o.gnarl * 0.35;
    d.normalize();
    p.addScaledVector(d, len / steps);
    pts.push(p.clone());
  }
  const end = depth > 0 ? 0.5 : 0.1;
  const g = tube(pts, (u) => r * (1 - (1 - end) * u), depth > 1 ? 6 : depth > 0 ? 5 : 3, steps * (depth > 0 ? 2 : 1));
  const curve = g.userData.curve;
  c.lit.add(g, null, o.color, { sway: o.sway, tint: o.tint });
  if (depth <= 0) return;
  const kids = rand.int(o.kids[0], o.kids[1]);
  for (let i = 0; i < kids; i++) {
    const u = i === 0 ? 1 : rand.range(0.3, 0.9); // one carries on from the tip
    const from = curve.getPointAt(u), t = curve.getTangentAt(u);
    const turn = (i % 2 ? 1 : -1) * rand.range(0.45, 1.1);
    const cs = Math.cos(turn), sn = Math.sin(turn);
    const next = new THREE.Vector3(t.x * cs - t.y * sn, t.x * sn + t.y * cs, t.z + rand.range(-0.35, 0.35));
    grow(c, rand, from, next, len * rand.range(0.55, 0.8), r * (1 - (1 - end) * u) * 0.82, depth - 1, o);
  }
}

const treeSway = (y, h, amount = 0.05) => (v) => {
  const k = Math.max(0, v.y - y - 1) / h;
  return amount * k * k;
};

/** A bare tree grown from a seed: a trunk and `depth` generations of limbs. */
export function deadTree(c, rand, x, z, h, { lean = 0, girth = 0.2, depth = 3, color = C.bark, gnarl = 0.3 } = {}) {
  const y = heightAt(x, z);
  const o = { color, gnarl, lift: 0.12, kids: [2, 3], sway: treeSway(y, h), tint: footTint(y, y + 1, C.iron, 0.5) };
  grow(c, rand, new THREE.Vector3(x, y - 0.35, z), new THREE.Vector3(lean, 1, 0), h * 0.5, girth, depth, o);
  c.clear.push({ x, z, r: girth * 3 });
}

/**
 * The tree on the right of the line-up: a twisted trunk, one long bough that reaches left
 * across the top of the picture like an arm, and a hollow with something awake in it.
 */
function reachingTree(c, x, z) {
  const y = heightAt(x, z);
  const rand = rng(4177);
  const v = (p) => new THREE.Vector3(x + p[0], y + p[1], z + p[2]);
  const o = { color: C.bark, gnarl: 0.3, lift: 0.05, kids: [1, 2], sway: treeSway(y, 5.5, 0.07), tint: footTint(y, y + 1.2, C.iron, 0.45) };
  const limb = (points, radii, radial, segments) => {
    const g = tube(points.map(v), radii, radial, segments);
    const curve = g.userData.curve;
    c.lit.add(g, null, o.color, { sway: o.sway, tint: o.tint });
    return { curve, radius: (u) => lerp(radii[0], radii[radii.length - 1], u) };
  };
  // Sprout `n` smaller limbs along a bough, alternating sides, mostly upwards.
  const sprout = (bough, n, len, from = 0.3, depth = 1) => {
    for (let i = 0; i < n; i++) {
      const u = lerp(from, 0.96, (i + rand.range(0.2, 0.8)) / n);
      const p = bough.curve.getPointAt(u), t = bough.curve.getTangentAt(u);
      const turn = (i % 2 ? 1 : -1) * rand.range(0.5, 1.15);
      const cs = Math.cos(turn), sn = Math.sin(turn);
      const dir = new THREE.Vector3(t.x * cs - t.y * sn, t.x * sn + t.y * cs + 0.25, t.z + rand.range(-0.4, 0.4));
      grow(c, rand, p, dir, len * rand.range(0.7, 1.15), bough.radius(u) * 0.62, depth, o);
    }
  };

  limb([[0.12, -0.45, 0], [0, 0.4, 0.02], [-0.2, 1.0, 0.06], [0.1, 1.6, -0.02], [-0.05, 2.1, 0.03], [-0.16, 2.5, 0]], [0.5, 0.37, 0.32, 0.3, 0.28, 0.26], 8, 12);
  for (let i = 0; i < 5; i++) {
    const a = i * 1.26 + 0.4, cs = Math.cos(a), sn = Math.sin(a);
    limb([[0.1 * cs, 0.5, 0.1 * sn], [0.45 * cs, 0.14, 0.38 * sn], [0.95 * cs, -0.16, 0.75 * sn]], [0.17, 0.11, 0.035], 5, 4);
  }
  // The reaching bough and its hand of twigs.
  const reach = limb([[-0.1, 2.2, 0.02], [-0.85, 2.85, 0.14], [-1.85, 3.0, 0.1], [-2.75, 3.4, 0.22], [-3.55, 3.28, 0.16], [-4.15, 3.46, 0.12]], [0.21, 0.17, 0.13, 0.1, 0.075, 0.05], 6, 12);
  sprout(reach, 5, 0.85, 0.22);
  const tip = v([-4.15, 3.46, 0.12]);
  for (const [dx, dy] of [[-1, 0.42], [-1, 0.08], [-0.9, -0.3], [-0.55, -0.62]]) grow(c, rand, tip, new THREE.Vector3(dx, dy, 0.05), rand.range(0.55, 0.8), 0.045, 0, { ...o, gnarl: 0.16, lift: -0.06 });
  // The crown: the trunk carries on upwards, a bough goes right, a lower one droops, one is a stub.
  const crown = limb([[-0.05, 2.1, 0.03], [0.2, 3.1, -0.06], [-0.12, 3.95, 0.02], [0.34, 4.75, 0.06], [0.12, 5.5, 0]], [0.27, 0.2, 0.15, 0.1, 0.05], 6, 10);
  sprout(crown, 6, 1.0, 0.25, 1);
  grow(c, rand, v([0.12, 5.5, 0]), new THREE.Vector3(-0.2, 1, 0), 0.9, 0.05, 1, o);
  const right = limb([[0.06, 2.0, 0], [0.8, 2.75, 0.1], [1.6, 3.45, -0.1], [2.2, 3.4, 0.2], [2.9, 3.95, 0]], [0.2, 0.16, 0.12, 0.085, 0.05], 6, 10);
  sprout(right, 5, 0.9, 0.3, 1);
  grow(c, rand, v([2.9, 3.95, 0]), new THREE.Vector3(1, 0.5, 0), 0.9, 0.05, 1, o);
  const droop = limb([[0.1, 1.55, 0], [0.8, 1.95, -0.2], [1.5, 1.72, -0.26], [2.05, 1.98, -0.4]], [0.13, 0.1, 0.07, 0.03], 5, 8);
  sprout(droop, 3, 0.6, 0.4, 0);
  limb([[-0.14, 1.05, 0.05], [-0.55, 1.34, 0.1], [-0.82, 1.3, 0.12]], [0.11, 0.085, 0.02], 5, 4);
  // The hollow, and two eyes that blink.
  c.lit.add(new THREE.SphereGeometry(1, 8, 6), place(x - 0.04, y + 1.42, z + 0.27, 0, 0, 0.15, [0.14, 0.21, 0.09]), C.crow);
  for (const s of [-1, 1]) glint(c, GLINT.eyes, x - 0.04 + s * 0.045, y + 1.45, z + 0.37, 0.03, P.glow.eyes, { strength: 0.9, phase: 0.31 });
  c.clear.push({ x, z, r: 1.1 });
}

// ---------------------------------------------------------------- crows, pole

/** A crow in profile, facing +X before `yaw`, its feet at (x, y, z). */
export function crow(c, x, y, z, yaw = 0, s = 1) {
  const m = place(x, y, z, yaw, 0, 0, s);
  c.lit.add(new THREE.SphereGeometry(1, 8, 6), at(m, 0, 0.14, 0, 0, 0, 0.32, [0.19, 0.105, 0.1]), C.crow);
  c.lit.add(new THREE.SphereGeometry(0.064, 7, 5), at(m, 0.14, 0.235, 0), C.crow);
  c.lit.add(new THREE.ConeGeometry(0.026, 0.11, 4), at(m, 0.235, 0.222, 0, 0, 0, -Math.PI / 2 - 0.18), C.iron);
  c.lit.add(new THREE.BoxGeometry(0.2, 0.022, 0.075), at(m, -0.22, 0.07, 0, 0, 0, 0.55), C.crow);
  for (const side of [-1, 1]) {
    c.lit.add(new THREE.BoxGeometry(0.012, 0.09, 0.012), at(m, 0.02, 0.04, side * 0.035), C.iron);
    c.glow.add(new THREE.OctahedronGeometry(0.011), at(m, 0.165, 0.25, side * 0.052), C.crowEye, { phase: 0 });
  }
}

/**
 * The pole the hero climbed down from: a crooked post, a lashed crossbar, cut ropes, straw. It
 * is tall: the crossbar and what hangs from it stay above the party's heads (Woolgather's ear
 * tips) in the stroll's camera wherever they stand, so the cross never sits on a head; only the
 * bare post can pass behind one. POLE gives the cross's box for the browser test.
 *
 * Options (the defaults are the stroll's pole): `crows` (the two that moved in), `heap` (the
 * straw he left at the foot), `hook` (metres above the ground: a forged J-hook on the post's
 * camera side whose throat is at that height, so the hero can hang himself on it to hide).
 * @returns {{ foot: number[], hook: number[] | null, radius: number }} the post's foot, the hook's
 *   throat (world) and the post's radius at the hook's height
 */
export function scarecrowPole(c, rand, x, z, { crows = true, heap = true, hook = 0 } = {}) {
  const y = heightAt(x, z);
  const H = 4.1, lean = 0.05;
  const postX = (h) => x + lean * (h + 0.35) + 0.035 * Math.sin(((h + 0.35) / H) * 5);
  c.lit.add(post(H, 0.088, 0.06, { radial: 6, rows: 6, bend: (t) => [lean * H * t + 0.035 * Math.sin(t * 5), 0.02 * Math.sin(t * 3)] }), place(x, y - 0.35, z), C.woodPale, { tint: footTint(y, y + 1, C.woodDark, 0.8) });
  // The crossbar rises a little to the right; barY(d) is its top d metres from its left end.
  const barLeft = x - 1.04, barZ = z + 0.085, slope = 0.1, barH = y + POLE.bar;
  const barY = (d) => barH + d * slope;
  c.lit.add(post(2.02, 0.047, 0.04, { radial: 5, rows: 4, bend: (t) => [0.03 * Math.sin(t * Math.PI), 0] }), place(barLeft, barH, barZ, 0, 0, -Math.PI / 2 + slope), C.woodPale, { tint: footTint(y + 2, y + 2.6, C.wood, 0.3) });
  const jx = postX(POLE.bar + 0.06), jy = barY(jx - barLeft);
  // The lashing, and the rope ends that held the scarecrow up.
  for (const roll of [0.7, -0.7]) c.lit.add(new THREE.TorusGeometry(0.1, 0.02, 4, 8), place(jx, jy, z + 0.06, 0, 0, roll, [0.75, 1.25, 1]), C.rope);
  const rope = (px, py, pz, length, drift) => {
    const sway = (v) => (0.045 * Math.max(0, py - v.y)) / 0.4;
    c.lit.add(tube([[px, py, pz], [px + drift * 0.6, py - length * 0.5, pz + 0.01], [px + drift, py - length, pz]], [0.014, 0.013, 0.011], 4, 4), null, C.rope, { sway, phase: windPhase(px, pz) });
    c.lit.add(new THREE.SphereGeometry(0.024, 5, 4), place(px + drift, py - length, pz), C.rope, { sway: (0.045 * length) / 0.4, phase: windPhase(px, pz) });
    for (let i = 0; i < 3; i++) c.strands.blade(px + drift, py - length, pz, rand.range(-0.04, 0.04), -rand.range(0.06, 0.12), 0, 0.016, C.rope, C.straw, (0.06 * length) / 0.4);
  };
  rope(jx + 0.06, jy - 0.04, z + 0.14, 0.3, 0.05);
  rope(jx - 0.07, jy - 0.02, z + 0.13, 0.2, -0.03);
  for (const d of [0.14, 1.86]) {
    const px = barLeft + d, py = barY(d);
    c.lit.add(new THREE.TorusGeometry(0.058, 0.016, 4, 7), place(px, py, barZ, Math.PI / 2), C.rope);
    rope(px + 0.01, py - 0.05, barZ + 0.02, d < 1 ? 0.18 : 0.2, d < 1 ? -0.04 : 0.05);
    // Straw that stayed behind where the sleeves were tied.
    for (let i = 0; i < 6; i++) c.strands.blade(px, py - 0.02 + rand.range(-0.02, 0.03), barZ + 0.03, (d < 1 ? -1 : 1) * rand.range(0.08, 0.24), rand.range(-0.12, 0.1), 0, 0.02, C.stubble, C.straw, 0.012);
  }
  for (let i = 0; i < 7; i++) c.strands.blade(postX(POLE.bar + 0.48) + rand.range(-0.05, 0.05), y + POLE.bar + 0.48 + rand.range(-0.06, 0.06), z + 0.08, rand.range(-0.16, 0.16), rand.range(0.02, 0.2), 0, 0.02, C.stubble, C.straw, 0.012);
  // A scrap of his coat still caught on the bar.
  const sx = barLeft + 1.42, sy = barY(1.42) - 0.03, sz = barZ + 0.05;
  c.strands.quad([sx - 0.02, sy - 0.21, sz, 0.05], [sx + 0.16, sy - 0.15, sz, 0.035], [sx + 0.2, sy, sz, 0], [sx, sy, sz, 0], C.cloth.clone().multiplyScalar(0.6), C.cloth);
  c.strands.quad([sx + 0.03, sy - 0.3, sz, 0.08], [sx + 0.11, sy - 0.19, sz, 0.045], [sx + 0.06, sy - 0.17, sz, 0.04], [sx - 0.02, sy - 0.21, sz, 0.05], C.cloth.clone().multiplyScalar(0.5), C.cloth.clone().multiplyScalar(0.6));
  // The heap of straw he left at the foot.
  if (heap) {
    c.lit.add(roughen(new THREE.SphereGeometry(1, 8, 5), 0.12, 5), place(x + 0.1, y - 0.02, z + 0.1, 0, 0, 0, [0.5, 0.13, 0.42]), C.stubble, { tint: footTint(y - 0.1, y + 0.12, C.earth, 0.7) });
    for (let i = 0; i < 26; i++) {
      const a = rand.range(0, TAU), r = rand.range(0.1, 0.75);
      c.strands.blade(x + 0.1 + Math.cos(a) * r, heightAt(x, z) + 0.03, z + 0.15 + Math.sin(a) * r * 0.6, rand.range(-0.2, 0.2), rand.range(0.02, 0.1), 0, 0.022, C.stubble, C.straw, 0.004);
    }
  }
  // The crows have moved in.
  if (crows) {
    crow(c, postX(H - 0.35) - 0.02, y + H - 0.35, z + 0.01, 0, 1.05);
    crow(c, barLeft + 0.5, barY(0.5) + 0.04, barZ, Math.PI, 0.95);
  }
  c.clear.push({ x, z, r: 0.7 });
  // A forged hook driven into the post's camera side: out, down a little, and up into a J whose
  // throat (where a collar would hang) is `hook` metres above the ground.
  if (!hook) return { foot: [x, y, z], hook: null, radius: 0 };
  const t = (hook + 0.35) / H, r = lerp(0.088, 0.06, t);
  const hx = postX(hook), hz = z + 0.02 * Math.sin(t * 3) + r;
  const throat = [hx, y + hook, hz + 0.055];
  c.lit.add(tube([[hx, y + hook + 0.035, hz - 0.03], [hx, y + hook + 0.01, hz + 0.02], [hx, y + hook - 0.012, hz + 0.055], [hx, y + hook + 0.02, hz + 0.08], [hx, y + hook + 0.05, hz + 0.075]], [0.011, 0.011, 0.01, 0.009, 0.007], 5, 8), null, C.iron);
  c.lit.add(new THREE.BoxGeometry(0.05, 0.05, 0.012), place(hx, y + hook + 0.035, hz - 0.004, 0, 0, 0.785), C.iron); // the plate it is nailed through
  return { foot: [x, y, z], hook: throat, radius: r };
}

// ---------------------------------------------------------------- lanterns

/** A lantern hanging from the hook at (x, y, z); it swings from there. Gives light. */
function lantern(c, x, y, z, { swing = 0.03, power = 1, pool = true } = {}) {
  const phase = windPhase(x, z);
  const sway = (v) => (swing * Math.max(0, y - v.y)) / 0.4;
  const opt = { sway, phase };
  c.lit.add(new THREE.BoxGeometry(0.012, 0.16, 0.012), place(x, y - 0.08, z), C.iron, opt);
  c.lit.add(new THREE.ConeGeometry(0.125, 0.11, 4), place(x, y - 0.205, z, Math.PI / 4), C.iron, opt);
  c.lit.add(new THREE.BoxGeometry(0.18, 0.022, 0.18), place(x, y - 0.47, z), C.iron, opt);
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) c.lit.add(new THREE.BoxGeometry(0.016, 0.21, 0.016), place(x + sx * 0.075, y - 0.36, z + sz * 0.075), C.iron, opt);
  // The panes: lit glass, hottest in the middle of each face a little below half height, a step
  // darker at the frame (the hottest point is C.hot, still under the hero's flame). Only the four
  // sides: the cap and the base hide the top and the bottom.
  const panes = new THREE.BoxGeometry(0.125, 0.19, 0.125, 3, 4, 3);
  panes.setIndex(Array.from(panes.index.array).filter((_, k) => k < panes.groups[2].start || k >= panes.groups[4].start));
  panes.clearGroups();
  c.glow.add(panes, place(x, y - 0.365, z), C.candle, {
    ...opt,
    tint: (v, col) => {
      const u = Math.min(Math.abs(v.x - x), Math.abs(v.z - z)) / 0.0625, w = (v.y - (y - 0.39)) / 0.12;
      const core = Math.max(0, 1 - u * u) * Math.max(0, 1 - w * w);
      col.lerp(C.hot, Math.max(0, core - 0.4) / 0.6).multiplyScalar(0.58 + 0.42 * Math.min(1, core * 1.8));
    },
  });
  const gy = y - 0.365, weight = (swing * 0.365) / 0.4;
  // Soft halos behind the pane (it hides their middle), so they glow round it without adding
  // to it: the pane stays a step below the hero's flame (palette.js).
  glint(c, GLINT.halo, x, gy, z - 0.09, 0.6, P.glow.lantern, { strength: 0.32, flicker: 0.14, phase, sway: weight });
  glint(c, GLINT.halo, x, gy, z - 0.08, 0.2, P.glow.hot, { strength: 0.26, flicker: 0.1, phase, sway: weight });
  if (pool) glint(c, GLINT.pool, x, heightAt(x, z) + 0.03, z, 2.0, P.glow.lantern, { strength: 0.08, flicker: 0.12, phase, height: 1.4 });
  c.sources.push({ x, y: gy, z, sway: weight, phase, candle: 0.14, power });
}

/** A crooked post with an arm (pointing dir = ±1 along X) and a lantern on it. */
export function lanternPost(c, rand, x, z, dir, { h = 2.3, color = C.woodDark, power = 1 } = {}) {
  const y = heightAt(x, z);
  const pts = [[0, -0.35, 0], [0.05 * dir, 0.7, 0.01], [-0.08 * dir, 1.5, 0.02], [0.03 * dir, h, 0], [0.22 * dir, h + 0.24, 0], [0.48 * dir, h + 0.21, 0], [0.6 * dir, h + 0.06, 0]];
  c.lit.add(tube(pts.map((p) => [x + p[0], y + p[1], z + p[2]]), [0.075, 0.068, 0.058, 0.05, 0.04, 0.032, 0.022], 6, 16), null, color, { tint: footTint(y, y + 0.7, C.iron, 0.5) });
  // A brace nailed across the bend, and stones heaped round the foot.
  c.lit.add(plank(0.035, 0.42, 0.03, { rough: 0.004 }), place(x + 0.02 * dir, y + h - 0.2, z + 0.03, 0, 0, -dir * 0.75), color);
  for (let i = 0; i < 3; i++) stone(c, rand, x + rand.range(-0.22, 0.22), z + rand.range(-0.12, 0.2), rand.range(0.07, 0.12));
  lantern(c, x + 0.6 * dir, y + h + 0.05, z, { power });
  c.clear.push({ x, z, r: 0.35 });
}

// ---------------------------------------------------------------- pumpkins

// Carved faces as cut-outs on the front of a pumpkin, in radians of angle from its middle
// (x: round the side, y: up). `eyes` and `nose` are convex shapes; the mouth is a band between
// `top` and `bot` at the angles `az`.
const FACES = [
  { // the worrier: brows up in the middle, a mouth that droops at the corners, two teeth
    shapes: [[[-0.52, 0.18], [-0.2, 0.22], [-0.25, 0.47]], [[0.2, 0.22], [0.52, 0.18], [0.25, 0.47]], [[-0.07, 0.0], [0.07, 0.0], [0.0, 0.13]]],
    az: [-0.6, -0.44, -0.27, -0.27, -0.12, -0.12, 0.1, 0.1, 0.25, 0.25, 0.44, 0.6],
    top: [-0.33, -0.2, -0.16, -0.27, -0.27, -0.15, -0.15, -0.26, -0.26, -0.16, -0.2, -0.33],
    bot: [-0.39, -0.35, -0.36, -0.36, -0.37, -0.37, -0.37, -0.37, -0.36, -0.36, -0.35, -0.39],
  },
  { // the dozer: heavy lids, a long lopsided grin with one tooth
    shapes: [[[-0.5, 0.24], [-0.2, 0.2], [-0.21, 0.31], [-0.48, 0.36]], [[0.2, 0.22], [0.5, 0.2], [0.49, 0.3], [0.22, 0.34]]],
    az: [-0.62, -0.45, -0.25, -0.05, -0.05, 0.1, 0.1, 0.3, 0.48, 0.64],
    top: [-0.1, -0.17, -0.22, -0.24, -0.34, -0.34, -0.24, -0.2, -0.12, 0.0],
    bot: [-0.13, -0.28, -0.37, -0.41, -0.41, -0.41, -0.41, -0.36, -0.26, -0.06],
  },
  { // the gasper: round eyes of two sizes and a small round mouth
    shapes: [
      [[-0.47, 0.3], [-0.4, 0.19], [-0.27, 0.19], [-0.2, 0.3], [-0.27, 0.42], [-0.4, 0.42]],
      [[0.22, 0.3], [0.27, 0.22], [0.37, 0.22], [0.42, 0.3], [0.37, 0.39], [0.27, 0.39]],
      [[-0.08, -0.26], [-0.01, -0.37], [0.11, -0.37], [0.17, -0.26], [0.11, -0.15], [-0.01, -0.15]],
    ],
  },
];

/** A lopsided ribbed pumpkin resting at (x, z); `face` (an index of FACES) carves and lights it. */
function pumpkin(c, rand, x, z, r, { face = null, yaw = rand.range(-0.5, 0.5), color = C.pumpkin, y = heightAt(x, z), light = true, power = 1 } = {}) {
  const ribs = rand.int(7, 9), groove = rand.range(0.07, 0.11), squash = rand.range(0.68, 0.9), lop = rand.range(-0.12, 0.12), dimple = rand.range(0.12, 0.2);
  // Shapes a point of the unit sphere; returns how near it is to the crest of a rib (0..1).
  const form = (v, puff = 1) => {
    const crest = Math.abs(Math.sin((ribs * Math.atan2(v.z, v.x)) / 2));
    const k = (1 - groove * (1 - crest) ** 2) * puff, rr = v.x * v.x + v.z * v.z, vy = v.y;
    v.x *= k, v.z *= k;
    v.y = vy * squash * puff - Math.sign(vy) * dimple * Math.exp(-rr / 0.1);
    v.x += lop * v.y;
    return crest;
  };
  const g = face === null ? new THREE.SphereGeometry(1, ribs * 2, 7) : new THREE.SphereGeometry(1, ribs * 4, 10);
  const pos = g.attributes.position, colour = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3(), col = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const crest = form(p);
    pos.setXYZ(i, p.x, p.y, p.z);
    col.copy(C.pumpkinDeep).lerp(color, 0.25 + 0.75 * crest).multiplyScalar(lerp(0.6, 1, smooth((p.y + squash) / (squash * 1.1))));
    colour[i * 3] = col.r, colour[i * 3 + 1] = col.g, colour[i * 3 + 2] = col.b;
  }
  g.computeVertexNormals();
  g.setAttribute("color", new THREE.BufferAttribute(colour, 3));
  const cy = y + r * squash * 0.9;
  const m = place(x, cy, z, yaw, rand.range(-0.1, 0.1), rand.range(-0.12, 0.12), r);
  c.lit.add(g, m, null);
  const top = new THREE.Vector3(0, squash - dimple, 0).applyMatrix4(m);
  c.lit.add(tube([[0, 0, 0], [0.02, 0.09, 0.01], [0.09, 0.17, 0.02]].map((q) => [top.x + q[0] * r * 3, top.y + q[1] * r * 3 - 0.02, top.z + q[2]]), [0.075 * r * 3, 0.05 * r * 3, 0.035 * r * 3], 5, 3), null, C.stem);
  c.clear.push({ x, z, r: r * 1.2 });
  if (face === null) return;

  // The cut-outs sit just proud of the skin and glow.
  const F = FACES[face], tri = [];
  const onSkin = (az, el) => {
    p.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    form(p, 1.025);
    return p.clone();
  };
  for (const shape of F.shapes) {
    const pts = shape.map(([az, el]) => onSkin(az, el));
    for (let i = 1; i < pts.length - 1; i++) tri.push(pts[0], pts[i], pts[i + 1]);
  }
  for (let i = 0; F.az && i < F.az.length - 1; i++) {
    const tl = onSkin(F.az[i], F.top[i]), tr = onSkin(F.az[i + 1], F.top[i + 1]), bl = onSkin(F.az[i], F.bot[i]), br = onSkin(F.az[i + 1], F.bot[i + 1]);
    tri.push(bl, br, tr, bl, tr, tl);
  }
  const fg = new THREE.BufferGeometry().setFromPoints(tri);
  const phase = windPhase(x, z) + r * 20;
  c.glow.add(fg, m, C.candle, { phase, tint: (v, col) => col.lerp(C.ember, 0.45 * (1 - smooth((v.y - (cy - r * 0.4)) / (r * 0.8)))) });
  // The glow lies along the pumpkin's own facing; it lights the ground in front of the face.
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  glint(c, GLINT.halo, x + fx * r * 0.9, cy, z + fz * r * 0.9, r * 2.4, P.glow.ember, { strength: 0.16, flicker: 0.3, phase });
  // A few embers escape through the lid and float up.
  for (let i = 0; i < 3; i++) glint(c, GLINT.ember, x + rand.range(-0.3, 0.3) * r, cy + r * 0.7, z + rand.range(-0.2, 0.2) * r, 0.016 + 0.01 * r, P.glow.ember, { strength: 1.1, phase: rand(), wander: rand.range(0.7, 1.3) });
  if (light) {
    glint(c, GLINT.pool, x + fx * r * 2.2, y + 0.03, z + fz * r * 2.2, r * 4.0, P.glow.ember, { strength: 0.12, flicker: 0.3, phase, height: r * 3.0 });
    c.sources.push({ x: x + fx * r * 0.6, y: cy + r * 0.2, z: z + fz * r * 0.6, sway: 0, phase, candle: 0.32, power });
  }
}

// ---------------------------------------------------------------- stones, graves, the gate

/** A fieldstone half sunk at (x, z): lumpy, flattened, darker where it meets the earth. */
export function stone(c, rand, x, z, r, color = C.stone) {
  const y = heightAt(x, z);
  const g = roughen(new THREE.IcosahedronGeometry(1, r > 0.1 ? 1 : 0), r > 0.1 ? 0.14 : 0.22, rand.int(1, 99));
  c.lit.add(g, place(x, y + r * 0.12, z, rand.range(0, TAU), 0, 0, [r * rand.range(0.9, 1.4), r * rand.range(0.45, 0.7), r]), color, { tint: footTint(y, y + r * 0.8, C.earth, 0.6) });
}

const arc = (cx, cy, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos(lerp(a0, a1, i / n)), cy + r * Math.sin(lerp(a0, a1, i / n))]);
const HEADSTONES = {
  round: (w, h) => [[-w / 2, 0], [w / 2, 0], ...arc(0, h - w / 2, w / 2, 0, Math.PI, 6)],
  gothic: (w, h) => [[-w / 2, 0], [w / 2, 0], [w / 2, h * 0.6], [w * 0.3, h * 0.85], [0, h], [-w * 0.3, h * 0.85], [-w / 2, h * 0.6]],
  shouldered: (w, h) => [[-w / 2, 0], [w / 2, 0], [w / 2, h * 0.68], [w * 0.3, h * 0.72], ...arc(0, h - w * 0.3, w * 0.3, 0, Math.PI, 5), [-w * 0.3, h * 0.72], [-w / 2, h * 0.68]],
  broken: (w, h) => [[-w / 2, 0], [w / 2, 0], [w / 2, h * 0.5], [w * 0.22, h * 0.66], [0.02, h * 0.56], [-w * 0.2, h * 0.8], [-w / 2, h * 0.72]],
};

/** A headstone sunk into the ground at (x, z), tipped back or sideways by `tilt` (radians). */
export function headstone(c, rand, x, z, kind, w, h, { yaw = rand.range(-0.25, 0.25), tilt = [rand.range(-0.16, 0.12), rand.range(-0.2, 0.2)], color = C.stone } = {}) {
  const y = heightAt(x, z);
  const d = w * rand.range(0.2, 0.28);
  const m = place(x, y - 0.12, z, yaw, tilt[0], tilt[1]);
  c.lit.add(roughen(slab(HEADSTONES[kind](w, h + 0.12), d), 0.012, rand.int(1, 99)), m, color, { tint: footTint(y, y + h * 0.55, C.moss, 0.55) });
  // What is left of the lettering.
  if (kind !== "broken") for (let i = 0; i < 3; i++) c.lit.add(new THREE.BoxGeometry(w * rand.range(0.3, 0.55), 0.02, 0.006), at(m, rand.range(-0.03, 0.03), h * (0.66 - i * 0.11), d / 2 + 0.002), C.earth);
  c.clear.push({ x, z, r: w * 0.7 });
}

function obelisk(c, rand, x, z, h) {
  const y = heightAt(x, z);
  const m = place(x, y - 0.1, z, rand.range(-0.4, 0.4), rand.range(-0.06, 0.06), rand.range(-0.1, 0.1));
  const tint = footTint(y, y + h * 0.5, C.moss, 0.5);
  c.lit.add(plank(0.62, 0.28, 0.62, { rough: 0.015, seed: 3 }), m, C.stone, { tint });
  c.lit.add(plank(0.4, h, 0.4, { taper: 0.42, rough: 0.01, seed: 5, lean: 0.02 }), at(m, 0, 0.26, 0), C.stone, { tint });
  c.lit.add(new THREE.ConeGeometry(0.2, 0.3, 4), at(m, 0.02 * h, 0.26 + h + 0.13, 0, Math.PI / 4), C.stone);
  c.clear.push({ x, z, r: 0.5 });
}

// An iron bar with a spear tip, standing at the local origin of m.
export function ironBar(c, m, h, lx, lz = 0, roll = 0) {
  c.lit.add(new THREE.CylinderGeometry(0.013, 0.015, h, 4, 1, true), at(m, lx, h / 2, lz, 0, 0, roll), C.iron);
  c.lit.add(new THREE.ConeGeometry(0.034, 0.15, 4), at(m, lx - Math.sin(roll) * (h / 2 + 0.07), h / 2 + Math.cos(roll) * (h / 2 + 0.07), lz, 0, 0, roll), C.iron);
}

/** A low crooked stone wall from x0 to x1 along z, with iron railings on top (some bent, some gone). */
export function wall(c, rand, x0, x1, z, { crumbleAt = null } = {}) {
  const step = 0.86, n = Math.max(1, Math.round((x1 - x0) / step)), dx = (x1 - x0) / n;
  for (let i = 0; i < n; i++) {
    const cx = x0 + (i + 0.5) * dx, y = heightAt(cx, z), yNext = heightAt(cx + dx, z);
    const edge = crumbleAt === "right" ? n - 1 - i : crumbleAt === "left" ? i : 9;
    const hgt = edge === 0 ? 0.26 : edge === 1 ? 0.44 : rand.range(0.56, 0.68);
    const m = place(cx, y - 0.12, z + rand.range(-0.03, 0.03), rand.range(-0.05, 0.05), 0, Math.atan2(yNext - y, dx) * 0.5);
    c.lit.add(plank(dx + 0.05, hgt + 0.12, 0.42, { rough: 0.035, seed: i + 2, taper: 0.06 }), m, C.stone, { tint: footTint(y, y + 0.5, C.moss, 0.5) });
    if (edge < 2) {
      for (let k = 0; k < 2; k++) stone(c, rand, cx + rand.range(-0.5, 0.5), z + rand.range(0.3, 0.8), rand.range(0.09, 0.16));
      continue;
    }
    c.lit.add(plank(dx + 0.12, 0.08, 0.5, { rough: 0.02, seed: i + 40 }), at(m, 0, hgt + 0.11, 0), C.stone);
    const top = hgt + 0.19, bars = Math.round(dx / 0.22);
    for (const ry of [0.14, 0.82]) c.lit.add(new THREE.BoxGeometry(dx + 0.02, 0.028, 0.022), at(m, 0, top + ry, 0, 0, 0, rand.range(-0.015, 0.015)), C.iron);
    for (let b = 0; b < bars; b++) {
      if (rand() < 0.1) continue;
      ironBar(c, at(m, 0, top, 0), rand.range(0.98, 1.1), -dx / 2 + (b + 0.5) * (dx / bars), 0, rand() < 0.15 ? rand.range(-0.22, 0.22) : rand.range(-0.03, 0.03));
    }
  }
}

/** The churchyard gate, centred on (x, z) and facing the lane: two leaning pillars, an iron arch, two leaves ajar. */
function gate(c, rand, x, z) {
  const y = heightAt(x, z);
  const half = 1.42;
  for (const s of [-1, 1]) {
    const m = place(x + s * half, y - 0.2, z, s * 0.06, 0.02 * s, -s * 0.035);
    c.lit.add(plank(0.62, 2.7, 0.62, { taper: 0.08, rough: 0.03, seed: 11 + s, rows: 3 }), m, C.stone, { tint: footTint(y, y + 1.2, C.moss, 0.5) });
    c.lit.add(plank(0.8, 0.15, 0.8, { rough: 0.02, seed: 21 + s }), at(m, 0, 2.68, 0), C.stone);
    c.lit.add(new THREE.ConeGeometry(0.5, 0.5, 4), at(m, 0, 3.07, 0, Math.PI / 4), C.stone);
    c.clear.push({ x: x + s * half, z, r: 0.6 });
  }
  // The arch: two pointed ribs joined by struts, a spear on top, a lantern below.
  const top = y + 2.55, apex = [x + 0.06, top + 1.1, z];
  for (const drop of [0, 0.26]) {
    for (const s of [-1, 1]) {
      c.lit.add(tube([[x + s * 1.22, top - drop * 0.4, z], [x + s * 1.02, top + 0.5 - drop, z], [x + s * 0.55, top + 0.9 - drop, z], [apex[0], apex[1] - drop, z]], 0.03, 5, 8), null, C.iron);
    }
  }
  for (const [u, s] of [[0.3, -1], [0.62, -1], [0.3, 1], [0.62, 1]]) c.lit.add(new THREE.BoxGeometry(0.022, 0.3, 0.022), place(x + s * lerp(1.1, 0.25, u), top + lerp(0.3, 0.92, u), z, 0, 0, s * 0.5), C.iron);
  c.lit.add(new THREE.ConeGeometry(0.05, 0.34, 4), place(apex[0], apex[1] + 0.2, z), C.iron);
  lantern(c, apex[0], apex[1] - 0.3, z + 0.02, { swing: 0.04 });

  // A leaf, hinged at the local origin and reaching along +X: bars that rise towards the middle.
  const leaf = (m, w) => {
    const barH = (lx) => 1.75 + 0.5 * (lx / w) ** 1.5;
    for (const [lx, hgt] of [[0.02, barH(0) + 0.1], [w, barH(w) + 0.1]]) c.lit.add(new THREE.BoxGeometry(0.045, hgt, 0.045), at(m, lx, 0.15 + hgt / 2, 0), C.iron);
    for (const ry of [0.2, 1.02]) c.lit.add(new THREE.BoxGeometry(w, 0.04, 0.03), at(m, w / 2, ry, 0), C.iron);
    c.lit.add(new THREE.BoxGeometry(Math.hypot(w, 0.5), 0.04, 0.03), at(m, w / 2, 1.75 + 0.25 + 0.12, 0, 0, 0, Math.atan2(0.5, w)), C.iron);
    c.lit.add(new THREE.BoxGeometry(Math.hypot(w, 0.82), 0.022, 0.02), at(m, w / 2, 0.61, 0.01, 0, 0, Math.atan2(0.82, w)), C.iron);
    c.lit.add(new THREE.TorusGeometry(0.12, 0.014, 4, 10), at(m, w * 0.5, 1.4, 0), C.iron);
    for (let i = 1; i <= 5; i++) {
      const lx = (i / 6) * w;
      ironBar(c, at(m, 0, 0.2, 0), barH(lx) + 0.05, lx);
    }
  };
  leaf(place(x - half + 0.3, y, z + 0.05, -0.95, 0, 0), 1.08); // swung open towards the lane
  leaf(place(x + half - 0.3, y - 0.03, z + 0.03, Math.PI + 0.28, 0, 0.07), 1.08); // hanging off its top hinge
}

// ---------------------------------------------------------------- fences

/** A picket fence from (x0, z0) to (x1, z1): leaning posts, sagging rails, slats missing or askew. */
export function fence(c, rand, x0, z0, x1, z1, { height = 1.05, gone = 0.3, color = C.woodPale } = {}) {
  const len = Math.hypot(x1 - x0, z1 - z0), yaw = Math.atan2(-(z1 - z0), x1 - x0);
  const n = Math.max(1, Math.round(len / 1.7));
  const fx = Math.sin(yaw), fz = Math.cos(yaw); // the fence's front, towards the camera
  const picket = (h) => slab([[-0.045, 0], [0.045, 0], [0.045, h - 0.09], [0, h], [-0.045, h - 0.09]], 0.022);
  for (let i = 0; i <= n; i++) {
    const t = i / n, px = lerp(x0, x1, t), pz = lerp(z0, z1, t), y = heightAt(px, pz);
    c.lit.add(plank(0.1, height + 0.3, 0.1, { lean: rand.range(-0.07, 0.07), leanZ: rand.range(-0.05, 0.05), rough: 0.008, seed: i + 1, taper: 0.15 }), place(px, y - 0.2, pz, yaw), color, { tint: footTint(y, y + 0.5, C.woodDark, 0.7) });
    if (i === n) break;
    const qx = lerp(x0, x1, (i + 1) / n), qz = lerp(z0, z1, (i + 1) / n), y1 = heightAt(qx, qz);
    const span = len / n, mx = (px + qx) / 2, mz = (pz + qz) / 2, my = (y + y1) / 2, slope = Math.atan2(y1 - y, span);
    const broken = rand() < 0.16;
    for (const ry of [0.3, 0.78]) {
      if (broken && ry > 0.5) {
        // The top rail has come away at one end and hangs to the ground.
        c.lit.add(plank(0.03, span * 0.8, 0.07, { rough: 0.004 }), place(px + fx * 0.05, y + ry * height, pz + fz * 0.05, yaw, 0, -Math.PI / 2 - 0.6), color);
      } else c.lit.add(new THREE.BoxGeometry(span, 0.07, 0.03), place(mx + fx * 0.05, my + ry * height + rand.range(-0.02, 0.02), mz + fz * 0.05, yaw, 0, slope + rand.range(-0.03, 0.03)), color);
    }
    const slats = Math.floor(span / 0.19);
    for (let k = 1; k < slats; k++) {
      if (rand() < gone || (broken && rand() < 0.6)) continue;
      const u = k / slats, sx = lerp(px, qx, u), sz = lerp(pz, qz, u), sy = lerp(y, y1, u);
      const askew = rand() < 0.1 ? rand.range(-0.45, 0.45) : rand.range(-0.06, 0.06);
      const h = height * rand.range(0.84, 1.08), shade = rand.range(0.72, 1.05);
      c.lit.add(picket(h), place(sx + fx * 0.075, sy + 0.04 + (Math.abs(askew) > 0.1 ? 0.1 : 0), sz + fz * 0.075, yaw, 0, askew), color, { tint: (v, col) => col.multiplyScalar(shade) });
    }
    if (rand() < 0.3) c.lit.add(picket(height), place(mx + rand.range(-0.4, 0.4), my + 0.03, mz + 0.5, yaw + rand.range(-0.5, 0.5), -Math.PI / 2 + 0.05, 0), color); // one lying in the dirt
  }
}

/** Where the field gates stand across the lane, |x| (the walk ends at ±14). */
export const GATE_X = 14.3;

/**
 * A field gate shut across the lane at x, seen from the lane side `side` (+1: the lane is at
 * smaller x): two heavy posts just off the lane, five rails and a diagonal brace between them,
 * the gate sagging on its hinges, and a short run of broken fence beyond each post.
 */
export function fieldGate(c, rand, x, side) {
  const z0 = -1.55, z1 = 1.55, front = -side; // the face towards the lane
  for (const z of [z0, z1]) {
    const y = heightAt(x, z);
    c.lit.add(plank(0.16, 1.75, 0.16, { lean: rand.range(-0.05, 0.05), leanZ: rand.range(-0.04, 0.04), rough: 0.01, seed: z > 0 ? 3 : 4, taper: 0.12 }), place(x, y - 0.3, z, Math.PI / 2), C.woodDark, { tint: footTint(y, y + 0.6, C.earth, 0.7) });
    for (let i = 0; i < 2; i++) stone(c, rand, x + rand.range(-0.25, 0.25), z + rand.range(-0.2, 0.2), rand.range(0.07, 0.11));
    c.clear.push({ x, z, r: 0.3 });
  }
  // The gate: rails between the posts, sagging towards the far end, and a brace from the low
  // hinge corner to the high latch corner (the way a real field gate is built).
  const y = heightAt(x, 0), span = z1 - z0 - 0.2, sag = 0.07;
  const gx = x + front * 0.11;
  for (let i = 0; i < 5; i++) {
    const ry = 0.22 + i * 0.2 + rand.range(-0.015, 0.015);
    c.lit.add(new THREE.BoxGeometry(0.035, 0.085, span), place(gx, y + ry - sag / 2, 0, 0, sag / span + rand.range(-0.01, 0.01), 0), C.woodPale, { tint: (v, col) => col.multiplyScalar(0.78 + 0.05 * i) });
  }
  for (const z of [z0 + 0.15, z1 - 0.15]) c.lit.add(new THREE.BoxGeometry(0.04, 0.95, 0.09), place(gx, y + 0.6 - (z > 0 ? sag : 0), z, 0, 0, 0), C.wood); // stiles
  const brace = Math.hypot(span - 0.2, 0.75);
  c.lit.add(new THREE.BoxGeometry(0.03, brace, 0.08), place(gx + front * 0.03, y + 0.6 - sag / 2, 0, 0, side * Math.atan2(span - 0.2, 0.75), 0), C.wood);
  // Broken fence running on beyond the posts, front and back, so the gate is part of a line.
  fence(c, rand, x, z1 + 0.15, x + side * 0.4, 3.4, { height: 0.9, gone: 0.45, color: C.woodDark });
  fence(c, rand, x + side * 0.3, -4.2, x, z0 - 0.15, { height: 0.95, gone: 0.35, color: C.woodPale });
  weeds(c, rand, x - side * 0.3, z1 + 0.1, { n: 5, h: 0.6 });
}

// ---------------------------------------------------------------- harvest

/** A round bale lying on its side (its end turned `yaw` from the camera) or a block bale. */
export function bale(c, rand, x, z, { round = true, yaw = 0.5, y = heightAt(x, z), roll = 0 } = {}) {
  if (round) {
    const R = 0.62, g = new THREE.CylinderGeometry(R, R, 1.15, 14, 1);
    const pos = g.attributes.position, colour = new Float32Array(pos.count * 3), col = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const rr = Math.hypot(pos.getX(i), pos.getZ(i)) / R;
      col.copy(C.woodDark).lerp(C.straw, 0.25 + 0.75 * rr).multiplyScalar(0.82 + 0.18 * Math.sin(i * 12.9));
      colour[i * 3] = col.r, colour[i * 3 + 1] = col.g, colour[i * 3 + 2] = col.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(colour, 3));
    c.lit.add(g, place(x, y + R * 0.96, z, yaw, Math.PI / 2, 0), null, { tint: footTint(y, y + 0.5, C.earth, 0.5) });
    for (let i = 0; i < 22; i++) {
      const a = rand.range(0, Math.PI), s = rand.range(-0.5, 0.5);
      c.strands.blade(x + Math.cos(a) * R * 0.95 * Math.cos(yaw) + s * Math.sin(yaw), y + R * 0.96 + Math.sin(a) * R * 0.95, z + 0.3 + s * 0.4, rand.range(-0.1, 0.1), rand.range(0.03, 0.14), 0, 0.02, C.stubble, C.straw, 0.008);
    }
    c.clear.push({ x, z, r: 0.85 });
    return;
  }
  // A block bale: a lumpy box whose sides are streaked along the stalks and whose cut ends are
  // darker, two twines round it, and loose straw sticking out everywhere.
  const m = place(x, y, z, yaw, 0, roll);
  const W = 1.05, H = 0.46, D = 0.52;
  const g = new THREE.BoxGeometry(W, H, D, 6, 3, 3).translate(0, H / 2, 0);
  // Each flake (a slice across the bale) its own shade, the gaps between them darker.
  const flakes = Array.from({ length: 7 }, () => rand.range(0.72, 1));
  const pos = g.attributes.position, nrm = g.attributes.normal, colour = new Float32Array(pos.count * 3), col = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i), pz = pos.getZ(i);
    const end = Math.abs(nrm.getX(i)) > 0.5;
    const k = Math.round((px / W + 0.5) * 6), gap = Math.abs(nrm.getX(i)) < 0.5 && k > 0 && k < 6 ? 0.8 : 1;
    col.copy(C.straw).lerp(C.stubble, 0.45 + 0.25 * Math.sin(px * 13 + pz * 7) ** 2).multiplyScalar(0.85 * flakes[k] * gap * (end ? 0.6 : 1));
    colour[i * 3] = col.r, colour[i * 3 + 1] = col.g, colour[i * 3 + 2] = col.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(colour, 3));
  // Bulging a little between the twines, the flakes knocked out of line.
  warp(g, (v) => {
    const bulge = 1 + 0.06 * Math.sin(Math.PI * Math.min(1, Math.max(0, v.y / H)));
    v.z *= bulge;
    v.y += 0.012 * Math.sin(v.x * 23 + 1);
  });
  c.lit.add(roughen(g, 0.026, rand.int(1, 99)), m, null, { tint: footTint(y, y + 0.35, C.earth, 0.5) });
  for (const lx of [-0.3, 0.3]) c.lit.add(new THREE.BoxGeometry(0.02, H + 0.04, D + 0.04), at(m, lx, H / 2, 0), C.rope.clone().multiplyScalar(0.55));
  const world = (lx, ly, lz) => new THREE.Vector3(lx, ly, lz).applyMatrix4(m);
  for (let i = 0; i < 26; i++) {
    // Stalk ends poking out of the top edge, the front and the cut ends.
    const side = i % 3, p = side === 0 ? world(rand.range(-0.5, 0.5), H - 0.02, rand.range(-0.2, 0.26)) : side === 1 ? world(rand.range(-0.5, 0.5), rand.range(0.05, H - 0.05), D / 2) : world(rand.sign() * W / 2, rand.range(0.05, H - 0.05), rand.range(-0.22, 0.22));
    const tx = rand.range(-0.1, 0.1), ty = side === 0 ? rand.range(0.03, 0.12) : rand.range(-0.08, 0.06);
    c.strands.blade(p.x, p.y, p.z + 0.01, tx, ty, 0, 0.018, C.stubble, C.straw, 0.006);
  }
  c.clear.push({ x, z, r: 0.7 });
}

/** A corn shock: stalks stood up together and tied, splaying out above the knot. */
export function shock(c, rand, x, z, h = 1.9) {
  const y = heightAt(x, z);
  const shade = rand.range(0.7, 0.95);
  const a = C.stubble.clone().multiplyScalar(shade * 0.7), b = C.straw.clone().multiplyScalar(shade);
  for (let i = 0; i < 18; i++) {
    const ang = (i / 18) * TAU, bx = Math.cos(ang) * 0.5 * rand.range(0.7, 1), bz = Math.sin(ang) * 0.35;
    const tx = -bx * rand.range(0.5, 1.1) + rand.range(-0.15, 0.15);
    c.strands.stalk(x + bx, y - 0.02, z + bz, -bx * 0.86, h * 0.64, tx, h * rand.range(0.85, 1.08), 0.075, a, b, 0.03);
  }
  c.lit.add(new THREE.TorusGeometry(0.11, 0.022, 4, 8), place(x, y + h * 0.64, z + 0.02, 0, Math.PI / 2 - 0.2, 0, [1, 1, 0.7]), C.rope);
  c.clear.push({ x, z, r: 0.6 });
}

/** A clump of dry weeds with seed heads; `dark` ones are foreground silhouettes. */
export function weeds(c, rand, x, z, { n = 7, h = 0.8, color = C.weed, tip = C.stubble, spread = 0.3 } = {}) {
  for (let i = 0; i < n; i++) {
    const px = x + rand.range(-spread, spread), pz = z + rand.range(-spread * 0.6, spread * 0.6), y = heightAt(px, pz);
    const hh = h * rand.range(0.55, 1.1), bend = rand.range(-0.35, 0.35) * hh;
    const sway = 0.06 * hh;
    c.strands.stalk(px, y - 0.02, pz, bend * 0.35, hh * 0.6, bend, hh, 0.03, color, color, sway);
    if (rand() < 0.7) {
      // A seed head: three short blades at the tip.
      for (let k = -1; k <= 1; k++) c.strands.blade(px + bend, y + hh - 0.03, pz, k * 0.035, 0.1, 0, 0.022, color, tip, sway);
    }
    if (rand() < 0.5) c.strands.blade(px + bend * 0.2, y + hh * 0.3, pz, rand.sign() * hh * 0.25, hh * 0.18, 0, 0.03, color, color, sway * 0.4);
  }
}

/** A farm cart with a wheel off, tipped towards the lane, its lantern still burning. */
function cart(c, rand, x, z, yaw) {
  const y = heightAt(x, z);
  const m = place(x, y - 0.16, z, yaw, 0.3, 0.03);
  const world = (lx, ly, lz) => new THREE.Vector3(lx, ly, lz).applyMatrix4(m);
  c.lit.add(plank(2.0, 0.09, 1.08, { rough: 0.012, seed: 3 }), at(m, 0, 0.6, 0), C.wood);
  for (const s of [-1, 1]) c.lit.add(plank(s < 0 ? 2.0 : 1.3, 0.34, 0.045, { leanZ: s * 0.22, rough: 0.012, seed: 5 + s, taper: -0.03 }), at(m, s < 0 ? 0 : -0.35, 0.66, s * 0.52), C.wood);
  c.lit.add(plank(0.045, 0.3, 1.04, { rough: 0.01, seed: 9 }), at(m, -0.98, 0.66, 0), C.wood);
  c.lit.add(new THREE.CylinderGeometry(0.045, 0.045, 1.45, 5), at(m, -0.15, 0.5, 0, 0, Math.PI / 2, 0), C.woodDark);
  const wheel = (wm, sweep, spokes) => {
    c.lit.add(new THREE.TorusGeometry(0.5, 0.05, 5, 14, sweep), wm.clone(), C.woodDark);
    c.lit.add(new THREE.CylinderGeometry(0.095, 0.095, 0.17, 7), at(wm, 0, 0, 0, 0, Math.PI / 2, 0), C.woodDark);
    for (const k of spokes) c.lit.add(new THREE.BoxGeometry(0.04, 0.46, 0.04), at(wm, 0, 0, 0, 0, 0, (k * Math.PI) / 4).multiply(place(0, 0.26, 0)), C.wood);
  };
  wheel(at(m, -0.15, 0.5, -0.68, 0, 0, 0.3), TAU, [0, 1, 2, 3, 4, 5, 6, 7]);
  // The other wheel lies where it fell, a bite out of its rim.
  wheel(place(x + 0.7, heightAt(x + 0.7, z + 1.35) + 0.07, z + 1.35, 0.3, -Math.PI / 2 + 0.1, 0.4), 4.9, [0, 1, 2, 4, 5]);
  for (const s of [-1, 1]) {
    const a = world(0.95, 0.58, s * 0.4), b = world(2.0, 0.52, s * 0.44), e = world(3.0, 0.28 + s * 0.05, s * 0.5);
    e.y = heightAt(e.x, e.z) + 0.04;
    c.lit.add(tube([a, b, e], [0.04, 0.036, 0.028], 5, 6), null, C.wood);
  }
  // A crooked stick at the back with the lantern on it.
  const foot = world(-0.92, 0.62, -0.42), hook = foot.clone().add(new THREE.Vector3(0.34, 1.2, 0.06));
  c.lit.add(tube([foot, foot.clone().add(new THREE.Vector3(-0.08, 0.7, 0)), foot.clone().add(new THREE.Vector3(0.05, 1.22, 0.03)), hook], [0.035, 0.03, 0.026, 0.018], 5, 8), null, C.woodDark);
  lantern(c, hook.x, hook.y - 0.02, hook.z, { swing: 0.035 });
  // Its load.
  for (const [lx, lz, r] of [[0.2, 0.18, 0.23], [-0.35, -0.12, 0.27], [0.62, -0.2, 0.19]]) {
    const p = world(lx, 0.65, lz);
    pumpkin(c, rand, p.x, p.z, r, { y: p.y, color: lx < 0 ? C.pumpkinPale : C.pumpkin });
  }
  c.clear.push({ x, z, r: 1.6 });
}

// ---------------------------------------------------------------- the whole field

/**
 * The scarecrow pole's cross, in metres above the ground at its foot (PLACES.pole): the
 * crossbar's height at its left end, and the box (x from the foot, y) round the bar, the rope
 * ends with their straw tips and the coat scrap under it, and the crow on top.
 */
export const POLE = { bar: 3.1, cross: { x: [-1.15, 1.07], y: [2.74, 4.1] } };

/** Where the cast stands and where the light sources are, for the stage. */
export const PLACES = {
  pole: [-3.7, -3.2],
  tree: [4.7, -4.3],
  gate: [-13.4, -6.0],
};

/** Builds every prop into the collectors (see the top of the file). */
export function buildProps(c) {
  const rand = rng(1031);

  // Centre stage: the pole on the left of the line-up (the moon sits behind it), the tree on
  // the right, and nothing tall between them.
  scarecrowPole(c, rand, PLACES.pole[0], PLACES.pole[1]);
  reachingTree(c, PLACES.tree[0], PLACES.tree[1]);
  shock(c, rand, -1.5, -10.2, 2.0);
  shock(c, rand, 2.2, -11.2, 1.9);
  shock(c, rand, -7.0, -8.4, 1.8);
  shock(c, rand, 9.4, -10.0, 2.0);
  shock(c, rand, 16.5, -9.4, 1.9);

  // In front of the lane, framing the line-up: a carved pumpkin and weeds on the left, a
  // lantern post on the right. They light the cast from both sides. The post stands right of
  // the gallery's card edge and its lantern hangs outwards, so it is never half cut by the card
  // and never wipes across the hero in the stroll.
  pumpkin(c, rand, -2.25, 1.95, 0.32, { face: 0, yaw: 0.5, power: 1.1 });
  pumpkin(c, rand, -2.95, 2.45, 0.19, { color: C.pumpkinRust });
  weeds(c, rand, -3.2, 2.9, { n: 8, h: 0.95 });
  lanternPost(c, rand, 3.4, 1.95, 1, { h: 2.05, color: C.iron, power: 1.15 });
  weeds(c, rand, 3.0, 2.8, { n: 6, h: 0.75 });
  stone(c, rand, 2.2, 2.7, 0.16, C.stone.clone().lerp(C.earth, 0.6));

  // Along the back edge of the lane, left to right.
  lanternPost(c, rand, -8.7, -1.95, 1);
  pumpkin(c, rand, -5.9, -2.3, 0.33, { face: 1, yaw: 0.25 });
  pumpkin(c, rand, -6.6, -2.7, 0.24, { color: C.pumpkinPale });
  pumpkin(c, rand, -5.2, -2.9, 0.2);
  pumpkin(c, rand, 1.55, -2.25, 0.22, { color: C.pumpkinGhost });
  pumpkin(c, rand, 7.4, -2.5, 0.4, { face: 2, yaw: -0.3 });
  pumpkin(c, rand, 6.6, -2.2, 0.22);
  pumpkin(c, rand, 8.2, -3.0, 0.27, { color: C.pumpkinPale });
  pumpkin(c, rand, 7.0, -3.3, 0.18, { color: C.pumpkinGhost });
  lanternPost(c, rand, 11.0, -1.95, -1);
  for (let i = 0; i < 26; i++) {
    const x = rand.range(-20, 20), back = rand() < 0.6;
    stone(c, rand, x, back ? rand.range(-2.6, -1.75) : rand.range(1.75, 2.6), rand.range(0.05, 0.12), back ? C.stone : C.stone.clone().lerp(C.earth, 0.65));
  }

  // The harvest, right of the tree: bales, the cart, a fence with crows' company gone.
  bale(c, rand, 9.3, -5.2, { yaw: 0.55 });
  bale(c, rand, 10.9, -5.6, { round: false, yaw: 0.15 });
  bale(c, rand, 11.2, -5.5, { round: false, yaw: -0.25, y: heightAt(11, -5.5) + 0.45, roll: 0.06 });
  bale(c, rand, 12.1, -5.0, { round: false, yaw: 0.5 });
  cart(c, rand, 15.0, -4.4, 0.32);
  fence(c, rand, 6.2, -7.6, 13.4, -7.2);
  fence(c, rand, 16.6, -6.9, 25, -6.3, { gone: 0.4 });
  fence(c, rand, -8.6, -7.9, -5.0, -7.7, { gone: 0.45 });
  crow(c, 9.85, heightAt(9.85, -7.4) + 1.12, -7.4, Math.PI * 0.9);
  deadTree(c, rng(91), 19.5, -5.6, 5.2, { lean: -0.12, girth: 0.24 });

  // The churchyard, left: wall, gate, graves on the mound behind, a few that never made it in.
  const [gx, gz] = PLACES.gate;
  gate(c, rand, gx, gz);
  wall(c, rand, -26.5, gx - 1.75, gz);
  wall(c, rand, gx + 1.75, -8.6, gz, { crumbleAt: "right" });
  const graves = [
    [-11.0, -3.7, "round", 0.62, 0.95], [-16.4, -4.1, "gothic", 0.6, 1.15], [-18.6, -3.0, "broken", 0.6, 0.8], [-21.5, -4.2, "shouldered", 0.66, 1.0],
    [-10.2, -8.9, "gothic", 0.8, 1.5], [-12.1, -10.2, "round", 0.85, 1.35], [-15.2, -8.6, "shouldered", 0.8, 1.4], [-16.9, -10.8, "round", 0.9, 1.5],
    [-18.8, -8.8, "broken", 0.8, 1.1], [-20.6, -10.4, "gothic", 0.9, 1.7], [-22.8, -8.4, "round", 0.8, 1.3], [-24.6, -10.9, "shouldered", 0.9, 1.5],
  ];
  for (const [x, z, kind, w, h] of graves) headstone(c, rand, x, z, kind, w, h);
  obelisk(c, rand, -13.8, -9.4, 1.9);
  crow(c, -11.02, heightAt(-11, -3.7) + 0.83, -3.7, 0.2);
  deadTree(c, rng(57), -9.6, -9.6, 4.4, { lean: 0.18, girth: 0.2 });
  // Somebody is watching from the dark: two pairs of eyes in the hedge at the back of the field.
  for (const [x, y, z, size, phase] of [[-6.6, heightAt(-6.6, -14.6) + 0.32, -14.85, 0.09, 0.62], [12.4, heightAt(12.4, -14.6) + 0.28, -14.85, 0.08, 0.13]]) {
    for (const s of [-1, 1]) glint(c, GLINT.eyes, x + s * size * 1.6, y, z, size, P.glow.eyes, { strength: 0.75, phase });
  }
  deadTree(c, rng(23), -23.5, -7.4, 5.5, { lean: 0.1, girth: 0.26 });

  // The ends of the lane: a field gate shut across each, leaning on its posts, so the walk ends
  // at something (the hero stops 0.8 m short of it).
  fieldGate(c, rng(301), GATE_X, 1); // own seeds, so the props after them keep their looks
  fieldGate(c, rng(302), -GATE_X, -1);

  // The near edge: dark shapes that slide past the camera and close the ends of the strip.
  headstone(c, rand, -16.6, 3.1, "round", 0.75, 1.0, { color: C.earth, tilt: [0.1, -0.16] });
  headstone(c, rand, -9.8, 2.7, "broken", 0.5, 0.42, { color: C.earth });
  deadTree(c, rng(7), 18.6, 3.2, 6.5, { lean: -0.2, girth: 0.3, color: C.iron, depth: 3 });
  deadTree(c, rng(12), -20.5, 3.6, 5.5, { lean: 0.22, girth: 0.26, color: C.iron, depth: 3 });
  fence(c, rand, 4.6, 3.3, 6.4, 3.45, { height: 0.36, gone: 0.5, color: C.woodDark });
  fence(c, rand, -14.6, 3.6, -12.6, 3.4, { height: 0.36, gone: 0.5, color: C.woodDark });
  pumpkin(c, rand, 9.2, 2.5, 0.26, { color: C.pumpkinRust });
  pumpkin(c, rand, -7.1, 2.9, 0.22, { color: C.pumpkinRust });
  for (const x of [-18.4, -12.6, -6.3, 5.6, 8.6, 12.7, 15.9, 21]) weeds(c, rand, x + rand.range(-0.4, 0.4), rand.range(2.7, 3.6), { n: rand.int(5, 9), h: rand.range(0.6, 1.0) });
  // Paler weeds and tufts out in the field.
  for (const [x, z] of [[-4.6, -5.6], [0.8, -6.3], [3.0, -8.2], [-1.9, -4.4], [6.4, -5.9], [13.0, -8.6], [-7.6, -4.6], [-12.4, -3.4], [17.6, -3.2]]) weeds(c, rand, x, z, { n: 6, h: 0.7, color: C.stubble.clone().multiplyScalar(0.55), tip: C.straw });
}
