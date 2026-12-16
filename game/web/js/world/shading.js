// The stage's materials. There are few on purpose (one per kind of thing, colour per vertex),
// so the whole diorama is a couple of dozen draw calls:
//
//   lit      props, straw and stubble: matte, wind sway from `aSway`, mist by depth
//   ground   the field: lane, furrows and wheel ruts drawn from the world position
//   glow     candle-lit cut-outs and lantern panes: unlit, flickering
//   glints   every soft light in one instanced draw: halos, light pools, fireflies, eyes
//   fog      drifting ground mist on upright cards
//   flats    the paper-cut backdrop: flat colour fading into mist at its foot
//   bats     a few dark specks that flutter round the moon
//   sky      gradient, moon, halo and thin clouds on a cube at infinity; stars as points
//
// The unlit ones write display colours directly (no tone mapping), like three's own fog, so
// the horizon, the mist and the far layers match whatever exposure the renderer uses.

import * as THREE from "three";
import { PALETTE } from "../render/palette.js";

/** A palette colour in the renderer's working (linear) space. */
export const col = (hex) => new THREE.Color(hex);
/** A palette colour as display values, for shaders that write the output themselves. */
export const displayCol = (hex) => new THREE.Color(hex).convertLinearToSRGB();

const NOISE_GLSL = /* glsl */ `
  float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
`;

// The wind: a slow push and a quicker shiver, the same for everything that has aSway.
const WIND_GLSL = /* glsl */ `
  uniform float uTime;
  vec3 swayOffset(vec2 s, float t) {
    float a = sin(t * 0.83 + s.y) + 0.4 * sin(t * 2.1 + s.y * 1.7);
    float b = cos(t * 0.61 + s.y * 1.3);
    return vec3(a, 0.0, 0.4 * b) * s.x;
  }
  // 0..1: how far a candle has dipped right now.
  float flicker(float t, float ph) {
    return (0.5 + 0.5 * sin(t * 9.0 + ph * 5.0)) * (0.6 + 0.4 * sin(t * 23.0 + ph * 11.0));
  }
`;

/** The wind's offset for a point with sway weight and phase at time t (the twin of the GLSL). */
export function swayAt(out, weight, phase, t) {
  const a = Math.sin(t * 0.83 + phase) + 0.4 * Math.sin(t * 2.1 + phase * 1.7);
  const b = Math.cos(t * 0.61 + phase * 1.3);
  return out.set(a * weight, 0, 0.4 * b * weight);
}

/** How far a candle with this phase has dipped at time t, 0..1 (the twin of the GLSL). */
export function flickerAt(t, phase) {
  return (0.5 + 0.5 * Math.sin(t * 9 + phase * 5)) * (0.6 + 0.4 * Math.sin(t * 23 + phase * 11));
}

// Where the field's rows run: nearly along the lane, a little askew and wavy. A row's crest
// is where (z + skew x + wave sin(rate x + 0.5)) / spacing is a whole number; ground.js plants
// the stubble with the same formula.
export const FURROW = { spacing: 0.66, skew: 0.16, wave: 0.3, rate: 0.13 };
// The mist that thickens towards the back of the field, by world z.
export const MIST = { near: -2.2, far: -14.0, ground: 0.8, props: 0.55 };

const MIST_VERT = "#include <common>\nvarying vec3 vWorld;";
const MIST_FRAG = /* glsl */ `
  varying vec3 vWorld;
  uniform vec3 uMistOut;
  uniform float uMistAmount;
  float depthMist(vec3 P) { return uMistAmount * smoothstep(${MIST.near.toFixed(1)}, ${MIST.far.toFixed(1)}, P.z); }
`;

/** Matte, vertex-coloured, wind-swayed: every lit prop on the stage. */
export function litMaterial(time) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  const uniforms = { uTime: time, uMistOut: { value: displayCol(PALETTE.fog) }, uMistAmount: { value: MIST.props } };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", MIST_VERT + "\nattribute vec2 aSway;\n" + WIND_GLSL)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed += swayOffset(aSway, uTime);\nvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + MIST_FRAG)
      .replace("#include <fog_fragment>", "#include <fog_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, uMistOut, depthMist(vWorld));");
  };
  m.customProgramCacheKey = () => "hh-stage-lit";
  return m;
}

/**
 * The field: a pale trodden lane with wheel ruts along z = 0, ploughed rows behind it (broken
 * up by clods so they read as earth, not water), and a rough unploughed verge in front of it.
 */
export function groundMaterial() {
  const G = PALETTE.ground;
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  const uniforms = {
    uLane: { value: col(G.lane) },
    uField: { value: col(G.field) },
    uFurrow: { value: col(G.furrow) },
    uVerge: { value: col(G.verge) },
    uMistOut: { value: displayCol(PALETTE.fog) },
    uMistAmount: { value: MIST.ground },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", MIST_VERT)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\n" + NOISE_GLSL + MIST_FRAG + /* glsl */ `
        uniform vec3 uLane;
        uniform vec3 uField;
        uniform vec3 uFurrow;
        uniform vec3 uVerge;
        // Detail that fades to its average once it is finer than a pixel, so it never shimmers.
        float fine(float v, vec2 P, float scale) { return mix(v, 0.5, smoothstep(0.35, 1.0, max(fwidth(P.x), fwidth(P.y)) * scale)); }
        vec3 groundColour(vec3 P) {
          float n = vnoise(P.xz * 0.45);
          float n2 = vnoise(P.xz * 2.3 + 11.0);
          float clod = fine(vnoise(P.xz * vec2(9.0, 13.0) + 3.0), P.xz, 13.0);
          float grit = fine(vnoise(P.xz * 31.0 + 7.0), P.xz, 31.0);
          float zc = P.z + 0.14 * sin(P.x * 0.45) + 0.06 * sin(P.x * 1.3 + 1.0);
          float fray = 0.3 * (n2 - 0.5);
          float lane = 1.0 - smoothstep(0.9 + fray, 1.4 + fray, abs(zc));
          // Rows: the crests wander and break into clods.
          float u = (P.z + ${FURROW.skew} * P.x + ${FURROW.wave} * sin(${FURROW.rate} * P.x + 0.5)) / ${FURROW.spacing};
          float ridge = 0.5 + 0.5 * cos(6.28318 * (u + 0.16 * (n2 - 0.5)));
          ridge = ridge * (0.55 + 0.6 * clod);
          ridge = mix(ridge, 0.45, smoothstep(0.18, 0.5, fwidth(u)));
          vec3 field = mix(uFurrow, uField, ridge) * (0.8 + 0.4 * n) * (0.9 + 0.2 * grit);
          // In front of the lane: unploughed verge, dark tussocky earth.
          float verge = smoothstep(1.55, 2.4, zc + 0.6 * fray);
          vec3 rough = uVerge * (0.7 + 0.6 * n) * (0.75 + 0.5 * clod) * (0.9 + 0.2 * grit);
          field = mix(field, rough, verge);
          float rut = (1.0 - smoothstep(0.04, 0.12, abs(abs(zc) - 0.46))) * (0.5 + 0.5 * n2);
          vec3 path = uLane * (0.84 + 0.3 * n) * (0.94 + 0.12 * n2) * (0.93 + 0.14 * grit) * (1.0 - 0.22 * rut);
          return mix(field, path, lane);
        }`,
      )
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= groundColour(vWorld);")
      .replace("#include <fog_fragment>", "#include <fog_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, uMistOut, depthMist(vWorld));");
  };
  m.customProgramCacheKey = () => "hh-stage-ground";
  return m;
}

/** Unlit, vertex-coloured, flickering: carved faces, lantern panes, a crow's eye. */
export function glowMaterial(time) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute vec2 aSway;
      varying vec3 vColor;
      ${WIND_GLSL}
      void main() {
        vColor = color * (1.0 - 0.22 * flicker(uTime, aSway.y));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position + swayOffset(aSway, uTime), 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        gl_FragColor = vec4(vColor, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/** What a glint instance does (iAnim.w). */
export const GLINT = { halo: 0, pool: 1, firefly: 2, eyes: 3, ember: 4 };

/**
 * Soft additive lights, all in one instanced draw. Per instance: iPos, iColor (display values),
 * iSize (half width, half height in metres), iAnim (phase, flicker 0..1, wander radius, kind)
 * and iSway (as aSway). Halos face the camera, pools lie on the ground, fireflies wander and
 * blink, eyes are steady and shut now and then, embers rise (wander = how high) and go out.
 */
export function glintMaterial(time) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 iPos;
      attribute vec3 iColor;
      attribute vec2 iSize;
      attribute vec4 iAnim;
      attribute vec2 iSway;
      varying vec2 vUv;
      varying vec3 vColor;
      ${WIND_GLSL}
      void main() {
        float ph = iAnim.x, kind = iAnim.w;
        vec3 p = iPos + swayOffset(iSway, uTime);
        float b = 1.0 - iAnim.y * flicker(uTime, ph);
        if (kind > 1.5 && kind < 2.5) {
          float t = uTime * 0.33;
          p += iAnim.z * vec3(sin(t * 1.3 + ph * 6.3) + 0.5 * sin(t * 3.1 + ph * 2.1),
                              0.45 * sin(t * 1.7 + ph * 4.7) + 0.2 * sin(t * 4.3 + ph),
                              0.6 * cos(t * 1.1 + ph * 3.3));
          b *= smoothstep(-0.3, 0.7, sin(uTime * (0.7 + 0.6 * fract(ph * 3.7)) + ph * 9.0));
        } else if (kind > 2.5 && kind < 3.5) {
          float c = fract(uTime * 0.19 + ph);
          b *= smoothstep(0.0, 0.012, abs(c - 0.5) - 0.012);
        } else if (kind > 3.5) {
          // An ember: rises iAnim.z metres on its own clock, wavering, and goes out.
          float life = fract(uTime * (0.22 + 0.1 * fract(ph * 5.3)) + ph);
          p += vec3((0.1 * sin(uTime * 1.9 + ph * 9.0) + 0.18 * sin(ph * 13.0)) * life, life * iAnim.z, 0.04 * cos(uTime * 1.3 + ph * 7.0));
          b *= smoothstep(0.0, 0.06, life) * (1.0 - smoothstep(0.35, 1.0, life)) * (0.75 + 0.25 * sin(uTime * 17.0 + ph * 30.0));
        }
        vec4 mv;
        if (kind > 0.5 && kind < 1.5) {
          p.xz += position.xy * iSize;
          mv = viewMatrix * vec4(p, 1.0);
        } else {
          mv = viewMatrix * vec4(p, 1.0);
          mv.xy += position.xy * iSize;
        }
        gl_Position = projectionMatrix * mv;
        vUv = position.xy;
        vColor = iColor * b;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vColor;
      void main() {
        float a = 1.0 - smoothstep(0.0, 1.0, length(vUv));
        gl_FragColor = vec4(vColor * a * a, 1.0);
      }`,
  });
}

/**
 * Ground mist on upright cards (attributes: aUv 0..1 across the card, aColor = colour and the
 * share of the card's height over which its foot fades in, aCard = opacity, drift in noise
 * cells per second, seed, noise cells per metre).
 */
export function fogMaterial(time) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute vec2 aUv;
      attribute vec4 aColor;
      attribute vec4 aCard;
      varying vec2 vUv;
      varying vec4 vColor;
      varying vec4 vCard;
      varying float vX;
      void main() {
        vUv = aUv;
        vColor = aColor;
        vCard = aCard;
        vX = position.x;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec4 vColor;
      varying vec4 vCard;
      varying float vX;
      ${NOISE_GLSL}
      void main() {
        float x = vX * vCard.w;
        float n = 0.62 * vnoise(vec2(x + uTime * vCard.y + vCard.z, vUv.y * 1.6 + vCard.z * 3.1))
                + 0.38 * vnoise(vec2(x * 2.7 - uTime * vCard.y * 1.7, vUv.y * 4.0 + vCard.z + uTime * 0.03));
        float top = 1.0 - smoothstep(0.15 + 0.6 * n, 1.0, vUv.y);
        float foot = smoothstep(0.0, vColor.w, vUv.y);
        float ends = smoothstep(0.0, 0.06, vUv.x) * (1.0 - smoothstep(0.94, 1.0, vUv.x));
        gl_FragColor = vec4(vColor.rgb, vCard.x * top * foot * ends * (0.4 + 0.6 * n));
        #include <colorspace_fragment>
      }`,
  });
}

/**
 * Bats: flat silhouettes that face the camera and loop round `uCentre` (attributes: aFlap =
 * how much of the wingbeat a vertex takes, 0 on the body; aBat = phase, speed in radians per
 * second, loop radius in metres, half wingspan in metres). They flutter, glide now and then,
 * and are drawn in one colour (display values) like the paper-cut layers.
 */
export function batMaterial(time, colour) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time, uCentre: { value: new THREE.Vector3() }, uColor: { value: colour } },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCentre;
      attribute float aFlap;
      attribute vec4 aBat;
      void main() {
        float ph = aBat.x * 6.2832, th = uTime * aBat.y + ph;
        vec3 c = uCentre + vec3(aBat.z * sin(th), 2.4 * sin(2.0 * th + ph) + 0.4 * sin(uTime * 1.3 + ph * 3.0), 3.0 * cos(th));
        float beat = sin(uTime * (10.0 + 4.0 * fract(aBat.x * 7.31)) + ph * 9.0);
        float glide = smoothstep(-0.2, 0.4, sin(uTime * 0.6 + ph * 2.3));
        float a = (0.15 + 0.75 * glide) * beat * (0.55 + 0.45 * aFlap);
        vec2 p = position.xy;
        if (aFlap > 0.0) p = vec2(p.x * cos(a), p.y + abs(p.x) * sin(a));
        vec4 mv = viewMatrix * vec4(c, 1.0);
        mv.xy += p * aBat.w;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      void main() { gl_FragColor = vec4(uColor, 1.0); }`,
  });
}

/**
 * The paper-cut backdrop (attributes: aColor, aMist = y where the mist is full, y where it
 * ends, amount, and a window's flicker phase or 0).
 */
export function flatsMaterial(time) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time, uMist: { value: col(PALETTE.flatsMist) } },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute vec4 aMist;
      varying vec3 vColor;
      varying vec4 vMist;
      varying float vY;
      void main() {
        vColor = aColor;
        vMist = aMist;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vY = w.y;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uMist;
      varying vec3 vColor;
      varying vec4 vMist;
      varying float vY;
      void main() {
        vec3 c = mix(vColor, uMist, vMist.z * (1.0 - smoothstep(vMist.x, vMist.y, vY)));
        if (vMist.w > 0.0) c *= 0.86 + 0.14 * sin(uTime * 1.9 + vMist.w * 40.0) * sin(uTime * 0.7 + vMist.w * 13.0);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/**
 * The sky, drawn on a cube that turns with the camera but never moves (so it sits at infinity
 * whatever the far plane is) and after the opaque things (so only visible sky is shaded).
 * moonDir points from the viewer to the moon; moonRadius is its angular radius in radians.
 */
export function skyMaterial(time, moonDir, moonRadius) {
  const S = PALETTE.sky, M = PALETTE.moon;
  const right = new THREE.Vector3().crossVectors(moonDir, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, moonDir).normalize();
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: time,
      uZenith: { value: col(S.zenith) },
      uUpper: { value: col(S.upper) },
      uMid: { value: col(S.mid) },
      uLow: { value: col(S.low) },
      uHorizon: { value: col(S.horizon) },
      uMoon: { value: col(M.disc) },
      uMoonShade: { value: col(M.shade) },
      uHalo: { value: col(M.halo) },
      uHaloTint: { value: col(M.haloTint) },
      uCloud: { value: col(M.cloud) },
      uCloudLit: { value: col(M.cloudLit) },
      uMoonDir: { value: moonDir.clone().normalize() },
      uMoonRight: { value: right },
      uMoonUp: { value: up },
      uMoonR: { value: moonRadius },
    },
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uZenith, uUpper, uMid, uLow, uHorizon;
      uniform vec3 uMoon, uMoonShade, uHalo, uHaloTint, uCloud, uCloudLit;
      uniform vec3 uMoonDir, uMoonRight, uMoonUp;
      uniform float uMoonR;
      varying vec3 vDir;
      ${NOISE_GLSL}
      float fbm(vec2 p) { return 0.5 * vnoise(p) + 0.3 * vnoise(p * 2.13 + 7.3) + 0.2 * vnoise(p * 4.31 + 1.7); }
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 c = mix(uHorizon, uLow, smoothstep(0.0, 0.075, h));
        c = mix(c, uMid, smoothstep(0.04, 0.17, h));
        c = mix(c, uUpper, smoothstep(0.13, 0.32, h));
        c = mix(c, uZenith, smoothstep(0.3, 0.8, h));

        // The moon: a mottled bone-white disc, darker at its rim, in a pale halo. Its seas are
        // value noise on turned axes (so they never line up into a cross), soft-edged and few.
        float ang = acos(clamp(dot(d, uMoonDir), -1.0, 1.0));
        vec2 m = vec2(dot(d, uMoonRight), dot(d, uMoonUp)) / sin(uMoonR);
        float aa = fwidth(ang) * 1.2;
        float disc = 1.0 - smoothstep(uMoonR - aa, uMoonR + aa, ang);
        float out_ = max(ang - uMoonR, 0.0);
        float halo = 0.42 * exp(-out_ * 16.0) + 0.16 * exp(-out_ * 4.0);
        c += mix(uHalo, uHaloTint, smoothstep(0.0, 0.5, out_)) * halo * smoothstep(-0.02, 0.06, d.y);
        float limb = sqrt(max(0.0, 1.0 - dot(m, m)));
        vec2 mr = mat2(0.82, -0.57, 0.57, 0.82) * m;
        float seas = fbm(mr * 1.45 + vec2(5.3, -2.7)) + 0.22 * (vnoise(mr * 3.3 + 9.1) - 0.5);
        float pits = vnoise(mr * 8.0 + 20.0);
        vec3 face = mix(uMoonShade, uMoon, smoothstep(0.34, 0.52, seas) * (0.9 + 0.1 * pits));
        c = mix(c, face * (0.8 + 0.2 * limb), disc);

        // Thin clouds: long streaks that drift across, dark where they cross the moon's face,
        // silver-edged near it.
        vec2 q = vec2(atan(d.x, -d.z) * 3.4 + uTime * 0.006, d.y * 30.0);
        float n = fbm(q + vec2(0.0, 0.8 * vnoise(q * 0.4 + 3.0)));
        float band = smoothstep(0.015, 0.07, d.y) * (1.0 - smoothstep(0.2, 0.42, d.y));
        float cloud = smoothstep(0.55, 0.78, n) * band;
        vec3 cc = mix(uCloud, uCloudLit, exp(-out_ * 5.0) * (1.0 - 0.75 * disc));
        c = mix(c, cc, cloud * (0.5 + 0.25 * disc));

        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb += (hash21(gl_FragCoord.xy) - 0.5) / 255.0; // dither: no bands in the dark gradient
      }`,
  });
}

/** Stars as points at infinity (attributes: aColor, aStar = size in px at a 600 px tall view, phase). */
export function starMaterial(time) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time, uScale: { value: 1 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uScale;
      attribute vec3 aColor;
      attribute vec2 aStar;
      varying vec3 vColor;
      void main() {
        float twinkle = 0.78 + 0.22 * sin(uTime * (0.8 + 2.0 * fract(aStar.y * 7.31)) + aStar.y * 6.283);
        vColor = aColor * twinkle;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = vec4(p.xy, p.w * 0.999999, p.w);
        gl_PointSize = max(1.5, aStar.x * uScale);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        float a = 1.0 - smoothstep(0.1, 0.5, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(vColor * a, 1.0);
      }`,
  });
}
