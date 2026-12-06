// Process: analyse a video frame by frame with the on-device pose detector, then save the take
// and open it in the editor.

import { h, segmented, toast } from "./dom.js";
import { loadVideo, processVideo } from "../capture/video_frames.js";
import { createDetector } from "../pose/detector.js";
import { drawLandmarks } from "../view/overlay.js";
import { createTake, detectionRate, formatSeconds } from "../motion/take.js";
import { saveTake } from "../store/takes_db.js";

const MAX_STORED_VIDEO = 80 * 1024 * 1024; // keep source videos up to 80 MB for side-by-side preview

export function renderProcess(nav, { blob, name }) {
  let quality = "full";
  let fps = 30;
  let abort = null;
  let video = null;

  const stageVideo = h("video", { muted: true, playsInline: true });
  const overlay = h("canvas.overlay");
  const nameInput = h("input", { type: "text", value: name || "New take", maxLength: 60 });
  const bar = h("div");
  const status = h("p.dim.small", {}, "Loading the video…");
  const startBtn = h("button.primary.big", { disabled: true, onclick: () => run() }, "Find the motion");
  const settings = h("div", {},
    h("label.field", {}, "Name"), nameInput,
    h("label.field", {}, "Accuracy"),
    segmented([["full", "Standard (faster)"], ["heavy", "Accurate (slower)"]], quality, (v) => (quality = v)),
    h("label.field", {}, "Frame rate of the animation"),
    segmented([[24, "24 fps"], [30, "30 fps"], [60, "60 fps"]], fps, (v) => (fps = v)),
    h("div", { style: { marginTop: "16px" } }, startBtn));
  const progressBox = h("div", { style: { display: "none" } },
    h("div.progress", {}, bar), status,
    h("button.secondary.big", { style: { marginTop: "10px" }, onclick: () => abort?.abort() }, "Cancel"));
  const el = h("section.screen", {},
    h("div.bar", {}, h("button.icon", { onclick: () => nav.back() }, "←"), h("div.title", {}, "Find the motion")),
    h("div.stage", { style: { flex: "0 0 42vh" } }, stageVideo, overlay),
    h("div.scroll", {}, settings, progressBox, h("p.dim.small", { style: { marginTop: "14px" } },
      "Everything runs on this device; the video is never uploaded.")));

  loadVideo(blob, stageVideo).then((v) => {
    video = v;
    status.textContent = `${formatSeconds(v.duration)} · ${v.videoWidth}×${v.videoHeight}`;
    settings.querySelector("label.field").before(h("p.dim.small", {}, `Video: ${formatSeconds(v.duration)}, ${v.videoWidth}×${v.videoHeight}`));
    startBtn.disabled = false;
  }).catch((e) => {
    console.error(e);
    settings.replaceChildren(h("p", {}, "This video can't be opened here. Try an MP4 or WebM file."), h("button.secondary.big", { onclick: () => nav.back() }, "Back"));
  });

  async function run() {
    settings.style.display = "none";
    progressBox.style.display = "";
    status.textContent = "Starting the pose detector…";
    abort = new AbortController();
    let detector;
    try {
      detector = await createDetector(quality);
    } catch (e) {
      console.error(e);
      status.textContent = `The pose detector couldn't start: ${e.message}`;
      return;
    }
    const t0 = performance.now();
    let found = 0;
    let thumb = null;
    try {
      const results = await processVideo(video, {
        fps,
        maxSide: quality === "heavy" ? 960 : 720,
        signal: abort.signal,
        detect: (canvas, ms) => detector.detectFrame(canvas, ms),
        onProgress: (i, n, r, canvas) => {
          if (r) found++;
          bar.style.width = `${(100 * i) / n}%`;
          const left = ((performance.now() - t0) / i) * (n - i) / 1000;
          status.textContent = `Frame ${i} of ${n} · person found in ${Math.round((100 * found) / i)}% · about ${Math.ceil(left)} s left`;
          const w = (overlay.width = overlay.clientWidth);
          const hh = (overlay.height = overlay.clientHeight);
          const ctx = overlay.getContext("2d");
          ctx.clearRect(0, 0, w, hh);
          const s = Math.min(w / canvas.width, hh / canvas.height);
          ctx.save();
          ctx.translate((w - canvas.width * s) / 2, (hh - canvas.height * s) / 2);
          drawLandmarks(ctx, r?.image, r?.vis, canvas.width * s, canvas.height * s);
          ctx.restore();
          if (i === Math.ceil(n / 2) || !thumb) thumb = makeThumb(canvas, r);
        },
      });
      detector.close();
      const take = createTake({
        name: nameInput.value.trim() || "New take",
        fps, width: video.videoWidth, height: video.videoHeight, duration: video.duration,
        frames: results.map((r) => r || { world: null, image: null, vis: null }),
      });
      take.thumb = thumb;
      take.quality = quality;
      if (blob.size <= MAX_STORED_VIDEO) take.video = blob;
      const rate = detectionRate(take);
      if (rate < 0.1) {
        status.textContent = "";
        progressBox.replaceChildren(
          h("h2", {}, "No person found"),
          h("p.dim", {}, "The detector couldn't see a person in this video. Make sure the whole body is in view, the light is good, and only one person is in the frame."),
          h("button.secondary.big", { onclick: () => nav.back() }, "Back"));
        return;
      }
      const { videoDropped } = await saveTake(take);
      if (videoDropped) toast("Saved the motion (not enough space to keep the video too).");
      nav.replace("editor", { id: take.id });
    } catch (e) {
      detector?.close();
      if (e.name === "AbortError") {
        nav.back();
        return;
      }
      console.error(e);
      status.textContent = `Something went wrong: ${e.message}`;
    }
  }

  function makeThumb(canvas, r) {
    const t = document.createElement("canvas");
    t.width = t.height = 128;
    const ctx = t.getContext("2d");
    const s = Math.max(128 / canvas.width, 128 / canvas.height);
    ctx.drawImage(canvas, (128 - canvas.width * s) / 2, (128 - canvas.height * s) / 2, canvas.width * s, canvas.height * s);
    if (r) {
      ctx.save();
      ctx.translate((128 - canvas.width * s) / 2, (128 - canvas.height * s) / 2);
      drawLandmarks(ctx, r.image, r.vis, canvas.width * s, canvas.height * s, { lineWidth: 2 });
      ctx.restore();
    }
    return t.toDataURL("image/jpeg", 0.75);
  }

  return {
    el,
    destroy() {
      abort?.abort();
      if (stageVideo.src) URL.revokeObjectURL(stageVideo.src);
    },
    onBack() {
      if (abort && !abort.signal.aborted && progressBox.style.display !== "none") {
        abort.abort();
        return true;
      }
      return false;
    },
  };
}
