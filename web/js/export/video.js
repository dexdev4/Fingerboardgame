// Rendering a take to a shareable video (MP4 where supported, else WebM) or an animated GIF,
// for content creation. Uses the offscreen studio renderer (viewer.js).

import { createStudio, loadAvatar } from "../view/viewer.js";
import { encodeGIF } from "./gif.js";
import { recordingMime } from "../capture/camera.js";

export const SIZES = {
  portrait: { label: "Portrait 720×1280", width: 720, height: 1280 },
  square: { label: "Square 1080×1080", width: 1080, height: 1080 },
  landscape: { label: "Landscape 1280×720", width: 1280, height: 720 },
};

/** File extension / MIME the video export will produce on this device. */
export function videoFormat() {
  const mime = recordingMime();
  return { mime: mime || "video/webm", ext: mime.startsWith("video/mp4") ? "mp4" : "webm" };
}

/**
 * Render the clip to a video Blob in real time (MediaRecorder needs real-time frames).
 * opts: { size, background, view, avatar, onProgress(0..1), signal }
 */
export async function renderVideo(clip, opts = {}) {
  const { width, height } = SIZES[opts.size] || SIZES.portrait;
  await loadAvatar(opts.avatar).catch((e) => console.error(e)); // falls back to the mannequin
  const studio = createStudio(clip, { width, height, background: opts.background, view: opts.view, avatar: opts.avatar });
  const { mime } = videoFormat();
  const stream = studio.canvas.captureStream(0);
  const track = stream.getVideoTracks()[0];
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((resolve) => (rec.onstop = resolve));
  studio.renderFrame(0);
  rec.start();
  const frameMs = 1000 / clip.fps;
  const t0 = performance.now();
  try {
    for (let f = 0; f < clip.frameCount; f++) {
      if (opts.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      studio.renderFrame(f);
      track.requestFrame?.();
      opts.onProgress?.((f + 1) / clip.frameCount);
      const wait = t0 + (f + 1) * frameMs - performance.now();
      await new Promise((r) => setTimeout(r, Math.max(0, wait)));
    }
  } finally {
    rec.stop();
    await done;
    track.stop();
    studio.dispose();
  }
  return new Blob(chunks, { type: mime });
}

/**
 * Render the clip to an animated GIF (Uint8Array). GIFs get big fast, so: lower frame rate and
 * size. opts: { width, background, view, avatar, fps (default 15), onProgress, signal }
 */
export async function renderGIF(clip, opts = {}) {
  const width = opts.width || 360;
  const height = Math.round(width * (opts.portrait ? 16 / 9 : 1));
  const fps = Math.min(opts.fps || 15, clip.fps);
  await loadAvatar(opts.avatar).catch((e) => console.error(e)); // falls back to the mannequin
  const studio = createStudio(clip, { width, height, background: opts.background, view: opts.view, avatar: opts.avatar });
  const ctx2d = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  ctx2d.canvas.width = width;
  ctx2d.canvas.height = height;
  const frames = [];
  const step = clip.fps / fps;
  try {
    for (let t = 0; t < clip.frameCount; t += step) {
      if (opts.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      studio.renderFrame(Math.min(clip.frameCount - 1, Math.round(t)));
      ctx2d.drawImage(studio.canvas, 0, 0);
      frames.push(ctx2d.getImageData(0, 0, width, height).data);
      opts.onProgress?.(Math.min(0.9, (t + step) / clip.frameCount * 0.9));
      if (frames.length % 5 === 0) await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    studio.dispose();
  }
  const gif = encodeGIF(frames, width, height, fps);
  opts.onProgress?.(1);
  return gif;
}
