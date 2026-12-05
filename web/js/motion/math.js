// Small 3D math library: vectors [x, y, z] and quaternions [x, y, z, w] as plain arrays.
// No dependencies, so the motion solver and exporters run (and are tested) in Node too.
// Conventions: right-handed, Y up. Quaternions rotate column vectors: v' = q v q*.

export const EPS = 1e-9;

// ---- Vectors -------------------------------------------------------------------------------

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
export const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function normalize(a) {
  const l = length(a);
  return l > EPS ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}

/** Angle between two vectors, radians. */
export function angle(a, b) {
  const d = dot(normalize(a), normalize(b));
  return Math.acos(Math.min(1, Math.max(-1, d)));
}

// ---- Quaternions ---------------------------------------------------------------------------

export const IDENTITY = Object.freeze([0, 0, 0, 1]);

export function qmul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export const qconj = (q) => [-q[0], -q[1], -q[2], q[3]];

export function qnormalize(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return l > EPS ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1];
}

/** Rotate vector v by unit quaternion q. */
export function qrotate(q, v) {
  // v' = v + 2w(u×v) + 2u×(u×v), u = q.xyz
  const u = [q[0], q[1], q[2]];
  const t = scale(cross(u, v), 2);
  return add(add(v, scale(t, q[3])), cross(u, t));
}

export function qfromAxisAngle(axis, rad) {
  const a = normalize(axis);
  const s = Math.sin(rad / 2);
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(rad / 2)];
}

/** Shortest rotation taking unit vector a onto unit vector b. */
export function qfromUnitVectors(a, b) {
  const d = dot(a, b);
  if (d < -1 + 1e-7) {
    // Opposite: rotate 180° about any axis perpendicular to a.
    let axis = cross([1, 0, 0], a);
    if (length(axis) < 1e-6) axis = cross([0, 1, 0], a);
    return qfromAxisAngle(axis, Math.PI);
  }
  const c = cross(a, b);
  return qnormalize([c[0], c[1], c[2], 1 + d]);
}

/** Rotation whose matrix columns are the orthonormal basis vectors x, y, z (right-handed). */
export function qfromBasis(x, y, z) {
  const m00 = x[0], m10 = x[1], m20 = x[2];
  const m01 = y[0], m11 = y[1], m21 = y[2];
  const m02 = z[0], m12 = z[1], m22 = z[2];
  const tr = m00 + m11 + m22;
  let q;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  return qnormalize(q);
}

/**
 * Orthonormal basis from a primary axis and a secondary hint (Gram–Schmidt), returned as a
 * rotation. `primary` and `hint` name which basis axes they are: e.g. ("x", "y").
 */
export function qfromAxes(primaryName, primary, hintName, hint) {
  const p = normalize(primary);
  let h = normalize(sub(hint, scale(p, dot(hint, p))));
  if (length(h) < 1e-6) h = normalize(cross(p, Math.abs(p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const axes = { x: null, y: null, z: null };
  axes[primaryName] = p;
  axes[hintName] = h;
  // Third axis completes a right-handed basis: x = y×z, y = z×x, z = x×y.
  const third = ["x", "y", "z"].find((k) => k !== primaryName && k !== hintName);
  if (third === "x") axes.x = cross(axes.y, axes.z);
  if (third === "y") axes.y = cross(axes.z, axes.x);
  if (third === "z") axes.z = cross(axes.x, axes.y);
  return qfromBasis(axes.x, axes.y, axes.z);
}

export function qdot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
}

export function qslerp(a, b, t) {
  let d = qdot(a, b);
  let bb = b;
  if (d < 0) {
    d = -d;
    bb = [-b[0], -b[1], -b[2], -b[3]];
  }
  if (d > 0.9995) {
    return qnormalize([a[0] + (bb[0] - a[0]) * t, a[1] + (bb[1] - a[1]) * t, a[2] + (bb[2] - a[2]) * t, a[3] + (bb[3] - a[3]) * t]);
  }
  const th = Math.acos(d);
  const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s;
  const wb = Math.sin(t * th) / s;
  return [a[0] * wa + bb[0] * wb, a[1] * wa + bb[1] * wb, a[2] * wa + bb[2] * wb, a[3] * wa + bb[3] * wb];
}

/** Angle of the rotation taking a to b (radians, 0..π). */
export function qangle(a, b) {
  return 2 * Math.acos(Math.min(1, Math.abs(qdot(qnormalize(a), qnormalize(b)))));
}

/**
 * Swing–twist split about `axis` (unit): q = swing * twist, twist rotates about axis.
 * Returns the twist part.
 */
export function qtwist(q, axis) {
  const p = dot([q[0], q[1], q[2]], axis);
  const t = [axis[0] * p, axis[1] * p, axis[2] * p, q[3]];
  const l = Math.hypot(t[0], t[1], t[2], t[3]);
  return l < EPS ? [0, 0, 0, 1] : [t[0] / l, t[1] / l, t[2] / l, t[3] / l];
}

/** q raised to power t (fraction of the rotation), via slerp from identity. */
export function qpow(q, t) {
  return qslerp([0, 0, 0, 1], q, t);
}

// ---- Matrices (3×3 row-major as nested arrays, only for Euler conversion) -----------------

export function qtoMatrix(q) {
  const [x, y, z, w] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

const clamp1 = (v) => Math.min(1, Math.max(-1, v));
const DEG = 180 / Math.PI;

/**
 * Euler angles in DEGREES, as [x, y, z], for a rotation matrix R composed as:
 *   "ZYX": R = Rz · Ry · Rx   (X applied first) — FBX "eEulerXYZ", Blender "XYZ"
 *   "ZXY": R = Rz · Rx · Ry   (Y applied first) — BVH channels "Zrotation Xrotation Yrotation"
 */
export function qtoEuler(q, order) {
  const m = qtoMatrix(qnormalize(q));
  let x, y, z;
  if (order === "ZYX") {
    y = Math.asin(-clamp1(m[2][0]));
    if (Math.abs(m[2][0]) < 0.9999999) {
      x = Math.atan2(m[2][1], m[2][2]);
      z = Math.atan2(m[1][0], m[0][0]);
    } else {
      x = 0;
      z = Math.atan2(-m[0][1], m[1][1]);
    }
  } else if (order === "ZXY") {
    x = Math.asin(clamp1(m[2][1]));
    if (Math.abs(m[2][1]) < 0.9999999) {
      y = Math.atan2(-m[2][0], m[2][2]);
      z = Math.atan2(-m[0][1], m[1][1]);
    } else {
      y = 0;
      z = Math.atan2(m[1][0], m[0][0]);
    }
  } else {
    throw new Error(`Unsupported Euler order ${order}`);
  }
  return [x * DEG, y * DEG, z * DEG];
}

/** Quaternion from Euler degrees [x, y, z] in the given composition order (inverse of qtoEuler). */
export function qfromEuler(e, order) {
  const qx = qfromAxisAngle([1, 0, 0], e[0] / DEG);
  const qy = qfromAxisAngle([0, 1, 0], e[1] / DEG);
  const qz = qfromAxisAngle([0, 0, 1], e[2] / DEG);
  if (order === "ZYX") return qmul(qz, qmul(qy, qx));
  if (order === "ZXY") return qmul(qz, qmul(qx, qy));
  throw new Error(`Unsupported Euler order ${order}`);
}

/**
 * Make a sequence of Euler angles continuous (no 360° jumps or gimbal-alternate flips), so
 * engines interpolating the curves don't spin the bone the long way round.
 * `prev` is the previous frame's angles (or null); returns the equivalent angles closest to it.
 */
export function eulerContinuous(e, prev, order) {
  if (!prev) return e;
  // The other solution of the same rotation: (x+180, 180-y, z+180) style, per order.
  const alt = order === "ZYX" ? [e[0] + 180, 180 - e[1], e[2] + 180] : [180 - e[0], e[1] + 180, e[2] + 180];
  let best = null;
  let bestD = Infinity;
  for (const cand of [e, alt]) {
    const c = cand.map((v, i) => v + 360 * Math.round((prev[i] - v) / 360));
    const d = Math.abs(c[0] - prev[0]) + Math.abs(c[1] - prev[1]) + Math.abs(c[2] - prev[2]);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

/** 4×4 column-major matrix (array of 16) from rotation q, translation t and uniform scale s. */
export function mat4Compose(q, t, s = 1) {
  const m = qtoMatrix(q);
  return [
    m[0][0] * s, m[1][0] * s, m[2][0] * s, 0,
    m[0][1] * s, m[1][1] * s, m[2][1] * s, 0,
    m[0][2] * s, m[1][2] * s, m[2][2] * s, 0,
    t[0], t[1], t[2], 1,
  ];
}
