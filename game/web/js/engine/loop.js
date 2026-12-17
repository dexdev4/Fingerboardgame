// The frame loop: requestAnimationFrame with a clamped time step, paused while the page is
// hidden or the Android app is in the background (window.game.onPause / onResume call
// pause("app") / resume("app")). Several reasons can hold it paused at once; it runs again only
// when every one is cleared, and the first frame after a pause gets dt = 0 (no jump).
//
// It draws at most 60 frames a second: on a 90, 120 or 144 Hz panel the extra animation frames
// are skipped (the skipped time goes into the next step), so the GPU does not work 1.5-2.4×
// harder than the budget assumes and the phone stays cool. The few milliseconds of slack and
// the carried remainder keep a 60 Hz display at every frame and a 90 Hz one at an average of 60.
//
//   const loop = createLoop(update, render, { maxDt, still, onFrame, maxFps });
//   update(dt, time)      game time step in seconds (0 <= dt <= maxDt)
//   render()              draw
//   onFrame(frameMs, busyMs)   real time since the previous frame and the time update+render took
//                         (the renderer's dynamic resolution feeds on it)
//   still: true           deterministic pictures: 60 steps of exactly 1/60 s, then dt = 0 forever
//   maxFps: 60            the frame cap (0 = draw on every animation frame)
//   loop.start(), loop.pause(reason), loop.resume(reason), loop.paused, loop.time, loop.frames

/** How early (ms) a frame may come and still count as the next one under the cap (vsync jitter). */
const CAP_SLACK = 2;

/**
 * @param {(dt: number, time: number) => void} update
 * @param {() => void} render
 * @param {{ maxDt?: number, still?: boolean, onFrame?: (frameMs: number, busyMs: number) => void, maxFps?: number }} [options]
 */
export function createLoop(update, render, { maxDt = 0.1, still = false, onFrame = null, maxFps = 60 } = {}) {
  const holds = new Set();
  const minMs = maxFps > 0 ? 1000 / maxFps : 0;
  let raf = 0, last = -1, carry = 0, time = 0, frames = 0, running = false;

  function tick(now) {
    raf = requestAnimationFrame(tick);
    let frameMs = 0;
    if (last >= 0) {
      frameMs = now - last;
      // Over the cap: skip this animation frame; its time is added to the next drawn one.
      if (minMs && !still && frameMs + carry < minMs - CAP_SLACK) return;
      carry = minMs ? Math.max(0, Math.min(minMs, frameMs + carry - minMs)) : 0;
    }
    last = now;
    let dt = Math.min(maxDt, Math.max(0, frameMs / 1000));
    if (still) dt = frames < 60 ? 1 / 60 : 0;
    frames++;
    time += dt;
    const t0 = performance.now();
    update(dt, time);
    render();
    if (onFrame && frameMs > 0) onFrame(frameMs, performance.now() - t0);
  }

  function run() {
    if (running || holds.size) return;
    running = true;
    last = -1;
    carry = 0;
    raf = requestAnimationFrame(tick);
  }

  function halt() {
    if (!running) return;
    running = false;
    cancelAnimationFrame(raf);
  }

  const onVisibility = () => (document.hidden ? api.pause("hidden") : api.resume("hidden"));
  document.addEventListener("visibilitychange", onVisibility);

  const api = {
    /** Start (or keep) running unless something holds it paused. */
    start() {
      holds.delete("stopped");
      run();
      return api;
    },
    /** Stop for good until start(). */
    stop() {
      holds.add("stopped");
      halt();
    },
    /** Hold the loop paused for a reason ("hidden", "app", "lost"...). */
    pause(reason = "manual") {
      holds.add(reason);
      halt();
    },
    /** Clear one reason; runs again when none is left. */
    resume(reason = "manual") {
      holds.delete(reason);
      run();
    },
    /** Draw one frame now without advancing time (after a resize while paused). */
    redraw() {
      render();
    },
    get paused() {
      return !running;
    },
    get reasons() {
      return [...holds];
    },
    get time() {
      return time;
    },
    get frames() {
      return frames;
    },
    dispose() {
      halt();
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
  if (document.hidden) holds.add("hidden");
  return api;
}
