// Cleaning up raw pose tracks before solving. The solver uses predictTrack (bottom of this file);
// the One Euro path below is kept for comparison (solveTake's `predictor: false`).
//  - gap filling: landmarks the detector wasn't confident about (low visibility) or frames with
//    no person are filled by interpolating between the good samples around them;
//  - the One Euro filter: smooths jitter when a joint is still, but follows fast motion with
//    little lag (Casiez et al., 2012). One filter per coordinate.

/** One Euro filter for a single value sampled at a fixed rate. */
export class OneEuro {
  /**
   * @param {number} minCutoff  Hz: lower = smoother when still.
   * @param {number} beta       how fast the cutoff rises with speed (less lag on fast moves).
   * @param {number} dCutoff    Hz: cutoff for the speed estimate.
   */
  constructor(minCutoff, beta, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;
    this.dx = 0;
  }

  static alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  filter(value, dt) {
    if (this.x === null) {
      this.x = value;
      return value;
    }
    const d = (value - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (d - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

/**
 * One Euro settings for a smoothing amount 0..1 (0 = raw, 1 = very smooth). Positions are in
 * metres; beta is scaled so a limb moving ~1 m/s mostly escapes the smoothing.
 */
export function smoothingParams(amount) {
  const a = Math.min(1, Math.max(0, amount));
  return { minCutoff: 8 * Math.pow(0.05, a), beta: 1.5 * (1 - a) + 0.2 };
}

/**
 * Smooth a track of points. `track` = array (per frame) of [x, y, z] or null. Returns a new
 * array; nulls stay null. Filtering runs forward then backward and averages the two passes,
 * which cancels the filter's lag (offline processing can look ahead).
 */
export function smoothTrack(track, fps, amount) {
  if (amount <= 0) return track.map((p) => (p ? p.slice() : null));
  const { minCutoff, beta } = smoothingParams(amount);
  const dt = 1 / fps;
  const pass = (order) => {
    const f = [0, 1, 2].map(() => new OneEuro(minCutoff, beta));
    const out = new Array(track.length).fill(null);
    for (const i of order) {
      const p = track[i];
      if (!p) continue;
      out[i] = [f[0].filter(p[0], dt), f[1].filter(p[1], dt), f[2].filter(p[2], dt)];
    }
    return out;
  };
  const idx = [...track.keys()];
  const fwd = pass(idx);
  const bwd = pass(idx.slice().reverse());
  return track.map((p, i) => (p ? [(fwd[i][0] + bwd[i][0]) / 2, (fwd[i][1] + bwd[i][1]) / 2, (fwd[i][2] + bwd[i][2]) / 2] : null));
}

/**
 * Fill gaps (nulls) in a track by linear interpolation between the nearest good samples.
 * Gaps at the start/end hold the nearest good value. Gaps longer than `maxGap` frames are
 * still filled (motion has to be continuous for export) but reported.
 * Returns { track, filled, longestGap }.
 */
export function fillGaps(track, maxGap = Infinity) {
  const out = track.map((p) => (p ? p.slice() : null));
  const good = [];
  out.forEach((p, i) => p && good.push(i));
  if (good.length === 0) return { track: out, filled: 0, longestGap: track.length };
  let filled = 0;
  let longest = 0;
  for (let i = 0; i < good[0]; i++) out[i] = out[good[0]].slice();
  for (let i = good[good.length - 1] + 1; i < out.length; i++) out[i] = out[good[good.length - 1]].slice();
  filled += good[0] + (out.length - 1 - good[good.length - 1]);
  for (let k = 0; k + 1 < good.length; k++) {
    const a = good[k];
    const b = good[k + 1];
    if (b - a <= 1) continue;
    longest = Math.max(longest, b - a - 1);
    for (let i = a + 1; i < b; i++) {
      const t = (i - a) / (b - a);
      out[i] = [0, 1, 2].map((c) => out[a][c] + (out[b][c] - out[a][c]) * t);
      filled++;
    }
  }
  return { track: out, filled, longestGap: Math.max(longest, good[0]), tooLong: longest > maxGap };
}

// ---- Predictive smoothing (Kalman filter + Rauch–Tung–Striebel smoother) --------------------
//
// Each landmark is modelled as moving with a velocity that persists but slowly fades (people
// don't keep drifting). The filter predicts every frame from the motion so far and corrects the
// prediction with the detection, trusting confident detections more than faint ones. A second
// pass runs backwards so every frame uses the frames after it as well. Effects:
//  - gaps (missing or faint detections) are bridged along the motion's own curve, with no kink
//    in speed at either end, instead of a straight line;
//  - jitter is removed without lag;
//  - one-frame glitches (a point jumping far further than the motion allows) are rejected.

/** Process noise and damping for a smoothing amount 0..1 (0 = follow closely, 1 = very smooth). */
export function predictorParams(amount, sigma, tune = {}) {
  const a = Math.min(1, Math.max(0, amount));
  const cutoffHz = (tune.base ?? 4) * Math.pow(tune.span ?? 0.1, a); // ≈ the frequency above which motion is treated as noise
  const w = 2 * Math.PI * cutoffHz;
  return { q: sigma * sigma * w ** 4, r: sigma * sigma, tau: 0.5 };
}

/**
 * Smooth and gap-fill a track of points with a Kalman filter + RTS smoother.
 * @param {Array<number[]|null>} track  per frame [x, y, z] (or null = nothing measured)
 * @param {number} fps
 * @param {number} amount  smoothing 0..1
 * @param {object} [opts]  { conf: per-frame confidence 0..1 (default 1), sigma: measurement noise
 *                          at full confidence in track units (default 0.015 = 1.5 cm), gate: glitch
 *                          threshold in standard deviations (default 4; 0 = off) }
 * @returns {{ track: number[][]|null[], rejected: number }}  every frame filled (if anything was measured)
 */
export function predictTrack(track, fps, amount, opts = {}) {
  const n = track.length;
  const dims = track.find((p) => p)?.length;
  if (!dims) return { track: track.map(() => null), rejected: 0 };
  const sigma = opts.sigma ?? 0.015;
  const gate2 = opts.gate === 0 ? Infinity : (opts.tune?.gate ?? opts.gate ?? 4) ** 2 * dims;
  const { q, r, tau } = predictorParams(amount, sigma, opts.tune);
  const dt = 1 / fps;
  const d = Math.exp(-dt / tau);
  // Shared 2×2 covariance [pp, pv, vv] for all axes (same model and noise per axis).
  const Q = [q * dt ** 3 / 3, q * dt ** 2 / 2, q * dt];
  const predictP = ([pp, pv, vv]) => [
    pp + 2 * dt * pv + dt * dt * vv + Q[0],
    d * (pv + dt * vv) + Q[1],
    d * d * vv + Q[2],
  ];
  const first = track.find((p) => p);
  let x = first.map((v) => [v, 0]); // per axis [position, velocity]
  let P = [sigma * sigma * 100, 0, 1];
  const xp = new Array(n), Pp = new Array(n), xf = new Array(n), Pf = new Array(n);
  let rejected = 0;
  let streak = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      x = x.map(([p, v]) => [p + dt * v, d * v]);
      P = predictP(P);
    }
    xp[i] = x;
    Pp[i] = P;
    const z = track[i];
    if (z) {
      const c = Math.max(0.02, Math.min(1, opts.conf?.[i] ?? 1));
      const R = r / c ** (opts.tune?.confPow ?? 1.5); // faint detections count for (much) less
      const S = P[0] + R;
      const y = z.map((zv, k) => zv - x[k][0]);
      const m2 = y.reduce((s, v) => s + v * v, 0) / S;
      // A jump far beyond what the motion allows is a glitch, unless it persists (then it's real).
      if (m2 > gate2 && streak < 2 && i > 0) {
        streak++;
        rejected++;
      } else {
        streak = 0;
        const Kp = P[0] / S;
        const Kv = P[1] / S;
        x = x.map(([p, v], k) => [p + Kp * y[k], v + Kv * y[k]]);
        P = [(1 - Kp) * P[0], (1 - Kp) * P[1], P[2] - Kv * P[1]];
      }
    }
    xf[i] = x;
    Pf[i] = P;
  }
  // Backward pass (RTS): blend in what the later frames say.
  const out = new Array(n);
  let xs = xf[n - 1];
  out[n - 1] = xs.map((s) => s[0]);
  for (let i = n - 2; i >= 0; i--) {
    const [a, b, c] = Pf[i]; // filtered P_i
    const [pa, pb, pc] = Pp[i + 1]; // predicted P_{i+1}
    // C = P_i Fᵀ P_pred⁻¹, F = [[1, dt], [0, d]]
    const f00 = a + b * dt, f01 = b * d, f10 = b + c * dt, f11 = c * d; // P_i Fᵀ
    const det = pa * pc - pb * pb || 1e-30;
    const i00 = pc / det, i01 = -pb / det, i11 = pa / det;
    const C00 = f00 * i00 + f01 * i01, C01 = f00 * i01 + f01 * i11;
    const C10 = f10 * i00 + f11 * i01, C11 = f10 * i01 + f11 * i11;
    const xn = xs;
    xs = xf[i].map(([p, v], k) => {
      const dp = xn[k][0] - xp[i + 1][k][0];
      const dv = xn[k][1] - xp[i + 1][k][1];
      return [p + C00 * dp + C01 * dv, v + C10 * dp + C11 * dv];
    });
    out[i] = xs.map((s) => s[0]);
  }
  return { track: out, rejected };
}

/**
 * A smooth series that stays close to `target` (a discrete smoothing spline): minimises
 * Σ w·(x − target)² + mu·Σ (Δ²x)², so it bends as little as the data allows. `w` per frame
 * (0 = no data there: the curve just carries on smoothly). Half the change survives at a period of
 * about 2π·mu^¼ frames (see `splineMu`). Solved exactly in O(n) (banded LDLᵀ).
 */
export function smoothFit(target, w, mu) {
  const n = target.length;
  if (n < 3 || !(mu > 0)) return target.slice();
  const a0 = new Float64Array(n), a1 = new Float64Array(n), a2 = new Float64Array(n), b = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    a0[i] = w[i] + 1e-9;
    b[i] = w[i] * target[i];
  }
  for (let i = 1; i < n - 1; i++) {
    // second difference [1, −2, 1] at i−1, i, i+1: add mu·c·cᵀ
    a0[i - 1] += mu;
    a0[i] += 4 * mu;
    a0[i + 1] += mu;
    a1[i - 1] -= 2 * mu;
    a1[i] -= 2 * mu;
    a2[i - 1] += mu;
  }
  const d = new Float64Array(n), l1 = new Float64Array(n), l2 = new Float64Array(n), y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (i >= 2) l2[i] = a2[i - 2] / d[i - 2];
    if (i >= 1) l1[i] = (a1[i - 1] - (i >= 2 ? l2[i] * d[i - 2] * l1[i - 1] : 0)) / d[i - 1];
    d[i] = a0[i] - (i >= 1 ? l1[i] * l1[i] * d[i - 1] : 0) - (i >= 2 ? l2[i] * l2[i] * d[i - 2] : 0);
    y[i] = b[i] - (i >= 1 ? l1[i] * y[i - 1] : 0) - (i >= 2 ? l2[i] * y[i - 2] : 0);
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) x[i] = y[i] / d[i] - (i + 1 < n ? l1[i + 1] * x[i + 1] : 0) - (i + 2 < n ? l2[i + 2] * x[i + 2] : 0);
  return x;
}

/** smoothFit's mu for unit weights so that changes faster than `seconds` (a period) are smoothed away. */
export const splineMu = (fps, seconds) => ((fps * seconds) / (2 * Math.PI)) ** 4;
