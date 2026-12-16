// Materials for the sculpted characters. The meshes carry their colours (with baked ambient
// occlusion) in COLOR_0 and a pattern id in _PATTERN. The patterns (plaid, burlap, fur...) are
// drawn here from the bind-pose position, so they stay crisp without dense meshes or textures,
// and they move with the cloth because the bind pose is what gets skinned. A moonlit rim light
// gives the silhouettes their glow against the night.

import * as THREE from "three";

// Ids match PATTERN in game/tools/sculpt.py.
const PATTERN_GLSL = /* glsl */ `
  varying vec3 vRest;
  varying vec3 vRestN;
  varying float vPat;
  uniform vec3 uRim;
  uniform float uRimPower;

  float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float vnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  // A plane through the surface: the two coordinates across the dominant normal axis.
  vec2 planeUV(vec3 P, vec3 N) {
    vec3 a = abs(N);
    return a.z > a.x && a.z > a.y ? P.xy : (a.x > a.y ? P.zy : P.xz);
  }
  // Stripes that fade to their average once they are finer than a pixel (no shimmer).
  float stripe(float x, float width) {
    float w = fwidth(x);
    float d = abs(fract(x) - 0.5);
    float s = smoothstep(0.5 - width - w, 0.5 - width + w, d);
    return mix(s, 2.0 * width, smoothstep(0.25, 0.6, w));
  }
  vec3 pattern(vec3 col, float id, vec3 P, vec3 N) {
    if (id < 0.5) return col;
    vec2 uv = planeUV(P, N);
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
    if (id < 4.5 || id > 8.5) {           // fur / hair: strands along the surface, clumps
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
    // velvet: deep colour, sheen added at grazing angles below
    return col * (0.92 + 0.1 * vnoise(P * 60.0));
  }
`;

/** A character material (the "body", "gloss" or "metal" material of the GLB). */
export function characterMaterial(kind, { rim = 0x8fa3ff, rimPower = 0.55 } = {}) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: kind === "gloss" ? 0.3 : kind === "metal" ? 0.35 : 0.88,
    metalness: kind === "metal" ? 0.8 : 0,
  });
  const uniforms = { uRim: { value: new THREE.Color(rim) }, uRimPower: { value: rimPower } };
  m.userData.uniforms = uniforms;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 _pattern;\nvarying vec3 vRest;\nvarying vec3 vRestN;\nvarying float vPat;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = position;\nvRestN = normal;\nvPat = _pattern.x;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + PATTERN_GLSL)
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb = pattern(diffuseColor.rgb, floor(vPat + 0.5), vRest, normalize(vRestN));")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        {
          float facing = saturate(dot(normal, normalize(vViewPosition)));
          float rim = pow(1.0 - facing, 3.0);
          float velvet = step(7.5, vPat) * step(vPat, 8.5);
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
