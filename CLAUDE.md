# PocketMocap: notes for working on this repo

An Android app that turns video of a person into humanoid animation (FBX/GLB/BVH/video/GIF). The app itself is a web app in `web/`, written as plain ES modules with an import map and no bundler. `android/` is a thin Java WebView shell around it. See README.md for the overview.

## Commands
- `npm run vendor`: required once. It fills `web/vendor/` (gitignored) and checks the models' SHA-256.
- `npm test`: unit tests (fast). Run this after any change in `web/js/motion` or `web/js/export`.
- `npm run test:browser`: Playwright e2e on real-person fixture videos (about 2 min). Run it after UI or pose changes; `SHOTS=dir` saves screenshots.
- `npm run test:blender`: Blender round-trip of all exports (needs `bpy`).
- `npm run apk`: builds `build/pocketmocap.apk`.

## Conventions that matter
- **Rig space:** metres, Y up, the character faces +Z, and the character's left is +X. The rest pose is a T-pose with identity local rotations, and each bone's offset is defined in `web/js/motion/skeleton.js`.
- **MediaPipe world landmarks → rig:** `[x, -y, -z]` (`fromMediaPipe` in solver.js).
- **Quaternions** are `[x, y, z, w]` arrays and vectors are `[x, y, z]` (`web/js/motion/math.js`). three.js is used only for display.
- **Export units:** FBX uses cm (UnitScaleFactor 1) with Euler order ZYX (FBX's eEulerXYZ). BVH uses cm with ZXY channels. GLB uses metres.
- **Takes** are stored in IndexedDB with frames packed as Float32Array, 198 floats per frame; NaN means no person in that frame (`web/js/motion/take.js`).
- **Files leaving the app** go through `web/js/platform/bridge.js`. Inside Android it calls `AndroidBridge.begin/append/finish`, sending base64 chunks, and Java calls back `window.__pmBridgeDone(id, ok, msg)`. Keep both sides in sync.
- **Android back button** calls `window.pocketmocap.onBack()`, which returns false at the home screen so the app closes.
- **Android shell** compiles against `android.jar` API 23 (`dx`, Java 8, no lambdas, no AndroidX), so API 24+ methods aren't available at compile time. It serves `assets/web` on `https://appassets.androidplatform.net`.
- **GIF LZW:** codes widen when `next > 1 << codeSize`, the classic rule. The unit test decodes a real GIF to guard this.
- **Only what the camera sees is animated** (`settings.visibleOnly`, default true). A landmark is "seen" when `vis ≥ 0.5` and it is inside the picture (`landmarkSeen` in solver.js). Each body part in `PARTS` lists its bones and the landmarks it needs. `partVisibility` gives a weight per frame: frames with no detection follow their neighbours, unseen runs of up to 0.4 s are bridged, and changes ease over about 0.25 s. Unseen parts are slerped to `NEUTRAL_POSE`; with the hips unseen, the torso keeps the chest's yaw and stays upright. `stats.seen` feeds the editor's "Body in view". Follow-movement root motion takes its scale from the legs, else the torso, else the shoulder width. `tests/unit/visibility.test.js` and the e2e cropped-yoga case cover this.
- **Real recordings are messy.** People step into frame, face away, or have their feet cut off. The solver must turn any take with at least one detection into a full clip: a landmark that is never confidently visible falls back to MediaPipe's guess, and an unsolvable frame holds the previous pose. The browser test records a person walking away from the camera (fake camera fed a real video) to cover this.
- **Frame reading** (`capture/video_frames.js`) seeks, then waits for `requestVideoFrameCallback` as well as `seeked`, because Android's hardware decoders can otherwise hand the canvas the previous frame. The live skeleton on the Record screen pauses while recording so the camera keeps its full frame rate.
- **Prompt tweaks:** `motion/prompt.js` turns text into edit ops (plain JSON objects with a `label`), and `motion/edits.js` applies them in order after solving, inside `solveWithSettings`. That way the editor, preview and every exporter see the edited clip. Ops are stored in `take.settings.edits`. Pose edits keep the soles at the same height above the floor. `clip.source[f]` maps edited frames back to video frames for the preview. A new phrase needs a matcher in `parseOne` plus a case in `tests/unit/edits.test.js`. A new op needs a function in `OPS` and a geometry test.
- **Limb straightening** in solver.js corrects MediaPipe's depth error on straight limbs. The browser test checks that a standing person's knees come out about 0° while a yoga lunge keeps about 80°.
- **Predictive filtering** (`predictTrack` in filters.js) runs on every landmark track before `solveFrame`. It is a damped constant-velocity Kalman filter followed by an RTS backward smoother. Measurement noise is 1.5 cm / conf^0.75 (`landmarkConfidence`: visibility, ×0.15 outside the picture), the smoothing setting sets the cutoff (4 × 0.1^smoothing Hz), and a 4σ gate rejects glitches unless they persist for 3 frames. `predictor: false` brings back the old One Euro path, which `tests/unit/predict.test.js` uses as the baseline the new pipeline must beat.
- **After solving:** `clampRotation` keeps wrists and ankles within `WRIST_LIMITS`/`ANKLE_LIMITS`, but not the wrist's twist. The twist is instead unwrapped against the previous frame (`state.twist`), and the forearm takes half of it, so the hand never flips at ±180°. `despikeRotations` replaces 1–3 frame glitches with a slerp. `stats.rejected` and `stats.despiked` count both kinds of fix.
