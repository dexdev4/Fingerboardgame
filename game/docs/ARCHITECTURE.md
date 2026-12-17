# The Unlit Fallows: how the game is put together

A dark, gothic-whimsical 3D side-scroller for Android phones. It is a web app (`game/web`,
three.js, plain ES modules with an import map, no bundler, no framework) inside a small Java
WebView shell (`game/android`), the same way PocketMocap is built. Everything is procedural or
sculpted by our own tools: no downloaded art, no textures, no fonts, no network at run time.

The app has the cast, shown on a moonlit stage (the title screen, a cast gallery with turntable
and animations, and a short side-on "stroll" that shows them at game size), and the game itself:
the play screen and its first level, "The Last Field", where Stook sneaks, hides as a scarecrow on
his bo staff and fights the Unburied. `game/docs/play-design.md` is the design of play as built
(controls, moves, stealth, combat, the level), `game/docs/character-bible.md` the characters', and
this file the code's.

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
game/web/js/chars/cast.js      CAST (array: key, name, role, profile, blurb, card, abilities, rim,
                               innerLight?, glow?, standIn), castEntry, loadModel, makeFigure (falls back
                               to "dummy" with a warning), figureFromModel, measureHead, shareSkeleton,
                               leanStowed (kept for older infos: no entry applies it)
game/web/js/chars/enemies.js   ENEMIES (the Unburied: laidout, thresher, gleaner; key, name, profile, rim,
                               rimPower, standIn), enemyEntry, makeEnemy, ENEMY_KEY (their key light)
game/web/js/chars/dress.js     dressFigure: a figure's materials, look at rest (glows, inner light),
                               props on sockets or on other props (`hidden` ones until shown),
                               swinging props, shadow mode
game/web/js/chars/testposes.js sculpt-check poses, incl. "rest" (the model's own stance, restPose)
game/web/js/chars/quat.js      quaternion/vector helpers on plain arrays (pure, runs in node)
game/web/js/chars/clips.js     procedural animation clips, the clip kit for clip makers, carry layers
                               (pure, runs in node)
game/web/js/chars/moves.js     Stook's own clips: the staff, the hide, the hits he takes, the lamp
                               work, the rebuilt signature (moveClips; pure)
game/web/js/chars/undead.js    the Unburied's profile overrides (UNDEAD) and clips (undeadClips; pure)
game/web/js/chars/staff.js     STAFF: the bo staff's numbers (length, grips, hook, sling, guard, hold,
                               plant), slingPitch, postFit (pure)
game/web/js/chars/profiles.js  per-character animation personality (pure data), mergeProfile,
                               profileFor (cast and enemy keys)
game/web/js/chars/animator.js  createAnimator(figure, profile, { twos, extra }): blends clips (arm
                               fades, `at`, `armFade`), carry layers, drives bones, springs
game/web/js/chars/acting.js    createActing: what the extra bones, glows, inner light and props do,
                               Stook's bo staff, the Unburied's eyes (controllers chosen by the
                               model's info fields; pure, runs in node)
game/web/js/play/sim.js        createSim: the game as a fixed-step simulation (1/60 s a step), its event
                               ring and counts, the test hooks (pure, runs in node)
game/web/js/play/hero.js       Stook's state machine: moves, the staff's place, flame, light, noise,
                               the hide, lamps, the gate, the grab, death and relight; heroPresentation
game/web/js/play/brain.js      the Unburied's minds: alert levels, actions, spacing; foePresentation
game/web/js/play/perception.js sight, the detection meter, feel, hearing, decay
game/web/js/play/combat.js     hits both ways: swings, parries, i-frames, grabs, the last ember
game/web/js/play/foes.js       FOES: the three variants as data (speeds, senses, rot, attacks, pick)
game/web/js/play/weapons.js    WEAPONS (staff, irons), WEAPON_RULES, hitOutcome
game/web/js/play/frames.js     HERO_FRAMES, HERO_TIMERS, FOE_FRAMES, FOE_TIMERS: every action's frames
game/web/js/play/rules.js      NUMBERS (every other tunable number), makeRng (seeded luck)
game/web/js/play/level.js      the level format, LEVEL1 "The Last Field", validateLevel
game/web/js/world/stage.js     createStage(opts): the moonlit diorama (backdrop, ground, props, atmosphere),
                               layout "stroll" or "fallow"
game/web/js/world/props.js     the set dressing; GATE_X = the field gates that close the lane's ends
game/web/js/world/fallow.js    buildFallow: the first level's props from LEVEL1 (lamps, posts, decoys,
                               hedges, fence, stile, pen, the gate, the lych-gate), beacons and gate
game/web/js/ui/dom.js          h() element builder, hand-cut shapes (cut), sketched frames, icons
game/web/js/ui/logo.js         the paper-cut "The Unlit Fallows" logo (SVG; a short first word is set small above)
game/web/js/ui/troupe.js       createTroupe: an Actor per cast member (walk/run/jump/turn, dimming,
                               look at rest, the figures' shadows: blob, planar or none) driven by the screens
game/web/js/ui/director.js     createDirector(camera): critically damped camera moves + lens shift
game/web/js/ui/overlay.js      loading lantern, notices (context lost), the curtain between screens
game/web/js/ui/title.js        title screen (line-up, drifting camera, logo, three buttons: Meet the cast,
                               Take a stroll, Into the fields; the logo is capped at 34vh (phones 32vh) so
                               the tagline ends above Stook's hat and the staff's head)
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
game/web/js/ui/play.js         the play screen: runs the simulation and shows it (createPlay; below)
game/web/js/ui/playpad.js      the play screen's touch controls (createPlaypad)
game/web/js/ui/marks.js        the detection markers: one instanced draw of eye glyphs and edge chevrons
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
                               takes &ppm=64 (fixed pixels per metre), &glow=1 (black, unlit: only
                               the light inside and what it lights stay bright; the e2e flame test:
                               a pixel at 96+ in 80% of 16 walk frames, at least 5 a frame on
                               average), &carry=staff|cup (a carry layer), &post=1 (a planted
                               reference staff fed to acting.post) and &rise=0.17 (the root raised as
                               on the post); stage-test takes &layout=fallow, &lamps=k,k,k, &gate=open,lift
                               and &figs=key:x:z:yaw:pose,... (cast or Unburied on the stage)
game/web/assets/characters/    <key>.glb: stook, pomp, woolgather, laidout, thresher, gleaner (baked by
                               game/tools/characters/<key>.py; the Unburied on the kit _undead.py) and
                               dummy.glb, the test puppet that stands in for a missing model (the APK
                               ships it only while a CAST or ENEMIES key has no model)
game/tools/                    sculpt.py, bake_characters.py, shot.mjs, pageshot.mjs, vendor.mjs, serve.mjs
game/tests/unit/*.test.js      node --test (npm run game:test); the play logic's are play-*.test.js
                               (frames, hero, hide, combat, brain, perception, weapons, level and its
                               bots, alloc), the characters' kit, arms, moves, staff, enemies and undead,
                               the field's fallow
game/docs/                     ARCHITECTURE.md (this), character-bible.md, play-design.md
game/tests/browser/e2e.mjs     Playwright run of the real app (npm run game:test:browser); its last
                               part runs a 844×390 phone at 2.6× on Playwright's fake clock (frames
                               of 1/60 s): heads at zoom 100 and through a jump, the band under the
                               card, the stroll's formation while walking and running, cadences, a
                               turn and a stop, the scarecrow's cross clear of heads. Hooks:
                               game.debug() (actors[].steps: footfalls so far, none in a glide),
                               game.test.headOnScreen(i) (chin, snout, crown, eyes and the head's
                               box in CSS px), game.test.poleOnScreen() (the cross's rectangle).
                               Then the play screen on a 873×393 phone, stepped through
                               game.test.play (below): controls, sneaking, hiding, a fight with hit
                               stop, death and relight, pause (Back, a hidden tab, a lost and
                               restored picture under the card mid-fight), the end card (Back
                               before it brings it up), the irons, the budget (x 10, 12, 18, both tiers)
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
  `werewolf`); `profileFor(key)` maps them, anything else gets `dummy`. The model file is `assets/characters/<key>.glb`.
  The Unburied are not cast: their keys `laidout`, `thresher` and `gleaner` are in ENEMIES
  (chars/enemies.js), which the gallery and the stroll never see; `profileFor` gives each its
  own profile (the base with undead.js's `UNDEAD` overrides) and the play screen makes them with
  `makeEnemy`. Rim colours (CAST `rim`): Stook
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
  where the info says: Stook's bo staff slung across his back (the `stowed` socket on Spine2: the
  foot behind his left hip, the tip over his right shoulder, chars/staff.js STAFF.stow) with the
  tether hanging from its nail and the irons (`info.irons`: hidden, on the staff's foot) unseen
  until earned; Pomp's ladle in his right hand and his napkin in its pocket; Woolgather holds
  nothing. The tether's socket moves with the nail but keeps its turn, so it still hangs plumb.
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
  | `pole.bo` | the pole prop | Stook's bo staff (see "The bo staff" below): slung (the stowed socket, turned back against (1 − `pitchFollow`) of the chest's pitch about the upper sling loop, plus a cone spring ≤ `spring`°), in the right fist or both hands (draw 1, grip), planted at `acting.post` or lying there (draw 2, `postLie`); the hat tips forward on the post (hang) |
  | `pole`, `napkin` | props | (a pole without `bo`, and Pomp's napkin) drawn from `home` socket to hand and back by the draw channel (0 home, 1 hand, 2 planted for a prop with `planted`: foot on the ground under the hand, upright, leaning ≤ 14° to the body). A prop that gets planted is never attached to the hand: it is carried at its stowed lean with its grip at the hand (`placeProp`) (`draws[i].state` 0 → 2 → 0) |
  | `alertEyes` | glow channels (pipL, pipR) | the Unburied's pips: `colours` and `gains` by awareness (the larger of act alert and `acting.alert`, 0 unaware .. 1 hunting, blended between rows), `blind` (0.1) gain while dark (Strike a Light's blindness) |
  | `ladle` | RightHand | while the hold channel is on, the hand turns the prop from `uprightHand` tipped `back` (default −50°: forward), leant `out` (16°) away from his side and turned `turn` (90°) about the shaft, so it is carried sloped forward at the shelf with its rim, not its glaze, to the camera. A chin ceiling runs after that and after the clip's own hand (`post`, hold on or off): the bowl's top (its middle `bowlAt` less the `bowl` radius 0.055) stays `faceClear` m (default 0.03) under his chin and snout as posed (figure.head; without one, `clear` m under the lower pupil of `info.thirst.pupils.bones`), turning it down at most to `lowest` (70°) below level; when the fist comes up past the chin line (jump, cheer, hurt, Full Height) the ladle is lowered to his side, down, out and a little forward. So in profile no part of it crosses his face; `acting.test.js` checks every clip (shaft and bowl outside the face, bowl under the chin and eyes, forward of him in idle, walk and run) |

  Clips talk to it through the pose's **act channels** (`ACT` in clips.js, `pose.act[A.name]`,
  0..1 and blended like everything else): hurt, startle, air, impact, squat, joy, charge, burst,
  dark, gape, rise, hunger, glare, hush, hitch, lull, fuss, hold (0..2: Stook's grip point on the
  staff), draw (0..2: slung, in hand, on the ground), look (−1..1), grip (the left hand on the
  staff), cup (the mitt over the flame: flame ×0.35, light ×0.6), hang (hung on the post: light
  ×0.12) and alert (an Unburied's awareness, its pips).
  `pose.grow` lengthens the thighs and shins (Pomp's Full Height) and `pose.headUp` lifts the head
  off the neck (Stook's skull pop), both through poseFK. Extra bones have a mode: `spring` (a cone
  spring, optionally turned first by `pre` and kept above a `floor` height), `hinge` (one axis:
  a damped angle with gravity, the joint's inertia, limits that bounce and count hits), `drive`
  (acting sets the rotation, position and scale) or `jaw`. The animator runs `acting.update` after
  the pose's joints are known and before the extras step, and `acting.after` once they have
  (the right sole, the held ladle and the props). Glows go through `dress.glowRGB`, the inner light
  through `dress.setBounce` (× `setBounceDim`), props through `dress.attach`/`dress.placeProp`.
  The animator's marks reach it through `acting.onMark` (an attack's `active` counts a swish).
  Everything is made at creation; update and after allocate nothing (acting.test.js checks it).
  `acting.reset()` (called by `anim.reset()`, after a figure is placed somewhere else) forgets the
  motion so far: the body's speed and feet, the hat's own turn, the shadow head's lead and
  `lookAt` (whoever wants one sets it again); `dress.reset()` settles the hanging props.
- **The bo staff** (chars/staff.js `STAFF`, the acting layer's `pole.bo` controller): 1.825 m from
  the foot to the bell's button, grips at 0.62 (rear, right fist) and 1.10 (front, left), the
  hook's throat 0.15 below the tip, planted 0.08 deep and 0.15 behind the lane. The baked model
  (`info.pole.bo`, `_stook_pole.py`; the sling in `_stook_cloth.py`, `info.sling`) carries the same
  numbers and staff.test.js checks them against the GLB, so change both together. The controller
  has three states, `acting.staff.state`: SLUNG 0, HAND 1, GROUND 2. Slung → hand only when a
  clip's draw rises with the right fist on the staff where it hangs (within 0.15 m), or, when the
  fist misses it (a draw out of a run, the hand still coming off the hat; a landing), once the
  draw reaches 0.5: the staff comes to the fist over 0.08–0.2 s (distance / 4 m/s), so a
  draw-strike's jab never goes out empty-handed; hand → ground travels from the fist to `acting.post`
  as draw goes 1 → 2 (a thunk); ground → hand when draw falls from 2 with the fist near the
  shaft. Anything else between slung and the ground is a **latch**: it switches at once when the
  post is set or cleared, never through the hand. A cut (draw jumping ≥ 0.5 in a step) puts it
  where draw says. `acting.post` is where the sim's staff stands or lies, in root space (its y is
  not used: the ground is `acting.ground`); `postLie` 1 lays it flat (the heap).
- **The play simulation** (play/): the game is a fixed-step simulation at 1/60 s a step, pure
  and three-free, made in `createSim` and stepped by `sim.step()`. All luck goes through
  `sim.rng` (`makeRng(seed)`, mulberry32), so a seed replays a run exactly. Tunable numbers live
  in two places only: frame counts in `play/frames.js` and everything else in `play/rules.js`
  (`NUMBERS`); a test that wants other numbers passes its own copy to `createSim({ numbers })`.
  The Unburied's differences are data in `play/foes.js`; the brain has no special case per
  variant. Weapons are data too (`play/weapons.js`): only `WEAPON_RULES` can lay a foe to rest in
  one hit. Gameplay is never driven from the view: ui/play.js reads `heroPresentation` and
  `foePresentation` (the clip, `at`, `armFade`, the carry) and plays what they say, with no
  `onDone` and no marks deciding anything.
- **Frame data has one source.** `play/frames.js` (`HERO_FRAMES`, `HERO_TIMERS`, `FOE_FRAMES`,
  `FOE_TIMERS`) gives every action's length, windows and marks. The sim counts frames against it,
  and the clips read the same tables: every clip the game plays for an action is that action's
  `total` frames long and has its marks (plus the first frame of each window) where the sim does
  the thing; moves.test.js and undead.test.js compare them to 1/120 s. A change of frames changes
  the clips with it (moves.js, undead.js), never one without the other.
- **Arm smoothness.** No arm bone (Shoulder, Arm, ForeArm, Hand) turns more than **15° in a frame,
  or 8° about itself**, measured in the chest's frame at 60 fps, outside a clip's `snaps` (the
  windows where a clip snaps the body on purpose: the jump's push, the hurt's jolt, the staff
  moves' reach and swing). Inside the snaps nothing takes the long way round: the reaches for the
  slung staff (draw, draw-strike, stow, plant, the lamp) and the drops' let-go of the crossbar stay
  under 60° (40° about itself) a frame (moves.test.js). The cheer may reach 25°/25°. arms.test.js checks it on Stook's real model driven like the stroll (18
  scripted moments: gait changes, stops, turns, jumps, a hit, the cheer), moves.test.js on every
  move including the signature, and the other characters' clips stay within 2° a frame of what
  they were before the rule. How it is kept:
  - `anim.play`: the arms fade over at least `ARM_FADE` (0.2 s), and over `ARM_LAG` (1.5)× the
    body's fade between ground loops (walk, run, sneak, idle); out of the air (fall → land) over
    at least `AIR_ARM_FADE` (0.35 s); into the air the fades stay short, keeping the arms' fold.
    A cut into an unfinished fade keeps it running underneath (a clip shown less than 5% is
    swapped instead). `armFade` overrides it per call: a combat move with the staff in hand
    starts from the guard, so its arms may move with the body; heroPresentation gives the fade
    for drawn combat starts and the posts' drop, leap and strike, 0.2 s for the string's chained
    links (sweep, crook), 0.1 s for the draws and 0.05 s up his own staff.
  - A clip's `exitArm` (s): in its last `EXIT_AT` (0.05 s) the arms' fade into the next clip is
    at least that long, so a clip that ends with the hand still on its way (the stow, the drop,
    the lamp: 0.45 s) is lowered to the idle instead of swung there. A clip's `viaFade` (s)
    replaces `VIA_FADE` for the run's hat hand coming off (the draws: 0.5 s, inside the reach's snap).
  - The reach for the slung staff is an even slerp per right-arm joint from the standing arm (P0)
    to the clip's own pose at the grab (moves.js `reach`); after the seat `lower` eases it a
    little way back down toward P0 (the exit fade does the rest). The grab and seat poses are
    sampled before the clips are baked. The IK keys alone spun the upper arm about 150° about
    itself between keys. The drawn drop lets go of the crossbar on fixed-end slerps into the
    guard (dropDrawn, 46 f).
  - Arm spec: `a.pole` (same frame as `at`, its length up to 1 is its weight) is the way the
    elbow points. A second `reachTo` in the same frame hands over rather than replacing.
  - The fold (`in`) leans on the forward axis while the arm passes shoulder height (`keepIn`
    switches that band off; in the air `in = fwd + FOLD_AIR`, 20°), so a bent arm raised through
    level turns its fold smoothly instead of flipping it.
  - Hold: `pole`. Stook's run hold grips the crown's side; taking hold of the hat or letting go
    (the clips' `viaArm` differ) the hand goes round by his side over at least `VIA_FADE` (0.7 s).
  - The gait swing is a quadratic blend with a smooth middle (no corner at mid-swing).
- **The Unburied's look** (chars/enemies.js): the shared rig plus a Jaw and at most one cloth
  spring, at most 7,500 triangles in at most three material slots (laidout 6,396, thresher 7,268,
  gleaner 7,256 triangles, two primitives each), a cool moonlit rim (0x7d86a8 × 0.45), the cast
  key at `ENEMY_KEY` (0.45, under the cast's 0.7 so Stook wins the read), a blob shadow, and two
  corpse-violet eye pips on glow channels that never pour light (`alertEyes`). No warm orange.
- **The Unburied's clips** (chars/undead.js): `UNDEAD` holds each variant's profile overrides
  (merged over the base by profiles.js: the gaits `shamble` and `lurch`, the jaw and cloth
  springs, the posture) and `undeadClips` makes their clips; a clip of a built-in name replaces
  it (idle, walk = shamble, run = lurch, fall = the knockdown). Timings come from `FOE_FRAMES`,
  ground speeds from `FOES` (the step length is solved from the rig so planted feet stand still
  at exactly that speed); backing away is `lurch` at a negative speed. The Gleaner goes on all
  fours: its hands are IK points on the floor, planted like feet and moved along one path, never
  faded between two hips-frame reaches (the second reach would overwrite the first). Floor clips
  (fall, down, getUp, sleep, wake, collapse, climb) are keyed in the world and set down so the
  lowest part rests on the floor, and rising sits up, draws the feet in and stands. Every gape is
  keyed to start once the head is back, and acting enforces it with the model's
  `jaw.headBackFirst`. `gnaw` finishes the pose twice: once with both hands down to find the
  mouth, then again with the right fist moved from its planted spot up to it.
- **Pure logic is three-free.** `quat.js`, `clips.js`, `profiles.js`, `moves.js`, `undead.js`,
  `staff.js`, `acting.js`, the blending core and everything in `play/` use plain arrays
  (`[x, y, z, w]` quaternions) so `node --test` can run them; only thin adapters touch three.js
  objects.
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
  redraw frames measure 149.9k on the title and at most 147.5k in the stroll (the slung staff
  and sling added about 0.15k). The play screen measures, on frames that redraw the shadow map,
  43 calls / 96.3k at the pen with 3 zombies shown and 45 / 108.5k at x 18 with 5 shown (high
  tier), 33 / 74.4k and 38 / 91.9k on the low tier; the fallow stage's view window plus the
  moon's shadow box stays within its 85,000-triangle share at every camera x (fallow.test.js),
  each Unburied is within 7,500 triangles in 2 draws, and Stook is about 28.4k (the irons'
  0.2k hidden until earned). One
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
  (animator.test.js, acting.test.js, kit.test.js and fallow.test.js check it with V8's sampling
  heap profiler, and play-alloc.test.js checks 600 steps of a running fight). Number boxing by
  the JS engine is tolerated.
- **Android**: `window.game = { onBack(): boolean, onPause(), onResume() }`. `onBack` returns
  false on the title screen so the app closes; on the play screen it opens the pause card (on
  the card it resumes, on the end card it goes to the title; once the end lamp is lit it brings
  the end card up at once, and the pause card never opens again until Again), and `onPause`
  opens the card too, as does a browser tab going hidden (`visibilitychange`). While a screen
  change is pending (the curtain coming down, the play screen building) it returns true and does
  nothing. A WebGL restore under a held loop (the pause card) draws one frame, as a resize does. `window.AndroidBridge?.vibrate(ms)` is optional.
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
const anim = createAnimator(figure, profile, { twos, extra });  // profile: profileFor(key) (profiles.js);
                          // extra: more clip makers (makeClips)
anim.clips                // names it can play: "idle", "walk", "run", "jump", "fall", "land", "hurt", "signature",
                          // Stook's moves (moves.js: draw, jab, sweep, crook, parry, plant, posted, lightLamp...)
                          // and the Unburied's (undead.js: shamble, lurch, swipe, overhead, rake, glean, fall...)
anim.play(name, { fade = 0.2, speed = 1, once, onDone, resume = false, restart = false, at, armFade } = {})
                          // `at` (s): start that far in (marks before it never pass); `armFade` (s): the
                          // arms' fade as given (at least `fade`), else max(fade × (ground loop to ground
                          // loop ? ARM_LAG : 1), ARM_FADE, after an airborne clip AIR_ARM_FADE)
anim.carry(name, weight = 1, rate)   // ease carry layer `name` (profile.carry) toward weight at rate/s
                          // (default its `rate`, else CARRY_RATE 3; Infinity: at once), every other
                          // layer toward 0; carry(null) lets go of all. anim.carryWeight(name), anim.carries
anim.onMark               // (mark, clip) => {}: marks as they pass; the acting layer hears them too
anim.update(dt)           // advances time, blends, writes bone rotations and the hips' position
anim.speedOf(name)        // ground speed in m/s that matches the feet for "walk"/"run" (0 for others)
anim.current              // name of the clip being played
anim.info(name).marks     // named times (s): jump.takeoff, land.settled, walk.stepL/stepR, signature.peak,
                          // and every play move's marks and window starts from play/frames.js
anim.info(name).snaps     // [[from, to], ...] (s): where the clip snaps the body on purpose (the arm rule
                          // does not count turns there): the jump's push, the hurt's jolt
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
//   rig.anchors = every anchor of the model the same way (carry specs and clip makers aim at them).
//   a.pole (same frame as `at`, length up to 1 = weight) is the way the elbow points; a second
//   reachTo in the same frame hands over rather than replacing. a.keepIn switches off the fold's
//   band at shoulder height (FOLD_AIR in the air). A gait hold may go `via: { at, pole }`, a
//   waypoint by his side (the run's hat hand), which blendPose follows over VIA_FADE.
// chars/clips.js makeClips(rig, profile, head, extra): clip makers add or replace clips through the
//   clip kit (moves.js moveClips when the profile has `moves`, undead.js undeadClips when it has
//   `undead`, then `extra`): (kit, profile) → { name: { duration, loop, marks, snaps, sample(t, pose)
//   | fill(t), ... } }. A carry layer (profile.carry[name]) = { over: clips it applies to, ride:
//   clips where its points ride the chest, arms: { left, right } (angles and/or a reach `at` in
//   `frame` "chest" | "level" | "head" | "hips", from an `anchor`, with a `pole`), act: { channel:
//   value }, jolt: { tip, back, over, relax } (over a hit's snap window), rate }. Stook's are
//   `staff` (both hands on the guard's grips), `held` (the staff in his right fist alone) and `cup`.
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
acting.events              // { steps, clonks, clacks, thunks, swishes } counters for a sound layer
acting.lift                // how far the head is thrown back from standing (degrees)
acting.draws               // props being drawn: { prop, home, hand, state: 0 home, 1 hand, 2 moving, carried or planted }
acting.post                // [x, y, z] in root space where the sim's staff stands or lies (y unused), or null;
                           // set every frame by ui/play.js (copied)
acting.postLie             // 1: the staff at acting.post lies flat (the heap); 0: planted
acting.staff               // { state: 0 slung, 1 in hand, 2 on the ground (−1 none yet), pos, rot } (root space)
acting.alert               // 0..1 an Unburied's awareness (its pips: the larger of this and act alert)
acting.onMark(mark)        // the animator's marks (an attack's `active` counts a swish)
acting.reset()             // forget the motion so far (anim.reset calls it)

// world/stage.js
const stage = createStage({ quality, layout });  // quality: "high" | "low"; layout: "stroll" | "fallow"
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
// the fallow layout only (the stroll's are [], null and no-ops):
stage.beacons[i]          // { x, z, height, radius, end, lit, k }: the level's lamps
stage.setBeacon(i, k)     // 0 dead (dark iron, a cold wick) .. 1 relit, up to 1.5 for a flare: one instanced
                          // flame mesh and glint halos (light × BEACON_POWER 1.6); allocates nothing.
                          // The stage's point lamps go to the nearest powered sources; dead ones are passed over
stage.gate                // { x, open, lift, latch (where his hands go), hinge, ... }
stage.setGate(open, lift) // the leaf swings open 0..1; while shut its bar rises 0..1 (two draws, no shadow)
stage.posts               // [{ x, z, kind, hook (the hook's throat, world), radius }]; a post's hook is at
                          // POST_HOOK, the height of the hook on his own planted staff (fallow.js)
stage.spots               // { start, lamps, posts, decoys, gate, lych, shoe, lineup, hero }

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
                           // (older infos only: the bo staff's socket is sculpted where it rides)
// chars/enemies.js
const foe = await makeEnemy(key, opts);   // an ENEMIES key: makeFigure with its rim, no inner light, no
                                          // shadow-map casting (the play screen draws its blob)
enemyEntry(key); ENEMY_KEY                // the registry entry; their cast-key strength (0.45)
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
dress.showProp(name, on)   // show or hide a prop (info[prop].hidden starts it unseen: Stook's irons)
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
actor.clipRate             // the play screen: steps × STEP / dt, so a clip advances with the simulation

// chars/staff.js (pure)
STAFF                      // { length 1.825, radius 0.022, grips { rear 0.62, front 1.10 }, hookBelowTip 0.15,
                           //   hookOut, plantDepth 0.08, plantBehind 0.15, stow { bone "Spine2", foot
                           //   [0.47, 0.565, -0.28], tip [-0.77, 1.90, -0.38], pivot 1.0, pitchFollow 0.4,
                           //   spring 5, hook }, guard { rear, dir }, hold { at, q }, nape, postRise 0.17 }
slingPitch(chestPitch, restPitch, follow)   // the sling's counter-turn about stow.pivot (radians)
postFit(rig, posted, standing)  // { rise, fwd, nape }: where his root hangs on the planted staff's hook
                           // (set-up only; moves.test checks rise against NUMBERS.hide.postRise)

// play/sim.js (pure; play/*.js all run in node)
const sim = createSim({ level = LEVEL1, weapon = "staff", seed = 1, numbers = NUMBERS });
sim.input                  // { move: -1|0|1, run, cup, cupToggle, jump, attack, dodge, parry, handsDown,
                           //   handsHeld, handsUp, staff, toward }; the edges (jump, attack, dodge, parry,
                           //   handsDown, handsUp, staff, cupToggle) are cleared by each step
sim.step()                 // one 1/60 s step; hit stop freezes the hero and the struck foes only
sim.hero, sim.foes         // the foes: the level's, then 4 spare slots (laidout, thresher, gleaner, laidout)
sim.lamps, sim.barriers, sim.lastLamp, sim.frame, sim.time, sim.done, sim.hitStop, sim.rng
sim.events.drain(fn)       // the event ring (64): { type, frame, x, a, b }: swing, hit, hurt, parry,
                           // knockdown, layToRest, noise, alert, plant, hidden, found, strike, lampLit,
                           // death, relight, grab, free, glean, pull, end, groan, stumble, ember, gate,
                           // drag, thrown (a future sound layer's hook); sim.counts counts every type
sim.relight(); sim.restart(); sim.noise(x, radius, loud)
sim.spawn(key, x, opts); sim.clearFoes(); sim.teleport(x); sim.setHealth(v); sim.setWeapon(key);
sim.snapshot()             // test hooks (snapshot allocates)
heroPresentation(hero, out)  // { clip, once, fade, armFade, at, carry, cup, speed, serial, staff }:
                           // armFade = fade for combat starts with the staff in hand and off the
                           // post, 0.2 chained links, 0.1 the draws, 0.05 up his staff, else undefined
foePresentation(foe, out)  // { clip, once, at, speed (negative backing off), attack }

// ui/play.js
const play = createPlay(ctx);   // ctx: main.js's, plus film, redraw(), pause(reason), resume(reason)
await play.build(progress); play.scene; play.shadowMoves; play.update(dt); play.post(dt)
// The view: an accumulator runs at most MAX_STEPS (5) steps a frame; a one-shot starts at the
// sim's `at` and each actor's clip then advances by the steps run (clipRate); a frozen body's clip
// stands still for its hit stop while the acting layer keeps real time; the camera nudges 3 cm for
// 2 frames. Zombies further than OFFSCREEN (8 m) from the camera are hidden and not posed, and
// are posed WARM frames before they show again. The view chooses the hero's carry from the
// presentation (staff or held, handed over in 0.25 s) and sets acting.post / postLie from the
// sim's staff. A clip a figure lacks is a console error listed in `missing`: no stand-ins.
window.game.test.play      // the browser test's hooks: state() (sim.snapshot + counts + view { heroClip,
                           // heroClipTime, hitStop, heroAt, clipLag, heroCarry, heroX, heroZ, heroYaw,
                           // staff, thunks, foes[], marks, mode, hands, curtain, toast, end, irons,
                           // missing }); step(n, draw) (takes the clock: the loop stops); hold(input, n,
                           // draw); press(name, draw): jump | attack | dodge | parry | hands | staff | cup;
                           // draw(); teleport(x); spawn(key, x, opts); restart(); clearFoes();
                           // setHealth(v); weapon(key); seed(n); camera(); live() (back to real time);
                           // manual; sim()

// ui/playpad.js
const pad = createPlaypad({ active, onPause });   // pad.el, pad.dir, pad.run, pad.runHeld,
// pad.held(name), pad.take(name), pad.takeUp(name), pad.cupTap(), pad.setMode(explore | posted |
// grabbed | dead | done), pad.setHands(plant | lamp | latch | rung | pull | drop),
// pad.setRing(k, now), pad.release(): what shows is data-mode / data-hands on its root (CSS)

// ui/marks.js
const marks = createMarks({ max });   // marks.mesh (one InstancedMesh, drawn after the figures,
// no depth test); each frame marks.begin(), marks.world(x, y, z, glyph, alpha, squash),
// marks.edge(ndcX, ndcY, side, alpha), marks.end(width, height); MARK: HALF, QUESTION, FULL,
// SPIRAL, CHEVRON; marks.count
```
