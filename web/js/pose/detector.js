// On-device pose detection with MediaPipe Pose Landmarker (WebAssembly + WebGL), running
// entirely on the phone or computer: the video never leaves the device.
//
// Two models: "full" (standard, faster) and "heavy" (more accurate, slower). Uses the GPU when
// available and falls back to the CPU.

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
  return {
    delegate,
    /** One frame → { world: [[x,y,z]], image: [[x,y]], vis: [] } or null (no person). */
    detect(source, timestampMs) {
      const r = landmarker.detectForVideo(source, timestampMs);
      if (!r.worldLandmarks || !r.worldLandmarks.length) return null;
      const w = r.worldLandmarks[0];
      const im = r.landmarks[0];
      return {
        world: w.map((p) => [p.x, p.y, p.z]),
        image: im.map((p) => [p.x, p.y]),
        vis: im.map((p) => (p.visibility ?? 1)),
      };
    },
    close() {
      landmarker.close();
    },
  };
}
