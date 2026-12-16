// Small maths library for the animation system: vectors [x, y, z] and quaternions [x, y, z, w]
// as plain arrays, plus the easing curves the clips are written with. No dependencies, so the
// clips and the blending run (and are tested) under node.
//
// Every function that returns a vector or quaternion WRITES IT INTO ITS FIRST ARGUMENT and
// returns that array, so the per-frame code allocates nothing. `out` may be one of the inputs.
// Conventions: right-handed, Y up, angles in radians (DEG converts), quaternions rotate column
// vectors (v' = q v q*), and a positive rotation about X takes +Z toward −Y (a nod, a knee
// bending the shin back), about Y takes +Z toward +X (a turn to the character's left).

export const DEG = Math.PI / 180;
export const TAU = Math.PI * 2;

// ---- Scalars and easing -----------------------------------------------------------------------

export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a, b, t) => a + (b - a) * t;
/** Fractional part, always in 0..1 (also for negative numbers). */
export const frac = (x) => x - Math.floor(x);

/** Smoothstep on 0..1 (clamped): zero slope at both ends. */
export function smooth(t) {
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}
/** Quintic smoothstep on 0..1 (clamped): zero slope and curvature at both ends. */
export function smoother(t) {
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * t * (t * (t * 6 - 15) + 10);
}
/** 0 below a, 1 above b, smooth in between (a may be greater than b for a falling edge). */
export const smoothstep = (a, b, x) => smooth((x - a) / (b - a));
/** Slow start: accelerating (0..1). */
export function easeIn(t) {
  t = clamp01(t);
  return t * t;
}
/** Fast start, soft landing (0..1). */
export function easeOut(t) {
  t = 1 - clamp01(t);
  return 1 - t * t;
}
/** 0 → 1 that overshoots by about `k`·10% and settles back (follow-through). */
export function overshoot(t, k = 1.7) {
  t = clamp01(t) - 1;
  return 1 + t * t * ((k + 1) * t + k);
}
/** 0 → 1 → 0: rises over a..b, holds, falls over c..d (smooth). */
export function pulse(t, a, b, c, d) {
  return t < b ? smooth((t - a) / (b - a)) : t > c ? 1 - smooth((t - c) / (d - c)) : 1;
}
/** A damped wobble that starts at 1 and rings down to 0: e^(−decay·t)·cos(2π·freq·t), t ≥ 0. */
export function ring(t, freq, decay) {
  return t <= 0 ? 1 : Math.exp(-decay * t) * Math.cos(TAU * freq * t);
}
/** Smooth minimum: never above min(a, b), rounded over a width k where they cross. */
export function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
/** Smooth maximum (the mirror of smin). */
export function smax(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}
/** Bump of height 1 at phase c with half-width w on a cycle of length 1 (cosine lobe, 0 outside). */
export function bump(p, c, w) {
  let d = Math.abs(p - c) % 1;
  if (d > 0.5) d = 1 - d;
  return d >= w ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * d) / w);
}
/**
 * A curve through keys given as a flat array [t0, v0, t1, v1, ...] (t rising), eased with a
 * smoothstep between neighbours: flat at every key, exactly constant between equal keys.
 * Outside the keys it holds the first or last value.
 */
export function keyed(keys, t) {
  const n = keys.length;
  if (t <= keys[0]) return keys[1];
  for (let i = 2; i < n; i += 2) {
    if (t <= keys[i]) {
      const t0 = keys[i - 2], v0 = keys[i - 1];
      const u = (t - t0) / Math.max(1e-9, keys[i] - t0);
      return v0 + (keys[i + 1] - v0) * u * u * (3 - 2 * u);
    }
  }
  return keys[n - 1];
}
/** Cubic Hermite from p0 to p1 with end slopes m0 and m1 (per unit s), s in 0..1. */
export function hermite(p0, p1, m0, m1, s) {
  const s2 = s * s, s3 = s2 * s;
  return p0 * (2 * s3 - 3 * s2 + 1) + m0 * (s3 - 2 * s2 + s) + p1 * (3 * s2 - 2 * s3) + m1 * (s3 - s2);
}

// ---- Vectors ----------------------------------------------------------------------------------

export function vset(o, x, y, z) {
  o[0] = x; o[1] = y; o[2] = z;
  return o;
}
export function vcopy(o, a) {
  o[0] = a[0]; o[1] = a[1]; o[2] = a[2];
  return o;
}
export function vadd(o, a, b) {
  o[0] = a[0] + b[0]; o[1] = a[1] + b[1]; o[2] = a[2] + b[2];
  return o;
}
export function vsub(o, a, b) {
  o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2];
  return o;
}
export function vscale(o, a, s) {
  o[0] = a[0] * s; o[1] = a[1] * s; o[2] = a[2] * s;
  return o;
}
/** o = a + b·s */
export function vmadd(o, a, b, s) {
  o[0] = a[0] + b[0] * s; o[1] = a[1] + b[1] * s; o[2] = a[2] + b[2] * s;
  return o;
}
export function vlerp(o, a, b, t) {
  o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t;
  return o;
}
export const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vlen = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export function vcross(o, a, b) {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  o[0] = x; o[1] = y; o[2] = z;
  return o;
}
/** Unit vector along a (or +Y when a is too short to have a direction). */
export function vnorm(o, a) {
  const l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
  if (l < 1e-9) return vset(o, 0, 1, 0);
  o[0] = a[0] / l; o[1] = a[1] / l; o[2] = a[2] / l;
  return o;
}
/** o = the part of a at right angles to the unit vector n. */
export function vreject(o, a, n) {
  const d = a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
  o[0] = a[0] - n[0] * d; o[1] = a[1] - n[1] * d; o[2] = a[2] - n[2] * d;
  return o;
}

// ---- Quaternions ------------------------------------------------------------------------------

export function qset(o, x, y, z, w) {
  o[0] = x; o[1] = y; o[2] = z; o[3] = w;
  return o;
}
export function qcopy(o, a) {
  o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; o[3] = a[3];
  return o;
}
export const qident = (o) => qset(o, 0, 0, 0, 1);

/** o = a·b (apply b first, then a). */
export function qmul(o, a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = aw * bx + ax * bw + ay * bz - az * by;
  o[1] = aw * by - ax * bz + ay * bw + az * bx;
  o[2] = aw * bz + ax * by - ay * bx + az * bw;
  o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
}
/** o = a*·b: b seen from a's frame (a child's local rotation from two world rotations). */
export function qmulInv(o, a, b) {
  const ax = -a[0], ay = -a[1], az = -a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = aw * bx + ax * bw + ay * bz - az * by;
  o[1] = aw * by - ax * bz + ay * bw + az * bx;
  o[2] = aw * bz + ax * by - ay * bx + az * bw;
  o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
}
export function qconj(o, a) {
  o[0] = -a[0]; o[1] = -a[1]; o[2] = -a[2]; o[3] = a[3];
  return o;
}
/** The same rotation seen in a mirror across the YZ plane (left limb ↔ right limb). */
export function qmirror(o, a) {
  o[0] = a[0]; o[1] = -a[1]; o[2] = -a[2]; o[3] = a[3];
  return o;
}
export function qnorm(o, a) {
  const l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2] + a[3] * a[3]);
  if (l < 1e-12) return qset(o, 0, 0, 0, 1);
  o[0] = a[0] / l; o[1] = a[1] / l; o[2] = a[2] / l; o[3] = a[3] / l;
  return o;
}
export const qdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];

/** o = v turned by the unit quaternion q. */
export function qrot(o, q, v) {
  const x = q[0], y = q[1], z = q[2], w = q[3], vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  o[0] = vx + w * tx + (y * tz - z * ty);
  o[1] = vy + w * ty + (z * tx - x * tz);
  o[2] = vz + w * tz + (x * ty - y * tx);
  return o;
}
/** o = v turned by the inverse of q (a world direction seen from q's frame). */
export function qrotInv(o, q, v) {
  const x = -q[0], y = -q[1], z = -q[2], w = q[3], vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  o[0] = vx + w * tx + (y * tz - z * ty);
  o[1] = vy + w * ty + (z * tx - x * tz);
  o[2] = vz + w * tz + (x * ty - y * tx);
  return o;
}
/** Rotation by `rad` about the unit axis (x, y, z). */
export function qaxis(o, x, y, z, rad) {
  const s = Math.sin(rad / 2);
  return qset(o, x * s, y * s, z * s, Math.cos(rad / 2));
}
export const qx = (o, rad) => qset(o, Math.sin(rad / 2), 0, 0, Math.cos(rad / 2));
export const qy = (o, rad) => qset(o, 0, Math.sin(rad / 2), 0, Math.cos(rad / 2));
export const qz = (o, rad) => qset(o, 0, 0, Math.sin(rad / 2), Math.cos(rad / 2));
/** Turn (about Y), then pitch (about X), then roll (about Z), all in the turned frame: Ry·Rx·Rz. */
export function qypr(o, yaw, pitch, roll) {
  const sy = Math.sin(yaw / 2), cy = Math.cos(yaw / 2);
  const sx = Math.sin(pitch / 2), cx = Math.cos(pitch / 2);
  const sz = Math.sin(roll / 2), cz = Math.cos(roll / 2);
  return qset(o, cy * sx * cz + sy * cx * sz, sy * cx * cz - cy * sx * sz, cy * cx * sz - sy * sx * cz, cy * cx * cz + sy * sx * sz);
}
/** Rotation whose matrix columns are the orthonormal right-handed basis x, y, z. */
export function qbasis(o, x, y, z) {
  const m00 = x[0], m10 = x[1], m20 = x[2];
  const m01 = y[0], m11 = y[1], m21 = y[2];
  const m02 = z[0], m12 = z[1], m22 = z[2];
  const tr = m00 + m11 + m22;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    qset(o, (m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s);
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    qset(o, 0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s);
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    qset(o, (m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s);
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    qset(o, (m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s);
  }
  return qnorm(o, o);
}
/** Shortest rotation taking the unit vector a onto the unit vector b. */
export function qarc(o, a, b) {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (d < -0.999999) {
    // Opposite: half a turn about any axis at right angles to a.
    let x = 0, y = -a[2], z = a[1]; // (1,0,0) × a
    if (y * y + z * z < 1e-8) {
      x = a[2]; y = 0; z = -a[0]; // (0,1,0) × a
    }
    const l = Math.sqrt(x * x + y * y + z * z);
    return qset(o, x / l, y / l, z / l, 0);
  }
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  return qnorm(o, qset(o, x, y, z, 1 + d));
}
/** Spherical interpolation along the shorter way round. */
export function qslerp(o, a, b, t) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let d = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (d < 0) {
    d = -d; bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  let wa = 1 - t, wb = t;
  if (d < 0.9995) {
    const th = Math.acos(d), s = Math.sin(th);
    wa = Math.sin((1 - t) * th) / s;
    wb = Math.sin(t * th) / s;
  }
  const x = a[0] * wa + bx * wb, y = a[1] * wa + by * wb, z = a[2] * wa + bz * wb, w = a[3] * wa + bw * wb;
  const l = Math.sqrt(x * x + y * y + z * z + w * w);
  return qset(o, x / l, y / l, z / l, w / l);
}
/** Angle of the rotation that takes a to b (radians, 0..π). */
export function qangle(a, b) {
  return 2 * Math.acos(Math.min(1, Math.abs(qdot(a, b))));
}
