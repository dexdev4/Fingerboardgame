// Stepping through a video file frame by frame (seek, draw, detect) at a fixed rate.
// Seeking makes processing deterministic: every frame is analysed, however slow the phone is.

/** Load a Blob/File into a <video> and resolve once its size and real duration are known. */
export async function loadVideo(blob, video = document.createElement("video")) {
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = URL.createObjectURL(blob);
  await once(video, "loadedmetadata");
  // Videos straight from MediaRecorder often report duration = Infinity until the end is
  // visited: seek far ahead to make the browser find the real length.
  if (!Number.isFinite(video.duration)) {
    video.currentTime = 1e101;
    await once(video, "durationchange");
    video.currentTime = 0;
    await once(video, "seeked");
  }
  if (video.readyState < 2) await once(video, "loadeddata");
  return video;
}

function once(el, ev) {
  return new Promise((resolve, reject) => {
    const ok = () => {
      el.removeEventListener("error", bad);
      resolve();
    };
    const bad = () => {
      el.removeEventListener(ev, ok);
      reject(new Error(el.error ? `Video error ${el.error.code}: ${el.error.message || "can't read this video"}` : "Can't read this video"));
    };
    el.addEventListener(ev, ok, { once: true });
    el.addEventListener("error", bad, { once: true });
  });
}

/**
 * Seek to t seconds and wait until that frame is ready to draw.
 * "seeked" alone isn't enough on some phones: with hardware video decoding the canvas can still
 * get the previous frame. Where available, also wait for the new frame to be presented
 * (requestVideoFrameCallback), with a short timeout in case the browser doesn't report it.
 */
export async function seek(video, t) {
  if (Math.abs(video.currentTime - t) < 1e-4 && video.readyState >= 2) return;
  let presented = null;
  let giveUp = () => {};
  if (typeof video.requestVideoFrameCallback === "function") {
    presented = new Promise((resolve) => {
      const id = video.requestVideoFrameCallback(() => resolve(true));
      giveUp = () => {
        video.cancelVideoFrameCallback?.(id);
        resolve(false);
      };
    });
  }
  const done = once(video, "seeked");
  video.currentTime = t;
  await done;
  if (presented) {
    const timer = setTimeout(giveUp, 300);
    if (await presented) seekStats.presented++;
    else seekStats.timeouts++;
    clearTimeout(timer);
  }
  if (video.readyState < 2) await once(video, "loadeddata");
}

/** For tests: how often a seeked frame was confirmed as presented vs. timed out. */
export const seekStats = { presented: 0, timeouts: 0 };

/**
 * Run `detect` on every frame of the video at `fps`.
 * @param {HTMLVideoElement} video
 * @param {object} opts { fps, maxSide (analysis resolution), detect(canvas, ms), onProgress(i, n, result, canvas), signal }
 * @returns {Promise<Array>} one detection result (or null) per frame
 */
export async function processVideo(video, { fps, maxSide = 640, detect, onProgress, signal }) {
  const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: false });
  const n = Math.max(1, Math.floor(video.duration * fps + 1e-6));
  const results = [];
  for (let i = 0; i < n; i++) {
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    const t = Math.min(i / fps, Math.max(0, video.duration - 0.001));
    await seek(video, t);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const r = await detect(canvas, Math.round((i * 1000) / fps) + 1);
    results.push(r);
    onProgress?.(i + 1, n, r, canvas);
    if (i % 4 === 3) await new Promise((res) => setTimeout(res, 0)); // let the page breathe
  }
  return results;
}
