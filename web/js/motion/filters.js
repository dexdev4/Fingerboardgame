// Cleaning up raw pose tracks before solving:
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
