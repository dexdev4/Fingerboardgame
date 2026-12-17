// The WebGL renderer for the whole app: one canvas, ACES filmic tone mapping, sRGB output, a
// PCF shadow map on the "high" tier only, and dynamic resolution: the pixel ratio (capped at 2)
// steps down while the display's refreshes are being missed and back up once frames are quick
// again, so a phone that cannot keep 60 fps at full sharpness trades pixels for smoothness
// instead of stuttering (the rules are in engine/resolution.js).
//
// The shadow map is not redrawn every frame: everything that casts a shadow stands still (the
// cast have blob shadows, or a planar shadow projected from a proxy), so it is drawn only when
// asked (view.updateShadows(), e.g. when the stage moves its shadow box) and after a lost context
// comes back. The drawing buffer has a stencil (cleared every frame): a planar shadow uses it to
// darken each pixel once where its triangles overlap on the ground.
//
//   const view = createRenderer(canvas, { quality, exposure });   // quality: "high" | "low" | "auto"
//   view.tier                       "high" | "low" (the quick guess below, unless quality forces it)
//   view.render(scene, camera)      draws and keeps view.stats (calls, triangles of the last frame;
//                                   stats.redraw: the same for the last frame that redrew the shadow map)
//   view.frame(frameMs, busyMs)     feed every frame's timing; it adjusts the pixel ratio
//   view.updateShadows()            redraw the shadow map with the next frame
//   view.resize()                   after the window changes (main.js calls it)
//   view.onLost / view.onRestored   callbacks for WebGL context loss and restore
//
// The tier guess: software renderers, small memory, few cores and the older mobile GPUs get
// "low" (no shadow map; the caller adds blob shadows and the stage builds less of everything).

import * as THREE from "three";
import { createResolution } from "./resolution.js";

/** Pixel ratios the dynamic resolution moves between (those above the cap are skipped). */
const RATIO_STEPS = [2, 1.75, 1.5, 1.25, 1, 0.85, 0.7];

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
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, stencil: true, powerPreference: "high-performance" });
  const guess = guessTier(renderer.getContext());
  const tier = quality === "high" || quality === "low" ? quality : guess.tier;

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.shadowMap.enabled = tier === "high";
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  // The ladder of pixel ratios for this screen: the cap first, then the steps below it.
  const cap = Math.min(Math.max(1, window.devicePixelRatio || 1), maxPixelRatio);
  const ladder = [cap, ...RATIO_STEPS.filter((r) => r < cap - 0.01)];
  // The low tier starts a little softer; it climbs back if the device keeps up.
  const res = createResolution(ladder.length, { start: tier === "low" ? Math.max(0, ladder.findIndex((r) => r <= 1.5)) : 0 });
  let level = res.level;

  let width = 0, height = 0;
  const stats = { calls: 0, triangles: 0, points: 0, programs: 0, geometries: 0, textures: 0, frameMs: 16.7, missRate: 0, pixelRatio: ladder[level], steps: 0, redraw: { calls: 0, triangles: 0, frames: 0 } };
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

  /** Take the controller's level: applied just before the next draw (resizing the canvas clears it, and doing that after this frame's draw would show an empty canvas for a frame). */
  function follow() {
    if (res.level === level) return false;
    level = res.level;
    stats.steps = res.steps;
    stats.pixelRatio = ladder[level];
    pending = true;
    return true;
  }

  /**
   * Feed one frame's timing: frameMs = time since the previous frame, busyMs = time this frame
   * spent in update and render. Returns true when the pixel ratio changes.
   */
  function frame(frameMs, busyMs = frameMs) {
    res.frame(frameMs, busyMs);
    stats.frameMs = res.smoothed;
    stats.missRate = res.missRate;
    return follow();
  }

  function render(scene, camera) {
    if (pending) resize();
    const redraw = renderer.shadowMap.enabled && renderer.shadowMap.needsUpdate;
    renderer.render(scene, camera);
    const info = renderer.info;
    stats.calls = info.render.calls;
    stats.triangles = info.render.triangles;
    if (redraw) {
      // A frame that redraws the shadow map also draws its depth-only shadow pass.
      stats.redraw.calls = stats.calls;
      stats.redraw.triangles = stats.triangles;
      stats.redraw.frames++;
    }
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
      res.set(level - Math.sign(direction));
      return follow();
    },
    /** Redraw the shadow map with the next frame (its casters or its box moved). */
    updateShadows() {
      renderer.shadowMap.needsUpdate = true;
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
    renderer.shadowMap.needsUpdate = true;
    resize();
    api.onRestored?.();
  });

  resize();
  return api;
}
