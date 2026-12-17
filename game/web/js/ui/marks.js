// The detection markers over the Unburied (design.md §10 "HUD"): paper-cut eye glyphs in bile
// green over each zombie's head that is not unaware, and small green chevrons at the screen's
// edge for aware ones that are off screen but close. All of them are one draw call: an
// InstancedMesh of quads with a canvas atlas of five glyphs, billboarded in the vertex shader,
// drawn without the depth test after the figures and before the film (no DOM over the canvas).
//
//   const marks = createMarks({ max });   scene.add(marks.mesh)
//   each frame:
//     marks.begin()
//     marks.world(x, y, z, glyph, alpha, squash)   a glyph at a world point (the head + 0.25 m),
//                                                    MARK_SIZE m across; squash < 1 flattens it
//                                                    (the "lost" eye closing)
//     marks.edge(ndcX, ndcY, side, alpha)          a chevron at a point on the screen (NDC),
//                                                    pointing out to `side` (−1 left, +1 right)
//     marks.end(width, height)                     the canvas size in CSS px (sizes the chevrons)
//   marks.count                                    how many are shown (tests)
//
// Glyphs (MARK): HALF an eye outline half filled (suspicious), QUESTION an eye with a "?"
// (searching), FULL a filled eye with a jagged lash (hunting), SPIRAL (blinded), CHEVRON (the
// edge pointer). Unaware zombies get nothing. Nothing here allocates after creation.

import * as THREE from "three";

/** The atlas cells. */
export const MARK = { HALF: 0, QUESTION: 1, FULL: 2, SPIRAL: 3, CHEVRON: 4 };
/** Bile green (design.md §10) and the dark paper behind it. */
export const MARK_COLOUR = "#8fa33a", MARK_BACK = "#141708";
/** A glyph's size over a head (m, about 26 CSS px on a 20:9 phone) and a chevron's (CSS px). */
export const MARK_SIZE = 0.36, CHEVRON_PX = 22;
const CELLS = 5, CELL = 128;
/** A cell's quad over what is drawn in it: the eye is 100 of 128 px wide, the chevron 76 px tall. */
const QUAD_EYE = CELL / 100, QUAD_CHEVRON = CELL / 76;

const VERTEX = /* glsl */ `
  attribute vec4 aGlyph; // cell, flip x (±1), on the screen (0/1), alpha
  uniform vec2 uPx;      // NDC per CSS px (2 / width, 2 / height)
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    vec3 c = instanceMatrix[3].xyz;
    vec2 size = vec2(instanceMatrix[0].x, instanceMatrix[1].y);
    vec2 corner = position.xy;
    vUv = vec2((aGlyph.x + 0.5 + corner.x * aGlyph.y * 0.96) / ${CELLS.toFixed(1)}, 0.5 + corner.y * 0.96);
    vAlpha = aGlyph.w;
    if (aGlyph.z > 0.5) {
      gl_Position = vec4(c.xy + corner * size * uPx, 0.0, 1.0);
    } else {
      vec4 mv = modelViewMatrix * vec4(c, 1.0);
      mv.xy += corner * size;
      gl_Position = projectionMatrix * mv;
    }
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    vec4 t = texture2D(uMap, vUv);
    if (t.a * vAlpha < 0.01) discard;
    gl_FragColor = vec4(t.rgb, t.a * vAlpha);
  }
`;

/** The almond of an eye, centred in a cell (a path the caller strokes or fills). */
function eye(g, cx, cy, w, h) {
  g.beginPath();
  g.moveTo(cx - w, cy + 1);
  g.bezierCurveTo(cx - w * 0.55, cy - h * 1.15, cx + w * 0.5, cy - h * 1.2, cx + w, cy - 1);
  g.bezierCurveTo(cx + w * 0.5, cy + h * 1.1, cx - w * 0.55, cy + h * 1.15, cx - w, cy + 1);
  g.closePath();
}

/** Stroke with the dark paper behind first, then the green: a cut-out edge that reads on the sky and on the mist. */
function inked(g, width, fill = false) {
  g.lineJoin = "round";
  g.lineCap = "round";
  g.strokeStyle = MARK_BACK;
  g.lineWidth = width + 7;
  g.stroke();
  if (fill) {
    g.fillStyle = MARK_COLOUR;
    g.fill();
  }
  g.strokeStyle = MARK_COLOUR;
  g.lineWidth = width;
  g.stroke();
}

/** Draw the five glyphs into a canvas (once). */
function drawAtlas() {
  const c = document.createElement("canvas");
  c.width = CELL * CELLS;
  c.height = CELL;
  const g = c.getContext("2d");
  const cy = CELL / 2, w = 50, h = 29;
  // HALF: half open: the outline, the lid drooping to the middle, the lower half filled with the
  // bottom of a slit pupil showing (a pupil, so it never reads as a halo over the head).
  {
    const cx = CELL * MARK.HALF + CELL / 2;
    eye(g, cx, cy, w, h);
    inked(g, 7);
    g.save();
    eye(g, cx, cy, w - 4, h - 4);
    g.clip();
    g.fillStyle = MARK_COLOUR;
    g.fillRect(cx - w, cy - 2, w * 2, h * 2);
    g.beginPath();
    g.ellipse(cx + 2, cy + 4, 5.5, 13, 0.08, 0, Math.PI * 2);
    g.fillStyle = MARK_BACK;
    g.fill();
    g.restore();
    g.beginPath();
    g.moveTo(cx - w + 3, cy);
    g.bezierCurveTo(cx - w * 0.4, cy - 5, cx + w * 0.4, cy - 5, cx + w - 3, cy - 1);
    inked(g, 6);
  }
  // QUESTION: the outline with a "?" in it.
  {
    const cx = CELL * MARK.QUESTION + CELL / 2;
    eye(g, cx, cy, w, h);
    inked(g, 7);
    g.beginPath();
    g.moveTo(cx - 8.5, cy - 9);
    g.bezierCurveTo(cx - 8, cy - 19, cx + 10, cy - 19, cx + 9.5, cy - 9);
    g.bezierCurveTo(cx + 9, cy - 2, cx + 1, cy - 1, cx + 0.5, cy + 6);
    inked(g, 6);
    g.beginPath();
    g.arc(cx + 0.5, cy + 15, 3.6, 0, Math.PI * 2);
    g.fillStyle = MARK_COLOUR;
    g.strokeStyle = MARK_BACK;
    g.lineWidth = 3;
    g.stroke();
    g.fill();
  }
  // FULL: the filled eye, a dark slit for the pupil, a jagged lash along the upper lid.
  {
    const cx = CELL * MARK.FULL + CELL / 2, top = cy + 4;
    g.beginPath();
    for (let k = 0; k <= 6; k++) {
      const x = cx - 40 + k * 13.3, up = k % 2 ? 31 : 19;
      if (k === 0) g.moveTo(x, top - 16);
      else g.lineTo(x - 6.6, top - up - (k === 3 ? 6 : 0));
      g.lineTo(x, top - 16);
    }
    inked(g, 5);
    eye(g, cx, top, w, h - 2);
    inked(g, 5, true);
    g.beginPath();
    g.ellipse(cx + 2, top, 5, 15, 0.08, 0, Math.PI * 2);
    g.fillStyle = MARK_BACK;
    g.fill();
  }
  // SPIRAL: blinded, its eyes put out by the light.
  {
    const cx = CELL * MARK.SPIRAL + CELL / 2;
    g.beginPath();
    for (let k = 0; k <= 80; k++) {
      const a = k * 0.16, r = 3 + k * 0.52;
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r * 0.82;
      if (k === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    inked(g, 6);
  }
  // CHEVRON: pointing right (the shader mirrors it for the left edge).
  {
    const cx = CELL * MARK.CHEVRON + CELL / 2;
    g.beginPath();
    g.moveTo(cx - 22, cy - 38);
    g.lineTo(cx + 24, cy);
    g.lineTo(cx - 22, cy + 38);
    g.lineTo(cx - 6, cy);
    g.closePath();
    inked(g, 5, true);
  }
  return c;
}

/**
 * @param {{ max?: number }} [options]  the most markers shown at once (heads plus chevrons)
 */
export function createMarks({ max = 24 } = {}) {
  const texture = new THREE.CanvasTexture(drawAtlas());
  // Raw sRGB numbers in and out (no conversion, no tone mapping): the green is exactly MARK_COLOUR.
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 1;
  const uniforms = { uMap: { value: texture }, uPx: { value: new THREE.Vector2(2 / 800, 2 / 400) } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const geometry = new THREE.PlaneGeometry(1, 1);
  const glyph = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
  glyph.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("aGlyph", glyph);
  const mesh = new THREE.InstancedMesh(geometry, material, max);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.renderOrder = 1e5; // after the figures and every other see-through thing, before the film (1e6)
  mesh.name = "marks";
  const m = mesh.instanceMatrix.array, a = glyph.array;
  let n = 0;

  function put(x, y, z, sx, sy, cell, flip, screen, alpha) {
    if (n >= max) return;
    const o = n * 16;
    m[o] = sx; m[o + 1] = 0; m[o + 2] = 0; m[o + 3] = 0;
    m[o + 4] = 0; m[o + 5] = sy; m[o + 6] = 0; m[o + 7] = 0;
    m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = 1; m[o + 11] = 0;
    m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
    const g = n * 4;
    a[g] = cell; a[g + 1] = flip; a[g + 2] = screen; a[g + 3] = alpha;
    n++;
  }

  return {
    mesh,
    begin() {
      n = 0;
    },
    /** A glyph over a head (world metres). */
    world(x, y, z, cell, alpha = 1, squash = 1) {
      put(x, y, z, MARK_SIZE * QUAD_EYE, MARK_SIZE * QUAD_EYE * squash, cell, 1, 0, alpha);
    },
    /** A chevron at a point on the screen (NDC), pointing toward `side`. */
    edge(ndcX, ndcY, side, alpha = 1) {
      put(ndcX, ndcY, 0, CHEVRON_PX * QUAD_CHEVRON, CHEVRON_PX * QUAD_CHEVRON, MARK.CHEVRON, side < 0 ? -1 : 1, 1, alpha);
    },
    end(width, height) {
      mesh.count = n;
      uniforms.uPx.value.set(2 / Math.max(1, width), 2 / Math.max(1, height));
      mesh.instanceMatrix.needsUpdate = true;
      glyph.needsUpdate = true;
    },
    get count() {
      return n;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
