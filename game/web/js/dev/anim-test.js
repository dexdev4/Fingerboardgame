// Development page for the animation system (not part of the game): film strips for checking
// clips frame by frame, and a live mode for watching them move.
//
//   anim-test.html?c=dummy&profile=hero&clip=walk&view=side&frames=8
//       a film strip: `frames` tiles across the canvas, the clip sampled evenly over its length
//       (a loop over one period, a one-shot from start to end), a floor with a tick every 25 cm.
//       view = side (facing right, as in the game) | front | q (three-quarter) | back | top
//   &rows=2                 wrap the tiles onto rows
//   &onion=1                one wide picture instead: the figure travelling at the clip's ground
//                           speed, every sample drawn where it would be (a planted foot must
//                           land on itself from one sample to the next)
//   &bones=1                draw the skeleton over the model (left orange, right cyan) and the soles
//   &clay=1                 plain light material (dark trousers on a dark set are hard to read)
//   &t0=0.2&t1=0.6          only that part of the clip (fractions of its length)
//   &speed=1                playback speed (travel scales with it)
//   &live=1                 play in real time with buttons for every clip and profile; the
//                           figure walks across a striped floor at anim.speedOf() so sliding shows
//   &seq=idle:0.5,walk:1.4,run:1,jump:0.4,fall:0.5,land:0.8
//                           a strip of the animator itself over a scripted run of clips (name:
//                           seconds; play() with &fade=0.2), travelling at the clips' speeds, to
//                           check the cross-fades, holds and springs between clips
//   &rig=stubby|lanky       re-proportion the skeleton (short legs and a wide frame, or long thin
//                           limbs) to check the clips' maths; the mesh's rigid pieces follow their
//                           bones but keep their sizes, so look at it with &bones=1
//   &ppm=64                 a fixed scale, pixels per metre (each tile is then as tall as the
//                           canvas / rows; the default fits the figure)
//   &glow=1                 only what gives light: no lights, floor, rim or eye pips, a black
//                           ground, so what remains is the light inside and what it lights (the
//                           hero's flame acceptance test, tests/browser/e2e.mjs)
//   &carry=staff|cup        lay that carry layer over the clips it lists (animator.carry, at
//                           once): the profile's own spec when it has one, else a test spec
//                           (staff: both hands on STAFF.guard's grips, draw 1, grip 1; cup: the
//                           left mitt in front of the `flame` anchor, cup 1)
//   &post=1                 a plumb reference post (the staff, STAFF.radius × length) planted
//                           STAFF.plantBehind behind the lane and plantDepth deep where the clip
//                           starts, fixed in the world; its foot goes to anim.acting.post (root
//                           space) every frame, as ui/play.js does, for the hang clips
//   &rise=0.17              lift the root this far (m), as the sim does on the post
// Sets body[data-ready] when drawn, and data-calls / data-triangles (one figure, one view).

import * as THREE from "three";
import { makeFigure } from "../chars/cast.js";
import { createAnimator } from "../chars/animator.js";
import { BONES, PARENT } from "../chars/clips.js";
import { PROFILES, mergeProfile, profileFor } from "../chars/profiles.js";
import { STAFF } from "../chars/staff.js";

const q = new URLSearchParams(location.search);
const key = q.get("c") || "dummy";
let profileKey = q.get("profile") || profileFor(key).key;
let clipName = q.get("clip") || "walk";
const view = q.get("view") || "side";
const frames = Math.max(1, Number(q.get("frames") || 8));
const rows = Math.max(1, Number(q.get("rows") || 1));
const live = q.get("live") === "1", onion = q.get("onion") === "1";
const showBones = q.get("bones") === "1", clay = q.get("clay") === "1";
const playSpeed = Number(q.get("speed") || 1);
const ppm = Number(q.get("ppm") || 0), glowOnly = q.get("glow") === "1";
const carryName = q.get("carry") || "", postOn = q.get("post") === "1", rise = Number(q.get("rise") || 0);
const YAW = { side: 90, front: 0, q: 35, qL: -35, back: 180, top: 0 };

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(live ? Math.min(devicePixelRatio, 2) : 1);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.autoClear = false;
renderer.info.autoReset = false;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const BG = new THREE.Color(glowOnly ? 0x000000 : 0x5a5f73);
if (!glowOnly) {
  scene.add(new THREE.HemisphereLight(0xdfe4ff, 0x4a4038, 1.5));
  const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.4);
  keyLight.position.set(2, 4, 5);
  scene.add(keyLight);
  const rim = new THREE.DirectionalLight(0x9db4ff, 1.4);
  rim.position.set(-3, 2.5, -4);
  scene.add(rim);
}

// The floor: a slab whose top is y = 0, with a tick every 25 cm and a taller one every metre.
const floor = new THREE.Group();
{
  const slab = new THREE.Mesh(new THREE.BoxGeometry(400, 1, 6), new THREE.MeshBasicMaterial({ color: 0x23252f }));
  slab.position.y = -0.5;
  floor.add(slab);
  const tick = new THREE.BoxGeometry(0.012, 0.03, 6.02), tall = new THREE.BoxGeometry(0.02, 0.07, 6.02);
  const mat = new THREE.MeshBasicMaterial({ color: 0xaab0c8 }), matM = new THREE.MeshBasicMaterial({ color: 0xf0b070 });
  for (let i = -160; i <= 160; i++) {
    const m = new THREE.Mesh(i % 4 ? tick : tall, i % 4 ? mat : matM);
    m.position.set(i * 0.25, i % 4 ? -0.015 : -0.035, 0);
    floor.add(m);
  }
  floor.visible = !glowOnly;
  scene.add(floor);
}

const figure = await makeFigure(key);
scene.add(figure.root);
// The rim is emissive (it would outline the figure in the dark) and the eye pips are not the light inside.
const darkGlows = glowOnly ? Object.keys(figure.info.glow || {}).filter((name) => /pip|eye/i.test(name)) : [];
if (glowOnly) for (const m of figure.meshes) if (m.material.userData?.uniforms?.uRimPower) m.material.userData.uniforms.uRimPower.value = 0;
/** Made-up proportions (the same as tests/unit/animator.test.js), left side; the right mirrors it. */
const RIGS = {
  stubby: {
    Hips: [0, 0.5, 0], Spine: [0, 0.12, 0], Spine1: [0, 0.13, 0], Spine2: [0, 0.12, 0], Neck: [0, 0.08, 0], Head: [0, 0.09, 0],
    LeftShoulder: [0.09, 0.08, 0], LeftArm: [0.15, 0, 0], LeftForeArm: [0.2, 0, 0], LeftHand: [0.17, 0, 0],
    LeftUpLeg: [0.15, -0.05, 0], LeftLeg: [0, -0.2, 0], LeftFoot: [0, -0.19, 0], LeftToeBase: [0, -0.035, 0.1],
  },
  lanky: {
    Hips: [0, 1.17, 0], Spine: [0, 0.13, 0], Spine1: [0, 0.13, 0], Spine2: [0, 0.13, 0], Neck: [0, 0.16, 0], Head: [0, 0.1, 0],
    LeftShoulder: [0.035, 0.12, 0], LeftArm: [0.1, 0, 0], LeftForeArm: [0.4, 0, 0], LeftHand: [0.37, 0, 0],
    LeftUpLeg: [0.065, -0.04, 0], LeftLeg: [0, -0.53, 0], LeftFoot: [0, -0.53, 0], LeftToeBase: [0, -0.05, 0.16],
  },
};
if (RIGS[q.get("rig")]) {
  for (const [name, [x, y, z]] of Object.entries(RIGS[q.get("rig")])) {
    for (const [bone, sx] of name.startsWith("Left") ? [[name, 1], ["Right" + name.slice(4), -1]] : [[name, 1]]) {
      figure.bones[bone]?.position.set(sx * x, y, z);
      figure.rest[bone]?.set(sx * x, y, z);
    }
  }
}
if (clay) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xcfcabd, roughness: 0.8 });
  for (const m of figure.meshes) m.material = mat;
}
const height = figure.info.height || 1.7;

/**
 * Test carry specs, for a profile without its own (the hero's real ones belong to the moves):
 * the staff in both hands on STAFF.guard's grips (hips frame, from the hips joint), and the left
 * mitt cupped in front of the flame.
 */
function testCarry(name) {
  if (name === "staff") {
    const hipsY = figure.rest.Hips?.y ?? 0.95, g = STAFF.guard, k = STAFF.grips.front - STAFF.grips.rear;
    const rear = [g.rear[0], g.rear[1] - hipsY, g.rear[2]];
    const front = [rear[0] + g.dir[0] * k, rear[1] + g.dir[1] * k, rear[2] + g.dir[2] * k];
    return {
      over: ["idle", "walk", "sneak", "jump", "fall", "land", "hurt", "hit"],
      ride: ["jump", "fall", "land", "hurt", "hit"],
      arms: {
        left: { frame: "hips", at: front, pole: [1, -0.3, -0.4], hand: [0, 0, 40] },
        right: { frame: "hips", at: rear, pole: [-1, -0.2, -0.6], hand: [0, 0, 40] },
      },
      act: { draw: 1, grip: 1 },
      jolt: { tip: 15, back: 0.05 },
    };
  }
  const anchor = figure.info.anchors?.flame ? "flame" : figure.info.anchors?.chest ? "chest" : null;
  return { over: ["idle", "walk", "sneak"], arms: { left: { ...(anchor ? { anchor } : {}), at: [0, 0, anchor ? 0.04 : 0.16], pole: [1, -0.6, -0.2], out: 25, elbow: 100 } }, act: { cup: 1 } };
}
/** The profile to animate with: with &carry, one that has that layer. */
function profileOf(key) {
  const p = PROFILES[key] || PROFILES.dummy;
  if (!carryName || p.carry?.[carryName]) return p;
  return mergeProfile(p, { carry: { [carryName]: testCarry(carryName) } });
}
function animate(key) {
  const a = createAnimator(figure, profileOf(key));
  if (carryName) a.carry(carryName, 1, Infinity);
  return a;
}
let anim = animate(profileKey);

// The reference post: the staff planted plumb behind the lane where the clip starts.
const postWorld = new THREE.Vector3(0, -STAFF.plantDepth, -STAFF.plantBehind), postLocal = new THREE.Vector3(), postPoint = [0, 0, 0];
if (postOn) {
  const post = new THREE.Mesh(
    new THREE.CylinderGeometry(STAFF.radius, STAFF.radius, STAFF.length, 12),
    new THREE.MeshStandardMaterial({ color: 0x6b5a45, roughness: 0.9 }),
  );
  post.position.set(postWorld.x, postWorld.y + STAFF.length / 2, postWorld.z);
  scene.add(post);
}
/** The animator (told where the post's foot is, in the root's space), then what the dress does each frame (the tether swinging on the pole). */
function tick(dt) {
  if (postOn && anim.acting) {
    figure.root.updateMatrixWorld(true);
    figure.root.worldToLocal(postLocal.copy(postWorld));
    postPoint[0] = postLocal.x;
    postPoint[1] = postLocal.y;
    postPoint[2] = postLocal.z;
    anim.acting.post = postPoint;
  }
  anim.update(dt);
  figure.dress?.update?.(dt);
  for (const name of darkGlows) figure.dress.glowRGB(name, 0, 0, 0, 1, 0);
}

// Skeleton overlay: a line per bone to its parent, and the sole of each foot.
const overlay = new THREE.Group();
overlay.visible = showBones;
scene.add(overlay);
const boneLines = new THREE.LineSegments(
  new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array((BONES.length + 6) * 6), 3)).setAttribute("color", new THREE.BufferAttribute(new Float32Array((BONES.length + 6) * 6), 3)),
  new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true }),
);
boneLines.renderOrder = 10;
boneLines.frustumCulled = false;
overlay.add(boneLines);
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
function updateOverlay() {
  if (!overlay.visible) return;
  figure.root.updateMatrixWorld(true);
  const pos = boneLines.geometry.attributes.position, col = boneLines.geometry.attributes.color;
  let n = 0;
  const seg = (a, b, c) => {
    pos.setXYZ(n, a.x, a.y, a.z); pos.setXYZ(n + 1, b.x, b.y, b.z);
    col.setXYZ(n, ...c); col.setXYZ(n + 1, ...c);
    n += 2;
  };
  const colour = (name) => (name.startsWith("Left") ? [1, 0.55, 0.15] : name.startsWith("Right") ? [0.2, 0.85, 1] : [1, 1, 1]);
  BONES.forEach((name, i) => {
    const bone = figure.bones[name];
    if (!bone || PARENT[i] < 0) return;
    seg(_a.setFromMatrixPosition(figure.bones[BONES[PARENT[i]]].matrixWorld), _b.setFromMatrixPosition(bone.matrixWorld), colour(name));
  });
  const rig = anim.rig;
  for (const side of ["Left", "Right"]) {
    const foot = figure.bones[side + "Foot"], toe = figure.bones[side + "ToeBase"];
    if (!foot || !toe) continue;
    const heel = _a.set(0, -rig.ankleH, -rig.heelBack).applyMatrix4(foot.matrixWorld).clone();
    const ball = _a.set(0, -rig.toeH, 0).applyMatrix4(toe.matrixWorld).clone();
    const tip = _a.set(0, -rig.toeH, rig.toeLen).applyMatrix4(toe.matrixWorld).clone();
    seg(heel, ball, colour(side));
    seg(ball, tip, colour(side));
    seg(_b.setFromMatrixPosition(figure.bones[side + "Hand"].matrixWorld), _a.set(side === "Left" ? rig.hand : -rig.hand, 0, 0).applyMatrix4(figure.bones[side + "Hand"].matrixWorld), colour(side));
  }
  pos.needsUpdate = col.needsUpdate = true;
  boneLines.geometry.setDrawRange(0, n);
}

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
/** Frame the figure in a viewport of w×h pixels, centred on world x = cx (and `span` metres wide if given). */
function aim(w, h, cx, span) {
  const top = height * 1.5, bottom = -height * 0.13;
  let halfH = ppm ? h / ppm / 2 : (top - bottom) / 2, halfW = halfH * (w / h);
  if (span && halfW < span / 2) {
    halfW = span / 2;
    halfH = halfW / (w / h);
  }
  camera.left = -halfW; camera.right = halfW; camera.top = halfH; camera.bottom = -halfH;
  const cy = bottom + halfH;
  if (view === "top") {
    camera.position.set(cx, 20, 0.001);
    camera.lookAt(cx, 0, 0);
  } else if (view === "q" || view === "qL") {
    camera.position.set(cx, cy + 3.2, 20);
    camera.lookAt(cx, cy, 0);
  } else {
    camera.position.set(cx, cy, 20);
    camera.lookAt(cx, cy, 0);
  }
  camera.updateProjectionMatrix();
}
const yaw = ((YAW[view] ?? Number(view) ?? 0) * Math.PI) / 180;
/** Put the figure `dist` metres along the way it walks (it faces yaw; travel is drawn along +X in side view). */
function place(dist) {
  figure.root.rotation.y = yaw;
  figure.root.position.set(Math.sin(yaw) * dist, rise, Math.cos(yaw) * dist);
}
function drawTile(x, y, w, h) {
  renderer.setViewport(x, y, w, h);
  renderer.setScissor(x, y, w, h);
  renderer.setScissorTest(true);
  renderer.setClearColor(BG);
  renderer.clear();
  updateOverlay();
  renderer.info.reset();
  renderer.render(scene, camera);
}

const labels = document.getElementById("labels");
function label(x, y, text) {
  const s = document.createElement("span");
  s.style.left = x + "px";
  s.style.top = y + "px";
  s.textContent = text;
  labels.appendChild(s);
}

/** The film strip (or the onion sheet): advance the animator through the clip, drawing at each sample. */
function strip() {
  const info = anim.info(clipName);
  if (!info) throw new Error(`No clip "${clipName}" (have: ${anim.clips.join(", ")})`);
  const t0 = Number(q.get("t0") || 0) * info.duration, t1 = Number(q.get("t1") || 1) * info.duration;
  const times = [];
  for (let i = 0; i < frames; i++) times.push(t0 + ((t1 - t0) * i) / (info.loop && !q.has("t1") ? frames : Math.max(1, frames - 1)));
  // The feet stand still at info.speed metres per second of the clip's own time.
  const speed = info.speed, step = 1 / 120;
  // Settle first (the springs find their swing), then walk the clip sample by sample.
  let dist = 0, t = 0;
  const advance = (to) => {
    while (t < to - 1e-9) {
      const dt = Math.min(step, to - t);
      t += dt;
      dist += speed * dt;
      place(dist);
      tick(dt / playSpeed);
    }
  };
  place(0);
  if (info.loop) {
    anim.play(clipName, { fade: 0, speed: playSpeed, restart: true });
    t = -info.duration * 2;
    dist = t * speed;
    tick(0);
    advance(0);
  } else {
    anim.play("idle", { fade: 0, restart: true });
    for (let i = 0; i < 60; i++) tick(1 / 60);
    anim.play(clipName, { fade: 0, speed: playSpeed, restart: true, once: true });
    tick(0);
  }
  const W = renderer.domElement.width, H = renderer.domElement.height;
  if (onion) {
    const span = Math.max(height * 1.4, speed * (times[times.length - 1] - times[0]) + height * 1.2);
    const mid = (speed * (times[0] + times[times.length - 1])) / 2;
    aim(W, H, view === "side" ? mid : 0, span);
    renderer.setViewport(0, 0, W, H);
    renderer.setScissorTest(false);
    renderer.setClearColor(BG);
    renderer.clear();
    times.forEach((time) => {
      advance(time);
      if (view !== "side") figure.root.position.set(dist - mid, rise, 0);
      updateOverlay();
      renderer.clearDepth();
      renderer.info.reset();
      renderer.render(scene, camera);
    });
    label(0, 0, `${key} · ${profileKey} · ${clipName}${carryName ? " + " + carryName : ""} · ${(speed * playSpeed).toFixed(2)} m/s · ${info.duration.toFixed(2)} s`);
  } else {
    const cols = Math.ceil(frames / rows), w = Math.floor(W / cols), h = Math.floor(H / rows);
    times.forEach((time, i) => {
      advance(time);
      const cx = i % cols, cy = rows - 1 - Math.floor(i / cols);
      aim(w, h, view === "side" ? dist : 0);
      if (view !== "side") {
        // Travel is toward the camera here: keep the figure in place and slide the floor instead.
        figure.root.position.set(0, rise, 0);
      }
      drawTile(cx * w, cy * h, w, h);
      label(cx * w, (rows - 1 - cy) * h, `${i === 0 ? `${profileKey} ${clipName}${carryName ? " + " + carryName : ""} ` : ""}${time.toFixed(2)}s`);
    });
  }
  document.body.dataset.calls = String(renderer.info.render.calls);
  document.body.dataset.triangles = String(renderer.info.render.triangles);
  document.body.dataset.ready = "1";
}

/** The animator over a scripted run of clips, `frames` tiles evenly over the whole of it. */
function sequence() {
  const steps = q.get("seq").split(",").map((part) => {
    const [name, secs] = part.split(":");
    if (!anim.info(name)) throw new Error(`No clip "${name}" (have: ${anim.clips.join(", ")})`);
    return { name, secs: Number(secs || 1) };
  });
  const total = steps.reduce((sum, st) => sum + st.secs, 0), fade = Number(q.get("fade") ?? 0.2);
  place(0);
  anim.play("idle", { fade: 0, restart: true });
  for (let i = 0; i < 60; i++) tick(1 / 60);
  let t = 0, dist = 0, v = 0, k = -1, next = 0;
  const advance = (to) => {
    while (t < to - 1e-9) {
      if (k + 1 < steps.length && t >= next - 1e-9) {
        k++;
        anim.play(steps[k].name, { fade, speed: playSpeed });
        next += steps[k].secs;
      }
      const dt = Math.min(1 / 120, to - t, k + 1 < steps.length ? Math.max(next - t, 1e-6) : 1);
      t += dt;
      // The ground speed eases toward the playing clip's, as a game's would over a fade.
      v += (anim.speedOf(anim.current) * anim.speed - v) * Math.min(1, dt / Math.max(fade, 1e-3));
      dist += v * dt;
      place(dist);
      tick(dt);
    }
  };
  const W = renderer.domElement.width, H = renderer.domElement.height;
  const cols = Math.ceil(frames / rows), w = Math.floor(W / cols), h = Math.floor(H / rows);
  for (let i = 0; i < frames; i++) {
    const time = (total * i) / Math.max(1, frames - 1);
    advance(time);
    const cx = i % cols, cy = rows - 1 - Math.floor(i / cols);
    aim(w, h, view === "side" ? dist : 0);
    if (view !== "side") figure.root.position.set(0, rise, 0);
    drawTile(cx * w, cy * h, w, h);
    label(cx * w, (rows - 1 - cy) * h, `${i === 0 ? profileKey + " " : ""}${anim.current} ${time.toFixed(2)}s`);
  }
  document.body.dataset.calls = String(renderer.info.render.calls);
  document.body.dataset.triangles = String(renderer.info.render.triangles);
  document.body.dataset.ready = "1";
}

/** Live mode: real time, buttons, the figure walking over the ticks. */
function runLive() {
  const panel = document.getElementById("panel"), hud = document.getElementById("hud");
  panel.hidden = false;
  let travel = true, dist = 0, last = performance.now(), fps = 60;
  const button = (text, on, group) => {
    const b = document.createElement("button");
    b.textContent = text;
    b.dataset.group = group;
    b.addEventListener("click", () => {
      on(b);
      for (const o of panel.querySelectorAll(`button[data-group="${group}"]`)) o.classList.toggle("on", o === b);
    });
    panel.appendChild(b);
    return b;
  };
  const start = (name) => {
    clipName = name;
    const info = anim.info(name);
    anim.play(name, info.loop ? { speed: playSpeed } : { speed: playSpeed, restart: true, onDone: () => setTimeout(() => anim.current === name && anim.play(name === "jump" ? "fall" : "idle", { fade: 0.25 }), name === "jump" ? 0 : 350) });
  };
  for (const name of anim.clips) button(name, () => start(name), "clip").classList.toggle("on", name === clipName);
  const gap = document.createElement("span");
  gap.className = "gap";
  panel.appendChild(gap);
  for (const p of Object.keys(PROFILES)) {
    button(p, () => {
      profileKey = p;
      anim = animate(p);
      start(clipName);
    }, "profile").classList.toggle("on", p === profileKey);
  }
  button("travel", (b) => {
    travel = !travel;
    setTimeout(() => b.classList.toggle("on", travel));
  }, "travel").classList.add("on");
  button("bones", (b) => {
    overlay.visible = !overlay.visible;
    setTimeout(() => b.classList.toggle("on", overlay.visible));
  }, "bones").classList.toggle("on", overlay.visible);
  start(clipName);
  addEventListener("resize", () => renderer.setSize(innerWidth, innerHeight));
  const frame = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
    if (travel) dist += anim.speedOf(anim.current) * anim.speed * dt;
    if (dist > 30) {
      dist -= 30; // back to the start; the ticks repeat every metre so it does not show
      place(dist);
      anim.reset();
    }
    place(view === "side" ? dist : 0);
    if (view !== "side") floor.position.x = 0;
    tick(dt);
    // Draw above the button panel so the feet are never hidden behind it.
    const W = renderer.domElement.width, H = renderer.domElement.height;
    const below = Math.min(H * 0.5, Math.round(panel.offsetHeight * renderer.getPixelRatio()));
    aim(W, H - below, view === "side" ? dist : 0);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, W, H);
    renderer.setClearColor(BG);
    renderer.clear();
    renderer.setViewport(0, below, W, H - below);
    updateOverlay();
    renderer.info.reset();
    renderer.render(scene, camera);
    hud.textContent = `${anim.current} ${anim.time.toFixed(2)}s · ${(anim.speedOf(anim.current) * anim.speed).toFixed(2)} m/s · ${fps.toFixed(0)} fps · ${renderer.info.render.calls} calls · ${renderer.info.render.triangles} tris`;
    document.body.dataset.calls = String(renderer.info.render.calls);
    document.body.dataset.triangles = String(renderer.info.render.triangles);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  document.body.dataset.ready = "1";
}

if (live) runLive();
else if (q.has("seq")) sequence();
else strip();
