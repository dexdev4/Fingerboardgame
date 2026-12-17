// Dynamic resolution, as pure logic (no WebGL, no DOM: node tests drive it with made-up frame
// timings). The renderer feeds it every frame's timing and moves the canvas's pixel ratio along a
// ladder of levels (0 = sharpest) when it says so.
//
// What it aims for is no missed display refreshes, not a frame-time number: a phone that
// holds 45-50 fps on a 60 Hz panel misses every third to fifth refresh, which shows as judder
// even though the average frame time looks fine.
//   - The refresh interval is estimated from the quickest frames (clamped to 6-17.5 ms, so a
//     display capped at 30 Hz is not mistaken for one that refreshes at 30).
//   - A frame "misses" when it takes more than 1.5 refresh intervals. The miss rate is averaged
//     over about a second; above MISS_RATE (or with frames over SLOW_MS for SLOW_HOLD, the
//     backstop) the picture steps one level softer.
//   - A descent that has gone two levels without the frames getting any quicker is undone: the
//     pixels are not what holds the frame rate back (a 30 Hz power-saving cap, a busy CPU). It
//     goes back to where it started and does not try again for a minute (doubling each time).
//   - It steps back up only after a while (FAST_HOLD, doubled after a rise that had to be undone,
//     up to FAST_HOLD_MAX) with no misses at all and time to spare in every frame. At the bottom level with frames
//     still missing it stays put: there is nothing to probe.
//
//   const res = createResolution(levels, { start });   // levels: how many rungs on the ladder
//   res.frame(frameMs, busyMs)   → the new level when it changes, else -1
//   res.level, res.smoothed (ms), res.refresh (ms), res.missRate (0..1), res.steps

/** A frame later than this many refresh intervals counts as a missed refresh. */
const MISS_FRAME = 1.5;
/** Missed-refresh rate (averaged over about MISS_WINDOW s) above which the picture gets softer. */
const MISS_RATE = 0.08, MISS_WINDOW = 1;
/** Backstop: smoothed frame time (ms) that steps down when it lasts SLOW_HOLD s; below FAST_MS frames count as quick. */
const SLOW_MS = 22, FAST_MS = 14, SLOW_HOLD = 0.75;
/** Quick frames needed before a step up (s), the pause after any step (s). */
const FAST_HOLD = 2.5, SETTLE = 1;
/** Longest wait (s) before trying a sharper level again after rises that had to be undone. */
const FAST_HOLD_MAX = 240;
/** How long (s) to leave the level alone after a descent that did not help, at first and at most. */
const BLOCK = 60, BLOCK_MAX = 960;
/** The refresh interval is somewhere in here (ms): 144 Hz .. 57 Hz. */
const REFRESH_MIN = 6, REFRESH_MAX = 17.5;

/**
 * @param {number} levels  number of rungs (level 0 .. levels - 1, 0 = sharpest)
 * @param {{ start?: number }} [options]
 */
export function createResolution(levels, { start = 0 } = {}) {
  const last = Math.max(0, levels - 1);
  const t = {
    level: Math.max(0, Math.min(last, start)),
    smoothed: 16.7, refresh: 16.7, miss: 0,
    slowFor: 0, fastFor: 0, settle: 0, backoff: FAST_HOLD, lastUpAt: -1e9, clock: 0,
    descent: null, blockUntil: 0, block: BLOCK, steps: 0,
  };

  function go(next) {
    t.level = next;
    t.steps++;
    t.slowFor = t.fastFor = 0;
    t.settle = SETTLE;
    // The misses counted so far belong to the old level: judged on them, a step that fixed the
    // judder would be followed by another one SETTLE later, while the average was still decaying.
    t.miss = 0;
    return next;
  }

  /**
   * One frame: frameMs = time since the previous frame, busyMs = time spent in update and render.
   * Returns the new level if it changed, else -1. Long stalls (over 250 ms) are ignored.
   */
  function frame(frameMs, busyMs = frameMs) {
    if (!(frameMs > 0) || frameMs > 250) return -1;
    const s = frameMs / 1000;
    t.clock += s;
    t.smoothed += (frameMs - t.smoothed) * 0.08;
    t.refresh = Math.max(REFRESH_MIN, Math.min(REFRESH_MAX, t.refresh * 1.0004, t.smoothed));
    t.miss += ((frameMs > t.refresh * MISS_FRAME ? 1 : 0) - t.miss) * Math.min(1, s / MISS_WINDOW);
    if (t.settle > 0) {
      t.settle -= s;
      return -1;
    }
    const missing = t.miss > MISS_RATE;
    t.slowFor = t.smoothed > SLOW_MS ? t.slowFor + s : 0;
    const quick = t.miss < 0.02 && (t.smoothed < FAST_MS || (t.smoothed < t.refresh * 1.1 && busyMs < t.refresh * 0.55));
    t.fastFor = quick ? t.fastFor + s : 0;

    // Judge the descent under way: two steps and no quicker → undo it and leave it a while.
    const d = t.descent;
    if (d) {
      if (d.steps >= 2 && t.smoothed > d.startMs * 0.92) {
        t.descent = null;
        t.blockUntil = t.clock + t.block;
        t.block = Math.min(BLOCK_MAX, t.block * 2);
        return go(d.start);
      }
      if (!missing && t.smoothed <= SLOW_MS) t.descent = null; // it helped: done
    }

    if ((missing || t.slowFor > SLOW_HOLD) && t.level < last && t.clock >= t.blockUntil) {
      // A drop soon after a rise means the rise was too much: wait longer before the next one.
      if (t.clock - t.lastUpAt < 6) t.backoff = Math.min(FAST_HOLD_MAX, t.backoff * 2);
      if (!t.descent) t.descent = { start: t.level, startMs: t.smoothed, steps: 0 };
      t.descent.steps++;
      return go(t.level + 1);
    }
    if (t.fastFor > t.backoff && t.level > 0) {
      t.lastUpAt = t.clock;
      t.descent = null;
      return go(t.level - 1);
    }
    return -1;
  }

  return {
    frame,
    /** Move to a level directly (tests, a forced step); returns false if it did not change. */
    set(level) {
      const next = Math.max(0, Math.min(last, level));
      if (next === t.level) return false;
      t.descent = null;
      go(next);
      return true;
    },
    get level() {
      return t.level;
    },
    get smoothed() {
      return t.smoothed;
    },
    get refresh() {
      return t.refresh;
    },
    get missRate() {
      return t.miss;
    },
    get steps() {
      return t.steps;
    },
  };
}
