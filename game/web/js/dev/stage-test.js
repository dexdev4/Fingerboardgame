// Development page for the stage: the diorama with three test puppets on the line-up, from the
// composed views (game/tools/pageshot.mjs screenshots it).
//
//   stage-test.html?view=front|side|wide   which of STAGE_VIEWS (default front)
//   &x=<metres>          the camera follows this x along the lane (side view: -14..14)
//   &quality=high|low    low = no shadow map (blob shadows under the cast instead), less of everything
//   &t=<seconds>         how long the wind and mist have been going before the shot (default 6)
//   &at=<metres>         stand the cast around this x, striding to the right, instead of the line-up
//   &cast=0              no puppets;  &live=1 keep animating;  &fov=, &cam=x,y,z, &look=x,y,z override the view
//   &layout=fallow       the first level's field (play/level.js); side view by default, and no puppets
//   &lamps=1,0,0.5       the level's lamps: k per lamp (0 dead, 1 relit; stage.setBeacon)
//   &gate=<open>[,<lift>] the level's gate: how far open (0..1) and, while shut, how far its bar is lifted
//   &figs=key:x:z:yaw:pose,...  characters or Unburied (makeFigure / makeEnemy) standing at x, z, turned
//                        yaw degrees (90 faces +x), in a test pose (default "rest"), lit by their key light
//
// When the picture is up: body[data-ready], data-calls / data-triangles (the whole frame, shadow
// pass included) and data-stage-calls / data-stage-triangles (the stage without the puppets).

import * as THREE from "three";
import { makeFigure } from "../chars/cast.js";
import { makeEnemy, enemyEntry, ENEMY_KEY } from "../chars/enemies.js";
import { CAST_KEY } from "../ui/troupe.js";
import { applyTestPose } from "../chars/testposes.js";
import { PALETTE } from "../render/palette.js";
import { createStage, STAGE_RENDER } from "../world/stage.js";

const q = new URLSearchParams(location.search);
const layout = q.get("layout") === "fallow" ? "fallow" : "stroll";
const view = q.get("view") || (layout === "fallow" ? "side" : "front");
const followX = Number(q.get("x") || 0);
const quality = q.get("quality") === "low" ? "low" : "high";
const numbers = (name) => (q.get(name) ? q.get(name).split(",").map(Number) : null);

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = STAGE_RENDER.exposure;
renderer.shadowMap.enabled = quality === "high";
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const stage = createStage({ quality, layout });
(numbers("lamps") || []).forEach((k, i) => stage.setBeacon(i, k));
if (numbers("gate")) stage.setGate(...numbers("gate"));
const camera = new THREE.PerspectiveCamera(34, innerWidth / innerHeight, 0.1, 400);
stage.frame(camera, view, followX);
if (q.get("fov")) camera.fov = Number(q.get("fov"));
if (numbers("cam")) camera.position.set(...numbers("cam"));
if (numbers("look")) camera.lookAt(...numbers("look"));
camera.updateProjectionMatrix();

// The cast: on the line-up facing the camera, or striding to the right around ?at.
const figures = [];
if (q.get("cast") !== "0" && (layout === "stroll" || q.get("cast") === "1")) {
  const at = q.get("at") === null ? null : Number(q.get("at"));
  for (const [i, spot] of stage.spots.lineup.entries()) {
    const figure = await makeFigure("dummy");
    applyTestPose(THREE, figure, at === null ? "down" : i === 1 ? "stride" : "down");
    figure.root.position.copy(spot);
    if (at !== null) {
      figure.root.position.x += at;
      figure.root.rotation.y = Math.PI / 2;
    }
    stage.scene.add(figure.root);
    figures.push(figure);
    if (quality === "low") {
      // What the game adds on the low tier instead of a shadow map.
      const blob = new THREE.Mesh(new THREE.CircleGeometry(0.42, 20), new THREE.MeshBasicMaterial({ color: PALETTE.shadow, transparent: true, opacity: 0.5, depthWrite: false }));
      blob.rotation.x = -Math.PI / 2;
      blob.position.copy(figure.root.position).setY(0.012);
      stage.scene.add(blob);
    }
  }
}

// Named figures: ?figs=stook:-14.6:0:90,laidout:-12:-0.6:-90:stride
for (const spec of (q.get("figs") || "").split(",").filter(Boolean)) {
  const [key, x = 0, z = 0, yaw = 0, pose = "rest"] = spec.split(":");
  const enemy = !!enemyEntry(key);
  const figure = enemy ? await makeEnemy(key) : await makeFigure(key, { castShadow: false });
  figure.dress?.setKey?.(PALETTE.light.castKey, enemy ? ENEMY_KEY : CAST_KEY);
  applyTestPose(THREE, figure, pose);
  figure.root.position.set(Number(x), 0, Number(z));
  figure.root.rotation.y = (Number(yaw) * Math.PI) / 180;
  stage.scene.add(figure.root);
  figures.push(figure);
}

addEventListener("resize", () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

// Let the wind and the mist run for a while, then show it.
const seconds = Number(q.get("t") || 6);
for (let i = 0; i < seconds * 30; i++) stage.update(1 / 30, camera);

for (const f of figures) f.root.visible = false;
renderer.render(stage.scene, camera);
document.body.dataset.stageCalls = String(renderer.info.render.calls);
document.body.dataset.stageTriangles = String(renderer.info.render.triangles);
for (const f of figures) f.root.visible = true;

let frames = 0, last = performance.now();
function tick(now) {
  if (q.get("live") === "1") stage.update(Math.min(0.05, (now - last) / 1000), camera);
  last = now;
  renderer.render(stage.scene, camera);
  if (++frames === 3) {
    Object.assign(document.body.dataset, { calls: String(renderer.info.render.calls), triangles: String(renderer.info.render.triangles), programs: String(renderer.info.programs.length), ready: "1" });
  }
  if (frames < 3 || q.get("live") === "1") requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
window.stageTest = { stage, camera, renderer };
