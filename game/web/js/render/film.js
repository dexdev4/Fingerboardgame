// The film over the picture: a vignette and stop-motion grain, drawn in WebGL as the very last
// draw of the frame. It is one triangle that covers the screen, blended over what is already in
// the canvas (no render target, no texture reads, one draw call), so it is drawn at the
// canvas's own resolution and follows the dynamic resolution down on a slow phone. Drawn as
// CSS layers instead, the grain was a composited layer bigger than the screen at the device's
// full resolution, redrawn every frame on top of the canvas.
//
// The blend reproduces the old CSS layers: first the vignette darkens toward the edges (an
// ellipse 75% × 70% of the screen, centred a little above the middle), then the grain lays pale
// specks over it like a white layer at 7.5% opacity, in jumps 12 times a second. In the shader
// colour = grain (added) and alpha = vignette × (1 − grain), with
//   result = colour × 1 + canvas × alpha.
//
//   const film = createFilm();
//   scene.add(film.mesh);         // drawn after everything else (renderOrder, no depth test)
//   film.update(dt)               every frame (dt = 0 holds the grain still)
//   film.setPixelRatio(r)         the canvas's pixel ratio: the grain is sized in CSS pixels
//   film.setVignette(k)           0 as designed ... 1 the vignette closed in by VIGNETTE_CLOSE (the
//                                 play screen's guttering flame, design.md §5); a uniform, so it
//                                 costs nothing per frame

import * as THREE from "three";

/** How dark the corners get (0..1), how strong the grain is, and how often it jumps (per s). */
const VIGNETTE = 0.62, GRAIN = 0.075, GRAIN_FPS = 12;
/** How far setVignette(1) closes the vignette's ellipse in (a fraction of its size). */
export const VIGNETTE_CLOSE = 0.2;

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform float uStep;
  uniform float uCell;
  uniform float uClose;
  varying vec2 vUv;
  float hash21(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  void main() {
    // The vignette: transparent inside 52% of the ellipse, the full darkening at its edge (the
    // ellipse shrunk by uClose when the flame gutters).
    vec2 e = (vUv - vec2(0.5, 0.54)) / (vec2(0.75, 0.7) * uClose);
    float vig = 1.0 - ${VIGNETTE.toFixed(3)} * smoothstep(0.52, 1.0, length(e));
    // The grain: value noise on cells of about a CSS pixel, a new pattern at every step.
    vec2 p = gl_FragCoord.xy / uCell + vec2(uStep * 37.0, uStep * 91.0);
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n = mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
    float g = ${GRAIN.toFixed(3)} * clamp(1.6 * n - 0.3, 0.0, 1.0);
    gl_FragColor = vec4(vec3(g), vig * (1.0 - g));
  }
`;

/** The vignette and grain pass (see the top of the file). */
export function createFilm() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const uniforms = { uStep: { value: 0 }, uCell: { value: 1.4 }, uClose: { value: 1 } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    fog: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.SrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "film";
  mesh.frustumCulled = false;
  mesh.renderOrder = 1e6; // after every other transparent thing
  mesh.matrixAutoUpdate = false;
  let clock = 0;
  return {
    mesh,
    update(dt) {
      clock += dt;
      // A whole number of steps that wraps round: the value stays small, so it is exact on every GPU.
      uniforms.uStep.value = Math.floor(clock * GRAIN_FPS) % 64;
    },
    setPixelRatio(ratio) {
      uniforms.uCell.value = 1.4 * Math.max(0.5, ratio);
    },
    /** Close the vignette in: k 0 (as designed) .. 1 (VIGNETTE_CLOSE smaller). */
    setVignette(k) {
      uniforms.uClose.value = 1 - VIGNETTE_CLOSE * Math.min(1, Math.max(0, k));
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
