// Materials for the sculpted characters (game/tools/sculpt.py bakes them; game/docs/
// character-bible.md section 5 specifies the patterns).
//
// Per vertex the meshes carry: the base colour in COLOR_0 with the overlay weight in its alpha
// (threadbare wear W, patchwork mask), baked ambient occlusion in _AO, four bytes in _PATTERN
// [region, -, flags, glow channel] and surface coordinates in _PUV (ticking stripes). The
// region indexes a table
// of at most 16 regions per character (extras.hollowHarvest.shading, packed by sculpt.py), each a
// base pattern plus an optional overlay, with colours from a 32-colour palette. Everything is
// drawn from the rest-pose position, so it stays crisp without textures and moves with the cloth;
// every term fades to its mean once it is finer than a pixel. Earned patches (at most 8 per
// character) are rounded rectangles laid on the cloth, drawn exactly from their shape (SLOTS
// below), whatever the mesh. A moonlit rim light gives the
// silhouettes their glow against the night.
//
// Two rules keep the shaders the same on every GPU (desktop, SwiftShader, Mali, Adreno):
//   - No derivatives (fwidth, dFdx) inside per-pixel branches: GLSL ES leaves them undefined in
//     non-uniform control flow, and mobile drivers do return garbage there (sparkles along the
//     seams they anti-alias). The pixel footprint is measured once, at the top of the colour
//     block (hhPx: rest-space metres per pixel; hhUvPx: surface-coordinate units per pixel), and
//     every width below is worked out from it.
//   - No sin-based hashes: fract(sin(x) * 43758.5) at the large arguments the patterns reach
//     depends on how each GPU reduces sin's range. The hashes are sin-free (Hoskins-style),
//     cheaper, and the same everywhere.
//
// One `uniforms` object (figureUniforms) is shared by every material of a figure, so the game
// sets a character's ground, dimming, earned patches, inner light and glow channels in one place
// (chars/dress.js wraps them).

import * as THREE from "three";

/** Base pattern ids (sculpt.BASE) and overlay ids (sculpt.OVERLAY). */
export const BASE = { none: 0, plaid: 1, burlap: 2, pinstripe: 3, fur: 4, wool: 5, straw: 6, rope: 7, velvet: 8, hair: 9, ticking: 10 };
export const OVERLAY = { none: 0, patchwork: 1, threadbare: 2 };
export const MAX_REGIONS = 16, MAX_PALETTE = 32, MAX_GLOW = 8, MAX_SLOTS = 8;

const lin = (hex) => {
  const c = new THREE.Color(hex); // hex is sRGB; three keeps linear components
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};

// REGION LAYOUT (4 vec4 per region, packed by sculpt.Character.region_table):
//   R0 = (base, overlay, scale, -)
//   R1 = (stripe colour, fade, -, -)                                    ticking
//   patchwork:  R2 = (cell m, density, first tint, tint count)
//               R3 = (first earned patch, patch count, stitch colour, patch border m)
//   threadbare: R2 = (worn colour, under colour, grime colour, amount)
//               R3 = (hole cell m, -, -, -)
// Colours are palette indices; -1 means the default below.
// SLOTS (earned patches, 3 vec4 each, sculpt.Character.slot_table): (centre, tint colour)
//   (half width, half height, depth, corner radius) (quaternion: rest space -> the patch's frame,
//   whose z is the way the patch faces). Bit k of uPatches reveals patch k (numbered from 0 here,
//   from 1 in sculpt.py).
const COMMON_GLSL = /* glsl */ `
  uniform float uDim;
  float hh_hash3(vec3 p) {
    vec3 q = fract(p * 0.1031);
    q += dot(q, q.zyx + 31.32);
    return fract((q.x + q.y) * q.z);
  }
  float hh_hash2(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  vec3 hh_hash33(vec3 p) {
    vec3 q = fract(p * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yxz + 33.33);
    return fract((q.xxy + q.yxx) * q.zyx);
  }
`;

const PATTERN_GLSL = /* glsl */ `
  varying vec3 vRest;
  varying vec3 vRestN;
  flat varying float vRegion;
  varying vec2 vPuv;
  varying float vAO;
  varying float vW;
  uniform vec3 uRim;
  uniform float uRimPower;
  uniform vec4 uRegions[${MAX_REGIONS * 4}];
  uniform vec3 uPalette[${MAX_PALETTE}];
  uniform int uPatches;
  uniform vec4 uSlots[${MAX_SLOTS * 3}];
  uniform vec4 uBounce;          // rest-pose position, radius
  uniform vec3 uBounceColour;    // linear colour x strength
  uniform vec3 uKey;             // the cast's own key light from the camera side: linear colour x strength
  uniform float uShade;          // the scene's lights on the figure x this (1; the strike darkens Stook)
  // The pixel footprint (set at the top of the colour block, in uniform control flow):
  // rest-space metres per pixel, and surface-coordinate (_PUV) units per pixel.
  float hhPx;
  float hhUvPx;

  const vec3 DEF_GROUND = ${lin("#BFAF8A")};
  const vec3 DEF_STRIPE = ${lin("#4E5A74")};
  const vec3 DEF_STITCH = ${lin("#D6CDB2")};
  const vec3 DEF_UNDER = ${lin("#1A1414")};
  const vec3 DEF_GRIME = ${lin("#2A241C")};
  const vec3 DEF_TINTS[4] = vec3[4](${lin("#A88A3C")}, ${lin("#5C6144")}, ${lin("#23252A")}, ${lin("#9A8660")});

  float vnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hh_hash3(i), hh_hash3(i + vec3(1, 0, 0)), f.x), mix(hh_hash3(i + vec3(0, 1, 0)), hh_hash3(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hh_hash3(i + vec3(0, 0, 1)), hh_hash3(i + vec3(1, 0, 1)), f.x), mix(hh_hash3(i + vec3(0, 1, 1)), hh_hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  vec3 pal(float i, vec3 fallback) { return i < -0.5 ? fallback : uPalette[int(i + 0.5)]; }
  // A plane through the surface: the two coordinates across the dominant normal axis.
  vec2 planeUV(vec3 P, vec3 N) {
    vec3 a = abs(N);
    return a.z > a.x && a.z > a.y ? P.xy : (a.x > a.y ? P.zy : P.xz);
  }
  bool hasUV(vec2 puv) { return puv.x > -999.0; }
  // Stripes of relative width "width" that fade to their mean once finer than a pixel (no
  // shimmer); w = how much x changes across a pixel.
  float stripe(float x, float width, float w) {
    float d = abs(fract(x) - 0.5);
    float s = smoothstep(0.5 - width - w, 0.5 - width + w, d);
    return mix(s, 2.0 * width, smoothstep(0.25, 0.6, w));
  }
  // A line of half-width hw (metres, like d, the distance to it), thinned once below a pixel.
  float aaLine(float d, float hw) {
    float w = max(hhPx, 1e-6);
    return (1.0 - smoothstep(hw - w, hw + w, d)) * min(1.0, 2.0 * hw / w);
  }
  float band(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) - smoothstep(b - w, b + w, x); }

  // The two nearest points of a 3D jittered grid (jitter 0.5 round the cell centres; 2x2x2
  // search): cells cut the surface without seams wherever the normal turns.
  void voronoi2(vec3 x, out vec3 c1, out vec3 p1, out vec3 c2, out vec3 p2) {
    vec3 b = floor(x - 0.5);
    float d1 = 1e9, d2 = 1e9;
    c1 = vec3(0.0); c2 = vec3(0.0); p1 = vec3(0.0); p2 = vec3(0.0);
    for (int k = 0; k < 8; k++) {
      vec3 c = b + vec3(float(k & 1), float((k >> 1) & 1), float((k >> 2) & 1));
      vec3 p = c + 0.25 + 0.5 * hh_hash33(c);
      vec3 r = p - x;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; p2 = p1; c2 = c1; d1 = d; p1 = p; c1 = c; }
      else if (d < d2) { d2 = d; p2 = p; c2 = c; }
    }
  }

  // ---- base patterns ----
  // Valley ticking: ground (the vertex colour) with unequal indigo stripes, 160 mm x scale:
  // a 60 mm band, 15 ground, a 15 mm pinline, 70 ground. u from puv (planar or wrapped), else vertical.
  vec3 ticking(vec3 col, vec3 P, vec3 N, vec2 puv, float scale, vec4 R1) {
    bool has = hasUV(puv);
    float u = has ? puv.x : (abs(N.z) > abs(N.x) ? abs(P.x) : P.z);
    float v = has ? puv.y : P.y;
    float R = 0.16 * scale;
    float uw = u + 0.004 * scale * (2.0 * vnoise(vec3(v / 0.2, u * 3.0, 7.0)) - 1.0);   // edges wander
    float x = uw / R;
    float mm = fract(x) * 160.0, w = (has ? hhUvPx : hhPx) / R * 160.0;
    float bandD = band(mm, 0.0, 60.0, w) + band(mm, 160.0, 220.0, w);
    float pin = band(mm, 75.0, 90.0, w);
    bandD = mix(bandD, 60.0 / 160.0, smoothstep(20.0, 40.0, w));
    pin = mix(pin, 15.0 / 160.0, smoothstep(5.0, 9.0, w));                               // under 2 px
    float dark = (bandD + pin) * (1.0 - 0.4 * clamp(R1.y * 2.2 * (vnoise(P / 0.25) - 0.25), 0.0, 1.0));
    vec3 ink = pal(R1.x, DEF_STRIPE) * clamp(luma(col) / luma(DEF_GROUND), 0.3, 1.6);
    return mix(col, ink, dark) * (0.92 + 0.16 * hh_hash2(vec2(floor(x), 3.0)));
  }

  vec3 basePattern(vec3 col, float id, float scale, vec4 R1, vec3 P, vec3 N, vec2 puv) {
    if (id < 0.5) return col;
    vec2 uv = planeUV(P, N) / scale;
    vec3 Ps = P / scale;
    if (id < 1.5) {                       // plaid
      vec2 g = uv / 0.075;
      float gw = hhPx / (0.075 * scale);
      float bx = stripe(g.x, 0.17, gw), by = stripe(g.y, 0.17, gw);
      float lx = stripe(g.x + 0.5, 0.03, gw), ly = stripe(g.y + 0.5, 0.03, gw);
      col *= 1.0 - 0.32 * bx - 0.32 * by + 0.12 * bx * by;
      col = mix(col, col * vec3(1.35, 1.25, 0.9) + 0.06, 0.6 * max(lx, ly) * (1.0 - bx) * (1.0 - by));
      return col * (0.94 + 0.12 * vnoise(Ps * 140.0));
    }
    if (id < 2.5) {                       // burlap: coarse weave and slubs
      vec2 g = uv / 0.007;
      float w = abs(sin(g.x * 3.1416)) * abs(sin(g.y * 3.1416));
      float fade = 1.0 - smoothstep(0.3, 0.9, hhPx / (0.007 * scale));
      float slub = vnoise(vec3(uv.x * 30.0, uv.y * 400.0, 0.0)) * vnoise(vec3(uv.x * 400.0, uv.y * 30.0, 3.0));
      return col * (0.92 + fade * (0.2 * w - 0.1) + 0.25 * (slub - 0.25) + 0.1 * (vnoise(Ps * 40.0) - 0.5));
    }
    if (id < 3.5) {                       // pinstripe (vertical)
      float u = (abs(N.z) > abs(N.x) ? P.x : P.z) / (0.028 * scale);
      return mix(col, col + vec3(0.13, 0.12, 0.14), stripe(u, 0.06, hhPx / (0.028 * scale))) * (0.95 + 0.08 * vnoise(Ps * 90.0));
    }
    if (id < 4.5 || (id > 8.5 && id < 9.5)) { // fur / hair: strands along the surface, clumps
      float clump = vnoise(Ps * 38.0);
      float strand = vnoise(vec3(Ps.x * 260.0, Ps.y * 55.0, Ps.z * 260.0));
      return col * (id > 8.5 ? 0.82 + 0.35 * strand : 0.72 + 0.32 * clump + 0.22 * strand);
    }
    if (id < 5.5) {                       // wool: soft weave, blotches of wear
      vec2 g = uv / 0.006;
      float fade = 1.0 - smoothstep(0.3, 0.9, hhPx / (0.006 * scale));
      float w = abs(sin(g.x * 3.1416 + sin(g.y * 0.7))) * abs(sin(g.y * 3.1416));
      return col * (0.9 + fade * (0.14 * w - 0.07) + 0.3 * (vnoise(Ps * 9.0) - 0.5) + 0.08 * (vnoise(Ps * 120.0) - 0.5));
    }
    if (id < 6.5) {                       // straw: streaks along the stalks
      float s = vnoise(vec3(Ps.x * 500.0, Ps.y * 25.0, Ps.z * 500.0));
      return col * (0.7 + 0.55 * s) + vec3(0.04, 0.03, 0.0) * step(0.8, s);
    }
    if (id < 7.5) {                       // rope: twisted strands
      return col * (1.08 - 0.35 * stripe((Ps.x + Ps.y + Ps.z) / 0.009, 0.18, 1.732 * hhPx / (0.009 * scale)));
    }
    if (id < 8.5) return col * (0.92 + 0.1 * vnoise(Ps * 60.0)); // velvet: sheen added with the rim
    return ticking(col, P, N, puv, scale, R1);
  }

  // ---- overlays ----
  vec3 patchwork(vec3 c, vec4 R2, vec4 R3, vec3 P, vec3 N, vec2 puv, float mask) {
    vec3 stitchCol = pal(R3.z, DEF_STITCH);
    // Earned patches: areas that show the base cloth until their bit of uPatches is set.
    int first = int(R3.x + 0.5), count = int(R3.y + 0.5);
    for (int k = 0; k < ${MAX_SLOTS}; k++) {
      if (k >= count) break;
      int sid = first + k;
      vec4 A = uSlots[sid * 3], B = uSlots[sid * 3 + 1], Q = uSlots[sid * 3 + 2];
      vec3 q = P - A.xyz;
      q += 2.0 * cross(Q.xyz, cross(Q.xyz, q) + Q.w * q);           // into the patch's frame
      vec2 e2 = abs(q.xy) - (B.xy - B.w);
      float d = B.w - length(max(e2, 0.0)) - min(max(e2.x, e2.y), 0.0);  // metres inside the edge
      d = min(d, B.z - abs(q.z));                                    // and inside the slab (bands)
      d += 0.004 * (vnoise(P * 70.0) - 0.5);                         // cut by hand
      if (d <= 0.0) continue;
      if (((uPatches >> sid) & 1) == 0) return c;
      float border = R3.w > 0.0 ? R3.w : 0.02;
      vec2 g = planeUV(P, N) / border;
      vec2 gw = planeUV(P, N) / 0.008;
      float weave = sin(gw.x * 3.1416) * sin(gw.y * 3.1416) * (1.0 - smoothstep(0.3, 0.9, hhPx / 0.008));
      vec3 s = pal(A.w, DEF_TINTS[0] * 1.3) * (1.0 + 0.05 * weave) * (0.95 + 0.1 * vnoise(P * 50.0));
      float inBorder = 1.0 - smoothstep(border * 0.85, border, d);
      float crossed = max(stripe(g.x + g.y, 0.1, 1.414 * hhPx / border), stripe(g.x - g.y, 0.1, 1.414 * hhPx / border));
      s = mix(s, stitchCol, 0.9 * crossed * inBorder);
      return s * (1.0 - 0.45 * aaLine(d, 0.004));
    }
    float cell = R2.x > 0.0 ? R2.x : 0.16;
    vec3 x = P / cell + 0.37;
    vec3 c1, p1, c2, p2;
    voronoi2(x, c1, p1, c2, p2);
    vec3 nb = normalize(p2 - p1);
    float e = dot(0.5 * (p1 + p2) - x, nb) * cell;              // metres to the cell's border
    float density = R2.y * mask;
    bool isPatch = hh_hash3(c1) < density;
    bool nbPatch = hh_hash3(c2) < density;
    if (isPatch) {
      int n = int(R2.w + 0.5);
      int k = int(floor(hh_hash3(c1 + 3.7) * (n > 0 ? float(n) : 3.999)));
      vec3 tint = n > 0 ? uPalette[int(R2.z + 0.5) + k] : DEF_TINTS[k];
      float a = hh_hash3(c1 + 5.3) * 3.1416;
      vec2 ruv = mat2(cos(a), sin(a), -sin(a), cos(a)) * planeUV(P, N);
      vec2 g = ruv / 0.008;
      float fade = 1.0 - smoothstep(0.3, 0.9, hhPx / 0.008);
      c = tint * (0.94 + 0.12 * hh_hash3(c1 + 9.1)) * (1.0 + 0.06 * sin(g.x * 3.1416) * sin(g.y * 3.1416) * fade)
            * (0.95 + 0.1 * vnoise(P * 50.0));
      // Pale dashes 10 mm in from the border: 6 x 20 mm every 30 mm, each a little askew.
      vec3 tdir = normalize(cross(N, nb) + 1e-5);
      float s = dot(P, tdir) / 0.03;
      float fs = fract(s), ws = hhPx / 0.03;
      float on = mix(band(fs, 0.0, 0.667, ws), 0.667, smoothstep(0.3, 0.6, ws));
      float tilt = (hh_hash2(vec2(floor(s), dot(c1, vec3(1.0, 7.0, 13.0)))) - 0.5) * 0.54;
      c = mix(c, stitchCol, 0.85 * on * aaLine(abs(e - 0.010 - (fs - 0.333) * 0.03 * tilt), 0.003));
      if (hh_hash3(c1 + 2.2) < 0.1)                                // half unpicked: an older seam
        c *= 1.0 - 0.3 * aaLine(abs(e - 0.018), 0.0015) * step(0.45, vnoise(P * 30.0));
    }
    if (isPatch || nbPatch) c *= 1.0 - 0.45 * aaLine(e, 0.004);      // an 8 mm seam band
    return c;
  }

  vec3 threadbare(vec3 c, vec4 R2, vec4 R3, vec3 P, vec3 N, float W, float ao) {
    W *= R2.w;
    float worn = smoothstep(0.45, 0.75, W + 0.35 * (2.0 * vnoise(P / 0.18) - 1.0));
    c = mix(c, pal(R2.x, mix(vec3(luma(c)), c, 0.7) * 1.5 + 0.012), 0.8 * worn);
    vec2 uv = planeUV(P, N);
    float hatch = max(stripe(uv.x / 0.008, 0.2, hhPx / 0.008), stripe(uv.y / 0.008, 0.2, hhPx / 0.008));
    c *= 1.0 - 0.1 * hatch * smoothstep(0.5, 0.7, worn);
    // Moth holes: 3D cells; painted, never transparent.
    float hc = R3.x > 0.0 ? R3.x : 0.07;
    vec3 c1, p1, c2, p2;
    vec3 x = P / hc + 11.3;
    voronoi2(x, c1, p1, c2, p2);
    if (hh_hash3(c1 + 0.7) < 0.45 * W) {
      float d = length(p1 - x) * hc;
      float rad = mix(0.012, 0.025, hh_hash3(c1 + 1.3)) * (1.0 + 0.3 * (vnoise(P * 120.0) - 0.5));
      float core = aaLine(d, rad);
      float halo = aaLine(d, rad + 0.008);
      c = mix(c, c * 1.3 + 0.03, (halo - core) * (0.5 + 0.5 * vnoise(P * 400.0)));
      c = mix(c, pal(R2.y, DEF_UNDER) * 0.8, core);
    }
    float grime = (1.0 - smoothstep(0.0, 0.25, P.y)) * 0.6 + (1.0 - ao) * 0.35;
    return mix(c, pal(R2.z, DEF_GRIME), clamp(grime, 0.0, 0.75));
  }

  vec3 regionColour(vec3 col, int r, vec3 P, vec3 N, vec2 puv, float W, float ao) {
    vec4 R0 = uRegions[r * 4], R1 = uRegions[r * 4 + 1], R2 = uRegions[r * 4 + 2], R3 = uRegions[r * 4 + 3];
    float scale = R0.z > 0.0 ? R0.z : 1.0;
    vec3 c = basePattern(col, R0.x, scale, R1, P, N, puv);
    if (R0.y > 1.5) return threadbare(c, R2, R3, P, N, W, ao);
    if (R0.y > 0.5) return patchwork(c, R2, R3, P, N, puv, W);
    return c;
  }
`;

// The colour block (after three's color_fragment): patterns, occlusion, the overlap dim.
// Surface coordinates that jump inside a triangle (across a wrapped seam) are dropped for that
// triangle.
const COLOUR_GLSL = /* glsl */ `
  float hhBase = 0.0;
  {
    // Every derivative the patterns need, here where control flow is still uniform.
    hhPx = 0.6 * (length(dFdx(vRest)) + length(dFdy(vRest)));
    vec2 puvW = fwidth(vPuv);
    hhUvPx = max(puvW.x, puvW.y);
    vec2 puv = vPuv;
    if (puvW.x > 0.05 || puvW.y > 0.05) puv = vec2(-1000.0);
    int region = int(vRegion + 0.5);
    hhBase = uRegions[region * 4].x;
    diffuseColor.rgb = regionColour(diffuseColor.rgb, region, vRest, normalize(vRestN), puv, vW, vAO) * vAO * (1.0 - 0.3 * uDim);
    diffuseColor.a = opacity;
  }
`;

// The emissive block: the moonlit rim, velvet's sheen, the cast's key and the light inside.
//   - The key (uKey, 0 = off: the dev pages light the figures themselves) lights the cast from the
//     camera's side as if a light hung by the lens: the stage's moon is behind them and its violet
//     fill alone turns a near-white skull mauve, so the game gives the cast this light of their
//     own (no scene light: it would light the whole set). Diffuse with a little wrap, scaled by
//     the albedo (after the baked occlusion and the dimming), so the palette reads as sculpted;
//     metal takes a glint instead (Old Agnes's brass).
//   - uShade scales what the scene's lights (moon, fill) do to the figure, after the terms above:
//     the light inside keeps its strength while the rest of him goes dark (the strike).
//   - The rim is scaled by the baked occlusion (none below AO 0.25, full from 0.75), so cavities
//     and insides (a rib cage, under a collar, inside a sleeve) are not rim-lit at full strength:
//     the rim is normalised by the albedo's brightest channel, which would otherwise cancel the
//     occlusion baked into the colour.
//   - The light inside (uBounce: a candle in the ribs) reaches what is within its radius of its
//     rest position (squared falloff) and faces it: the rest normal against the way to the light,
//     with a little wrap, so the coat front facing away from a chest light stays dark while the
//     underside of the jaw and the inside of the ribs catch it. Its branch is uniform per draw.
const EMISSIVE_GLSL = /* glsl */ `
  {
    float facing = saturate(dot(normal, normalize(vViewPosition)));
    float rim = pow(1.0 - facing, 3.0) * (1.0 - uDim) * smoothstep(0.25, 0.75, vAO);
    float velvet = step(7.5, hhBase) * step(hhBase, 8.5);
    totalEmissiveRadiance += uRim * rim * uRimPower * (0.35 + 0.65 * diffuseColor.rgb / max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 0.05)));
    totalEmissiveRadiance += diffuseColor.rgb * velvet * pow(1.0 - facing, 2.0) * 0.9;
    if (uKey.r + uKey.g + uKey.b > 0.0) {  // the cast's key, from the camera's upper left (view space)
      vec3 L = vec3(-0.38, 0.52, 0.76);
      float ndl = saturate(0.2 + 0.8 * dot(normal, L));
      // Metal gets little of it as diffuse but a glint where the key reflects toward the eye.
      float glint = pow(saturate(dot(normal, normalize(L + normalize(vViewPosition)))), 24.0);
      totalEmissiveRadiance += uKey * diffuseColor.rgb * (ndl * (1.0 - 0.75 * metalnessFactor) + 2.5 * glint * metalnessFactor);
    }
    if (uBounce.w > 0.0) {                 // the light inside (a candle in the ribs)
      vec3 dv = uBounce.xyz - vRest;
      float d2 = dot(dv, dv);
      float f = 1.0 - clamp(d2 / (uBounce.w * uBounce.w), 0.0, 1.0);
      float toward = clamp(0.15 + 0.85 * dot(normalize(vRestN), dv) * inversesqrt(max(d2, 1e-6)), 0.0, 1.0);
      totalEmissiveRadiance += uBounceColour * f * f * toward * (0.25 + 0.75 * diffuseColor.rgb);
    }
    diffuseColor.rgb *= uShade;            // the scene's lights (moon, fill) come after this
  }
`;

const VERTEX_DECL = /* glsl */ `
  attribute vec4 _pattern;
  attribute vec2 _puv;
  attribute float _ao;
  uniform float uGroundY;
  varying vec3 vRest;
  varying vec3 vRestN;
  flat varying float vRegion;
  varying vec2 vPuv;
  varying float vAO;
  varying float vW;
`;

const VERTEX_BEGIN = /* glsl */ `
  vRest = position;
  vRestN = normal;
  vRegion = _pattern.x;
  vPuv = _puv;
  vAO = _ao;
  #ifdef USE_COLOR_ALPHA
    vW = color.a;
  #else
    vW = 1.0;
  #endif
`;

// Hems, trains and tails (flag 1) stay 5 mm above the ground and fold back instead of sinking.
const VERTEX_CLAMP = /* glsl */ `
  if (mod(_pattern.z, 2.0) > 0.5) {
    float g = uGroundY + 0.005;
    float sink = g - transformed.y;
    if (sink > 0.0) { transformed.y = g; transformed.z -= sink; }
  }
`;

/**
 * The uniforms one figure's materials share, filled from its model's extras
 * (extras.hollowHarvest: shading.table, shading.palette, bounce).
 */
export function figureUniforms(info = {}, { rim = 0x8fa3ff, rimPower = 0.55 } = {}) {
  const regions = Array.from({ length: MAX_REGIONS * 4 }, () => new THREE.Vector4(0, 0, 1, 0));
  (info.shading?.table || []).slice(0, MAX_REGIONS).forEach((row, r) => {
    for (let k = 0; k < 4; k++) regions[r * 4 + k].set(row[k * 4], row[k * 4 + 1], row[k * 4 + 2], row[k * 4 + 3]);
  });
  const palette = Array.from({ length: MAX_PALETTE }, () => new THREE.Vector3(1, 0, 1));
  (info.shading?.palette || []).slice(0, MAX_PALETTE).forEach((c, k) => palette[k].set(c[0], c[1], c[2]));
  const slots = Array.from({ length: MAX_SLOTS * 3 }, (_, k) => new THREE.Vector4(0, 0, 0, k % 3 === 2 ? 1 : 0));
  (info.shading?.slots || []).slice(0, MAX_SLOTS).forEach((row, i) => {
    for (let k = 0; k < 3; k++) slots[i * 3 + k].set(row[k * 4], row[k * 4 + 1], row[k * 4 + 2], row[k * 4 + 3]);
  });
  const b = info.bounce;
  return {
    uRim: { value: new THREE.Color(rim) },
    uRimPower: { value: rimPower },
    uRegions: { value: regions },
    uPalette: { value: palette },
    uPatches: { value: 0 },
    uSlots: { value: slots },
    uGroundY: { value: -1000 },
    uDim: { value: 0 },
    uBounce: { value: b ? new THREE.Vector4(b.rest[0], b.rest[1], b.rest[2], b.radius) : new THREE.Vector4(0, 0, 0, 0) },
    uBounceColour: { value: new THREE.Vector3(0, 0, 0) },
    uKey: { value: new THREE.Vector3(0, 0, 0) },
    uShade: { value: 1 },
    uGlowA: { value: Array.from({ length: MAX_GLOW }, () => new THREE.Vector4(0, 0, 0, 0)) }, // target colour, mix
    uGlowB: { value: Array.from({ length: MAX_GLOW }, () => new THREE.Vector4(1, 1, 1, 1)) }, // gain
  };
}

/**
 * A character material for the GLB's "body", "gloss" or "metal" slot. `uniforms` is the figure's
 * shared set (figureUniforms); without one the material gets its own (plain regions).
 */
export function characterMaterial(kind, { rim = 0x8fa3ff, rimPower = 0.55, uniforms = null } = {}) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: kind === "gloss" ? 0.3 : kind === "metal" ? 0.35 : 0.88,
    metalness: kind === "metal" ? 0.8 : 0,
  });
  const u = uniforms || figureUniforms({}, { rim, rimPower });
  // Meshes without the extra attributes still draw: no occlusion, no pattern coordinates.
  m.defaultAttributeValues = { _ao: [1], _puv: [-1000, -1000], _pattern: [0, 0, 0, 0] };
  m.userData.uniforms = u;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\n" + VERTEX_DECL)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n" + VERTEX_BEGIN)
      .replace("#include <skinning_vertex>", "#include <skinning_vertex>\n" + VERTEX_CLAMP);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + COMMON_GLSL + PATTERN_GLSL)
      .replace("#include <color_fragment>", "#include <color_fragment>\n" + COLOUR_GLSL)
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n" + EMISSIVE_GLSL);
  };
  // The kinds differ only in uniforms (roughness, metalness), so they share one program: a cache
  // key may vary only with the shader code, or every kind compiles its own identical copy.
  m.customProgramCacheKey = () => "hh-character-6";
  return m;
}

/**
 * Glowing parts (pips, flames, a gem): unlit, never brighter than their colour (no bloom). A
 * glow channel per vertex (_PATTERN byte 3; names in extras.glow) lets the game recolour them:
 * colour = mix(vertex colour, uGlowA.rgb, uGlowA.a) * uGlowB.rgb * the material's colour (which
 * the game dims), so a channel mixed all the way to a new colour still dims with the figure.
 */
export function glowMaterial(uniforms = null) {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const u = uniforms || figureUniforms();
  m.defaultAttributeValues = { _pattern: [0, 0, 0, 0] };
  m.userData.uniforms = u;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 _pattern;\nuniform float uGroundY;\nflat varying float vGlow;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGlow = _pattern.w;")
      .replace("#include <skinning_vertex>", "#include <skinning_vertex>\n" + VERTEX_CLAMP);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\n${COMMON_GLSL}\nflat varying float vGlow;\nuniform vec4 uGlowA[${MAX_GLOW}];\nuniform vec4 uGlowB[${MAX_GLOW}];`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          int ch = int(vGlow + 0.5);
          diffuseColor.rgb = mix(vColor.rgb, uGlowA[ch].rgb, uGlowA[ch].a) * uGlowB[ch].rgb * diffuse * (1.0 - 0.3 * uDim);
          diffuseColor.a = opacity;
        }`,
      );
  };
  m.customProgramCacheKey = () => "hh-glow-3";
  return m;
}

/** The shadow proxy slot in a shadow map: never drawn in colour, only casts (castShadow on its mesh). */
export function shadowMaterial() {
  return new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
}

/**
 * The direction a planar shadow is thrown along: `light` (toward the light, a THREE.Vector3 or
 * [x, y, z]) normalised, with y kept at 0.15 or more so a low light cannot throw the shadow to
 * infinity. Written into `out` (allocates nothing).
 */
export function shadowDirection(out, light) {
  if (light?.isVector3) out.copy(light);
  else out.set(light[0], light[1], light[2]);
  out.normalize();
  if (out.y < 0.15) out.y = 0.15;
  return out;
}

/**
 * A planar projected shadow for the shadow proxy: the proxy's skinned mesh, drawn with this
 * material, never shows its own shape; every skinned vertex is projected along the key light onto
 * the ground plane y = uShadowGround (lifted 4 mm), so its silhouette lies on the ground as a
 * dark, transparent shape: one draw call, no shadow map. Triangles that overlap
 * on the ground would darken twice, so the stencil buffer lets each pixel be shadowed once per
 * frame (the renderer clears it every frame; without a stencil buffer the test simply passes).
 * The shadow fades a little with height (contact hardening on the cheap).
 *   light    direction toward the light (THREE.Vector3 or [x, y, z]; see shadowDirection)
 *   ground   the plane's height (world y); colour, opacity as for blob shadows
 * The returned material's userData.uniforms holds uShadowDir and uShadowGround for updates.
 */
export function planarShadowMaterial({ light = [-0.52, 0.66, -0.54], ground = 0, colour = 0x0b0a16, opacity = 0.5 } = {}) {
  const u = { uShadowDir: { value: shadowDirection(new THREE.Vector3(), light) }, uShadowGround: { value: ground } };
  const m = new THREE.MeshBasicMaterial({
    color: colour,
    transparent: true,
    opacity,
    depthWrite: false,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    stencilWrite: true,
    stencilRef: 0,
    stencilFunc: THREE.EqualStencilFunc,
    stencilZPass: THREE.IncrementStencilOp,
  });
  m.userData.uniforms = u;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uShadowDir;\nuniform float uShadowGround;\nvarying float vShadowH;")
      .replace(
        "#include <project_vertex>",
        `vec4 hhW = modelMatrix * vec4(transformed, 1.0);
        float hhH = max(hhW.y - uShadowGround, 0.0);
        hhW.xz -= uShadowDir.xz * (hhH / uShadowDir.y);
        hhW.y = uShadowGround + 0.004;
        vShadowH = hhH;
        vec4 mvPosition = viewMatrix * hhW;
        gl_Position = projectionMatrix * mvPosition;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vShadowH;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= 1.0 - 0.45 * smoothstep(0.0, 2.4, vShadowH);");
  };
  m.customProgramCacheKey = () => "hh-planar-shadow-1";
  return m;
}

/**
 * The light of Stook's Strike a Light on the ground ahead (the bible: "long rib-bar shadows
 * across the ground ahead", a decal, not a real-time light): an additive quad in the figure's
 * own space, x across and z ahead of him on the ground, lit as if by a light `height` m up
 * behind a cage of ribs `ribs` m in front of it. A rib at drop s below the light throws its bar
 * to z = height · ribs / s, so the bars stretch the farther ahead they fall. uStrength 0..1 (the
 * burst) scales it; the dress hides it at 0. Self-made, no texture.
 */
export function ribBarMaterial({ height = 1.2, ribs = 0.1, pitch = 0.042, reach = 3.6, colour = 0xfff4e0 } = {}) {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uStrength: { value: 0 },
      uColour: { value: new THREE.Color(colour) },
      uRib: { value: new THREE.Vector4(height, ribs, pitch, reach) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vXZ;
      void main() {
        vXZ = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uStrength;
      uniform vec3 uColour;
      uniform vec4 uRib;  // light height, ribs ahead of it, rib pitch, reach
      varying vec2 vXZ;
      void main() {
        float z = max(vXZ.y, 0.02);
        float drop = uRib.x * uRib.y / z;                       // the rib plane height that lands here
        float gap = smoothstep(0.2, 0.45, abs(fract(drop / uRib.z) - 0.5) * 2.0);
        float cage = smoothstep(0.03, 0.05, drop) * (1.0 - smoothstep(0.24, 0.28, drop)); // the hoops below the light
        float wedge = 1.0 - smoothstep(0.5, 1.0, abs(vXZ.x) / (0.12 + 0.36 * z));
        float fall = smoothstep(0.3, 0.6, z) * (1.0 - smoothstep(0.4 * uRib.w, uRib.w, z));
        float k = uStrength * wedge * fall * mix(0.12, 1.0, cage * gap);
        gl_FragColor = vec4(uColour * k * 0.45, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
  });
  return m;
}
