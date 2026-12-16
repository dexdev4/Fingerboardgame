// The engine's pure pieces under node: the dynamic-resolution controller (engine/resolution.js)
// fed made-up frame timings, and the keyboard state (engine/input.js createKeys) fed made-up key
// events. The timings model a 60 Hz or 120 Hz display with vsync: a frame lasts a whole number of
// refresh intervals, enough to cover the time spent drawing it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createResolution } from "../../web/js/engine/resolution.js";
import { createKeys } from "../../web/js/engine/input.js";

const VSYNC = 1000 / 60;

/** A frame's length on a vsynced display of the given interval when drawing takes busyMs. */
const onVsync = (busyMs, interval = VSYNC) => Math.max(1, Math.ceil(busyMs / interval - 1e-9)) * interval;

/**
 * Run the controller for `seconds` of simulated time; frameOf(level, n) gives [frameMs, busyMs].
 * Returns the controller and the list of changes as { at (s), level }.
 */
function simulate({ levels = 4, start = 0, seconds, frameOf }) {
  const res = createResolution(levels, { start });
  const changes = [];
  let clock = 0;
  for (let n = 0; clock < seconds * 1000; n++) {
    const [frameMs, busyMs] = frameOf(res.level, n);
    clock += frameMs;
    const level = res.frame(frameMs, busyMs);
    if (level >= 0) changes.push({ at: clock / 1000, level });
  }
  return { res, changes };
}

test("resolution: a steady 60 Hz frame rate changes nothing", () => {
  const { res, changes } = simulate({ seconds: 60, frameOf: () => [VSYNC, 6] });
  assert.equal(changes.length, 0);
  assert.equal(res.level, 0);
  assert.ok(Math.abs(res.refresh - VSYNC) < 0.1, `refresh ${res.refresh}`);
});

test("resolution: a 120 Hz display stays at full sharpness and is recognised as 120 Hz", () => {
  const { res, changes } = simulate({ seconds: 60, frameOf: () => [VSYNC / 2, 4] });
  assert.equal(changes.length, 0);
  assert.ok(Math.abs(res.refresh - VSYNC / 2) < 0.1, `refresh ${res.refresh}`);
});

test("resolution: 45 fps judder on a 60 Hz panel steps down one level, not further", () => {
  // At the top level every third refresh is missed (the average, 22.2 ms, hides it); one level
  // softer fits every frame in one refresh. Drawing still takes too long to try going back up.
  const { res, changes } = simulate({
    seconds: 30,
    frameOf: (level, n) => (level === 0 ? [n % 3 === 2 ? 2 * VSYNC : VSYNC, 15] : [VSYNC, 12]),
  });
  assert.deepEqual(changes.map((c) => c.level), [1]);
  assert.ok(changes[0].at < 2, `stepped down after ${changes[0].at.toFixed(2)} s`);
  assert.equal(res.level, 1);
});

test("resolution: 50 fps judder (every fifth refresh missed) also steps down", () => {
  const { changes } = simulate({
    seconds: 10,
    frameOf: (level, n) => (level === 0 ? [n % 5 === 4 ? 2 * VSYNC : VSYNC, 15] : [VSYNC, 12]),
  });
  assert.deepEqual(changes.map((c) => c.level), [1]);
});

test("resolution: GPU-bound frames get quicker as the picture gets softer, and it stops there", () => {
  const cost = [21, 15, 11, 8]; // ms to draw at each level
  const { res, changes } = simulate({ seconds: 60, frameOf: (level) => [onVsync(cost[level]), cost[level]] });
  assert.deepEqual(changes.map((c) => c.level), [1]);
  assert.equal(res.level, 1);
});

test("resolution: a 30 Hz cap is probed, undone, and left alone for a minute, then two", () => {
  // Frames take two refreshes whatever the level (a power-saving cap, or a busy CPU): two steps
  // down do not help, so it goes back to where it started and waits, longer each time.
  const { res, changes } = simulate({ start: 1, seconds: 200, frameOf: () => [2 * VSYNC, 8] });
  assert.deepEqual(changes.slice(0, 3).map((c) => c.level), [2, 3, 1]);
  assert.ok(changes[2].at < 4, `undone after ${changes[2].at.toFixed(1)} s`);
  assert.ok(changes[3].at - changes[2].at >= 60, "waits a minute before probing again");
  assert.ok(changes[6].at - changes[5].at >= 115, "and twice as long the next time");
  assert.equal(res.level, 1);
  assert.ok(changes.length <= 9, `${changes.length} changes in 200 s`);
});

test("resolution: with time to spare it climbs back to full sharpness", () => {
  const { res, changes } = simulate({ start: 2, seconds: 30, frameOf: () => [VSYNC, 5] });
  assert.deepEqual(changes.map((c) => c.level), [1, 0]);
  assert.equal(res.level, 0);
});

test("resolution: a rise that brings judder back is undone, and retried less and less often", () => {
  const cost = [20, 8, 6, 5];
  const { res, changes } = simulate({ start: 1, seconds: 300, frameOf: (level) => [onVsync(cost[level]), cost[level]] });
  // Never lower than the level that works: each rise to 0 is followed by one step back to 1.
  assert.ok(changes.every((c) => c.level <= 1), changes.map((c) => c.level).join(" "));
  assert.equal(res.level, 1);
  const rises = changes.filter((c) => c.level === 0).map((c) => c.at);
  for (let i = 2; i < rises.length; i++) {
    assert.ok(rises[i] - rises[i - 1] > 1.5 * (rises[i - 1] - rises[i - 2]), `rises at ${rises.map((r) => r.toFixed(0))}`);
  }
  assert.ok(rises.length <= 6, `${rises.length} rises in 5 minutes`);
});

test("resolution: long stalls and nonsense timings are ignored, set() moves directly", () => {
  const res = createResolution(4, { start: 0 });
  for (let i = 0; i < 20; i++) assert.equal(res.frame(400, 400), -1);
  assert.equal(res.frame(0), -1);
  assert.equal(res.frame(NaN), -1);
  assert.equal(res.level, 0);
  assert.equal(res.set(9), true);
  assert.equal(res.level, 3);
  assert.equal(res.set(3), false);
  assert.equal(createResolution(4, { start: -2 }).level, 0);
});

// ---- Keyboard ------------------------------------------------------------------------------------

/** A stand-in for window: keeps the listeners and dispatches made-up key events to them. */
function fakeTarget() {
  const listeners = {};
  return {
    addEventListener: (type, fn) => (listeners[type] ??= new Set()).add(fn),
    removeEventListener: (type, fn) => listeners[type]?.delete(fn),
    key(type, code, extra = {}) {
      for (const fn of listeners[type] ?? []) fn({ type, code, repeat: false, target: null, ...extra });
    },
    count: (type) => listeners[type]?.size ?? 0,
  };
}

test("keys: a press is taken once, held lasts until the key is let go", () => {
  const win = fakeTarget();
  const keys = createKeys(win);
  win.key("keydown", "Space");
  assert.equal(keys.held("Space"), true);
  assert.equal(keys.take("KeyW", "Space"), true);
  assert.equal(keys.take("Space"), false);
  win.key("keydown", "Space", { repeat: true });
  assert.equal(keys.take("Space"), false, "auto-repeat is not a new press");
  win.key("keyup", "Space");
  assert.equal(keys.held("Space"), false);
  win.key("keydown", "KeyE", { ctrlKey: true });
  assert.equal(keys.take("KeyE"), false, "shortcuts with Ctrl are left to the browser");
});

test("keys: flush() forgets untaken presses but keeps held keys held", () => {
  const win = fakeTarget();
  const keys = createKeys(win);
  win.key("keydown", "ArrowRight");
  win.key("keydown", "Space");
  win.key("keyup", "Space");
  keys.flush(); // a screen change: the next screen must not act on the Space pressed before it
  assert.equal(keys.take("Space"), false);
  assert.equal(keys.take("ArrowRight"), false);
  assert.equal(keys.held("ArrowRight"), true, "a key still down stays down");
  win.key("keydown", "Space");
  assert.equal(keys.take("Space"), true, "presses after the flush count");
  keys.clear();
  assert.equal(keys.held("ArrowRight"), false);
  keys.dispose();
  assert.equal(win.count("keydown") + win.count("keyup"), 0);
});
