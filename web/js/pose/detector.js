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
//
// With people = 2 the detector looks for two people at once; `detectPeople` returns every pose
// found, each with a colour signature of its clothes (people.js uses it to tell them apart).

import { FilesetResolver, PoseLandmarker } from "../../vendor/mediapipe/vision_bundle.mjs";
import { colourSignature, poseCentre, poseScale } from "./people.js";

const base = (p) => new URL(`../../vendor/${p}`, import.meta.url).href;
let filesetPromise = null;

/**
 * Create a detector for video frames (timestamps must increase).
 * @param {"full"|"heavy"} quality
 * @param {{ people?: number }} [opts]  how many people to look for (1 or 2)
 * @returns {Promise<{ detect(source, timestampMs): object|null, detectFrame, detectPeople, close(), delegate: string }>}
 */
export async function createDetector(quality = "full", { people = 1 } = {}) {
  if (!filesetPromise) filesetPromise = FilesetResolver.forVisionTasks(base("mediapipe/wasm"));
  const fileset = await filesetPromise;
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: base(`models/pose_landmarker_${quality}.task`), delegate },
    runningMode: "VIDEO",
    numPoses: Math.max(1, Math.min(4, people)),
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
    /**
     * Every person in the frame: [{ world, image, vis, colour }] (empty when nobody is found), with
     * the same upside-down recovery per person.
     */
    async detectPeople(source, timestampMs) {
      const all = convertAll(landmarker.detectForVideo(source, timestampMs));
      if (all.some(upsideDown)) {
        still ||= await PoseLandmarker.createFromOptions(fileset, { ...options(delegate), runningMode: "IMAGE" });
        const fresh = convertAll(still.detect(source)).filter((r) => !upsideDown(r));
        let fixed = false;
        all.forEach((r, i) => {
          if (!upsideDown(r)) return;
          // The fresh, upright pose standing where this one is.
          const c = poseCentre(r), s = poseScale(r);
          const near = fresh.find((f) => Math.hypot(poseCentre(f)[0] - c[0], poseCentre(f)[1] - c[1]) < 1.5 * Math.max(s, poseScale(f)));
          if (near) {
            all[i] = near;
            fixed = true;
          }
        });
        if (fixed) {
          await landmarker.setOptions({ minTrackingConfidence: 0.5 });
          api.recovered++;
        }
      }
      const ctx = typeof source.getContext === "function" ? source.getContext("2d") : null;
      if (ctx) for (const r of all) r.colour = colourSignature(ctx, r);
      return all;
    },
    close() {
      landmarker.close();
      still?.close();
    },
  };
  return api;
}

function convert(r) {
  return convertAll(r)[0] || null;
}

function convertAll(r) {
  if (!r.worldLandmarks || !r.worldLandmarks.length) return [];
  return r.worldLandmarks.map((w, i) => ({
    world: w.map((p) => [p.x, p.y, p.z]),
    image: r.landmarks[i].map((p) => [p.x, p.y]),
    vis: r.landmarks[i].map((p) => (p.visibility ?? 1)),
  }));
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
