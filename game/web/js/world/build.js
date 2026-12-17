// Building blocks for the stage's hand-made geometry: a seeded random source, crooked
// primitives (planks, posts, tapered tubes, slabs cut from an outline), and two collectors that
// turn hundreds of small parts into a handful of draw calls:
//
//   Batch    whole geometries, coloured per vertex, merged per x-chunk (so the camera and the
//            shadow pass can cull the parts of the stage they do not see)
//   Strands  loose triangles and quads for straw, stubble, weeds and rags
//
// Every vertex carries `color` and `aSway` (how far the wind moves it in metres, and a phase);
// world/shading.js reads both.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export const clamp01 = (t) => Math.min(1, Math.max(0, t));
export const lerp = (a, b, t) => a + (b - a) * t;
/** Smoothstep of t in 0..1. */
export const smooth = (t) => {
  t = clamp01(t);
  return t * t * (3 - 2 * t);
};

/** A seeded random source (mulberry32): r() in 0..1, r.range(a, b), r.int(a, b), r.pick(list), r.sign(). */
export function rng(seed) {
  let a = seed >>> 0;
  const r = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (lo, hi) => lo + (hi - lo) * r();
  r.int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  r.pick = (list) => list[Math.floor(r() * list.length)];
  r.sign = () => (r() < 0.5 ? -1 : 1);
  return r;
}

/** A matrix for a prop: position, then yaw (about Y), pitch (X) and roll (Z) in radians, then scale. */
export function place(x, y, z, yaw = 0, pitch = 0, roll = 0, scale = 1) {
  const s = typeof scale === "number" ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(scale[0], scale[1], scale[2]);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, "YXZ"));
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, s);
}

const _v = new THREE.Vector3();
const _c = new THREE.Color();

/** Move every vertex with fn(v) and rebuild the normals. */
export function warp(geometry, fn) {
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    fn(_v.fromBufferAttribute(pos, i));
    pos.setXYZ(i, _v.x, _v.y, _v.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

// A repeatable offset in -1..1 from a position, so the copies of a corner that a box keeps
// for each face move together and the faces stay joined.
function jitter(x, y, z, seed) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
  return (n - Math.floor(n)) * 2 - 1;
}

/** Knock a geometry's corners about by up to `amount` metres (joined faces stay joined). */
export function roughen(geometry, amount, seed = 1) {
  return warp(geometry, (v) => {
    const { x, y, z } = v;
    v.x += amount * jitter(x, y, z, seed);
    v.y += amount * jitter(y, z, x, seed + 7);
    v.z += amount * jitter(z, x, y, seed + 3);
  });
}

/**
 * A crooked plank or block standing on y = 0: w x h x d, narrowing by `taper` towards the top,
 * leaning by `lean`/`leanZ` (metres per metre of height), bowed sideways by `bow`, twisted by
 * `twist` radians, its corners knocked about by `rough` metres.
 */
export function plank(w, h, d, { taper = 0, lean = 0, leanZ = 0, bow = 0, twist = 0, rough = 0, seed = 1, rows = 1 } = {}) {
  const g = new THREE.BoxGeometry(w, h, d, 1, rows, 1);
  g.translate(0, h / 2, 0);
  return warp(g, (v) => {
    const t = v.y / h;
    const s = 1 - taper * t;
    let x = v.x * s, z = v.z * s;
    if (twist) {
      const a = twist * t, c = Math.cos(a), sn = Math.sin(a);
      [x, z] = [x * c - z * sn, x * sn + z * c];
    }
    if (rough) {
      x += rough * jitter(v.x, v.y, v.z, seed);
      z += rough * jitter(v.z, v.x, v.y, seed + 3);
      v.y += rough * 0.6 * jitter(v.y, v.z, v.x, seed + 7) * (t > 0.01 ? 1 : 0);
    }
    v.x = x + lean * v.y + bow * Math.sin(Math.PI * t);
    v.z = z + leanZ * v.y;
  });
}

/** A round post standing on y = 0 (closed at both ends), bent by bend(t) → [dx, dz]. */
export function post(h, r0, r1, { radial = 6, rows = 4, bend } = {}) {
  const g = new THREE.CylinderGeometry(r1, r0, h, radial, rows);
  g.translate(0, h / 2, 0);
  if (!bend) return g;
  return warp(g, (v) => {
    const [dx, dz] = bend(v.y / h);
    v.x += dx;
    v.z += dz;
  });
}

function sample(list, u) {
  const f = clamp01(u) * (list.length - 1);
  const i = Math.min(list.length - 2, Math.floor(f));
  return lerp(list[i], list[i + 1], f - i);
}

/**
 * A tube along a spline through `points` whose radius follows `radius` (a number, a list
 * spread evenly along the length, or a function of 0..1). The ends are open: taper them to
 * nothing or bury them. `geometry.userData.curve` is the spline.
 */
export function tube(points, radius, radial = 6, segments) {
  const pts = points.map((p) => (p.isVector3 ? p : new THREE.Vector3(p[0], p[1], p[2])));
  const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal");
  const segs = segments ?? Math.max(2, (pts.length - 1) * 3);
  const g = new THREE.TubeGeometry(curve, segs, 1, radial, false);
  const pos = g.attributes.position;
  const centre = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    curve.getPointAt(u, centre);
    const r = typeof radius === "function" ? radius(u) : Array.isArray(radius) ? sample(radius, u) : radius;
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      _v.fromBufferAttribute(pos, k).sub(centre).multiplyScalar(r).add(centre);
      pos.setXYZ(k, _v.x, _v.y, _v.z);
    }
  }
  g.userData.curve = curve;
  return g;
}

/** A flat-faced slab: the outline [[x, y], ...] in the XY plane, `depth` thick, centred on z = 0. */
export function slab(outline, depth) {
  const contour = outline.map(([x, y]) => new THREE.Vector2(x, y));
  if (THREE.ShapeUtils.isClockWise(contour)) contour.reverse();
  const h = depth / 2;
  const p = [];
  const push = (a, z) => p.push(a.x, a.y, z);
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) {
    let a = contour[i], b = contour[j];
    const c = contour[k];
    if ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0) [a, b] = [b, a];
    push(a, h), push(b, h), push(c, h);
    push(a, -h), push(c, -h), push(b, -h);
  }
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i], b = contour[(i + 1) % contour.length];
    push(a, h), push(a, -h), push(b, -h);
    push(a, h), push(b, -h), push(b, h);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return g;
}

/** A tint that darkens (or recolours) towards the foot: full `low` at y0, none at y1. */
export function footTint(y0, y1, low, amount = 1) {
  return (v, c) => c.lerp(low, amount * (1 - smooth((v.y - y0) / (y1 - y0))));
}

const X_CHUNK = 6; // metres per chunk along the strip (12 drew a whole extra chunk for a sliver at the edge of the view)

/**
 * Collects geometries for one material. add() takes the geometry over (pass a clone to reuse
 * one), moves it by `matrix`, and paints it `color` (null keeps the geometry's own `color`
 * attribute); `tint(worldVertex, colour)` can vary that per vertex and `sway` (a number or a function of the world vertex) says how far the wind
 * moves it. build() returns one merged geometry per x-chunk.
 */
export class Batch {
  constructor({ chunked = true } = {}) {
    this.chunked = chunked;
    this.chunks = new Map();
    this.triangles = 0;
  }

  add(geometry, matrix, color, { tint, sway = 0, phase } = {}) {
    const g = geometry;
    if (g.attributes.uv) g.deleteAttribute("uv");
    if (!g.attributes.normal) g.computeVertexNormals();
    if (matrix) g.applyMatrix4(matrix);
    const pos = g.attributes.position, n = pos.count;
    const col = new Float32Array(n * 3), sw = new Float32Array(n * 2);
    const own = color ? null : g.attributes.color; // color = null: the geometry brings its own
    for (let i = 0; i < n; i++) {
      _v.fromBufferAttribute(pos, i);
      if (own) _c.fromBufferAttribute(own, i);
      else _c.copy(color);
      if (tint) tint(_v, _c);
      col[i * 3] = _c.r, col[i * 3 + 1] = _c.g, col[i * 3 + 2] = _c.b;
      sw[i * 2] = typeof sway === "function" ? sway(_v) : sway;
      sw[i * 2 + 1] = phase ?? windPhase(_v.x, _v.z);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("aSway", new THREE.BufferAttribute(sw, 2));
    if (!g.index) g.setIndex(Array.from({ length: n }, (_, i) => i));
    g.userData = {};
    let key = 0;
    if (this.chunked) {
      g.computeBoundingBox();
      key = Math.floor((g.boundingBox.min.x + g.boundingBox.max.x) / 2 / X_CHUNK);
    }
    if (!this.chunks.has(key)) this.chunks.set(key, []);
    this.chunks.get(key).push(g);
    this.triangles += g.index.count / 3;
    return this;
  }

  /** The merged geometries (one per chunk, left to right); the parts are freed. */
  build() {
    const out = [];
    for (const key of [...this.chunks.keys()].sort((a, b) => a - b)) {
      const parts = this.chunks.get(key);
      const merged = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      out.push(merged);
    }
    this.chunks.clear();
    return out;
  }
}

/** The wind's phase at a place: neighbours move together, the far end of the field a beat later. */
export function windPhase(x, z) {
  return x * 0.35 + z * 0.2;
}

/**
 * Loose triangles for straw, stubble, weeds and rags. Blades face the camera side (+Z) and are
 * lit as if they pointed up, like the ground they grow from, so a tuft reads as one soft shape.
 */
export class Strands {
  constructor() {
    this.p = [];
    this.n = [];
    this.c = [];
    this.s = [];
  }

  get triangles() {
    return this.p.length / 9;
  }

  vertex(x, y, z, color, sway, nx = 0, ny = 1, nz = 0.25) {
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    this.c.push(color.r, color.g, color.b);
    this.s.push(sway, windPhase(x, z));
  }

  /** One blade from a base point to base + tip, `width` wide at the foot; the tip takes all the sway. */
  blade(x, y, z, tx, ty, tz, width, color, tipColor = color, sway = 0) {
    const w = ty < 0 ? -width / 2 : width / 2; // a hanging blade is wound the other way round
    this.vertex(x - w, y, z, color, 0);
    this.vertex(x + w, y, z, color, 0);
    this.vertex(x + tx, y + ty, z + tz, tipColor, sway);
  }

  /** A bent stalk: a quad up to the knee, then a blade to the tip. */
  stalk(x, y, z, kx, ky, tx, ty, width, color, tipColor = color, sway = 0) {
    const w = width / 2, wk = w * 0.6;
    this.vertex(x - w, y, z, color, 0);
    this.vertex(x + w, y, z, color, 0);
    this.vertex(x + kx + wk, y + ky, z, color, sway * 0.4);
    this.vertex(x - w, y, z, color, 0);
    this.vertex(x + kx + wk, y + ky, z, color, sway * 0.4);
    this.vertex(x + kx - wk, y + ky, z, color, sway * 0.4);
    this.vertex(x + kx - wk, y + ky, z, color, sway * 0.4);
    this.vertex(x + kx + wk, y + ky, z, color, sway * 0.4);
    this.vertex(x + tx, y + ty, z, tipColor, sway);
  }

  /** A four-cornered scrap (corners counter-clockwise seen from +Z), each corner [x, y, z, sway]. */
  quad(a, b, c, d, color, tipColor = color) {
    const put = (q, col) => this.vertex(q[0], q[1], q[2], col, q[3] || 0, 0, 0.6, 0.8);
    put(a, color), put(b, color), put(c, tipColor);
    put(a, color), put(c, tipColor), put(d, tipColor);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute("aSway", new THREE.Float32BufferAttribute(this.s, 2));
    this.p = this.n = this.c = this.s = null;
    return g;
  }
}
