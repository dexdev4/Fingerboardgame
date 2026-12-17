// Development preview / contact sheet: tiles of one or more characters from several sides and
// in several poses, for checking sculpts (game/tools/shot.mjs screenshots this page).
//
//   preview.html?c=dummy                      default sheet: 4 views in the sculpting pose + 4 test poses
//                                             (the character's own stance "rest" front and side, stride, crouch)
//   &tiles=front:bind,q:t,side:stride         view:pose per tile (views: front q qL side sideL back backq top;
//                                             poses: see chars/testposes.js). side = facing right, as in the game
//   &cols=4  &draft=1  &clay=1 (plain grey: judge the forms)  &sil=1 (silhouette)
//   &studio=1 (neutral light and backdrop: judge the true colours; the default is the game's night light)
//   &zoom=head|upper|lower|full               what the camera frames
//   &c=a,b,c&tiles=front:down                 several characters share each tile (line-up)

import * as THREE from "three";
import { makeFigure } from "./chars/cast.js";
import { applyTestPose } from "./chars/testposes.js";

const q = new URLSearchParams(location.search);
const keys = (q.get("c") || "dummy").split(",");
const tiles = (q.get("tiles") || "front:bind,q:bind,side:bind,back:bind,front:rest,side:rest,side:stride,q:crouch").split(",").map((t) => t.split(":"));
const cols = Number(q.get("cols") || Math.min(4, tiles.length));
const rows = Math.ceil(tiles.length / cols);
const clay = q.get("clay") === "1", sil = q.get("sil") === "1";
const studio = clay || q.get("studio") === "1"; // neutral light on a mid-grey backdrop (true colours)
const zoom = q.get("zoom") || "full";
const YAW = { front: 0, q: 35, qL: -35, side: 90, sideL: -90, back: 180, backq: 145, top: 0 };

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = sil ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = !sil;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const bg = new THREE.Color(sil ? 0xe9e4da : studio ? 0x3a3d45 : 0x1b1728);
scene.background = bg;
if (!sil) {
  scene.add(new THREE.HemisphereLight(studio ? 0xffffff : 0x8f95d0, studio ? 0x555555 : 0x2b1d2c, studio ? 1.1 : 1.25));
  const moon = new THREE.DirectionalLight(studio ? 0xffffff : 0xdfe6ff, studio ? 2.2 : 2.6);
  moon.position.set(-2.5, 4.5, 3.5);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  moon.shadow.bias = -0.0005;
  moon.shadow.normalBias = 0.01;
  Object.assign(moon.shadow.camera, { left: -3, right: 3, top: 3.2, bottom: -0.5, near: 0.5, far: 14 });
  scene.add(moon);
  if (!studio) {
    const warm = new THREE.PointLight(0xff9a40, 9, 9, 1.6); // lantern-coloured fill from the front right
    warm.position.set(2.4, 1.1, 2.4);
    scene.add(warm);
    const back = new THREE.DirectionalLight(0x7f9cff, 1.6); // moon rim from behind
    back.position.set(1.5, 2.5, -4);
    scene.add(back);
  }
  const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 48), new THREE.MeshStandardMaterial({ color: studio ? 0x4a4d55 : 0x2a2433, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
}

const figures = await Promise.all(keys.map((k) => makeFigure(k, { draft: q.get("draft") === "1" })));
const group = new THREE.Group();
scene.add(group);
const gap = Number(q.get("gap") || 0);
let x = 0;
const widths = figures.map((f) => {
  const box = new THREE.Box3();
  for (const m of f.meshes) {
    m.geometry.computeBoundingBox();
    box.union(m.geometry.boundingBox);
  }
  f.box = box;
  return keys.length > 1 ? Math.max(0.5, (box.max.x - box.min.x) * 0.62) : 0; // a line-up: arms down
});
figures.forEach((f, i) => {
  if (i) x += widths[i - 1] / 2 + widths[i] / 2 + gap;
  f.x = x;
  group.add(f.root);
  if (clay || sil) {
    const mat = sil ? new THREE.MeshBasicMaterial({ color: 0x14121a }) : new THREE.MeshStandardMaterial({ color: 0xb9b6ae, roughness: 0.85 });
    f.root.traverse((o) => {
      if (o.isMesh && o.userData.slot !== "shadow") o.material = mat;
    });
  }
  // Inner light on, hems folding on the floor, earned patches as asked (?patches=63).
  f.dress?.setBounce(Number(q.get("bounce") ?? 1));
  f.dress?.setPatches(Number(q.get("patches") || 0));
});
figures.forEach((f) => (f.root.position.x = f.x - x / 2));

const top = Math.max(...figures.map((f) => f.box.max.y));
const span = Math.max(...figures.map((f) => f.box.max.x - f.box.min.x));
const total = x + (keys.length > 1 ? widths[0] / 2 + widths[widths.length - 1] / 2 : 0);
const camera = new THREE.PerspectiveCamera(22, 1, 0.05, 80);
const W = innerWidth / cols, H = innerHeight / rows;

function frame(view, pose) {
  // What to fit: the whole figure (T-pose arm span included when the arms are out), or a part.
  let h = top * 1.1, cy = top * 0.5, w = keys.length > 1 ? total + 0.3 : pose === "t" || pose === "bind" ? span * 1.2 : span * 0.75;
  if (zoom === "head") [h, cy, w] = [top * 0.36, top * 0.86, top * 0.36];
  if (zoom === "upper") [h, cy, w] = [top * 0.6, top * 0.72, top * 0.62];
  if (zoom === "lower") [h, cy, w] = [top * 0.62, top * 0.3, top * 0.6];
  if (view === "side" || view === "sideL") w = Math.min(w, h * 0.8);
  const aspect = W / H;
  const fit = Math.max(h, w / aspect);
  const dist = fit / 2 / Math.tan((camera.fov * Math.PI) / 360);
  camera.aspect = aspect;
  if (view === "top") {
    camera.position.set(0, cy + dist, 0.001);
    camera.lookAt(0, cy, 0);
  } else {
    camera.position.set(0, cy + dist * 0.08, dist);
    camera.lookAt(0, cy, 0);
  }
  camera.updateProjectionMatrix();
}

renderer.setScissorTest(true);
tiles.forEach(([view, pose = "bind"], i) => {
  const cx = i % cols, cyTile = rows - 1 - Math.floor(i / cols);
  renderer.setViewport(cx * W, cyTile * H, W, H);
  renderer.setScissor(cx * W, cyTile * H, W, H);
  for (const f of figures) {
    applyTestPose(THREE, f, pose);
    f.root.rotation.y = keys.length > 1 ? 0 : ((YAW[view] ?? Number(view) ?? 0) * Math.PI) / 180;
    f.dress?.setGround(0);
  }
  group.rotation.y = keys.length > 1 ? ((YAW[view] ?? Number(view) ?? 0) * Math.PI) / 180 : 0;
  frame(view, pose);
  renderer.render(scene, camera);
});
document.body.dataset.ready = "1";
document.body.dataset.triangles = String(figures.reduce((n, f) => n + (f.info.triangles || 0), 0));
