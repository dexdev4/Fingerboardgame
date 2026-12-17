// Telling people apart. With two people in the video the detector returns up to two poses per
// frame, in no particular order, and either may be missing (out of the picture, hidden behind the
// other one). assignPeople() follows each person from frame to frame:
//  - where they are: the torso's centre in the picture, predicted ahead with its recent velocity;
//  - how big they look (the torso's length in the picture), which changes slowly;
//  - what they wear: the mean colour of the shirt and of the trousers (colourSignature), which
//    keeps the two apart when they cross or one walks behind the other.
// Every frame the detections are matched to the people by the cheapest assignment (all pairings
// are tried; a detection too far from everyone is dropped as a ghost or a third person). Someone
// lost for a while may come back anywhere in the picture, so position counts less for them.
// Person 1 is whoever is further left in the picture at the start.

const TORSO = [11, 12, 23, 24];
const COLOUR_WEIGHT = 6;   // cost of a fully different colour, vs. one torso length of distance
const SIZE_WEIGHT = 0.7;   // cost per unit of log size ratio
const GATE = 3;            // a match dearer than this is worse than dropping the detection
const NEW_PERSON = 1.5;    // cost of starting a person not seen before
const MIN_VIS = 0.3;

/** Torso centre of a pose in the picture, in image-height units ([x·aspect, y]). */
export function poseCentre(det, aspect = 1) {
  const pts = (ks, v) => ks.filter((k) => (det.vis?.[k] ?? 1) >= v).map((k) => [det.image[k][0] * aspect, det.image[k][1]]);
  let p = pts(TORSO, MIN_VIS);
  if (p.length < 2) p = pts([...det.image.keys()], MIN_VIS);
  if (!p.length) p = pts([...det.image.keys()], -1);
  return [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
}

/** How big the pose looks: torso length (shoulders' middle to hips' middle), in image-height units. */
export function poseScale(det, aspect = 1) {
  const at = (k) => [det.image[k][0] * aspect, det.image[k][1]];
  const ok = (k) => (det.vis?.[k] ?? 1) >= MIN_VIS;
  const mid = (a, b) => [(at(a)[0] + at(b)[0]) / 2, (at(a)[1] + at(b)[1]) / 2];
  if (TORSO.every(ok)) {
    const s = mid(11, 12), h = mid(23, 24);
    return Math.max(0.02, Math.hypot(s[0] - h[0], s[1] - h[1]), 0.7 * Math.hypot(at(11)[0] - at(12)[0], at(11)[1] - at(12)[1]));
  }
  if (ok(11) && ok(12)) return Math.max(0.02, 1.4 * Math.hypot(at(11)[0] - at(12)[0], at(11)[1] - at(12)[1]));
  const ys = det.image.filter((_, k) => (det.vis?.[k] ?? 1) >= MIN_VIS).map((p) => p[1]);
  return ys.length > 1 ? Math.max(0.02, (Math.max(...ys) - Math.min(...ys)) / 3) : 0.1;
}

/**
 * Mean colour of the shirt (between the shoulders and hips) and of the trousers (hips to knees),
 * read from the frame the pose was found in: [r, g, b, r, g, b] in 0..1, NaN where unseen.
 * @param {CanvasRenderingContext2D} ctx  the analysed frame
 */
export function colourSignature(ctx, det) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const ok = (k) => (det.vis?.[k] ?? 1) >= 0.5;
  const box = (top, bottom) => {
    if (![...top, ...bottom].every(ok)) return null;
    const xs = [...top, ...bottom].map((k) => det.image[k][0] * W);
    const y0 = top.reduce((s, k) => s + det.image[k][1], 0) / top.length * H;
    const y1 = bottom.reduce((s, k) => s + det.image[k][1], 0) / bottom.length * H;
    let [a, b] = [Math.min(...xs), Math.max(...xs)];
    const [c, d] = [Math.min(y0, y1), Math.max(y0, y1)];
    const ix = (b - a) * 0.25, iy = (d - c) * 0.2; // stay inside the body
    a += ix; b -= ix;
    const x = Math.max(0, Math.floor(a)), y = Math.max(0, Math.floor(c + iy));
    const w = Math.min(W, Math.ceil(b)) - x, h = Math.min(H, Math.ceil(d - iy)) - y;
    if (w < 2 || h < 2) return null;
    const px = ctx.getImageData(x, y, w, h).data;
    const sum = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < px.length; i += 8) { // every other pixel is plenty
      sum[0] += px[i]; sum[1] += px[i + 1]; sum[2] += px[i + 2];
      n++;
    }
    return n ? sum.map((v) => v / n / 255) : null;
  };
  const shirt = box([11, 12], [23, 24]) || [NaN, NaN, NaN];
  const legs = box([23, 24], [25, 26]) || [NaN, NaN, NaN];
  return [...shirt, ...legs];
}

/** Colour difference 0..1 over the parts both signatures saw (0 when they share none). */
export function colourDistance(a, b) {
  if (!a || !b) return 0;
  let s = 0, n = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) continue;
    s += (a[i] - b[i]) ** 2;
    n++;
  }
  return n ? Math.sqrt(s / n) : 0;
}

const meanVis = (d) => (d.vis ? d.vis.reduce((s, v) => s + v, 0) / d.vis.length : 1);

/**
 * Two poses on the same person (the detector sometimes doubles up): same place, same size and
 * nearly the same landmarks. Keep the surer one. (Two real people passing each other differ in
 * size, being at different distances, and in their limbs.)
 */
function dedupe(dets, aspect) {
  const out = [];
  const apart = (x, y) => {
    let s = 0;
    for (let k = 0; k < x.d.image.length; k++) s += Math.hypot((x.d.image[k][0] - y.d.image[k][0]) * aspect, x.d.image[k][1] - y.d.image[k][1]);
    return s / x.d.image.length / Math.max(x.s, y.s);
  };
  for (const x of [...dets].sort((a, b) => meanVis(b.d) - meanVis(a.d))) {
    const dup = out.some((y) => Math.hypot(x.c[0] - y.c[0], x.c[1] - y.c[1]) < 0.3 * Math.max(x.s, y.s) && Math.abs(Math.log(x.s / y.s)) < 0.15 && apart(x, y) < 0.2);
    if (!dup) out.push(x);
  }
  return out;
}

/**
 * Split per-frame detections into one track per person.
 * @param {Array<object[]|object|null>} results  per frame: the poses found (array), one pose, or null
 * @param {{ people?: number, aspect?: number, fps?: number }} opts
 * @returns {{ people: Array<Array<object|null>>, found: number[] }}  people[p][f] = pose or null;
 *   found[p] = frames person p was seen in. People are ordered left to right at the start.
 */
export function assignPeople(results, { people = 2, aspect = 1, fps = 30 } = {}) {
  const n = results.length;
  const tracks = Array.from({ length: people }, () => ({ c: null, v: [0, 0], s: 0, col: null, last: -1, seen: 0, colN: 0 }));
  const out = tracks.map(() => new Array(n).fill(null));

  const cost = (tr, x, t) => {
    if (!tr.c) return NEW_PERSON;
    const dt = t - tr.last;
    const ahead = Math.min(dt, fps * 0.3); // don't extrapolate far
    const p = [tr.c[0] + tr.v[0] * ahead, tr.c[1] + tr.v[1] * ahead];
    let pos = Math.hypot(p[0] - x.c[0], p[1] - x.c[1]) / Math.max(tr.s, x.s);
    const lost = Math.min(1, Math.max(0, (dt / fps - 0.3) / 1.5));
    pos *= 1 - 0.85 * lost; // someone gone a while may come back anywhere
    return pos + SIZE_WEIGHT * Math.abs(Math.log(x.s / tr.s)) + COLOUR_WEIGHT * colourDistance(tr.col, x.col);
  };

  for (let t = 0; t < n; t++) {
    const r = results[t];
    const raw = (Array.isArray(r) ? r : r ? [r] : []).filter((d) => d && d.image);
    const dets = dedupe(raw.map((d) => ({ d, c: poseCentre(d, aspect), s: poseScale(d, aspect), col: d.colour || null })), aspect);
    if (!dets.length) continue;
    const C = dets.map((x) => tracks.map((tr) => cost(tr, x, t)));
    // Cheapest assignment: try every pairing (two or three people: a handful of options).
    let best = null;
    const pick = new Array(dets.length).fill(-1);
    const used = new Array(people).fill(false);
    const search = (i, total) => {
      if (best && total >= best.total) return;
      if (i === dets.length) {
        best = { total, pick: pick.slice() };
        return;
      }
      for (let j = 0; j < people; j++) {
        if (used[j] || C[i][j] > GATE) continue;
        used[j] = true;
        pick[i] = j;
        search(i + 1, total + C[i][j]);
        used[j] = false;
      }
      pick[i] = -1;
      search(i + 1, total + GATE); // dropped
    };
    search(0, 0);
    dets.forEach((x, i) => {
      const j = best.pick[i];
      if (j < 0) return;
      const tr = tracks[j];
      if (tr.c) {
        const dt = Math.max(1, t - tr.last);
        const vel = [(x.c[0] - tr.c[0]) / dt, (x.c[1] - tr.c[1]) / dt];
        tr.v = dt <= 3 ? [0.5 * tr.v[0] + 0.5 * vel[0], 0.5 * tr.v[1] + 0.5 * vel[1]] : [0, 0];
        tr.s = 0.8 * tr.s + 0.2 * x.s;
      } else tr.s = x.s;
      tr.c = x.c;
      // Colours are learned only while nobody else overlaps this person (or the other one's
      // clothes would leak in).
      const alone = dets.every((y) => y === x || Math.hypot(y.c[0] - x.c[0], y.c[1] - x.c[1]) > 1.5 * Math.max(x.s, y.s));
      if (x.col && alone) {
        const w = Math.max(0.05, 1 / (tr.colN + 1));
        tr.col = tr.col ? tr.col.map((v, k) => (Number.isFinite(v) ? (Number.isFinite(x.col[k]) ? v + (x.col[k] - v) * w : v) : x.col[k])) : x.col.slice();
        tr.colN++;
      }
      tr.last = t;
      tr.seen++;
      out[j][t] = x.d;
    });
  }

  // Left to right: mean picture x over the first frames where everyone is seen (else each
  // person's own first sightings).
  const xOf = (d) => poseCentre(d, aspect)[0];
  const together = [];
  for (let t = 0; t < n && together.length < 30; t++) if (out.every((p) => p[t])) together.push(t);
  const order = out.map((p, j) => {
    const ts = together.length ? together : p.map((d, t) => (d ? t : -1)).filter((t) => t >= 0).slice(0, 30);
    const xs = ts.filter((t) => p[t]).map((t) => xOf(p[t]));
    return { j, x: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : Infinity, seen: tracks[j].seen };
  }).sort((a, b) => (a.seen && b.seen ? a.x - b.x : b.seen - a.seen));
  return { people: order.map((o) => out[o.j]), found: order.map((o) => o.seen) };
}
