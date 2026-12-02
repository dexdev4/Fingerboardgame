// Editor: watch the animation on the 3D mannequin, compare with the source video, trim the
// start/end, set smoothing and root motion, then export.

import { h, segmented, toast } from "./dom.js";
import { loadTake, saveTake } from "../store/takes_db.js";
import { detectionRate, formatSeconds, solveWithSettings } from "../motion/take.js";
import { Viewer } from "../view/viewer.js";
import { drawLandmarks } from "../view/overlay.js";

export function renderEditor(nav, { id }) {
  let take = null;
  let clip = null;
  let viewer = null;
  let playing = true;
  let speed = 1;
  let pos = 0; // frame within the trimmed clip (fractional while playing)
  let raf = 0;
  let last = 0;
  let saveTimer = 0;
  let pipVideo = null;
  let pipCanvas = null;

  const canvas = h("canvas");
  const viewerBox = h("div.viewer", {}, canvas);
  const nameInput = h("input.title", { type: "text", maxLength: 60, onchange: () => {
    take.name = nameInput.value.trim() || take.name;
    persist();
  } });
  const playBtn = h("button.icon", { onclick: () => setPlaying(!playing) }, "⏸");
  const scrub = h("input", { type: "range", min: 0, max: 0, step: 1, value: 0, oninput: () => {
    setPlaying(false);
    pos = +scrub.value;
    showFrame();
  } });
  const time = h("div.time", {}, "0:00.0");
  const panel = h("div.panel");
  const el = h("section.screen", {},
    h("div.bar", {}, h("button.icon", { onclick: () => nav.back() }, "←"), nameInput,
      h("button.primary", { onclick: () => take && nav.go("export", { take, clip }) }, "Export")),
    viewerBox,
    h("div.transport", {}, h("div.row", {}, playBtn, scrub, time)),
    panel);

  function setPlaying(p) {
    playing = p;
    playBtn.textContent = p ? "⏸" : "▶";
  }

  function resolve(keepPos = true) {
    const old = clip ? pos / Math.max(1, clip.frameCount - 1) : 0;
    clip = solveWithSettings(take);
    viewer.setClip(clip);
    scrub.max = Math.max(0, clip.frameCount - 1);
    pos = keepPos ? old * Math.max(0, clip.frameCount - 1) : 0;
    showFrame();
  }

  function showFrame() {
    if (!clip || !clip.frameCount) return;
    const f = Math.min(clip.frameCount - 1, Math.floor(pos));
    viewer.setFrame(f);
    scrub.value = f;
    time.textContent = `${formatSeconds(f / clip.fps)} / ${formatSeconds((clip.frameCount - 1) / clip.fps)}`;
    if (pipVideo && pipVideo.readyState >= 1) {
      const src = take.settings.start + f;
      const t = src / take.fps;
      if (!playing || Math.abs(pipVideo.currentTime - t) > 0.25) pipVideo.currentTime = Math.min(t, pipVideo.duration || t);
      const fr = take.frames[src];
      const w = (pipCanvas.width = pipCanvas.clientWidth);
      const hh = (pipCanvas.height = pipCanvas.clientHeight);
      const ctx = pipCanvas.getContext("2d");
      ctx.clearRect(0, 0, w, hh);
      if (fr?.image) drawLandmarks(ctx, fr.image, fr.vis, w, hh, { lineWidth: 2 });
    }
  }

  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    if (!playing || !clip || clip.frameCount < 2) return;
    pos += dt * clip.fps * speed;
    if (pos > clip.frameCount - 1) pos = 0;
    showFrame();
  }

  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveTake(take).catch((e) => console.error(e)), 400);
  }

  function buildPanel() {
    const s = take.settings;
    const n = take.frames.length;
    const startLabel = h("span");
    const endLabel = h("span");
    const startIn = h("input", { type: "range", min: 0, max: n - 2, step: 1, value: s.start });
    const endIn = h("input", { type: "range", min: 1, max: n, step: 1, value: s.end ?? n });
    const labels = () => {
      startLabel.textContent = formatSeconds(s.start / take.fps);
      endLabel.textContent = formatSeconds((s.end ?? n) / take.fps);
    };
    startIn.oninput = () => {
      s.start = Math.min(+startIn.value, (s.end ?? n) - 2);
      startIn.value = s.start;
      labels();
    };
    endIn.oninput = () => {
      s.end = Math.max(+endIn.value, s.start + 2);
      endIn.value = s.end;
      labels();
    };
    startIn.onchange = endIn.onchange = () => {
      resolve(false);
      persist();
    };
    const smoothLabel = h("span", {}, smoothText(s.smoothing));
    const smoothIn = h("input", { type: "range", min: 0, max: 1, step: 0.05, value: s.smoothing,
      oninput: () => (smoothLabel.textContent = smoothText(+smoothIn.value)),
      onchange: () => {
        s.smoothing = +smoothIn.value;
        resolve();
        persist();
      } });
    labels();
    const rate = detectionRate(take);
    panel.replaceChildren(
      h("h2", {}, "Trim"),
      h("div.kv", {}, h("span", {}, "Start"), startLabel), startIn,
      h("div.kv", {}, h("span", {}, "End"), endLabel), endIn,
      h("h2", {}, "Smoothing"),
      h("div.kv", {}, h("span", {}, "Less jitter vs. more detail"), smoothLabel), smoothIn,
      h("h2", {}, "Movement"),
      segmented([["inplace", "In place"], ["track", "Follow movement"]], s.root, (v) => {
        s.root = v;
        resolve();
        persist();
      }),
      h("p.dim.small", {}, s.root === "track"
        ? "The character travels and jumps like the person did (side to side and up/down)."
        : "The character stays on the spot with its feet on the floor (best for loops and game moves)."),
      h("h2", {}, "Playback"),
      segmented([[0.25, "¼×"], [0.5, "½×"], [1, "1×"]], speed, (v) => (speed = v)),
      h("h2", {}, "Capture"),
      h("div.kv", {}, h("span", {}, "Person found"), h("span", { style: { color: rate < 0.8 ? "var(--accent)" : "var(--ok)" } }, `${Math.round(rate * 100)}% of frames`)),
      h("div.kv", {}, h("span", {}, "Frames"), h("span", {}, `${n} at ${take.fps} fps`)),
      h("div.kv", {}, h("span", {}, "Longest gap filled"), h("span", {}, `${clip?.stats?.longestGap ?? 0} frames`)),
      rate < 0.8 ? h("p.small", { style: { color: "var(--accent)" } }, "Some frames had no person in view; those parts are filled in and may look smooth or floaty. Trim them off if they look wrong.") : null);
  }

  const smoothText = (v) => (v === 0 ? "Raw" : v < 0.35 ? "Light" : v < 0.7 ? "Medium" : "Strong");

  loadTake(id).then((t) => {
    if (!t) {
      toast("That take couldn't be loaded.");
      nav.back();
      return;
    }
    take = t;
    nameInput.value = t.name;
    viewer = new Viewer(canvas);
    if (t.video) {
      pipVideo = h("video", { muted: true, playsInline: true, src: URL.createObjectURL(t.video) });
      pipCanvas = h("canvas");
      viewerBox.append(h("div.pip", { onclick: (e) => e.currentTarget.remove() }, pipVideo, pipCanvas));
    }
    resolve(false);
    buildPanel();
    raf = requestAnimationFrame(loop);
  }).catch((e) => {
    // Never leave a blank editor: say what happened.
    console.error(e);
    panel.replaceChildren(h("h2", {}, "This take couldn't be opened"),
      h("p.dim.small", {}, `${e.message}. Try recording again with your whole body in view.`));
  });

  return {
    el,
    onShow() {
      viewer?.resize();
    },
    destroy() {
      cancelAnimationFrame(raf);
      viewer?.dispose();
      if (pipVideo) URL.revokeObjectURL(pipVideo.src);
    },
  };
}
