// On-device pose detection with MediaPipe Pose Landmarker (WebAssembly + WebGL), running
// entirely on the phone or computer: the video never leaves the device.
//
// Two models: "full" (standard, faster) and "heavy" (more accurate, slower). Uses the GPU when
// available and falls back to the CPU.
//
// In video mode the detector tracks the person from frame to frame. Now and then (side-on views,
// the first frames of a clip) it latches onto an upside-down crop and stays stuck there.
// `detectFrame` catches that: an upside-down result gets a second opinion from a fresh,
// untracked detection, and if that one is upright, tracking restarts from it. A real handstand
// stays upside down in both, so it's kept.

import { FilesetResolver, PoseLandmarker } from "../../vendor/mediapipe/vision_bundle.mjs";

const base = (p) => new URL(`../../vendor/${p}`, import.meta.url).href;
let filesetPromise = null;

/**
 * Create a detector for video frames (timestamps must increase).
 * @param {"full"|"heavy"} quality
 * @returns {Promise<{ detect(source, timestampMs): object|null, close(), delegate: string }>}
 */
export async function createDetector(quality = "full") {
  if (!filesetPromise) filesetPromise = FilesetResolver.forVisionTasks(base("mediapipe/wasm"));
  const fileset = await filesetPromise;
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: base(`models/pose_landmarker_${quality}.task`), delegate },
    runningMode: "VIDEO",
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  let landmarker;
  let delegate = "GPU";
  try {
    landmarker = await PoseLandmarker.createFromOptions(fileset, options("GPU"));
  } catch (e) {
    console.warn("GPU pose detection unavailable, using the CPU:", e);
    delegate = "CPU";
    landmarker = await PoseLandmarker.createFromOptions(fileset, options("CPU"));
  }
  let still = null; // untracked (image mode) detector for second opinions, created when first needed
  const api = {
    delegate,
    recovered: 0,
    /** One frame → { world: [[x,y,z]], image: [[x,y]], vis: [] } or null (no person). */
    detect(source, timestampMs) {
      return convert(landmarker.detectForVideo(source, timestampMs));
    },
    /** Like detect, plus recovery from an upside-down lock (see above). */
    async detectFrame(source, timestampMs) {
      const r = api.detect(source, timestampMs);
      if (!r || !upsideDown(r)) return r;
      still ||= await PoseLandmarker.createFromOptions(fileset, { ...options(delegate), runningMode: "IMAGE" });
      const fresh = convert(still.detect(source));
      if (!fresh || upsideDown(fresh)) return r;
      await landmarker.setOptions({ minTrackingConfidence: 0.5 }); // rebuilds the graph: tracking starts afresh
      api.recovered++;
      return fresh;
    },
    close() {
      landmarker.close();
      still?.close();
    },
  };
  return api;
}

function convert(r) {
  if (!r.worldLandmarks || !r.worldLandmarks.length) return null;
  const w = r.worldLandmarks[0];
  const im = r.landmarks[0];
  return {
    world: w.map((p) => [p.x, p.y, p.z]),
    image: im.map((p) => [p.x, p.y]),
    vis: im.map((p) => (p.visibility ?? 1)),
  };
}

/** The torso points down in the picture (shoulders below the hips, more than 120° from upright). */
export function upsideDown(r) {
  const [ls, rs, lh, rh] = [11, 12, 23, 24];
  if ([ls, rs, lh, rh].some((k) => !(r.vis[k] >= 0.3))) return false;
  const dx = (r.image[ls][0] + r.image[rs][0] - r.image[lh][0] - r.image[rh][0]) / 2;
  const dy = (r.image[lh][1] + r.image[rh][1] - r.image[ls][1] - r.image[rs][1]) / 2; // up is positive
  const l = Math.hypot(dx, dy);
  return l > 1e-6 && dy / l < -0.5;
}
