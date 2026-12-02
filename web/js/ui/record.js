// Record: camera preview with an optional live skeleton, front/back switch, countdown timer,
// record/stop. When you stop, the video goes straight to processing.

import { h, toast } from "./dom.js";
import { openCamera, startRecording, stopStream } from "../capture/camera.js";
import { createDetector } from "../pose/detector.js";
import { drawLandmarks } from "../view/overlay.js";

export function renderRecord(nav) {
  let facing = "environment";
  let delay = 3;
  let live = true;
  let stream = null;
  let recorder = null;
  let started = 0;
  let tick = 0;
  let detector = null;
  let liveTimer = 0;
  let countdownTimer = 0;

  const video = h("video", { autoplay: true, muted: true, playsInline: true });
  const overlay = h("canvas.overlay");
  const countdown = h("div.countdown");
  const hint = h("div.hint", {}, "Step back until your whole body is in view");
  const timer = h("div.timer", {}, "0:00");
  const shutter = h("button.shutter", { "aria-label": "Record", onclick: () => (recorder ? stop() : arm()) });
  const btnFlip = h("button", { onclick: () => switchCamera() }, "⟲ Flip");
  const btnDelay = h("button", { onclick: () => {
    delay = delay === 0 ? 3 : delay === 3 ? 10 : 0;
    btnDelay.textContent = delay ? `⏱ ${delay}s` : "⏱ Off";
  } }, "⏱ 3s");
  const btnLive = h("button", { onclick: () => {
    live = !live;
    btnLive.textContent = live ? "Skeleton on" : "Skeleton off";
    if (!live) overlay.getContext("2d").clearRect(0, 0, overlay.width, overlay.height);
  } }, "Skeleton on");
  const el = h("section.screen", {},
    h("div.stage", {}, video, overlay, countdown, hint,
      h("div.rec-top", {}, h("button", { onclick: () => nav.back() }, "✕"), h("div", { style: { flex: 1 } }), btnLive, btnDelay, btnFlip),
      h("div.rec-controls", {}, h("div.timer"), shutter, timer)));

  async function start() {
    try {
      stopStream(stream);
      stream = await openCamera(facing);
      video.srcObject = stream;
      video.classList.toggle("mirror", facing === "user");
      overlay.classList.toggle("mirror", facing === "user");
      await video.play().catch(() => {});
    } catch (e) {
      console.error(e);
      toast(e.name === "NotAllowedError" ? "Camera permission is needed to record." : `Can't open the camera: ${e.message}`, 4000);
    }
    if (!detector) {
      createDetector("full").then((d) => (detector = d)).catch((e) => console.warn("live preview off:", e));
    }
    clearInterval(liveTimer);
    liveTimer = setInterval(drawLive, 125);
  }

  function drawLive() {
    if (!live || !detector || video.readyState < 2) return;
    const w = (overlay.width = overlay.clientWidth);
    const hh = (overlay.height = overlay.clientHeight);
    const ctx = overlay.getContext("2d");
    ctx.clearRect(0, 0, w, hh);
    // While recording, give the whole phone to the camera and encoder: running the detector
    // here too drops camera frames, which makes the captured motion choppy.
    if (recorder) return;
    try {
      const r = detector.detect(video, performance.now());
      hint.style.display = r ? "none" : "";
      if (!r) return;
      // Map normalised video coords into the letterboxed (object-fit: contain) area.
      const s = Math.min(w / video.videoWidth, hh / video.videoHeight);
      const vw = video.videoWidth * s;
      const vh = video.videoHeight * s;
      ctx.save();
      ctx.translate((w - vw) / 2, (hh - vh) / 2);
      drawLandmarks(ctx, r.image, r.vis, vw, vh);
      ctx.restore();
    } catch (e) {
      /* a dropped preview frame is fine */
    }
  }

  async function switchCamera() {
    if (recorder) return;
    facing = facing === "user" ? "environment" : "user";
    await start();
  }

  function arm() {
    if (!stream) return toast("The camera isn't ready.");
    shutter.disabled = true;
    let n = delay;
    const step = () => {
      if (n <= 0) {
        countdown.textContent = "";
        shutter.disabled = false;
        record();
        return;
      }
      countdown.textContent = n;
      n--;
      countdownTimer = setTimeout(step, 1000);
    };
    step();
  }

  function record() {
    recorder = startRecording(stream);
    started = performance.now();
    shutter.classList.add("recording");
    btnFlip.disabled = true;
    tick = setInterval(() => {
      const s = (performance.now() - started) / 1000;
      timer.textContent = `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
    }, 250);
  }

  async function stop() {
    clearInterval(tick);
    shutter.classList.remove("recording");
    const blob = await recorder.stop();
    recorder = null;
    cleanup();
    const name = `Take ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    nav.replace("process", { blob, name, mirrored: facing === "user" });
  }

  function cleanup() {
    clearInterval(liveTimer);
    clearInterval(tick);
    clearTimeout(countdownTimer);
    stopStream(stream);
    stream = null;
    detector?.close();
    detector = null;
  }

  start();
  return {
    el,
    destroy: cleanup,
    onBack() {
      if (recorder) {
        stop();
        return true;
      }
      return false;
    },
  };
}
