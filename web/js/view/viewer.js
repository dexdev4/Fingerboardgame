// 3D preview of a solved take: the mannequin (the same mesh the exporters write) or another
// preview character (avatars.js), skinned to the rig, on a floor grid, with orbit/zoom by
// touch. Also used offscreen to render videos/GIFs.

import * as THREE from "three";
import { OrbitControls } from "three/addons/OrbitControls.js";
import { BONES, OFFSETS, PARENT_INDEX } from "../motion/skeleton.js";
import { buildMannequin } from "../export/mannequin.js";
import { AVATARS, getAvatar, loadAvatar, rootScale } from "./avatars.js";

export { AVATARS, loadAvatar };

export const BACKGROUNDS = {
  dark: { label: "Studio dark", color: 0x161616, grid: 0x343434 },
  light: { label: "Light", color: 0xf0f0f0, grid: 0xc8c8c8 },
  green: { label: "Green screen", color: 0x00b140, grid: null },
};

export const VIEWS = {
  front: { label: "Front", dir: [0, 0.15, 1] },
  three: { label: "Three-quarter", dir: [0.75, 0.25, 0.9] },
  side: { label: "Side", dir: [1, 0.12, 0] },
};

/** The mannequin as a mesh description: one geometry, a material per slot (shell, joints, accent). */
function mannequinMeshes(accent) {
  const m = buildMannequin();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(m.positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(m.normals, 3));
  const idx = new Uint16Array(m.joints.length * 4);
  const wgt = new Float32Array(m.joints.length * 4);
  m.joints.forEach((j, i) => {
    idx[i * 4] = j;
    wgt[i * 4] = 1;
  });
  geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(idx, 4));
  geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(wgt, 4));
  geo.setIndex(m.indices);
  for (const g of m.groups) geo.addGroup(g.start, g.count, g.material);
  const materials = m.materials.map((mat, i) => new THREE.MeshPhysicalMaterial({
    color: i === 2 && accent !== undefined ? new THREE.Color(accent) : new THREE.Color().setRGB(...mat.color, THREE.SRGBColorSpace),
    roughness: mat.roughness, metalness: mat.metalness, clearcoat: mat.clearcoat, clearcoatRoughness: 0.35,
  }));
  return [{ geometry: geo, material: materials }];
}

/**
 * The rig + a character (AVATARS key) as three.js objects, posable from a clip frame. A model
 * character must be loaded first (loadAvatar); until then the mannequin stands in.
 */
export function buildFigure(avatar = "mannequin", color) {
  const asset = AVATARS[avatar]?.file ? getAvatar(avatar) : null;
  const rest = asset ? asset.joints : null;
  const bones = BONES.map(([name], b) => {
    const bone = new THREE.Bone();
    bone.name = name;
    const p = PARENT_INDEX[b];
    if (rest) bone.position.fromArray(p < 0 ? rest[b] : rest[b].map((v, i) => v - rest[p][i]));
    else bone.position.fromArray(OFFSETS[b]);
    return bone;
  });
  bones.forEach((bone, b) => PARENT_INDEX[b] >= 0 && bones[PARENT_INDEX[b]].add(bone));
  const root = new THREE.Group();
  root.add(bones[0]);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones); // inverse bind matrices from the rest pose
  const parts = asset ? asset.parts : mannequinMeshes(color);
  for (const { geometry, material, renderOrder } of parts) {
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder || 0;
    root.add(mesh);
  }
  const place = asset ? rootScale(asset.joints) : (r) => r;
  return {
    mesh: root,
    bones,
    loaded: !!asset || !AVATARS[avatar]?.file,
    pose(clip, f) {
      const q = clip.local[f];
      for (let b = 0; b < bones.length; b++) bones[b].quaternion.set(q[b][0], q[b][1], q[b][2], q[b][3]);
      bones[0].position.fromArray(place(clip.root[f]));
    },
    hips: () => bones[0].position,
    dispose() {
      if (asset) return; // shared by every figure of this character (kept for quick switching)
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry.dispose();
        for (const m of [o.material].flat()) {
          for (const t of [m.map, m.gradientMap]) t?.dispose();
          m.dispose();
        }
      });
    },
  };
}

/** Image-based light from a simple soft-box room, so skin and cloth shade naturally. */
function studioEnvironment(renderer) {
  const room = new THREE.Scene();
  const box = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 10), new THREE.MeshBasicMaterial({ color: 0x4a4d55, side: THREE.BackSide }));
  box.position.y = 2;
  room.add(box);
  const panel = (w, h, pos, intensity) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(intensity, intensity, intensity), side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.lookAt(0, 1, 0);
    room.add(m);
  };
  panel(3, 2, [2.5, 3.5, 3], 6); // key
  panel(3, 3, [-4, 2, 1], 2); // fill
  panel(4, 1, [0, 3, -4.5], 4); // rim
  panel(6, 6, [0, 4.9, 0], 1.5); // ceiling
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(room, 0.04).texture;
  pmrem.dispose();
  return env;
}

function addLights(scene, renderer) {
  renderer.toneMapping = THREE.NeutralToneMapping;
  scene.environment = studioEnvironment(renderer);
  scene.environmentIntensity = 0.85;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 2.0);
  sun.position.set(2, 4, 3);
  scene.add(sun);
}

/** A soft round shadow that follows the character on the floor. */
function blobShadow() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, "rgba(0,0,0,0.45)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.002;
  return m;
}

/** Interactive viewer on a canvas element. */
export class Viewer {
  constructor(canvas, { background = "dark", avatar = "mannequin" } = {}) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
    this.camera.position.set(1.6, 1.4, 3.2);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, 0.9, 0);
    this.controls.enableDamping = true;
    this.controls.minDistance = 1;
    this.controls.maxDistance = 12;
    addLights(this.scene, this.renderer);
    this.avatar = avatar;
    this.figure = buildFigure(avatar);
    this.scene.add(this.figure.mesh);
    this._whenLoaded(avatar);
    this._mark();
    this.shadow = blobShadow();
    this.scene.add(this.shadow);
    this.setBackground(background);
    this.clip = null;
    this.frame = 0;
    this._follow = new THREE.Vector3(0, 0.9, 0);
    this._raf = 0;
    this._loop = () => {
      this._raf = requestAnimationFrame(this._loop);
      this.render();
    };
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(canvas);
    this.resize();
    this._loop();
  }

  setBackground(key) {
    const bg = BACKGROUNDS[key] || BACKGROUNDS.dark;
    this.scene.background = new THREE.Color(bg.color);
    if (this.grid) this.scene.remove(this.grid);
    this.grid = bg.grid === null ? null : new THREE.GridHelper(20, 40, bg.grid, bg.grid);
    if (this.grid) this.scene.add(this.grid);
  }

  /** Swap the character (an AVATARS key), keeping the current frame. */
  setAvatar(key) {
    if (key === this.avatar) return;
    this.avatar = key;
    this._rebuild();
    this._whenLoaded(key);
  }

  _rebuild() {
    this.scene.remove(this.figure.mesh);
    this.figure.dispose();
    this.figure = buildFigure(this.avatar);
    this.scene.add(this.figure.mesh);
    this.setFrame(this.frame);
    this._mark();
  }

  /** data-avatar on the canvas says which character is showing ("loading" while it loads). */
  _mark() {
    this.canvas.dataset.avatar = this.figure.loaded ? this.avatar : "loading";
  }

  /** Model characters load in the background; swap them in when ready. */
  _whenLoaded(key) {
    if (this.figure.loaded) return;
    this.loading = loadAvatar(key).then(() => {
      if (this.avatar === key && !this._disposed) this._rebuild();
    }, (e) => console.error(e));
  }

  setClip(clip) {
    this.clip = clip;
    this.setFrame(Math.min(this.frame, Math.max(0, clip.frameCount - 1)));
  }

  setFrame(f) {
    this.frame = f;
    if (!this.clip || !this.clip.frameCount) return;
    this.figure.pose(this.clip, Math.max(0, Math.min(this.clip.frameCount - 1, f)));
  }

  resize() {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render() {
    // Keep the character in view: the orbit target (and camera) follow the hips smoothly.
    const hips = this.figure.hips();
    const target = new THREE.Vector3(hips.x, 0.9, hips.z);
    const delta = target.clone().sub(this._follow).multiplyScalar(0.15);
    this._follow.add(delta);
    this.controls.target.add(delta);
    this.camera.position.add(delta);
    this.shadow.position.set(hips.x, 0.002, hips.z);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this._disposed = true;
    cancelAnimationFrame(this._raf);
    this._ro.disconnect();
    this.controls.dispose();
    this.figure.dispose();
    this.scene.environment?.dispose();
    this.renderer.dispose();
  }
}

/**
 * Offscreen renderer for videos and GIFs: fixed camera angle, framing that fits the whole take.
 * Returns { canvas, renderFrame(f) }.
 */
export function createStudio(clip, { width, height, background = "dark", view = "three", color, avatar = "mannequin" } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  const scene = new THREE.Scene();
  const bg = BACKGROUNDS[background] || BACKGROUNDS.dark;
  scene.background = new THREE.Color(bg.color);
  if (bg.grid !== null) scene.add(new THREE.GridHelper(20, 40, bg.grid, bg.grid));
  addLights(scene, renderer);
  const figure = buildFigure(avatar, color);
  scene.add(figure.mesh);
  const shadow = blobShadow();
  if (background !== "green") scene.add(shadow);
  // Frame the whole path of the hips, plus the body's size.
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const r of clip.root) {
    minX = Math.min(minX, r[0]); maxX = Math.max(maxX, r[0]);
    minZ = Math.min(minZ, r[2]); maxZ = Math.max(maxZ, r[2]);
  }
  const center = new THREE.Vector3((minX + maxX) / 2, 0.9, (minZ + maxZ) / 2);
  const span = Math.max(maxX - minX, maxZ - minZ, 0) + 1.0;
  const camera = new THREE.PerspectiveCamera(35, width / height, 0.05, 100);
  const dir = new THREE.Vector3(...(VIEWS[view] || VIEWS.three).dir).normalize();
  const fitH = 2.3 / (2 * Math.tan((35 * Math.PI) / 360));                     // full body height
  const fitW = (span * 1.2) / (2 * Math.tan((35 * Math.PI) / 360) * camera.aspect); // the path width
  camera.position.copy(center).addScaledVector(dir, Math.max(fitH, fitW, 2.5));
  camera.lookAt(center);
  return {
    canvas,
    camera,
    renderFrame(f) {
      figure.pose(clip, f);
      const h = figure.hips();
      shadow.position.set(h.x, 0.002, h.z);
      renderer.render(scene, camera);
    },
    dispose() {
      figure.dispose();
      scene.environment?.dispose();
      renderer.dispose();
      renderer.forceContextLoss(); // free the WebGL context now (browsers cap how many are open)
    },
  };
}
