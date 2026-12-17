# PocketMocap

Turn a phone video of a person into a 3D animation you can use in **Unreal Engine**, **Unity**, **Blender** and other 3D tools, or post as a **video/GIF**.

Record with the camera (or import a video), and the app finds the body in every frame and solves a 22‑bone humanoid skeleton. You can then trim, smooth and preview the take in 3D and export it. Everything runs **on the device**: no uploads and no account.

In the editor, the source video plays in the corner of the 3D preview with the tracked skeleton drawn on top. Tap it to hide it; the **▶ Video** button in the same corner brings it back. The app remembers your choice on that device.

This repository also holds **The Unlit Fallows**, a 3D gothic side-scroller for Android built the same way. It has its own section [below](#the-unlit-fallows-the-game).

## Only what the camera sees

A body part is animated only while it's in the picture. If your legs are out of frame, the legs stay standing straight instead of following the detector's guess. (A limb that's in the picture but hidden behind the body, like the far arm side-on or a kneeling shin seen from the front, still follows the detector, which guesses those well.) The same goes for arms, hands, feet and the head (when you face away). In an upper-body shot, the torso keeps its facing but stays upright.

A part that leaves the picture eases into a relaxed neutral pose (legs straight, arms at the sides, head level) and eases back when it returns. Brief dropouts under 0.4 s are bridged. The editor's **Body in view** section lists what was in view and what wasn't. **Guess them** switches back to the detector's guesses, as does typing "guess the hidden parts".

Guessed legs are better than the raw guess. With the feet out of the picture, as in a close-up or with the phone at chest height, the detector tends to sweep the shins 20–30° backward or forward. In reality a shin mostly hangs roughly straight down (standing, walking, squatting), so a shin the camera can't see is pulled toward that, more the further outside the picture the ankle is. The knee keeps the detector's guess. So does a shin the detector sees as nearly horizontal, as when kneeling or sitting. Within half a second of the ankle being seen, the bridge from what was really seen takes over. In the benchmark's close-up shots (legs out of the picture), this cut the hidden ankles' error from 21 cm to 17 cm.

## Depth and accuracy

A single camera sees the world flat, so the hard part of phone mocap is depth: is that arm reaching toward the lens or hanging at the side? The detector guesses depth itself, and its guesses are its weakest output. PocketMocap rebuilds each frame from the picture instead:

- **Positions across the picture** come from the detector's precise 2D points, back-projected through a phone-like perspective camera, so a hand close to the lens isn't mistaken for a longer arm.
- **Depth from foreshortening.** The app measures each bone's length over the whole clip. A bone that looks shorter than that must point toward or away from the camera, and by how much follows from geometry. That is weighed against the detector's own depth, and how far the detector is trusted is measured per clip from how well the two agree.
- **Anatomy settles what geometry can't.** A knee never bends backward, so a knee the detector puts behind the leg is put in front. A limb that looks straight and as long as its bones can't be bent, so the bends the detector likes to invent on straight arms and legs are removed.
- **Lost tracking is caught.** Now and then the detector latches onto the body upside down, especially side-on. It now gets a second, fresh look at that frame, and anything that still flips the body for a moment is dropped and bridged.
- **Walking toward or away** from the camera reads the distance from the whole body's size in the picture, not only the legs (which change size as they bend), so the path is steadier and closer to the real one.
- **Left/right mix-ups are fixed.** When you face away, the detector sometimes reads you as facing the camera for a few frames, with your left and right swapped, so your arms trade places. In the picture, that makes the shoulders and hips jump across each other from one frame to the next, which a real turn never does. The app finds those frames by following the torso through the clip and puts them back the right way round. Side-on, where the two sides overlap and nothing can tell them apart, the detector's labels are kept. In the benchmark's facing-away wave, the joint error fell from 22.9 cm to 12.7 cm.
- **No more pops.** Knees and elbows remember which way they bend, so a leg straightening no longer spins the thigh round, and a twist reading that wraps past half a turn now eases back instead of flipping. The torso gets an extra smoothing pass (it used to rock with depth noise), the root glides from step to step with the foot lock on instead of jerking at each contact, and jumps and floor height ease in. Body parts that are only glimpsed for a moment stay in the neutral pose. On the test walk, the biggest frame-to-frame jolt fell from 111 to 23 mm/frame² and rotation pops from 48 to none, with the same accuracy in the benchmark.
- **Steadier hands and feet.** Hands and feet are turned by a few landmarks only centimetres apart, so a little detector noise becomes a lot of rotation: hands used to flicker even when they were still. Their rotations, and the forearms' twist, now get an extra smoothing pass after solving. This never moves a joint, so the body's motion is unchanged. In the benchmark, hand rotation jitter fell by about 70% and feet jitter by about 20%, with no loss of accuracy.

These were measured with `npm run bench`, which films the human character doing 14 stock moves from 4 angles, runs the real detector on the frames and compares the result with the motion it started from. It also films 10 moves close up with the legs out of the picture, and it reports jitter as well as error. Mean joint error fell from 10.9 cm to 8.65 cm, mostly from catching lost tracking, from following limbs hidden behind the body, and from the picture-based positions. Limb directions improved from 20.4° to 17.5° mean error; elbow and knee angles from 20.6° to 17.9°. In a walking test, depth travel error fell from 13.8 cm to 5.5 cm. These are rendered people, not real footage, so they show the direction of the change rather than a real-world score.

## Two people at once

Choose **Two people** before **Find the motion** and the app follows both people in the video, for duets, sparring, dance partners or a coach and a student. Each person gets their own full skeleton.

- **Telling them apart.** The detector finds up to two bodies per frame in no particular order. The app follows each person by where they are (predicted from how they were moving), how big they look, and the colours of their top and trousers. Clothing colour keeps them apart when they cross paths or one walks behind the other. Person 1 is whoever is on the left at the start.
- **One scene.** Both people are placed where they stood in the camera's view: side by side, one further back, facing each other if they did. That holds whether they stay in place or (with *Follow movement*) walk around. Someone the camera loses for a while (hidden behind the other person, or out of the picture) is bridged and held, as with one person.
- **Editing.** The preview shows both people: person 1 as the light mannequin, person 2 as the dark one. **Tweaks go to** chooses who the prompt and the blend apply to: Both, Person 1 or Person 2. A ring on the floor marks the chosen person, and the source-video overlay tags each skeleton 1 or 2. You can also say who in the prompt: "person 2 raise the arms 20°", "lean forward for the first person", "the person on the right", "the other person", "both of them", "same for person 1", "remove person 2's tweaks". Timing tweaks (speed, loop, trim, hold, reverse, mirror) always apply to both, so the two stay in sync. Trim, smoothing, movement and the clean-up switches are shared.
- **Exporting.** **Who** chooses Both people, Person 1 or Person 2. *Both* writes one FBX or GLB with a rig and a mannequin per person, with bones named `Person1_Hips`, `Person2_LeftArm` and so on, animated together. It saves one BVH per person, and renders both people in the video and GIF. A single person exports on their own rig with the usual bone names, starting at the origin, which is the easiest to import into Unreal or Unity.

Limits: distances come from body size in the picture, assuming a typical adult. A child next to an adult therefore looks further away than they are. When two people overlap heavily, the detector can briefly mix up their limbs.

## Try it on different characters

The editor's 3D preview can show the animation on five characters. Tap the chips under the preview to switch:

- **Mannequin**: a clean, segmented stand-in figure in the style engines and mocap tools use: light-grey shell pieces, graphite ball joints, and darker grey accents (chest badge, backs of the hands, heel tabs) that show which way it faces. It's the one included in FBX/GLB exports, with three material slots (Shell, Joints, Accent).
- **Human**: an artist-made, fully textured man (PBR skin, normal maps, eyes, five-fingered hands) in a hooded ranger outfit with leather boots.
- **Cat**: a ginger tabby on the same textured body in a peasant outfit, with a sculpted head (cheek fluff, green slit-pupil eyes, pink nose, whiskers, inner ears), fur-tinted hands and a striped tail.
- **Dog**: a golden dog with a snout, glossy nose, floppy ears, brown eyes and a curled tail, in a tunic and boots.
- **Skeleton**: a full, exactly symmetric anatomical skeleton sculpted in code: skull with eye sockets, nose opening, jaw and 32 teeth; 24 vertebrae shaped by region; 12 pairs of ribs with costal cartilage joining the sternum; collarbones and shoulder blades; pelvis; and every long bone, with hands and feet down to the finger and toe bones. Each bone is rigid on its joint, so it moves like the real thing.

The human, cat and dog come from Quaternius' public-domain (CC0) models; the cat and dog heads and the whole skeleton are made in code. `tools/bake_avatars.py` builds them all onto the app's 22-bone skeleton (credits in `web/assets/avatars/CREDITS.md` and the app's About & licences screen), so every take plays on any of them; the hips' travel is scaled to each character's leg length. The app remembers your pick, and the video/GIF export renders whichever character you choose. FBX/GLB/BVH files contain the skeleton (plus the optional mannequin) to retarget onto your own characters.

## Stock animations

No video needed: **Stock animations** on the home screen opens a library of ready-made animations on the same rig. Tap one to preview it, then **Use this** to open it in the editor like any take.

- **Poses (still):** T-pose, A-pose, standing, hands on hips, arms crossed, arms up (cheer), hands up, pointing, sitting on a chair, sitting cross-legged, sitting with legs out, kneeling, kneeling on one knee, crouching, lying on the back, lying face down, lying on the side, push-up plank.
- **Moves (loops):** idle breathing, walk, run, sprint, sneak, jump, jumping jacks, squats, wave, clap, punch combo, dance bounce, sitting idle.

Every loop's last frame leads straight back into its first. With **Follow movement**, walks and runs travel forward exactly as far as their steps carry them, so the planted feet don't slide. **In place** keeps them on the spot for game engines that move the character themselves. Trimming, prompt tweaks ("mirror it", "slower", "raise the arms 20°", "make it look tired"), the clean-up switches, the characters and every export format all work on stock animations. They're generated in code (`web/js/motion/stock.js`), so they add nothing to the download.

### Blend a stock animation with your video

In a captured take's editor, **Blend with a stock animation** puts your capture on top of a stock pose or loop. Each kind of stock animation keeps the parts that define it, and your video drives the rest:

| Stock animation | Kept from the stock | From your video |
|---|---|---|
| Sitting, kneeling, crouching, standing, idle, walk/run/sprint/sneak, jump, squats, jacks, dance | Legs, hips, position | Torso, arms, head |
| Lying on the back, face down or on the side | Legs, hips, torso, position (stays horizontal) | Arms, head |
| Push-up plank | Everything but the head | Head |
| Arm poses: arms crossed, hands on hips, cheer, hands up, pointing, wave, clap, punches, T/A-pose | Arms | Everything else, including travel |

Tap a part (Position, Hips, Legs, Torso, Arms, Head) to switch where it comes from. With stock hips under a video torso, the video's lean still shows: its pelvis tilt goes into the spine, but not its turn. Loops repeat in time with the video, and stock walks keep travelling. You can also type "make it sitting", "sit cross-legged", "kneel", "lie down", "lying face down", "while walking", "blend it with the arms crossed pose", or "stand up" to remove the blend.

## Clean-up options

The editor's **Clean-up** section has switches for common mocap fixes:

- **Level hips**: the pelvis stays level and keeps its facing, with no side-to-side or forward tilt.
- **Level shoulders**: the shoulder line stays horizontal. The roll is taken out smoothly across the spine.
- **Level head**: no sideways head tilt, but the head still turns and nods.
- **Lock feet** (on by default, used with *Follow movement*): a foot on the floor stays planted instead of sliding. The overall path still follows the video.
- **Human joint limits** (on by default): every joint stays within what a real body can do. Knees and elbows bend one way only, at most a few degrees past straight. The head turns about 85° each way (neck and head together), and the spine bends within its range. A forearm twists about 90° each way, a hip turns and lifts within a flexible adult's range, and a shoulder can't swing the arm through the back. These limits are what fix the classic one-camera mistakes: when tracking reads depth the wrong way round, you'd otherwise get a knee bent backward, a forearm bending behind a hanging arm, or a wrist twisted a whole turn. The limits are soft, so a joint slows into its limit instead of stopping dead. When a knee or elbow is straightened, the thigh or upper arm turns to keep the foot or hand where it was. When a shoulder or hip can't turn as far as tracking read, the elbow or knee straightens instead of swinging round to the other side. Twist along a straight arm or leg is passed between the joints before anything is cut. The limits also apply after your tweaks: "turn the head 150°" turns it as far as a neck can go, and turning the switch off lets the tweak go all the way.

Only the chosen bones change, and the feet stay on the floor. You can also type them: "keep the shoulders level", "lock the hips", "don't let the head tilt", "stop the feet sliding", "unlock the head", "keep the joints realistic", "stop the knees bending backwards", "allow impossible poses".

## Tweak with words

In the editor, type what you want changed and press **Apply**. For example:

- "raise the arms 20 degrees and make it loop"
- "slow it down by half, then mirror it"
- "bend the knees a bit more, lean forward 10°, less jitter"
- "exaggerate the movement", "tone down the arms by 30%"
- "turn around", "look left", "stand up straighter"
- "cut the first half second", "hold the last pose for 1 second"
- "keep it in place" / "follow the movement", "undo", "reset"

| Kind | Understands |
|---|---|
| Limbs | raise / lower / forward / back / spread / bring in (arms, forearms, hands, legs, knees, feet; left, right or both) |
| Joints | bend or straighten elbows and knees ("fully" to lock them straight) |
| Body | lean forward / back / left / right, straighter posture, turn the whole character, move it up or down (cm) |
| Head | look up / down / left / right, tilt left / right |
| Energy | exaggerate or tone down the whole body or one part, by a percentage |
| Timing | speed (2x, half speed, 50% slower), reverse, seamless loop, trim the start or end, hold a pose |
| Clean-up | smoother / less jitter / more detail, in place / follow movement, guess the hidden parts / only animate what you can see, realistic joints / allow impossible poses |

It also follows the conversation, so you can refine what you just did without repeating yourself:

- "raise the left arm 20°" → "more" / "a bit less" / "a lot more" / "again"
- "make it 35 degrees", "actually 2 seconds", "make it 3x" (changes the last tweak's amount)
- "no, the other way" (flips the direction)
- "the other one too", "the other side instead", "now the left leg", "same for the knees", "the legs too"
- "raise the arms, then bend them" ("it"/"them" means the part you just named)
- "remove the loop", "don't mirror it", "get rid of the speed change", "delete the second tweak"

It also understands looser wording:

- complaints: "the arms are too low", "it's too fast", "the knees are too bent", "too jittery", "too floaty", "too subtle"
- moods and styles: "make it look tired / sad / happy / confident / sneaky / angry / relaxed / old / heavy", "walk like a zombie"; "too much" tones down the whole mood
- target lengths: "make it 3 seconds long", "make it last 8 seconds"
- everyday phrasing and typos: "could you please crouch a bit more", "wider stance", "speed it up", "rasie the arsm 20 degres"

It knows *when* and *which*, too:

- time windows: "lean forward at the end", "raise the arms in the first second", "look left between 1 and 2 seconds", "bend the knees in the second half", "after 3 seconds"; a follow-up like "only at the start" or "throughout" moves or clears the window. Windowed tweaks ease in and out so there's no pop.
- earlier tweaks by name, not just the last one: "make the lean 20 degrees", "flip the head turn", "the arms are too much", "the bend isn't enough"
- exceptions: "exaggerate everything except the legs", "everything but the head"
- questions: "what have I changed?", "how long is it?", "how fast is it?"
- bulk removals: "keep only the loop", "remove the last two tweaks"

Type "help" for a summary. When a request isn't understood, the app suggests something close ("Did you mean…?") or asks what a named body part should do.

Each instruction becomes a tweak in a list under the prompt box, where you can remove it (✕) or undo it. Tweaks are applied in order on top of the capture, never changing the capture itself, and every export includes them. If something isn't understood, the app says so and changes nothing. The parser runs on the device, so it works offline and nothing you type leaves the phone.

## Exports

| Format | For | Notes |
|---|---|---|
| **FBX** (binary 7.4) | Unreal, Unity, Maya, 3ds Max, MotionBuilder, Blender | Skeleton + animation + optional skinned mannequin (needed for Unreal's Skeletal Mesh import). Centimetres, Y‑up. Two people: a rig and mannequin each (`Person1_…`, `Person2_…`). |
| **glTF / GLB** | Blender, Unity (glTFast), Unreal glTF importer, web viewers | Skinned mannequin + animation, metres. Passes the Khronos glTF validator. Two people: a skin each, one animation. |
| **BVH** | Blender, MotionBuilder, Cascadeur, iClone, retargeting tools | Centimetres, ZXY channels. Two people: one file each. |
| **Video** (MP4/WebM) | Social posts, editing | The mannequin, human, cat, dog or skeleton character performing the take; dark, light or green‑screen background; portrait, square or landscape. |
| **GIF** | Chats, quick previews | 15 fps loop. |

The bones use Mixamo-style names (Hips, Spine, Spine1, Spine2, Neck, Head, LeftShoulder, LeftArm, LeftForeArm, LeftHand, LeftUpLeg, LeftLeg, LeftFoot, LeftToeBase, plus the matching Right bones). As a result, Unity's Humanoid rig maps them automatically, and Unreal's IK Retargeter can move the motion onto any character.

## Getting a clean capture

- Keep the whole body in frame, head to feet, with the camera still (propped up, not hand-held).
- Good light, plain background, fitted clothes.
- Side-on motion is harder (one side hides the other); a three-quarter view works best.
- Use **High** accuracy for fast or unusual moves (slower to process).
- Two people: keep both whole in the picture and wear different colours, which helps the app tell you apart when you cross.

## How it works

1. **Detect**: MediaPipe Pose Landmarker (on-device, GPU with CPU fallback) gives 33 3D body landmarks per frame (per person, with two people; `js/pose/people.js` follows each one through the video).
2. **Solve**: landmarks → bone rotations, only for the parts in view. Torso frames come from the hips and shoulders, limbs from two-bone hinge solves with twist from hands and feet, and the head from ears and nose. Positions come from the picture and depth from foreshortening, the detector's depth and anatomy (see Depth and accuracy).
3. **Clean up**: each landmark goes through a predictive filter before solving. A Kalman filter estimates where the point is and how fast it's moving, and a backward smoothing pass also uses the frames after it, so there's no lag. When the detector loses a point or is unsure, the filter predicts it along its own path, so gaps join up without a kink in speed. Faint detections count for less than confident ones, and a point that suddenly jumps further than a body can move in one frame is ignored as a glitch. After solving, joints are kept within a natural range, the wrist's twist stays continuous through a full turn (so hands don't flip), and any leftover one- to three-frame rotation glitches are removed. Then comes root motion: either *in place* (feet planted on the floor) or *follow movement*. Follow movement uses perspective: how big the person's whole body looks gives their distance from the camera, so walking toward or away moves the character in depth rather than up and down, and sideways travel is scaled by that distance. Jumps are counted only when the feet and the hips rise together. Then human joint limits keep every joint within a body's range (see Clean-up options). Finally the clean-up options are applied (level locks, foot lock).

   On synthetic people with realistic detector noise, this cut the average joint-position error from 10.3 cm to 3.2 cm and the frame-to-frame jitter by about 75% compared with the earlier One Euro filter.
4. **Export**: hand-written FBX, GLB, BVH and GIF writers; video goes through MediaRecorder.

## Project layout

```
web/                 the app (plain ES modules, no build step)
  js/motion/         skeleton, solver, filters, take model, prompt parser + tweaks
  js/export/         FBX, GLB, BVH, GIF, video writers + mannequin mesh
  js/pose/           MediaPipe detector, telling two people apart
  js/capture/        camera recording, video frame stepping
  js/ui/             screens: home, record, process, editor, export
  js/view/           3D preview, offscreen video renderer, preview character loader
  assets/avatars/    baked preview characters (GLB) + CREDITS.md
  vendor/            three.js + MediaPipe + models (npm run vendor; not committed)
android/             Java WebView shell + build.sh (no Gradle needed)
tests/unit/          node --test: solver, filters, exporters (synthetic people)
tests/blender/       imports every export into Blender and checks joint positions
tests/browser/       Playwright end-to-end on videos of real people
tools/               vendor fetch, dev server
game/                The Unlit Fallows (see its section below)
```

## Development

```bash
npm install
npm run vendor          # three.js, MediaPipe runtime, pose models → web/vendor
npm run serve           # http://localhost:8080 (camera needs localhost or https)
npm test                # unit tests
npm run test:browser    # end-to-end in headless Chromium (needs ffmpeg)
npm run test:blender    # needs Blender's Python module (pip install bpy)
npm run apk             # build/pocketmocap.apk
python3 tools/bake_avatars.py   # re-bake the preview characters (numpy, Pillow, scipy, scikit-image, fast-simplification)
```

### Building the APK

`android/build.sh` uses the plain command-line tools, without Gradle:

```bash
apt-get install -y openjdk-17-jdk-headless aapt dalvik-exchange zipalign apksigner android-sdk-platform-23
npm run apk
```

By default it signs with a debug key (`~/.android/debug.keystore`, created if missing). For a release, set `KEYSTORE`, `KS_PASS` and `KS_ALIAS`. The app needs Android 7.0+ with an up-to-date Android System WebView.

## The Unlit Fallows (the game)

`game/` holds a dark, gothic-whimsical 3D side-scroller for Android: a moonlit harvest valley where the lamps have gone out. The cast:

- **Stook**, the hero: the valley's dead lamplighter, hung up as its scarecrow. He is a skeleton in a patched scarecrow coat and straw hat, with the last hearth flame burning in his ribs and his old lamp-pole, re-cut as a bo staff, slung across his back.
- **Pomp** (Pompiliu Ciorbă, Acting Count Dwindle): the castle cook. He is a short, round vampire drowning in a traditional Transylvanian count's suit, carrying a soup ladle. He casts no shadow.
- **Old Woolgather**: a tall, heavy werewolf shepherd in a tattered brown frock, with his lost flock's bells hung on him. His shadow is an upright wolf.

The game has a title screen, a cast gallery (turntable, zoom and every move, including each character's signature), a side-on stroll where you lead Stook and the other two follow, and the first level, **The Last Field** ("Into the fields" on the title screen).

### How to play

It is mostly a sneaking game. Stook crosses a dark field full of the Unburied, the valley's dead who were never buried, and relights its three street lamps. The last lamp ends the level. He can fight, and a good or lucky player survives a fight, but with the staff the dead are very hard to kill. The safest way past them is not to be seen.

- **The flame is your health.** There is no health bar: the candle in Stook's ribs shrinks as he is hurt. It heals in a relit lamp's light and while he hangs hidden on his staff. When it goes out he relights at the last lamp he lit, and every zombie not laid to rest goes back to where it started.
- **Be dark and slow.** Running is seen and heard from further off; walking is quieter; cupping the flame makes him slower and much harder to see and hear. A zombie's violet eyes, and the mark over its head, show how much it has noticed.
- **Hide as a scarecrow.** Hold Hands: he drives his staff into the ground, climbs on and hangs from its hook as a scarecrow. Zombies that did not see him do it walk past. One that watched him climb up drags him down, and one walking right into the staff finds him. Get down with Drop, Leap off, or Attack for **Strike a Light**, a burst of light that blinds every zombie near him.
- **Fight if you must.** Draw the staff for a three-hit string (Jab, Sweep, Crook). Dodge hops away; Dodge while holding toward an attacker parries, which staggers it and opens it to a knockdown. Watch the wind-ups: the Thresher's overhead cannot be parried. One zombie at a time is survivable; two at once usually are not.
- **Lamps** are checkpoints and safe zones: the dead do not step into their light.
- **The irons**, a cold-iron shoe for the staff, are the late-game weapon: any hit with them lays a zombie to rest. The first level only shows them behind the lych-gate's bars; `?screen=play&weapon=irons` lets you try them now.

| | Touch (landscape, both thumbs) | Keyboard |
|---|---|---|
| Walk / run | ◀ ▶ (tap then hold again to run), Run toggle | ← → or A D; Shift held or R to toggle |
| Cup the flame | Cup (tap toggles, hold for while held) | C |
| Jump; leap off the post | Jump | Space, W or ↑ |
| Attack; Strike a Light on the post; shake free when grabbed | Attack | J or X |
| Dodge (toward an attacker with the staff drawn: parry) | Dodge | K or Z; L to parry |
| Hands: hold to plant and hide or lift the gate latch; tap to light a lamp, climb a post, pull the staff out or drop off | Hands (its icon shows which) | E |
| Draw or sling the staff | Staff | F |
| Pause | ❚❚ or Android's Back | Esc or P |

The full design, with every number, is `game/docs/play-design.md`.

### How it is built

It works like PocketMocap: a three.js web app in `game/web` (plain ES modules, no bundler) inside a thin Java WebView shell in `game/android`. The characters share PocketMocap's 22-bone rig plus up to 12 extra bones each (jaws, eyes, hat, coat flaps, cape, train, ears, tail, bells). They are sculpted in code: signed distance fields are meshed with marching cubes and baked to GLB by `game/tools/sculpt.py`, so there is no downloaded art.

- Design: `game/docs/character-bible.md` (the look) and `game/docs/play-design.md` (how it plays)
- How the code fits together: `game/docs/ARCHITECTURE.md`
- How to sculpt a character: `game/tools/SCULPTING.md`

```bash
npm run game:vendor        # copies three.js into game/web/vendor (not committed)
npm run game:serve         # http://localhost:8090
npm run game:test          # unit tests (animation, acting, dress, characters, engine, the play sim and its bots)
npm run game:test:browser  # end-to-end in headless Chromium, with the draw-call/triangle budget
npm run game:apk           # build/unlit-fallows.apk (same tools as the PocketMocap APK)
python3 game/tools/bake_characters.py [keys]   # re-bake characters (numpy, scipy, scikit-image, fast-simplification)
```
