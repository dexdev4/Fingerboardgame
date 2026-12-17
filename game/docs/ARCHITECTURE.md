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
game/web/js/render/materials.js   character materials + pattern shader, glow material, the shadow proxy's
                               materials (shadow map only, or a planar projected shadow)
game/web/js/render/palette.js     the world's colours as one object
game/web/js/render/film.js     createFilm(): vignette + stop-motion grain, the last draw of every frame
game/web/js/chars/cast.js      CAST (array: key, name, role, profile, blurb, abilities, rim, innerLight?,
                               glow?, stowSide?, standIn), castEntry, loadModel, makeFigure (falls back to
                               "dummy" with a warning), figureFromModel, leanStowed
game/web/js/chars/dress.js     dressFigure: a figure's materials, look at rest (glows, inner light),
                               props on sockets or on other props, swinging props, shadow mode
game/web/js/chars/testposes.js sculpt-check poses, incl. "rest" (the model's own stance, restPose)
game/web/js/chars/quat.js      quaternion/vector helpers on plain arrays (pure, runs in node)
game/web/js/chars/clips.js     procedural animation clips (pure, runs in node)
game/web/js/chars/profiles.js  per-character animation personality (pure data)
game/web/js/chars/animator.js  createAnimator(figure, profile): blends clips, drives bones, springs
game/web/js/chars/acting.js    createActing: what the extra bones, glows, inner light and props do
                               (controllers chosen by the model's info fields; pure, runs in node)
game/web/js/world/stage.js     createStage(opts): the moonlit diorama (backdrop, ground, props, atmosphere)
game/web/js/world/props.js     the set dressing; GATE_X = the field gates that close the lane's ends
game/web/js/ui/dom.js          h() element builder, hand-cut shapes (cut), sketched frames, icons
game/web/js/ui/logo.js         the paper-cut "The Unlit Fallows" logo (SVG; a short first word is set small above)
game/web/js/ui/troupe.js       createTroupe: an Actor per cast member (walk/run/jump/turn, dimming,
                               look at rest, the figures' shadows: blob, planar or none) driven by the screens
game/web/js/ui/director.js     createDirector(camera): critically damped camera moves + lens shift
game/web/js/ui/overlay.js      loading lantern, notices (context lost), the curtain between screens
game/web/js/ui/title.js        title screen (line-up, drifting camera, logo, two buttons)
game/web/js/ui/gallery.js      cast gallery (carousel, turntable, zoom, card, moves, game size); the
                               figure is framed above the stage bar, which stands on a band of night
                               (the stage's front edge, game.css; it runs on under the card to the
                               screen's bottom and right edge), so zoomed in the body passes behind
                               the edge instead of under the controls. The face shot frames the
                               head's measured span (figure.head) as the camera sees it (a muzzle
                               pointing at the lens looks longer); a jump widens the framing from
                               the press by its known peak (`lift`) and, zoomed in, its crouch and
                               landing squash (anim.info `dip`, `sink`), the face held still and
                               the camera quick (0.06 s), so the head stays between the top bar and
                               the band
game/web/js/ui/stroll.js       side-on stroll (hero control, two followers, leading camera); the
                               followers keep the bible's formation (Pomp 1.2 m ahead in the near
                               lane, Woolgather 1.5 m behind in the far lane), places measured from
                               where the hero is now; only their reactions (setting off, stopping,
                               turning) come a little later (Pomp 0.08 s, Woolgather 0.3 s). They
                               walk while he walks, run while he runs (`actor.gaitLock`), catching
                               up at most 1.2× (walking; steps at most 1.4× their own pace) or
                               1.25× (running); Pomp glides (`actor.glides`) when his walk would be
                               too quick. Their speed is capped so they can stop on their places
                               (ARRIVE), and a step never takes one further past its place than it
                               was (a long frame keeps it at its place's pace); one that has gone
                               less than 0.4 m past its place stands rather than turning back
                               (OVERRUN); the one ahead turns less at rest
                               and looks round at him (LEAD_YAW). When he stands they step onto
                               their places, clear of his screen x-range (the overlap dim is for
                               passing him)
game/web/preview.html, js/preview.js   development contact sheet                (exists)
game/web/stage-test.html, anim-test.html, js/dev/   development test pages (not in the APK); anim-test
                               takes &ppm=64 (fixed pixels per metre) and &glow=1 (black, unlit: only
                               the light inside and what it lights stay bright; the e2e flame test:
                               a pixel at 96+ in 80% of 16 walk frames, at least 5 a frame on
                               average)
game/web/assets/characters/    <key>.glb: stook, pomp, woolgather (baked by game/tools/characters/<key>.py)
                               and dummy.glb, the test puppet that stands in for a missing model
game/tools/                    sculpt.py, bake_characters.py, shot.mjs, pageshot.mjs, vendor.mjs, serve.mjs
game/tests/unit/*.test.js      node --test (npm run game:test)
game/tests/browser/e2e.mjs     Playwright run of the real app (npm run game:test:browser); its last
                               part runs a 844×390 phone at 2.6× on Playwright's fake clock (frames
                               of 1/60 s): heads at zoom 100 and through a jump, the band under the
                               card, the stroll's formation while walking and running, cadences, a
                               turn and a stop, the scarecrow's cross clear of heads. Hooks:
                               game.debug() (actors[].steps: footfalls so far, none in a glide),
                               game.test.headOnScreen(i) (chin, snout, crown, eyes and the head's
                               box in CSS px), game.test.poleOnScreen() (the cross's rectangle)
game/android/                  WebView shell + build.sh (npm run game:apk → build/unlit-fallows.apk)
```

## Conventions

- **Space**: metres, Y up. Characters face +Z in their own space; in the side-scroller the
  camera looks down −Z at the action plane z = 0 and the hero walks along ±X (a figure's
  `root.rotation.y = +90°` faces right).
- **Rig**: PocketMocap's 22 bones (Hips, Spine, Spine1, Spine2, Neck, Head, Left/Right Shoulder,
  Arm, ForeArm, Hand, UpLeg, Leg, Foot, ToeBase) plus up to 12 extra bones per character (jaw,
  cape, tail, ears, Woolgather's ShadowHead...: `info.bones` lists them all). The rest
  pose is the T-pose with identity local rotations: X = the character's left, Y = up,
  Z = forward. A left arm lowers with a rotation about Z by a negative angle, a knee bends with
  a rotation of the shin about +X, an elbow (left) with a rotation of the forearm about −Y.
  Proportions differ per character, so animation is written as **rotations and limb directions**,
  never as joint positions; the hips' height comes from the figure (`figure.rest.Hips.y`).
- **Cast keys**: `stook` (Stook, the scarecrow lamplighter and hero: profile `hero`), `pomp`
  (Pomp, the acting count: `vampire`), `woolgather` (Old Woolgather, shepherd and wolf:
  `werewolf`); `profileFor(key)` maps them, anything else gets `dummy`. The model file is `assets/characters/<key>.glb`. Rim colours (CAST `rim`): Stook
  0xffb36b, Pomp 0xa9b4d4, Woolgather 0xb8c4d8 (a cooler blue turned his slate head blue). Its
  strength is `rimPower` (default 0.55); Pomp's is a cool 0.24, because so much of a ball is at a
  grazing angle that a pink rim washed his pale face and waistcoat pink and outlined the whole
  ball in red (his red is the collar's facings and the train's curl only).
- **The cast's key** (`dress.setKey(colour, strength)`, render/materials.js `uKey`): the stage
  lights the cast from behind (the moon) and with a violet fill, which alone turns a near-white
  skull mauve, so the troupe gives every figure a key of its own from the camera's side
  (`PALETTE.light.castKey` 0xdfe6ff × `CAST_KEY` 0.7 in ui/troupe.js): diffuse with a little wrap
  times the albedo, a glint on metal (Old Agnes's brass). It is an emissive term, not a scene
  light, so the set is not lit by it; 0 (the default) turns it off (the dev pages light the
  figures themselves). `dress.setKeyDim(d)` scales the key, the rim and the scene's lights on the
  figure (`uShade`) but not the light inside: Stook goes dark while his lights go out and in
  the strike's burst. `dress.setRimDim(d)` scales the rim as well (the troupe's gallery dimming
  of the back row, `applyLook`); the dress is the rim's only writer (`uRimPower` = `rimPower` ×
  key dim × rim dim), so neither dim undoes the other. `dress.setBurst(k)` shows Strike a Light's rib bars on the ground ahead
  (`ribBarMaterial`: one additive quad in the figure's space, procedural, only while k > 0).
- **Figures**: `await makeFigure(key)` → `{ key, root, bones, rest, meshes, props, dress, info,
  fallback }`. `figure.root` is a THREE.Group to place in the world; `bones[name]` are
  THREE.Bone; `rest[name]` their rest offsets; `meshes` the drawn meshes (the shadow proxy is not
  one of them); `props[name]` the rigid props; `dress` the look API (chars/dress.js, below);
  `info` is the GLB's `extras.hollowHarvest` (`height`, `hips`, `bones` = all bone names
  including extras, `triangles`, `posture`, `sockets`, `props`, `glow`, `bounce`, `shadow`,
  `castShadow`, plus whatever the sculpt file added). A figure starts in the T-pose with its look
  at rest and its props home.
- **Character materials** (render/materials.js, baked by tools/sculpt.py): per vertex a base
  colour, baked AO, a pattern region (at most 16 per character, colours from a 32-colour
  palette), surface coordinates and a glow channel (at most 8). Earned patches use at most 8
  slots. Material slots in the GLB: `body`, `gloss`, `metal` (one shared program), `glow`
  (unlit) and `shadow` (the shadow proxy, never drawn as itself). Light terms on top of three's:
  a rim light (the CAST rim colour) that grazing angles get, scaled by the albedo and by the baked
  AO (so creases and the inside of the rib cage stay dark), and the inner light ("bounce": the
  light inside, e.g. Stook's candle): colour × falloff × how much the surface faces the light
  (from the rest pose: no extra varyings, no texture). Both are a few ALU ops per pixel.
- **Looks at rest**: every screen shows the cast as `dress.rest()` leaves them: Stook's pips lit,
  his flame on and its light inside (`innerLight` 1), Pomp's pupils and belly gem at their rest
  colours (info entries `{channel, rest}`), Woolgather's eyes calm (#AEBB58 at 0.9) and his halo
  off (from his CAST `glow`, because his model's mood table did not survive the bake; his CAST
  `info.moods` puts the table back for the acting layer: figureFromModel merges a CAST entry's
  `info` under the model's). Props sit
  where the info says: Stook's pole stowed on his back with the tether hanging from its nail,
  Pomp's ladle in his right hand and his napkin in its pocket; Woolgather holds nothing. Stook's
  CAST `stowSide` (14) leans the stowed pole that many degrees toward his left seen from the front
  (`leanStowed`, about the pole's foot in its loop): the bake's 9° to his right put the shaft
  straight out of the hat's crown like a mast. The tether's socket moves with the nail but keeps
  its turn, so it still hangs plumb.
- **Acting** (chars/acting.js, made by the animator: `anim.acting`, null for a figure whose info
  has none of the fields below, e.g. the test puppet): controllers that make the extra bones,
  glows, the inner light and the props act. Each is chosen by an info field and reads its
  numbers from it, never from the character key:

  | info field | bones / channels | what it does |
  |---|---|---|
  | `jaw` | Jaw (drive) | rest opening, `chatter` at `chatterHz` when hurt, a clack on each footfall and landing, `pant` while running, `gape` × `open`; past `before` (or `speech[1]`) only once the head is back `headBackFirst`/`headLiftFirst` degrees (and up `headUpFirst` m) |
  | `eyes` | EyeL/EyeR + pip channels | gaze drift ≤ `gaze`, one pip slides to look, `fear`/`surprise` scale, coals (`coal`, `coalScale`) that relight one at a time |
  | `flame` | Flame + flame channel, inner light | flicker at `flickerHz` × health, `runStretch` running, leans from travel, a `bead` that swells with charge, `strike` on the burst; the bounce light follows; the dark channel and the burst darken the rest of him (`setKeyDim`) and the burst shows the rib bars (`setBurst`) |
  | `coat` | CoatL/CoatR/CoatHem (hinges) | panels flap `flap` running and in the air, `open` on the burst; the hem flips to `max` falling and kicks on landings |
  | `hat` | Hat (drive) | keeps its own world turn and follows a beat late (still while the skull is popped), lifts ≤ `lift` in the air, slams `slamDrop` + `slamPitch`, pitches as eyebrows |
  | `rightSole` | RightToeBase | flaps open `swing` through the swing, slaps shut, never dorsiflexes |
  | `lids` | LidBrow_L/R | puppet blinks (sometimes forgets for ten seconds), worry to a flat glare |
  | `thirst` | pupils (scale ≤ `scale[1]`), pupils and gem channels | `rest` → `thirst` colour with the hunger channel |
  | `belly` | Belly (drive) | slosh at `sloshHz` from the body's acceleration, breathing, landing squash and `hurtScaleY`, sucked in to `scale[0]` |
  | `collar` | Collar (hinge + scale Y), CollarScroll | claps `clap` in the hurt, erect and `fullHeightScaleY` tall on rise; the scroll flicks up and flops |
  | `cape` | CapeL/CapeR (springs turned by `pre`) | yaw out `out` in the air and the glide |
  | `train` | Train (spring with a floor), TrainCurl | drags on the ground (`acting.ground`), the curl rolls up standing and lays out gliding |
  | `ears`, `tail` | EarR, EarL (EarR `delay` s late × `scale`), Tail | flicks, pin, swivel; tail sweep, wag, tuck, lift |
  | `skirt` | Skirt (spring), SkirtFront, HoodPoint (hinges) | lags and kicks on footfalls, squashes `squatScaleY`, balloons like a bell falling (wider, shorter, from the hips' downward speed in the air); hitched (hitch channel), the front panel swings to the nearer mitt in front of the belt and is gathered (shortened) into it, never a board out in front; the hood's curl bobs ±`bob` and never lifts |
  | `bell` | Bell (hinge) | rests on the belly `restContact` forward of plumb; each footfall throws it forward (≤ `forward`, kicked to about 30° in the walk so a bell a few pixels tall is seen to move), it swings back and clonks; a mitt over it (hush) holds it |
  | `brow` | Brow | worry `pitch[0]`, `slits` in the Lull, blinks to `shut`, roll drift |
  | `shadowHead` | ShadowHead | the head's turn extrapolated `lead` s ahead, plus a turn toward `acting.lookAt(p)` |
  | `moods` | eyes and halo channels | calm → hungry → ashamed → lull colours and gains; the halo on stress and in the Lull |
  | `pole`, `napkin` | props | drawn from `home` socket to hand and back by the draw channel (0 home, 1 hand, 2 planted for a prop with `planted`: foot on the ground under the hand, upright, leaning ≤ 14° to the body). A prop that gets planted is never attached to the hand: it is carried at its stowed lean with its grip at the hand (`placeProp`), so the pole slides up out of its loop and down behind him instead of swinging along the forearm through his waist and hat (`draws[i].state` 0 → 2 → 0) |
  | `ladle` | RightHand | while the hold channel is on, the hand turns the prop from `uprightHand` tipped `back` (default −50°: forward), leant `out` (16°) away from his side and turned `turn` (90°) about the shaft, so it is carried sloped forward at the shelf with its rim, not its glaze, to the camera. A chin ceiling runs after that and after the clip's own hand (`post`, hold on or off): the bowl's top (its middle `bowlAt` less the `bowl` radius 0.055) stays `faceClear` m (default 0.03) under his chin and snout as posed (figure.head; without one, `clear` m under the lower pupil of `info.thirst.pupils.bones`), turning it down at most to `lowest` (70°) below level; when the fist comes up past the chin line (jump, cheer, hurt, Full Height) the ladle is lowered to his side, down, out and a little forward. So in profile no part of it crosses his face; `acting.test.js` checks every clip (shaft and bowl outside the face, bowl under the chin and eyes, forward of him in idle, walk and run) |

  Clips talk to it through the pose's **act channels** (`ACT` in clips.js, `pose.act[A.name]`,
  0..1 and blended like everything else): hurt, startle, air, impact, squat, joy, charge, burst,
  dark, gape, rise, hunger, glare, hush, hitch, lull, fuss, hold, draw (0..2), look (−1..1).
  `pose.grow` lengthens the thighs and shins (Pomp's Full Height) and `pose.headUp` lifts the head
  off the neck (Stook's skull pop), both through poseFK. Extra bones have a mode: `spring` (a cone
  spring, optionally turned first by `pre` and kept above a `floor` height), `hinge` (one axis:
  a damped angle with gravity, the joint's inertia, limits that bounce and count hits), `drive`
  (acting sets the rotation, position and scale) or `jaw`. The animator runs `acting.update` after
  the pose's joints are known and before the extras step, and `acting.after` once they have
  (the right sole, the held ladle and the props). Glows go through `dress.glowRGB`, the inner light
  through `dress.setBounce` (× `setBounceDim`), props through `dress.attach`/`dress.placeProp`.
  Everything is made at creation; update and after allocate nothing (acting.test.js checks it).
  `acting.reset()` (called by `anim.reset()`, after a figure is placed somewhere else) forgets the
  motion so far: the body's speed and feet, the hat's own turn, the shadow head's lead and
  `lookAt` (whoever wants one sets it again); `dress.reset()` settles the hanging props.
- **Pure logic is three-free.** `quat.js`, `clips.js`, `profiles.js` and the blending core use
  plain arrays (`[x, y, z, w]` quaternions) so `node --test` can run them; only thin adapters
  touch three.js objects.
- **Colours** come from `render/palette.js` (world) and CSS tokens (UI). No stray hex values.
  The world's own lights (lanterns, jack-o'-lanterns, lit windows, the lamp light they cast) stay
  under the hero's: a pale, greyed tallow (value at most 0.85, chroma at most 0.42, halos
  behind the panes so additive glints do not burn to white), so Stook's flame and pips are
  the brightest, warmest thing on screen (bible §4; tests/unit/palette.test.js).
- **Performance budget** (mid-range phone, WebView): 60 fps, at most ~120 draw calls and ~150k
  triangles per frame **including the shadow pass** on the frames that redraw the shadow map
  (`view.stats` counts both, from `renderer.info`; `view.stats.redraw` keeps the last frame that
  redrew it, and the e2e asks for a redraw with `game.test.redrawShadows()` and checks that
  frame). The stage's lit props are merged in 6 m chunks along the lane (`X_CHUNK` in
  world/build.js), so a chunk at the edge of the view does not bring 12 m of props with it:
  redraw frames measure 149.3k on the title and at most 146.9k in the stroll. One
  shadow-casting light (1024² map) on the high tier, none on the low tier. Shadow casters stand
  still: the map is drawn on demand (`view.updateShadows()`, when `stage.shadowMoves` changes and
  after a context restore), and the figures never cast into it. One `Skeleton` per figure
  (`shareSkeleton`): every skinned mesh of a figure binds the same one.
- **Figure shadows** (`dress.shadow`, from the info; ui/troupe.js draws them): `"blob"` (Stook):
  a soft blob under the feet, all blobs one instanced draw; `"none"` (Pomp, `castShadow: false`):
  nothing; `"proxy"` (Woolgather, `shadow: "proxy"`): his shadow-only mesh (574 triangles,
  skinned, with the ShadowHead bone) projected onto the ground along `stage.shadowLight` (the
  moon's side but from the front, so it falls behind the far lane, never under the companions
  in the nearer lanes) by `planarShadowMaterial`: one extra draw, no shadow map. The stencil buffer
  (the renderer asks for one) lets each pixel be darkened once (`Equal 0`, then `Increment`), and
  a polygon offset keeps it off the ground. Without a light the proxy falls back to a blob. The
  proxy never renders as itself: in shadow mode "map" its material writes no colour, and "off"
  hides it.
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
anim.info("signature").reach  // 0..1: how much a framing camera widens for it (Stook 0.6, Pomp's Full
                          // Height 1, Woolgather 0.4; ui/gallery.js, where the zoom also gives way
                          // by it, zoom × (1 − reach), so a move is seen whole at any zoom)
anim.info("jump").dip, anim.info("land").dip  // how far the head (chin and snout, from figure.head)
                          // sinks below standing in the crouch and the squash (m; Stook 0.43/0.55,
                          // Pomp 0.01/0.08, Woolgather 0.60/0.78): the gallery takes it in at once
anim.reset()              // after placing the figure somewhere else: springs, acting.reset, dress.reset
anim.twos                 // on twos: poses held for 1/12 s with a small boil (?twos=1)

// chars/clips.js: an arm spec can reach for a point (two-bone IK, blended in by atW 0..1):
//   a.at = [x, y, z] in the frame the arm's angles are written in, or in the head's frame with
//   a.atHead = 1, or in the hips' frame from the hips joint with a.atHips = 1 (it stays with the
//   pelvis however the chest twists); the middle of the hand goes there. rig.crown = top of the
//   head above the head joint (info.crown from the sculpt, else 10% of the standing height).
//   rig.bell = Old Agnes's lip (info.anchors.agnes) from the chest joint in the chest's frame
//   (null without her): the Lull's right mitt closes over her there, a palm in front of her.
// chars/profiles.js: cheer.style = "v" | "clap" (Pomp: every few claps he bobs up onto his toes
//   and the collar perks) | "shake" (Woolgather: fists up beside the head, clear of the eyes, the
//   head up); signatures declare their `peak` (0..1) and `reach`:
//   strike (Stook: Stand Post into Strike a Light), fullHeight (Pomp), lull (Woolgather), and the
//   older hatTip / capeSwirl / howl. A gait can carry `hold` (one arm reaching to a point, in the
//   head's frame with head: true: Stook's hand on his hat; in the hips' frame with hips: true:
//   Woolgather's mitt gathering his hem in front of the belt), `act`
//   (channels it holds, e.g. hitch) and `glide` (m/s: no footfalls, feet dangling `hover` × leg
//   off the ground: Pomp's run). hurt takes pop/spin (the skull), sink/rock (the turtle) and
//   cover (both hands to a chest point); idle takes clasp (hands on the belly) and the accents
//   crossbar, dab and count; posture.act sets channels at rest (Pomp's hold).
anim.acting                // the acting layer (null without the info fields), chars/acting.js:
acting.health              // 0..1 (Stook's flame is his health bar)
acting.lookAt(p | null)    // a world point the shadow's head turns to first
acting.ground              // the ground's world height (the train drags on it)
acting.events              // { steps, clonks, clacks } counters for a sound layer
acting.lift                // how far the head is thrown back from standing (degrees)
acting.draws               // props being drawn: { prop, home, hand, state: 0 home, 1 hand, 2 moving, carried or planted }
acting.reset()             // forget the motion so far (anim.reset calls it)

// world/stage.js
const stage = createStage({ quality });          // quality: "high" | "low"
stage.scene               // THREE.Scene with sky, moon, lights, fog, ground and props already in it
stage.keyLight            // Vector3 toward the moon (the shadow-casting light)
stage.shadowLight         // Vector3 the figures' planar shadows are thrown along (from the front-left)
stage.update(dt, camera)  // wind, fireflies, parallax
stage.spots               // { lineup: [Vector3, Vector3, Vector3], hero: Vector3 } places to stand,
                          // pole (the scarecrow's foot) and poleCross (Box3 round its crossbar, rope
                          // ends and crow: props.js POLE; it stands above the party's heads at the
                          // stroll's camera, only the bare post can pass behind a head)
stage.walk                // { minX, maxX, z } the strip the stroll uses (ground at y = 0 there)
stage.shadowMoves         // counts the shadow box's moves: redraw the shadow map when it changes
stage.dispose()

// engine/renderer.js
const view = createRenderer(canvas, { quality });
view.render(scene, camera); view.frame(frameMs, busyMs); view.updateShadows(); view.stats
view.stats.redraw         // { calls, triangles, frames }: the last frame that redrew the shadow map

// engine/resolution.js (pure)
const res = createResolution(levels, { start });  // level 0 = sharpest
res.frame(frameMs, busyMs) // → the new level when it changes, else -1

// render/film.js
const film = createFilm();  // film.mesh (add to the scene, drawn last), film.update(dt),
                            // film.setPixelRatio(r) (the grain is sized in CSS pixels), film.dispose()

// chars/cast.js
const figure = await makeFigure(key, { rim, castShadow = true, innerLight, glow, base, draft });
figureFromModel(key, { gltf, info }, opts)  // the same from a parsed model (node tests)
figure.head                // measureHead(gltf, meshes, bones): the head as sculpted in the Head bone's
                           // frame, { min, max, low (chin or muzzle tip), top (crown, hat or ear
                           // tips), front (snout) }, or null; framing, the jump's dip, the ladle
leanStowed(info, deg)      // a copy of the info with the stowed pole leant deg° toward the figure's left
shareSkeleton(root)        // one Skeleton for every SkinnedMesh under root (makeFigure calls it)

// chars/dress.js: figure.dress (dressFigure(root, info, bones, { rim, castShadow, innerLight, glow }))
dress.rest()               // every glow channel and the inner light at rest (called at creation)
dress.setGlow(name, { colour, mix, gain }); dress.resetGlow(name)   // colour 0xrrggbb or "#rrggbb"
dress.setBounce(strength)  // the light inside (0 = off); dress.innerLight = its rest strength
dress.setBounceDim(0..1)   // dims the light inside with the figure (a companion overlapping the hero)
dress.glowRGB(name, r, g, b, mix, gain)   // setGlow without allocating, linear RGB (acting.js)
dress.placeProp(prop, position, quaternion) // a prop in the figure's own space, off its socket
dress.setPatches(mask); dress.setGround(worldY)
dress.setDim(0..1)         // the bible's overlap dim: a value step darker and no rim (ui/stroll.js
                           // sets it on a follower whose screen x-range overlaps the hero's, both
                           // measured with actor.reach)
dress.setKey(colour, strength); dress.setKeyDim(0..1); dress.setBurst(0..1)   // see "The cast's key"
dress.setRimDim(0..1)      // the rim × this, composed with setKeyDim (the troupe's back-row dimming)
dress.reset()              // hanging props settle at rest where they hang (anim.reset calls it)
dress.attach(prop, socket?) // onto a socket (default: its own), or onto another prop by name:
                            // info[prop] = { parent, at, pendulum, length, sockets } hangs it there
                            // at `at` (in the parent prop's frame), turned as both were sculpted for
                            // the parent's current socket (info[prop].sockets by role: stowed, held);
                            // what hangs from a prop is hung again when the prop moves
dress.update(dt)           // each frame after posing: pendulum props swing (animator springs);
                           // allocates nothing
dress.shadow               // "blob" | "none" | "proxy" (shadowKind(info)); dress.proxy: the mesh
dress.setShadow("map" | "planar" | "off", { light, ground, colour, opacity })
restGlows(info, extra)     // the rest table: {channel, rest} entries in the info, then `extra`

// chars/testposes.js
applyTestPose(THREE, figure, name)   // TEST_POSES name; "rest" = restPose(info.posture) over
                                     // "down", hips lowered for soft knees, held props gripped
                                     // (info { hand, uprightHand }, e.g. Pomp's ladle)

// ui/troupe.js
const troupe = createTroupe(scene, figures, CAST, { tier, twos, light });  // light: stage.shadowLight;
                                                                          // sets every figure's cast key
troupe.actors[i].shadow    // "blob" | "planar" | "none"
actor.gaitLock             // null: walk or run picked from the speed; "walk" | "run": that gait
                           // whatever the speed (faster steps, not a run), a run too slow for the
                           // figure's legs still walks (ui/stroll.js locks its followers' gait)
actor.reach                // { front, back }: how far the figure reaches ahead of / behind its
                           // feet (m, from its bind pose and props: muzzle, belly, stowed pole, train)
actor.glides               // its run is a glide (profile `glide`: Pomp); walking above 1.3× its walk
                           // pace (back below 1.15×) it glides instead of quickening its steps
```
