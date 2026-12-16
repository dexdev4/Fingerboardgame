// Materials for the sculpted characters. The meshes carry their colours in COLOR_0, baked
// ambient occlusion in _AO, a pattern id and 3 parameter bytes in _PATTERN and optional surface
// coordinates in _PUV (see PATTERN in game/tools/sculpt.py). The patterns (plaid, burlap, fur,
// ticking, patchwork, threadbare...) are drawn here from the bind-pose position, so they stay crisp
// without dense meshes or textures, and they move with the cloth because the bind pose is what
// gets skinned. A moonlit rim light gives the silhouettes their glow against the night.

import * as THREE from "three";

// sRGB hex -> linear "vec3(...)" for the GLSL constants below (vertex colours are linear).
const lin = (hex) => {
  const c = new THREE.Color(hex); // three converts hex from sRGB to linear
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};
const list = (hexes) => `vec3[${hexes.length}](${hexes.map(lin).join(", ")})`;

// Patch tint sets for "patchwork" (pattern byte b picks the set; 5 tints each).
export const PATCH_TINTS = [
  ["#5E6E6A", "#A88A3C", "#5C6144", "#23252A", "#9A8660"], // 0 the Wages Coat: faded teal, mustard, moss, funeral black, burlap
  ["#7A5A3A", "#4E3A28", "#9A7E58", "#CDC4AC", "#5C6144"], // 1 umber, peat, worn wool, ticking cream, moss
  ["#261F30", "#554A5A", "#A3122A", "#3A3846", "#CDC4AC"], // 2 cape night, dust, oxblood, slate, linen
  ["#3C4048", "#1F2126", "#6E6368", "#8E8468", "#4B3F30"], // 3 slate, soot, scar grey, smoke, mud
];
// What shows through a painted moth hole in "threadbare" (byte b).
export const UNDER = ["#1A1414", "#CFC6AE", "#A3122A", "#C9A44C"]; // dark lining, pale fur, oxblood lining, straw

// Ids match PATTERN in game/tools/sculpt.py; the parameter bytes are documented there.
const PATTERN_GLSL = /* glsl */ `
  varying vec3 vRest;
  varying vec3 vRestN;
  varying vec4 vPat;
  varying vec2 vPuv;
  varying float vAO;
  uniform vec3 uRim;
  uniform float uRimPower;

  const vec3 TICK_GROUND = ${lin("#CDC4AC")};
  const vec3 TICK_STRIPE = ${lin("#2F3B55")};
  const vec3 STITCH = ${lin("#D6CDB2")};
  const vec3 GRIME = ${lin("#2A241C")};
  const vec3 TINTS[20] = ${list(PATCH_TINTS.flat())};
  const vec3 UNDERS[4] = ${list(UNDER)};

  float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float hash21(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
  vec2 hash22(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
  float vnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  // A plane through the surface: the two coordinates across the dominant normal axis.
  vec2 planeUV(vec3 P, vec3 N) {
    vec3 a = abs(N);
    return a.z > a.x && a.z > a.y ? P.xy : (a.x > a.y ? P.zy : P.xz);
  }
  bool hasUV(vec2 puv) { return puv.x > -999.0; }
  vec2 surfUV(vec3 P, vec3 N, vec2 puv) { return hasUV(puv) ? puv : planeUV(P, N); }
  // Stripes that fade to their average once they are finer than a pixel (no shimmer).
  float stripe(float x, float width) {
    float w = fwidth(x);
    float d = abs(fract(x) - 0.5);
    float s = smoothstep(0.5 - width - w, 0.5 - width + w, d);
    return mix(s, 2.0 * width, smoothstep(0.25, 0.6, w));
  }
  // A line of half-width hw (same units as d, the distance to it), thinned once below a pixel.
  float aaLine(float d, float hw) {
    float w = max(fwidth(d), 1e-6);
    return (1.0 - smoothstep(hw - w, hw + w, d)) * min(1.0, 2.0 * hw / w);
  }
  float band(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) - smoothstep(b - w, b + w, x); }

  // Valley ticking: cream with unequal indigo stripes (64 mm: 24 dark, 6 ground, 5 pinline, 29 ground).
  vec3 ticking(vec3 col, vec3 P, vec3 N, vec2 puv, float wear, float scale) {
    bool has = hasUV(puv);
    float u = has ? puv.x : (abs(N.z) > abs(N.x) ? abs(P.x) : P.z);
    float v = has ? puv.y : P.y;
    float R = 0.064 * scale;
    float uw = u + 0.003 * scale * (2.0 * vnoise(vec3(v / 0.12, u * 4.0, 7.0)) - 1.0); // edges wander
    float x = uw / R;
    float mm = fract(x) * 64.0, w = fwidth(x) * 64.0;
    float dark = band(mm, 0.0, 24.0, w) + band(mm, 30.0, 35.0, w) + band(mm, 64.0, 88.0, w);
    dark = mix(dark, 29.0 / 64.0, smoothstep(3.0, 10.0, w));
    dark *= 1.0 - 0.4 * clamp(wear * 2.2 * (vnoise(P / 0.18) - 0.25), 0.0, 1.0);
    vec3 ink = TICK_STRIPE * clamp(luma(col) / luma(TICK_GROUND), 0.3, 1.6);
    vec3 c = mix(col, ink, dark) * (0.92 + 0.16 * hash21(vec2(floor(x), 3.0)));
    return c * (1.0 - 0.04 * stripe((u + v) / (0.003 * 1.4142), 0.25));
  }

  // The original patterns (ids 0-9) and ticking with default parameters.
  vec3 simple(vec3 col, float id, vec3 P, vec3 N, vec2 puv) {
    if (id < 0.5) return col;
    vec2 uv = surfUV(P, N, puv);
    if (id < 1.5) {                       // plaid
      vec2 g = uv / 0.075;
      float bx = stripe(g.x, 0.17), by = stripe(g.y, 0.17);
      float lx = stripe(g.x + 0.5, 0.03), ly = stripe(g.y + 0.5, 0.03);
      col *= 1.0 - 0.32 * bx - 0.32 * by + 0.12 * bx * by;
      col = mix(col, col * vec3(1.35, 1.25, 0.9) + 0.06, 0.6 * max(lx, ly) * (1.0 - bx) * (1.0 - by));
      return col * (0.94 + 0.12 * vnoise(P * 140.0));
    }
    if (id < 2.5) {                       // burlap: coarse weave and slubs
      vec2 g = uv / 0.007;
      float w = abs(sin(g.x * 3.1416)) * abs(sin(g.y * 3.1416));
      float fade = 1.0 - smoothstep(0.3, 0.9, fwidth(g.x));
      float slub = vnoise(vec3(uv.x * 30.0, uv.y * 400.0, 0.0)) * vnoise(vec3(uv.x * 400.0, uv.y * 30.0, 3.0));
      return col * (0.92 + fade * (0.2 * w - 0.1) + 0.25 * (slub - 0.25) + 0.1 * (vnoise(P * 40.0) - 0.5));
    }
    if (id < 3.5) {                       // pinstripe (vertical)
      float u = (abs(N.z) > abs(N.x) ? P.x : P.z) / 0.028;
      return mix(col, col + vec3(0.13, 0.12, 0.14), stripe(u, 0.06)) * (0.95 + 0.08 * vnoise(P * 90.0));
    }
    if (id < 4.5 || (id > 8.5 && id < 9.5)) { // fur / hair: strands along the surface, clumps
      float clump = vnoise(P * 38.0);
      float strand = vnoise(vec3(P.x * 260.0, P.y * 55.0, P.z * 260.0));
      float tone = id > 8.5 ? 0.82 + 0.35 * strand : 0.72 + 0.32 * clump + 0.22 * strand;
      return col * tone;
    }
    if (id < 5.5) {                       // wool robe: softer weave, blotches of wear
      vec2 g = uv / 0.006;
      float fade = 1.0 - smoothstep(0.3, 0.9, fwidth(g.x));
      float w = abs(sin(g.x * 3.1416 + sin(g.y * 0.7))) * abs(sin(g.y * 3.1416));
      float wear = vnoise(P * 9.0);
      return col * (0.9 + fade * (0.14 * w - 0.07) + 0.3 * (wear - 0.5) + 0.08 * (vnoise(P * 120.0) - 0.5));
    }
    if (id < 6.5) {                       // straw: streaks along the stalks
      float s = vnoise(vec3(P.x * 500.0, P.y * 25.0, P.z * 500.0));
      return col * (0.7 + 0.55 * s) + vec3(0.04, 0.03, 0.0) * step(0.8, s);
    }
    if (id < 7.5) {                       // rope: twisted strands
      float t = stripe((P.x + P.y + P.z) / 0.009, 0.18);
      return col * (1.08 - 0.35 * t);
    }
    if (id < 8.5) return col * (0.92 + 0.1 * vnoise(P * 60.0)); // velvet: sheen added below
    if (id < 10.5) return ticking(col, P, N, puv, 0.3, 1.0);
    return col;
  }

  // Patchwork: Voronoi patches (6-12 cm) in a few flat tints with dark seams and pale stitches.
  vec3 patchwork(vec3 col, vec3 P, vec3 N, vec2 puv, float density, float set, float baseId) {
    vec3 base = simple(col, baseId, P, N, puv);
    const float S = 0.09;
    vec2 x = surfUV(P, N, puv) / S + 17.0;
    vec2 n = floor(x), f = fract(x);
    vec2 mg = vec2(0.0), mr = vec2(0.0);
    float md = 8.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + 0.15 + 0.7 * hash22(n + g) - f;
      float d = dot(r, r);
      if (d < md) { md = d; mr = r; mg = g; }
    }
    float bd = 8.0;
    vec2 nb = mg;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 g = mg + vec2(float(i), float(j));
      vec2 r = g + 0.15 + 0.7 * hash22(n + g) - f;
      vec2 dd = r - mr;
      if (dot(dd, dd) > 1e-5) {
        float e = dot(0.5 * (mr + r), normalize(dd));
        if (e < bd) { bd = e; nb = g; }
      }
    }
    bd *= S;                                  // metres to the cell's edge
    vec2 cell = n + mg;
    bool isPatch = hash21(cell) < density;
    bool nbPatch = hash21(n + nb) < density;
    vec3 c = base;
    if (isPatch) {
      int k = int(set) * 5 + int(floor(hash21(cell + 3.7) * 4.999));
      float a = hash21(cell + 5.3) * 3.1416;
      vec2 ruv = mat2(cos(a), sin(a), -sin(a), cos(a)) * (x * S);
      vec2 g = ruv / 0.004;
      float fade = 1.0 - smoothstep(0.3, 0.9, fwidth(g.x));
      float weave = sin(g.x * 3.1416) * sin(g.y * 3.1416);
      c = TINTS[k] * (0.94 + 0.12 * hash21(cell + 9.1)) * (1.0 + 0.06 * weave * fade) * (0.95 + 0.1 * vnoise(P * 50.0));
      // pale dashes 6 mm in from the edge, 8 mm on, 4 mm off, each a little askew
      float s = atan(mr.y, mr.x) * 0.045 / 0.012;
      float ks = floor(s);
      float on = band(fract(s), 0.0, 0.67, fwidth(s));
      float off = (hash21(vec2(ks, cell.x + cell.y)) - 0.5) * 0.003;
      c = mix(c, STITCH, 0.85 * on * aaLine(abs(bd - 0.006 - off), 0.001));
      if (hash21(cell + 2.2) < 0.1) {          // half unpicked: an older seam line
        c *= 1.0 - 0.3 * aaLine(abs(bd - 0.010), 0.0008) * step(0.45, vnoise(P * 30.0));
      }
    }
    if (isPatch || nbPatch) c *= 1.0 - 0.45 * aaLine(bd, 0.001);
    return c;
  }

  // Threadbare: wear on top of a base pattern: worn colour and cross-hatch, painted moth holes, grime.
  vec3 threadbare(vec3 col, vec3 P, vec3 N, vec2 puv, float W, float under, float baseId, float ao) {
    vec3 c = baseId > 10.5 && baseId < 11.5 ? patchwork(col, P, N, puv, 0.6, 0.0, 5.0) : simple(col, baseId, P, N, puv);
    vec2 uv = surfUV(P, N, puv);
    float worn = smoothstep(0.45, 0.75, W + 0.35 * (2.0 * vnoise(P / 0.18) - 1.0));
    vec3 wornCol = mix(vec3(luma(c)), c, 0.7) * 1.5 + 0.012;
    c = mix(c, wornCol, 0.8 * worn);
    float hatch = max(stripe(uv.x / 0.004, 0.2), stripe(uv.y / 0.004, 0.2));
    c *= 1.0 - 0.1 * hatch * smoothstep(0.5, 0.7, worn);
    // moth holes: one candidate per 7 cm cell
    vec2 x = uv / 0.07 + 31.0;
    vec2 n = floor(x), f = fract(x);
    float md = 8.0;
    vec2 best = vec2(0.0), rb = vec2(0.0);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + 0.15 + 0.7 * hash22(n + g) - f;
      float d = dot(r, r);
      if (d < md) { md = d; best = n + g; rb = r; }
    }
    if (hash21(best + 0.7) < 0.45 * W) {
      float d = sqrt(md) * 0.07;
      float rad = mix(0.006, 0.02, hash21(best + 1.3));
      rad *= 1.0 + 0.3 * (vnoise(vec3(atan(rb.y, rb.x) * 2.5, best)) - 0.5);
      float core = aaLine(d, rad);
      float halo = aaLine(d, rad + 0.004);
      c = mix(c, c * 1.3 + 0.03, (halo - core) * (0.5 + 0.5 * vnoise(P * 400.0)));
      c = mix(c, UNDERS[int(clamp(under, 0.0, 3.0))] * 0.8, core);
    }
    float grime = (1.0 - smoothstep(0.0, 0.25, P.y)) * 0.6 + (1.0 - ao) * 0.35;
    return mix(c, GRIME, clamp(grime, 0.0, 0.75));
  }

  vec3 pattern(vec3 col, vec4 pat, vec3 P, vec3 N, vec2 puv, float ao) {
    float id = floor(pat.x + 0.5);
    if (id < 9.5) return simple(col, id, P, N, puv);
    vec3 b = floor(pat.yzw + 0.5);
    if (id < 10.5) return ticking(col, P, N, puv, b.x / 255.0, b.y < 0.5 ? 1.0 : b.y / 64.0);
    if (id < 11.5) return patchwork(col, P, N, puv, b.x / 255.0, min(b.y, 3.0), b.z);
    return threadbare(col, P, N, puv, b.x / 255.0, b.y, b.z, ao);
  }
`;

// Surface coordinates that jump (the one row of triangles across a wrapped seam) fall back to
// the planar projection; then the pattern, then the baked occlusion.
const COLOUR_GLSL = /* glsl */ `
  {
    vec2 puv = vPuv;
    if (fwidth(puv.x) > 0.05 || fwidth(puv.y) > 0.05) puv = vec2(-1000.0);
    diffuseColor.rgb = pattern(diffuseColor.rgb, vPat, vRest, normalize(vRestN), puv, vAO) * vAO;
  }
`;

/** A character material (the "body", "gloss" or "metal" material of the GLB). */
export function characterMaterial(kind, { rim = 0x8fa3ff, rimPower = 0.55 } = {}) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: kind === "gloss" ? 0.3 : kind === "metal" ? 0.35 : 0.88,
    metalness: kind === "metal" ? 0.8 : 0,
  });
  // Meshes without the extra attributes (older bakes) still draw: no occlusion, planar patterns.
  m.defaultAttributeValues = { _ao: [1], _puv: [-1000, -1000], _pattern: [0, 0, 0, 0] };
  const uniforms = { uRim: { value: new THREE.Color(rim) }, uRimPower: { value: rimPower } };
  m.userData.uniforms = uniforms;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 _pattern;\nattribute vec2 _puv;\nattribute float _ao;\nvarying vec3 vRest;\nvarying vec3 vRestN;\nvarying vec4 vPat;\nvarying vec2 vPuv;\nvarying float vAO;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = position;\nvRestN = normal;\nvPat = _pattern;\nvPuv = _puv;\nvAO = _ao;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + PATTERN_GLSL)
      .replace("#include <color_fragment>", "#include <color_fragment>\n" + COLOUR_GLSL)
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        {
          float facing = saturate(dot(normal, normalize(vViewPosition)));
          float rim = pow(1.0 - facing, 3.0);
          float velvet = step(7.5, vPat.x) * step(vPat.x, 8.5);
          totalEmissiveRadiance += uRim * rim * uRimPower * (0.35 + 0.65 * diffuseColor.rgb / max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 0.05)));
          totalEmissiveRadiance += diffuseColor.rgb * velvet * pow(1.0 - facing, 2.0) * 0.9;
        }`,
      );
  };
  m.customProgramCacheKey = () => "hh-character-" + kind;
  return m;
}

/** Glowing parts (ember eyes, lantern): unlit, a little brighter than their colour. */
export function glowMaterial() {
  return new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, color: new THREE.Color(1.6, 1.6, 1.6) });
}
