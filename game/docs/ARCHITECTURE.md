# The Unlit Fallows: how the game is put together

A dark, gothic-whimsical 3D side-scroller for Android phones. It is a web app (`game/web`,
three.js, plain ES modules with an import map, no bundler, no framework) inside a small Java
WebView shell (`game/android`), the same way PocketMocap is built. Everything is procedural or
sculpted by our own tools: no downloaded art, no textures, no fonts, no network at run time.

This first milestone is **the cast**: the three characters, shown on a moonlit stage (title
screen, cast gallery with turntable and animations, and a short side-on "stroll" that shows them
at game size). Gameplay comes next and builds on the same modules.

## Layout

```
game/web/index.html            the app: canvas + UI root, import map (three, three/addons/)
game/web/css/game.css          all UI styling (tokens at the top)
game/web/js/main.js            boot: renderer, stage, cast, screens; window.game hooks for Android
game/web/js/engine/renderer.js createRenderer(canvas, opts): WebGLRenderer, tier guess, tone mapping,
                               dynamic resolution, shadow map on demand, context loss/restore, stats
game/web/js/engine/resolution.js  createResolution(levels): the dynamic-resolution rules (pure, node-tested)
game/web/js/engine/loop.js     createLoop(update, render, opts): requestAnimationFrame capped at 60 fps,
                               clamped dt, pause reasons (hidden tab, app paused, context lost), ?still=1
game/web/js/engine/input.js    haptic, createKeys (held/take/flush), holdButton, trackGestures, onSwipe
game/web/js/render/materials.js   character materials + pattern shader
game/web/js/render/palette.js     the world's colours as one object
game/web/js/render/film.js     createFilm(): vignette + stop-motion grain, the last draw of every frame
game/web/js/chars/cast.js      CAST (array: key, name, role, profile, blurb, abilities, rim, standIn),
                               castEntry, loadModel, makeFigure (falls back to "dummy" with a warning)
game/web/js/chars/testposes.js sculpt-check poses                              (exists)
game/web/js/chars/quat.js      quaternion/vector helpers on plain arrays (pure, runs in node)
game/web/js/chars/clips.js     procedural animation clips (pure, runs in node)
game/web/js/chars/profiles.js  per-character animation personality (pure data)
game/web/js/chars/animator.js  createAnimator(figure, profile): blends clips, drives bones, springs
game/web/js/world/stage.js     createStage(opts): the moonlit diorama (backdrop, ground, props, atmosphere)
game/web/js/world/props.js     the set dressing; GATE_X = the field gates that close the lane's ends
game/web/js/ui/dom.js          h() element builder, hand-cut shapes (cut), sketched frames, icons
game/web/js/ui/logo.js         the paper-cut "The Unlit Fallows" logo (SVG; a short first word is set small above)
game/web/js/ui/troupe.js       createTroupe: an Actor per cast member (walk/run/jump/turn, dimming,
                               blob shadows) driven by the screens
game/web/js/ui/director.js     createDirector(camera): critically damped camera moves + lens shift
game/web/js/ui/overlay.js      loading lantern, notices (context lost), the curtain between screens
game/web/js/ui/title.js        title screen (line-up, drifting camera, logo, two buttons)
game/web/js/ui/gallery.js      cast gallery (carousel, turntable, zoom, card, moves, game size)
game/web/js/ui/stroll.js       side-on stroll (hero control, two followers, leading camera)
game/web/preview.html, js/preview.js   development contact sheet                (exists)
game/web/stage-test.html, anim-test.html, js/dev/   development test pages (not in the APK)
game/tools/                    sculpt.py, bake_characters.py, shot.mjs, vendor.mjs, serve.mjs
game/tests/unit/*.test.js      node --test (npm run game:test)
game/tests/browser/e2e.mjs     Playwright run of the real app (npm run game:test:browser)
game/android/                  WebView shell + build.sh (npm run game:apk → build/unlit-fallows.apk)
```

## Conventions

- **Space**: metres, Y up. Characters face +Z in their own space; in the side-scroller the
  camera looks down −Z at the action plane z = 0 and the hero walks along ±X (a figure's
  `root.rotation.y = +90°` faces right).
- **Rig**: PocketMocap's 22 bones (Hips, Spine, Spine1, Spine2, Neck, Head, Left/Right Shoulder,
  Arm, ForeArm, Hand, UpLeg, Leg, Foot, ToeBase) plus a few extra bones per character. The rest
  pose is the T-pose with identity local rotations: X = the character's left, Y = up,
  Z = forward. A left arm lowers with a rotation about Z by a negative angle, a knee bends with
  a rotation of the shin about +X, an elbow (left) with a rotation of the forearm about −Y.
  Proportions differ per character, so animation is written as **rotations and limb directions**,
  never as joint positions; the hips' height comes from the figure (`figure.rest.Hips.y`).
- **Figures**: `await makeFigure(key)` → `{ key, root, bones, rest, meshes, info }`.
  `figure.root` is a THREE.Group to place in the world; `bones[name]` are THREE.Bone;
  `rest[name]` their rest offsets; `info` is the GLB's `extras.hollowHarvest`
  (`height`, `hips`, `bones` = all bone names including extras, `triangles`, plus whatever the
  sculpt file added).
- **Pure logic is three-free.** `quat.js`, `clips.js`, `profiles.js` and the blending core use
  plain arrays (`[x, y, z, w]` quaternions) so `node --test` can run them; only thin adapters
  touch three.js objects.
- **Colours** come from `render/palette.js` (world) and CSS tokens (UI). No stray hex values.
- **Performance budget** (mid-range phone, WebView): 60 fps, at most ~120 draw calls and ~150k
  triangles per frame **including the shadow pass** on the frames that redraw the shadow map
  (`view.stats` counts both, from `renderer.info`). One
  shadow-casting light (1024² map) on the high tier, none on the low tier. Shadow casters stand
  still: the map is drawn on demand (`view.updateShadows()`, when `stage.shadowMoves` changes and
  after a context restore), and the figures have blob shadows instead of casting. One `Skeleton`
  per figure (`shareSkeleton`): every skinned mesh of a figure binds the same one.
- **Frame rate**: the loop draws at most 60 frames a second, even on 90/120 Hz panels. Dynamic
  resolution (`engine/resolution.js`) aims for no missed display refreshes, not a frame-time
  number: misses step the pixel ratio down, a descent that does not make frames quicker is undone
  and left alone for a minute (doubling), and it steps back up only with time to spare.
- **Overlays**: the vignette and grain are one full-screen triangle drawn in WebGL
  as the last draw (`render/film.js`), so they follow the canvas's pixel ratio. No CSS layers over
  the canvas that animate or cover the screen (they are composited at the device's full resolution).
- **Shaders**: `customProgramCacheKey` varies only with the shader code, never with per-material
  values (those go in uniforms), so equal code shares one program. No derivatives (`dFdx`,
  `fwidth`) inside branches that differ per pixel: compute them at the top. No `fract(sin(…) * 43758.5)`
  hashes (large-argument `sin` differs between mobile GPUs and costs a transcendental per hash);
  use the sin-free hashes in materials.js.
- **Allocation**: no objects, arrays or closures created per frame in update or render paths
  (the animator test checks this). Number boxing by the JS engine is tolerated.
- **Android**: `window.game = { onBack(): boolean, onPause(), onResume() }`. `onBack` returns
  false on the title screen so the app closes. `window.AndroidBridge?.vibrate(ms)` is optional.
  The shell (package `app.unlitfallows`) compiles against API 23 with Java 8 (no lambdas, no
  AndroidX). Because the WebView often reports no `env(safe-area-inset-*)`, the shell reads the
  display cut-out's safe insets (API 28, by reflection) whenever the window insets change and
  sets them on the root element as CSS pixels: `--cut-t`, `--cut-r`, `--cut-b`, `--cut-l`
  (game.css keeps controls clear of them). On 90/120 Hz panels it asks for the 60 Hz display
  mode at the same resolution, else a multiple of 60 (`preferredDisplayModeId`, API 23), so the
  60 fps cap lands on whole refreshes.
- **Screens**: a screen change (`go(name)` in main.js) is queued while the curtain closes; the
  latest request wins. The outgoing screen is `inert` from the moment it is asked to leave, and
  `keys.flush()` runs on every change, so no tap or key meant for one screen acts on the next.
- **Tests**: every screen sets `document.body.dataset.screen` and `data-ready="1"` once it can be
  used, so the browser test can wait on them.
- **Code style**: as in `web/js`: small modules, a comment block at the top of each file saying
  what it is for, JSDoc on exported functions, no dependencies beyond three.

## Contracts between modules

```js
// chars/animator.js
const anim = createAnimator(figure, profile, { twos });  // profile: an entry of PROFILES (profiles.js)
anim.clips                // names it can play: "idle", "walk", "run", "jump", "fall", "land", "hurt", "signature", ...
anim.play(name, { fade = 0.2, speed = 1, once = false, onDone } = {})
anim.update(dt)           // advances time, blends, writes bone rotations and the hips' position
anim.speedOf(name)        // ground speed in m/s that matches the feet for "walk"/"run" (0 for others)
anim.current              // name of the clip being played
anim.info(name).marks     // named times (s): jump.takeoff, land.settled, walk.stepL/stepR, signature.peak
anim.twos                 // on twos: poses held for 1/12 s with a small boil (?twos=1)

// chars/clips.js: an arm spec can reach for a point (two-bone IK, blended in by atW 0..1):
//   a.at = [x, y, z] in the frame the arm's angles are written in, or in the head's frame with
//   a.atHead = 1; the middle of the hand goes there. rig.crown = top of the head above the head
//   joint (info.crown from the sculpt, else 10% of the standing height).
// chars/profiles.js: cheer.style = "v" | "clap" | "shake"; signatures declare their `peak` (0..1)

// world/stage.js
const stage = createStage({ quality });          // quality: "high" | "low"
stage.scene               // THREE.Scene with sky, moon, lights, fog, ground and props already in it
stage.update(dt, camera)  // wind, fireflies, parallax
stage.spots               // { lineup: [Vector3, Vector3, Vector3], hero: Vector3 } places to stand
stage.walk                // { minX, maxX, z } the strip the stroll uses (ground at y = 0 there)
stage.shadowMoves         // counts the shadow box's moves: redraw the shadow map when it changes
stage.dispose()

// engine/renderer.js
const view = createRenderer(canvas, { quality });
view.render(scene, camera); view.frame(frameMs, busyMs); view.updateShadows(); view.stats

// engine/resolution.js (pure)
const res = createResolution(levels, { start });  // level 0 = sharpest
res.frame(frameMs, busyMs) // → the new level when it changes, else -1

// render/film.js
const film = createFilm();  // film.mesh (add to the scene, drawn last), film.update(dt),
                            // film.setPixelRatio(r) (the grain is sized in CSS pixels), film.dispose()

// chars/cast.js
shareSkeleton(root)        // one Skeleton for every SkinnedMesh under root (makeFigure calls it)

// ui/troupe.js
const troupe = createTroupe(scene, figures, CAST, { tier, twos });
```
