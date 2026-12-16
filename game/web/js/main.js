// Hollow Harvest: boot and run the app. One WebGL canvas shows the moonlit stage with the three
// characters on it; three screens of DOM over it (title, cast gallery, stroll) move the camera
// and the cast around that one stage. This file wires it together:
//   renderer (engine/renderer.js) → stage (world/stage.js) → the cast's figures (chars/cast.js,
//   the test puppet standing in for models that have not landed yet) → the troupe and the
//   camera director (ui/) → the screens → the frame loop (engine/loop.js).
//
// Query parameters (tests and screenshots):
//   ?screen=title|cast|stroll   start there          ?c=<index>   the character (gallery; stroll leader)
//   ?quality=low|high           force the tier       ?still=1     freeze time after the first second
//   ?stats=1                    a small frame counter in the corner
//
// For the Android shell: window.game = { onBack() → handled?, onPause(), onResume() }, plus
// debug() (renderer.info and the state of every screen) and test hooks for the browser test.
// The body says where it is: data-screen = title | cast | stroll (loading while it loads),
// data-ready = "1" once the screen can be used, data-tier = high | low.

import * as THREE from "three";
import { createRenderer } from "./engine/renderer.js";
import { createLoop } from "./engine/loop.js";
import { createKeys } from "./engine/input.js";
import { createStage, STAGE_RENDER } from "./world/stage.js";
import { CAST, makeFigure } from "./chars/cast.js";
import { createTroupe } from "./ui/troupe.js";
import { createDirector } from "./ui/director.js";
import { createLoading, createNotice, createCurtain } from "./ui/overlay.js";
import { refreshSketches } from "./ui/dom.js";
import { createTitle } from "./ui/title.js";
import { createGallery } from "./ui/gallery.js";
import { createStroll } from "./ui/stroll.js";

/** Shown on the title screen (keep in step with versionName in game/android/AndroidManifest.xml). */
export const VERSION = "0.1";
const SCREENS = ["title", "cast", "stroll"];

const query = new URLSearchParams(location.search);
const still = query.get("still") === "1";
const body = document.body;
const loading = createLoading(document.getElementById("loading"));
const notice = createNotice(document.getElementById("notice"));
const curtain = createCurtain(document.querySelector(".curtain"), { instant: still });
if (still) body.classList.add("still");

// Until the app is up, back closes it and pausing has nothing to stop.
let screen = null;
const state = { ready: false };
window.game = { onBack: () => (screen ? screen.onBack() : false), onPause() {}, onResume() {}, debug: () => ({ screen: null, loading: true }) };

boot().catch((err) => {
  console.error(err);
  loading.fail("The stage could not be set up", String(err?.message || err));
});

async function boot() {
  const canvas = document.getElementById("view");
  let view;
  try {
    view = createRenderer(canvas, { quality: query.get("quality") || "auto", exposure: STAGE_RENDER.exposure });
  } catch (err) {
    loading.fail("This device cannot draw the stage", "WebGL is not available here. Try updating Android System WebView or your browser.");
    throw err;
  }
  body.dataset.tier = view.tier;
  loading.progress(0.08, "Lighting the lanterns…");
  await frame();

  const stage = createStage({ quality: view.tier });
  loading.progress(0.3, "Waking the cast…");
  await frame();

  let loaded = 0;
  const figures = await Promise.all(
    CAST.map((c) =>
      makeFigure(c.key).then((f) => {
        loading.progress(0.3 + 0.45 * (++loaded / CAST.length));
        return f;
      }),
    ),
  );

  const camera = new THREE.PerspectiveCamera(34, view.width / view.height, 0.1, 400);
  const director = createDirector(camera);
  const troupe = createTroupe(stage.scene, figures, CAST, { tier: view.tier });
  // Each idles in its own time: start their idle loops at different points.
  troupe.actors.forEach((a, i) => a.anim.update(2.3 + i * 3.7));
  const keys = createKeys();

  const ctx = { stage, troupe, director, camera, view, canvas, keys, version: VERSION, query, curtain, go, back: () => window.game.onBack() };
  const screens = { title: createTitle(ctx), cast: createGallery(ctx), stroll: createStroll(ctx) };
  const ui = document.getElementById("ui");
  for (const s of Object.values(screens)) ui.append(s.el);

  let readyAfter = Infinity;
  /** Change screen. Moves that teleport everyone (into or out of the stroll) dip to black first. */
  function go(name, params = {}) {
    const next = screens[name], from = screen ? screen.name : null;
    if (!next || next === screen) return;
    delete body.dataset.ready;
    const swap = () => {
      screen?.exit(name);
      screen = next;
      body.dataset.screen = name;
      next.layout?.();
      next.enter(params, from);
      requestAnimationFrame(() => refreshSketches(next.el));
      readyAfter = loop.frames + 1;
    };
    if (from && (name === "stroll" || from === "stroll")) curtain.close(swap);
    else swap();
  }

  function update(dt) {
    screen?.update(dt);
    troupe.update(dt);
    director.update(dt, view.width, view.height);
    stage.update(dt, camera);
  }

  const stats = query.get("stats") === "1" ? document.body.appendChild(Object.assign(document.createElement("p"), { className: "stats" })) : null;
  let statsAt = 0;
  function render() {
    view.render(stage.scene, camera);
    if (!body.dataset.ready && screen && loop.frames >= readyAfter && !curtain.busy && (screen.ready ? screen.ready() : true)) body.dataset.ready = "1";
    if (stats && performance.now() - statsAt > 500) {
      statsAt = performance.now();
      const s = view.stats;
      stats.textContent = `${(1000 / s.frameMs).toFixed(0)} fps · ${s.calls} calls · ${(s.triangles / 1000).toFixed(1)}k tris · ×${s.pixelRatio} · ${view.tier}`;
    }
  }

  const loop = createLoop(update, render, { still, onFrame: (ms, busy) => view.frame(ms, busy) });

  // Window changes, pause and resume, a lost picture.
  const onResize = () => {
    view.resize();
    camera.aspect = view.width / view.height;
    screen?.layout?.();
    refreshSketches();
    if (loop.paused && !view.lost) {
      director.update(0, view.width, view.height);
      render();
    }
  };
  addEventListener("resize", onResize);
  globalThis.screen?.orientation?.addEventListener?.("change", onResize);

  let restoreTimer = 0;
  view.onLost = () => {
    loop.pause("lost");
    notice.show("The lanterns blew out", "The picture was lost for a moment. Relighting…");
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(() => notice.show("Still dark", "The picture has not come back. Reopen the game to light it again."), 6000);
  };
  view.onRestored = () => {
    clearTimeout(restoreTimer);
    notice.hide();
    onResize();
    loop.resume("lost");
  };

  window.game = {
    /** Android back: true if handled (went back a screen), false to let the app close. */
    onBack() {
      return screen ? screen.onBack() : false;
    },
    onPause() {
      loop.pause("app");
      keys.clear();
      screens.stroll.release();
    },
    onResume() {
      loop.resume("app");
    },
    /** A snapshot for tests and debugging: renderer.info, the loop and every screen's state. */
    debug() {
      const s = view.stats, info = view.renderer.info;
      return {
        screen: screen?.name ?? null,
        ready: body.dataset.ready === "1",
        tier: view.tier,
        gpu: view.gpu,
        pixelRatio: view.pixelRatio,
        size: [view.width, view.height],
        calls: s.calls,
        triangles: s.triangles,
        programs: s.programs,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        frameMs: s.frameMs,
        resolutionSteps: s.steps,
        paused: loop.paused,
        pausedFor: loop.reasons,
        frames: loop.frames,
        time: loop.time,
        lost: view.lost,
        camera: { position: camera.position.toArray(), fov: camera.fov },
        actors: troupe.actors.map((a) => ({
          key: a.key, name: a.cast.name, fallback: a.figure.fallback, scale: a.scale, height: a.height, visible: a.root.visible && !!a.root.parent,
          x: a.x, y: a.y, z: a.z, yaw: a.yaw, speed: a.speed, mode: a.mode, clip: a.anim.current, clipTime: a.anim.time, dim: a.dim,
        })),
        gallery: screens.cast.state,
        stroll: screens.stroll.state,
      };
    },
    /** Hooks for the browser test. */
    test: {
      placeHero: (x) => screens.stroll.place(x),
      loseContext: () => view.renderer.forceContextLoss(),
      restoreContext: () => view.renderer.forceContextRestore(),
      go,
    },
  };

  // Build every shader before the first picture, and let the mist and the wind settle in.
  const first = SCREENS.includes(query.get("screen")) ? query.get("screen") : "title";
  const c = Number.parseInt(query.get("c") ?? "", 10);
  loading.progress(0.8, "Raising the moon…");
  go(first, Number.isInteger(c) ? { c } : {});
  director.update(0, view.width, view.height);
  for (let i = 0; i < 180; i++) stage.update(1 / 30, camera);
  try {
    await view.renderer.compileAsync(stage.scene, camera);
  } catch {
    /* compiling early is only an optimisation */
  }
  loading.progress(0.97);
  render();
  loading.done();
  loop.start();
}

/** Wait for the next animation frame (lets the loading bar paint between steps); a hidden page waits 100 ms at most. */
function frame() {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 100);
    requestAnimationFrame(done);
  });
}
