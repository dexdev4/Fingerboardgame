// The WebGL renderer for the whole app: one canvas, ACES filmic tone mapping, sRGB output, a
// PCF shadow map on the "high" tier only, and dynamic resolution: the pixel ratio (capped at 2)
// steps down while frames run long and back up once they are quick again, so a phone that
// cannot keep 60 fps at full sharpness trades pixels for smoothness instead of stuttering.
//
//   const view = createRenderer(canvas, { quality, exposure });   // quality: "high" | "low" | "auto"
//   view.tier                       "high" | "low" (the quick guess below, unless quality forces it)
//   view.render(scene, camera)      draws and keeps view.stats (calls, triangles of the last frame)
//   view.frame(frameMs, busyMs)     feed every frame's timing; it adjusts the pixel ratio
//   view.resize()                   after the window changes (main.js calls it)
//   view.onLost / view.onRestored   callbacks for WebGL context loss and restore
//
// The tier guess: software renderers, small memory, few cores and the older mobile GPUs get
// "low" (no shadow map; the caller adds blob shadows and the stage builds less of everything).

import * as THREE from "three";

/** Pixel ratios the dynamic resolution moves between (those above the cap are skipped). */
const RATIO_STEPS = [2, 1.75, 1.5, 1.25, 1, 0.85, 0.7];
/** Smoothed frame time (ms) above which the resolution drops, and below which it may rise. */
const SLOW_MS = 22, FAST_MS = 14;
/** How long (s) a frame time must hold before a step, and the pause after a step. */
const SLOW_HOLD = 0.75, FAST_HOLD = 2.5, SETTLE = 1;

/**
 * Guess the quality tier from the WebGL context and the device.
 * @param {WebGLRenderingContext | WebGL2RenderingContext} gl
 * @returns {{ tier: "high" | "low", gpu: string }}
 */
export function guessTier(gl) {
  let gpu = "";
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  } catch {
    gpu = "";
  }
  const nav = typeof navigator === "undefined" ? {} : navigator;
  const software = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gpu);
  const oldGpu = /Mali-(?:[34]\d\d|T\d|G[35]\d)\b|Adreno \(TM\) (?:[34]\d\d|50\d|51\d)\b|PowerVR|SGX|Vivante|VideoCore/i.test(gpu);
  const smallMemory = nav.deviceMemory !== undefined && nav.deviceMemory < 4;
  const fewCores = nav.hardwareConcurrency !== undefined && nav.hardwareConcurrency < 4;
  return { tier: software || oldGpu || smallMemory || fewCores ? "low" : "high", gpu };
}

/**
 * Create the renderer on a canvas (sized by CSS; the drawing buffer follows it).
 * @param {HTMLCanvasElement} canvas
 * @param {{ quality?: "high" | "low" | "auto", exposure?: number, maxPixelRatio?: number }} [options]
 */
export function createRenderer(canvas, { quality = "auto", exposure = 1, maxPixelRatio = 2 } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, stencil: false, powerPreference: "high-performance" });
  const guess = guessTier(renderer.getContext());
  const tier = quality === "high" || quality === "low" ? quality : guess.tier;

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.shadowMap.enabled = tier === "high";
  renderer.shadowMap.type = THREE.PCFShadowMap;

  // The ladder of pixel ratios for this screen: the cap first, then the steps below it.
  const cap = Math.min(Math.max(1, window.devicePixelRatio || 1), maxPixelRatio);
  const ladder = [cap, ...RATIO_STEPS.filter((r) => r < cap - 0.01)];
  // The low tier starts a little softer; it climbs back if the device keeps up.
  let level = tier === "low" ? Math.max(0, ladder.findIndex((r) => r <= 1.5)) : 0;

  let width = 0, height = 0;
  const stats = { calls: 0, triangles: 0, points: 0, programs: 0, geometries: 0, textures: 0, frameMs: 16.7, pixelRatio: ladder[level], steps: 0 };
  const timing = { smoothed: 16.7, best: 1000, slowFor: 0, fastFor: 0, settle: 0, backoff: FAST_HOLD, lastUpAt: -1e9, clock: 0 };
  let lost = false, pending = false;

  function resize() {
    pending = false;
    const w = Math.max(1, canvas.clientWidth || window.innerWidth), h = Math.max(1, canvas.clientHeight || window.innerHeight);
    const ratio = ladder[level];
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
    if (w !== width || h !== height) {
      width = w;
      height = h;
      renderer.setSize(w, h, false);
    }
    stats.pixelRatio = ratio;
  }

  function setLevel(next) {
    next = Math.max(0, Math.min(ladder.length - 1, next));
    if (next === level) return false;
    level = next;
    stats.steps++;
    stats.pixelRatio = ladder[level];
    // Applied just before the next draw: resizing the canvas clears it, and doing that after
    // this frame's draw would show an empty canvas for a frame.
    pending = true;
    return true;
  }

  /**
   * Feed one frame's timing: frameMs = time since the previous frame, busyMs = time this frame
   * spent in update and render. Long stalls (a tab switch, a GC pause) are ignored.
   */
  function frame(frameMs, busyMs = frameMs) {
    if (!(frameMs > 0) || frameMs > 250) return false;
    const t = timing, s = frameMs / 1000;
    t.clock += s;
    t.smoothed += (frameMs - t.smoothed) * 0.08;
    t.best = Math.min(t.best * 1.0004, t.smoothed); // about the display's refresh interval when it keeps up
    stats.frameMs = t.smoothed;
    if (t.settle > 0) {
      t.settle -= s;
      return false;
    }
    // On a 60 Hz display frames never come quicker than 16.7 ms: running at the refresh rate
    // with time to spare counts as quick too.
    const atRefresh = t.smoothed < t.best * 1.08 && busyMs < t.best * 0.55;
    t.slowFor = t.smoothed > SLOW_MS ? t.slowFor + s : 0;
    t.fastFor = t.smoothed < FAST_MS || atRefresh ? t.fastFor + s : 0;
    if (t.slowFor > SLOW_HOLD && level < ladder.length - 1) {
      // A drop soon after a rise means the rise was too much: wait longer before the next one.
      if (t.clock - t.lastUpAt < 6) t.backoff = Math.min(60, t.backoff * 2);
      t.slowFor = t.fastFor = 0;
      t.settle = SETTLE;
      return setLevel(level + 1);
    }
    if (t.fastFor > t.backoff && level > 0) {
      t.lastUpAt = t.clock;
      t.slowFor = t.fastFor = 0;
      t.settle = SETTLE;
      return setLevel(level - 1);
    }
    return false;
  }

  function render(scene, camera) {
    if (pending) resize();
    renderer.render(scene, camera);
    const info = renderer.info;
    stats.calls = info.render.calls;
    stats.triangles = info.render.triangles;
    stats.points = info.render.points;
    stats.programs = info.programs ? info.programs.length : 0;
    stats.geometries = info.memory.geometries;
    stats.textures = info.memory.textures;
  }

  const api = {
    renderer,
    canvas,
    tier,
    gpu: guess.gpu,
    stats,
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    get pixelRatio() {
      return ladder[level];
    },
    get lost() {
      return lost;
    },
    ladder,
    resize,
    frame,
    render,
    /** Force a pixel-ratio step (for tests): +1 = sharper, -1 = softer. */
    step(direction) {
      return setLevel(level - Math.sign(direction));
    },
    onLost: null,
    onRestored: null,
  };

  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault(); // without this the context is never given back
    lost = true;
    api.onLost?.();
  });
  canvas.addEventListener("webglcontextrestored", () => {
    lost = false;
    resize();
    api.onRestored?.();
  });

  resize();
  return api;
}
