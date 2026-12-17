// The Unlit Fallows: boot and run the app. One WebGL canvas shows the moonlit stage with the three
// characters on it; three screens of DOM over it (title, cast gallery, stroll) move the camera
// and the cast around that one stage. This file wires it together:
//   renderer (engine/renderer.js) → stage (world/stage.js) → the cast's figures (chars/cast.js,
//   the test puppet standing in for models that have not landed yet) → the troupe and the
//   camera director (ui/) → the screens → the frame loop (engine/loop.js). The vignette and the
//   grain are the last draw of every frame (render/film.js).
//
// Screen changes (go): only the screen being shown takes input. The one being left is inert at
// once (its buttons stop taking taps while it fades out), presses on the keyboard that nobody
// took are forgotten, and a change that dips to black is pending until the curtain is down:
// another request meanwhile changes where it goes instead of starting a second change.
//
// Query parameters (tests and screenshots):
//   ?screen=title|cast|stroll   start there          ?c=<index>   the character (gallery; stroll leader)
//   ?quality=low|high           force the tier       ?still=1     freeze time after the first second
//   ?stats=1                    a small frame counter in the corner
//   ?twos=1                     the cast animated "on twos" (poses held 1/12 s, like stop-motion)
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
import { createFilm } from "./render/film.js";
import { CAST, makeFigure } from "./chars/cast.js";
import { createTroupe } from "./ui/troupe.js";
import { createDirector } from "./ui/director.js";
import { createLoading, createNotice, createCurtain } from "./ui/overlay.js";
import { refreshSketches } from "./ui/dom.js";
import { createTitle } from "./ui/title.js";
import { createGallery } from "./ui/gallery.js";
import { createStroll } from "./ui/stroll.js";

// The module graph has loaded: index.html's boot watchdog stands down.
window.__hhBooted = true;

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
      makeFigure(c.key, { castShadow: false }).then((f) => {
        loading.progress(0.3 + 0.45 * (++loaded / CAST.length));
        return f;
      }),
    ),
  );

  const camera = new THREE.PerspectiveCamera(34, view.width / view.height, 0.1, 400);
  const director = createDirector(camera);
  const troupe = createTroupe(stage.scene, figures, CAST, { tier: view.tier, twos: query.get("twos") === "1", light: stage.shadowLight });
  // Each idles in its own time: start their idle loops at different points.
  troupe.actors.forEach((a, i) => a.anim.update(2.3 + i * 3.7));
  const keys = createKeys();

  const ctx = { stage, troupe, director, camera, view, canvas, keys, version: VERSION, query, curtain, go, back: () => window.game.onBack() };
  const screens = { title: createTitle(ctx), cast: createGallery(ctx), stroll: createStroll(ctx) };
  const ui = document.getElementById("ui");
  for (const s of Object.values(screens)) {
    s.el.inert = true; // nothing takes input until it is the screen shown
    ui.append(s.el);
  }

  let readyAfter = Infinity;
  /** A change waiting for the curtain to come down: { name, params }, retargeted by later requests. */
  let pending = null;
  /**
   * Change screen. Moves that teleport everyone (into or out of the stroll) dip to black first;
   * while the curtain is coming down, another request changes where it goes. Returns false
   * when there is nothing to do.
   */
  function go(name, params = {}) {
    const next = screens[name];
    if (!next) return false;
    if (pending) {
      pending.name = name;
      pending.params = params;
      return true;
    }
    if (next === screen) return false;
    const from = screen ? screen.name : null;
    delete body.dataset.ready;
    if (screen) screen.el.inert = true; // its buttons stop taking taps now, not after the fade
    if (from && (name === "stroll" || from === "stroll")) {
      pending = { name, params };
      curtain.close(() => {
        const p = pending;
        pending = null;
        if (screens[p.name] === screen) {
          screen.el.inert = false; // asked to go back where it was: stay
          readyAfter = loop.frames + 1;
        } else swap(screens[p.name], p.name, p.params, from);
      });
    } else swap(next, name, params, from);
    return true;
  }
  function swap(next, name, params, from) {
    screen?.exit(name);
    keys.flush(); // a key pressed on the last screen is not acted on by this one
    screen = next;
    next.el.inert = false;
    body.dataset.screen = name;
    next.layout?.();
    next.enter(params, from);
    requestAnimationFrame(() => refreshSketches(next.el));
    readyAfter = loop.frames + 1;
  }

  // The vignette and the grain: the last draw of every frame, at the canvas's resolution.
  const film = createFilm();
  stage.scene.add(film.mesh);
  film.setPixelRatio(view.pixelRatio);

  function update(dt) {
    screen?.update(dt);
    troupe.update(dt);
    director.update(dt, view.width, view.height);
    stage.update(dt, camera);
    film.update(dt);
  }

  const stats = query.get("stats") === "1" ? document.body.appendChild(Object.assign(document.createElement("p"), { className: "stats" })) : null;
  let statsAt = 0, shadowMoves = -1;
  function render() {
    // The shadow map is drawn only when the stage moves its shadow box (nothing that casts moves).
    if (stage.shadowMoves !== shadowMoves) {
      shadowMoves = stage.shadowMoves;
      view.updateShadows();
    }
    view.render(stage.scene, camera);
    if (!body.dataset.ready && screen && loop.frames >= readyAfter && !curtain.busy && (screen.ready ? screen.ready() : true)) body.dataset.ready = "1";
    if (stats && performance.now() - statsAt > 500) {
      statsAt = performance.now();
      const s = view.stats;
      stats.textContent = `${(1000 / s.frameMs).toFixed(0)} fps · ${s.calls} calls · ${(s.triangles / 1000).toFixed(1)}k tris · ×${s.pixelRatio} · ${view.tier}`;
    }
  }

  const loop = createLoop(update, render, {
    still,
    onFrame: (ms, busy) => {
      if (view.frame(ms, busy)) film.setPixelRatio(view.pixelRatio);
    },
  });

  // Window changes, pause and resume, a lost picture.
  const fit = () => {
    view.resize();
    camera.aspect = view.width / view.height;
    screen?.layout?.();
    refreshSketches();
  };
  const onResize = () => {
    fit();
    if (loop.paused && !view.lost && !notice.visible) {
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
  // Every program is rebuilt after a restore: compile them before the first frame (the notice
  // stays up meanwhile), instead of freezing on a frame that links them all at once.
  view.onRestored = async () => {
    clearTimeout(restoreTimer);
    fit();
    try {
      await view.renderer.compileAsync(stage.scene, camera);
    } catch {
      /* compiling early is only an optimisation */
    }
    if (view.lost) return; // lost again meanwhile
    notice.hide();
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
        redraw: { ...s.redraw }, // the last frame that redrew the shadow map (with its shadow pass)
        programs: s.programs,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        frameMs: s.frameMs,
        missRate: s.missRate,
        resolutionSteps: s.steps,
        paused: loop.paused,
        pausedFor: loop.reasons,
        frames: loop.frames,
        time: loop.time,
        lost: view.lost,
        camera: { position: camera.position.toArray(), fov: camera.fov },
        actors: troupe.actors.map((a) => ({
          key: a.key, name: a.cast.name, fallback: a.figure.fallback, scale: a.scale, height: a.height, visible: a.root.visible && !!a.root.parent, shadow: a.shadow,
          x: a.x, y: a.y, z: a.z, yaw: a.yaw, speed: a.speed, mode: a.mode, clip: a.anim.current, clipTime: a.anim.time, dim: a.dim,
          steps: a.anim.acting?.events.steps ?? 0, // footfalls so far (none in a glide)
        })),
        gallery: screens.cast.state,
        stroll: screens.stroll.state,
      };
    },
    /** Hooks for the browser test. */
    test: {
      placeHero: (x) => screens.stroll.place(x),
      redrawShadows: () => view.updateShadows(),
      loseContext: () => view.renderer.forceContextLoss(),
      restoreContext: () => view.renderer.forceContextRestore(),
      /**
       * Where actor i's head is on screen (CSS px [x, y]): its measured points (chars/cast.js
       * measureHead: low, front, top), its eyes, and `box` [left, top, right, bottom] round its
       * measured box (hat brim and ear tips included).
       */
      headOnScreen(i) {
        const a = troupe.actors[i], head = a?.figure.bones.Head, hd = a?.figure.head;
        if (!head || !hd) return null;
        const v = new THREE.Vector3(), W = window.innerWidth, H = window.innerHeight;
        const at = () => (v.project(camera), [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H]);
        head.updateWorldMatrix(true, false);
        const out = {};
        for (const k of ["low", "front", "top"]) out[k] = (v.fromArray(hd[k]).applyMatrix4(head.matrixWorld), at());
        out.eyes = Object.keys(a.figure.bones).filter((n) => /^(Pupil|Eye)/.test(n)).map((n) => (v.setFromMatrixPosition(a.figure.bones[n].matrixWorld), at()));
        out.box = [Infinity, Infinity, -Infinity, -Infinity];
        for (let k = 0; k < 8; k++) {
          const [x, y] = (v.set(k & 1 ? hd.max[0] : hd.min[0], k & 2 ? hd.max[1] : hd.min[1], k & 4 ? hd.max[2] : hd.min[2]).applyMatrix4(head.matrixWorld), at());
          out.box = [Math.min(out.box[0], x), Math.min(out.box[1], y), Math.max(out.box[2], x), Math.max(out.box[3], y)];
        }
        return out;
      },
      /** The scarecrow pole: its post's x on the lane (m) and its cross (stage.spots.poleCross) on screen, `rect` [left, top, right, bottom] in CSS px. */
      poleOnScreen() {
        const b = stage.spots.poleCross, v = new THREE.Vector3(), W = window.innerWidth, H = window.innerHeight;
        const r = [Infinity, Infinity, -Infinity, -Infinity];
        for (let k = 0; k < 8; k++) {
          v.set(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z).project(camera);
          const x = ((v.x + 1) / 2) * W, y = ((1 - v.y) / 2) * H;
          r[0] = Math.min(r[0], x);
          r[1] = Math.min(r[1], y);
          r[2] = Math.max(r[2], x);
          r[3] = Math.max(r[3], y);
        }
        return { x: stage.spots.pole.x, rect: r };
      },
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
