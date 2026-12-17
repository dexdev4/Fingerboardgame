// Dressing a loaded character model: its materials (one shared uniform set per figure, so the
// game can drive the character's look in one place), its look at rest (glow channels, the light
// inside), its props on their sockets (or hanging from another prop), and how it casts its
// shadow. Everything here reads the model's extras (extras.hollowHarvest), written by
// game/tools/sculpt.py:
//   shading   the pattern region table and palette        glow      glow channel names -> ids
//   sockets   name -> {bone, position, quaternion}        props     name -> {socket, triangles}
//   anchors   name -> {bone, position, rest}               bounce    the light inside {rest, radius, colour}
//   shadow    "proxy" when a shadow-only mesh stands in for the body's own shadow
//   castShadow false: the character casts no shadow at all (Pomp)
//   <prop>    {parent: <another prop>, at: [x, y, z], pendulum, length, sockets, hidden}: a prop that
//             hangs from another prop (Stook's tether from his pole's nail, the irons on its foot),
//             in the parent prop's frame; its sockets {stowed, held} say how it hangs while the
//             parent is on its socket of that role (info.<parent>.sockets), so it hangs as sculpted
//             in each. `hidden: true`: the prop starts with visible = false (not yet earned)
//   any {channel, rest: "#rrggbb"} (e.g. Pomp's thirst.gem): that glow channel's rest colour
//
// The returned object is the figure's look API (figure.dress), e.g.
//   dress.rest()                                                     every glow and the inner light at rest
//   dress.setGlow("pipL", { colour: 0x7a2a18, mix: 1, gain: 0.5 })   a pip guttering to a coal
//   dress.resetGlow("pipL")                                          back to its rest
//   dress.setBounce(0.8)                                             the candle's light on the ribs
//   dress.setPatches(0b111)                                          earned patches 1-3 revealed
//   dress.setGround(0)                                               hems fold on this world height
//   dress.setDim(1)                                                  a companion overlapping the hero
//   dress.setKey(0xdfe6ff, 0.75)                                     the cast's own key light (0 = off)
//   dress.setKeyDim(0.3)                                             every light on him but the one inside × this (a dark skull)
//   dress.setRimDim(0.5)                                             the rim × this as well (the gallery's back row)
//   dress.setBurst(1)                                                Strike a Light's rib bars on the ground ahead (0 = hidden)
//   dress.attach("pole", "held")                                     move a prop to another socket
//   dress.attach("tether", "pole")                                   or hang it from another prop
//   dress.placeProp("pole", [x, y, z], [qx, qy, qz, qw])             or hold it anywhere in the figure's
//                                                                     own space (between sockets, planted)
//   dress.showProp("irons", true)                                    show (or hide) a prop: one earned
//   dress.glowRGB("flame", r, g, b, mix, gain)                       setGlow without allocating (linear RGB)
//   dress.setBounceDim(0.5)                                          dims the light inside (setBounce × this)
//   dress.setShadow("planar", { light })                             how it shows its shadow (below)
//   dress.update(dt)                                                 each frame: props that swing
//   dress.reset()                                                    props that swing at rest (after a teleport)
//
// Shadows (dress.shadow says what the character has, from its info): "blob" (an ordinary body:
// the game puts a soft blob under it), "none" (casts no shadow at all) or "proxy" (a shadow-only
// mesh, e.g. Woolgather's upright wolf). setShadow picks how it is drawn: "map" (the body, or
// the proxy, casts into the shadow map; the proxy is never drawn in colour), "planar" (the proxy
// is projected onto the ground along the light: one draw, no shadow map; see
// planarShadowMaterial) or "off" (nothing; the proxy is hidden).

import * as THREE from "three";
import { characterMaterial, figureUniforms, glowMaterial, planarShadowMaterial, ribBarMaterial, shadowDirection, shadowMaterial } from "../render/materials.js";
import { makeSpring, stepSpring } from "./animator.js";

/** How a hanging prop (info.<prop>.pendulum) swings: a short rope on a nail, about 1 Hz, gravity winning. */
export const PENDULUM = { stiffness: 7, damping: 0.18, drag: 0.12, gravity: 1.5, limit: 80 };

const tmp = new THREE.Vector3();
const wPos = new THREE.Vector3(), wQuat = new THREE.Quaternion(), wScale = new THREE.Vector3();
const pPos = [0, 0, 0], pRot = [0, 0, 0, 1];
const ZERO = [0, 0, 0];

/** A colour given as 0xRRGGBB or "#rrggbb", as a THREE.Color (sRGB in, linear kept). */
const colourOf = (c) => new THREE.Color(c);

/**
 * The glow channels' rest settings: { channel: {colour, mix, gain} }. Every channel starts as
 * baked (mix 0, gain 1: lit pips, a burning flame); a {channel, rest} entry anywhere in the info
 * (Pomp's pupils and gem) sets its rest colour; `extra` (the cast entry's `glow`, for what a
 * model's info does not say) is applied last.
 * @param {object} info
 * @param {object} [extra]  { channel: {colour?, mix?, gain?} }
 */
export function restGlows(info = {}, extra = {}) {
  const out = {};
  for (const name of Object.keys(info.glow || {})) out[name] = { colour: null, mix: 0, gain: 1 };
  const skip = new Set(["shading", "sockets", "anchors", "props", "glow", "bones", "pieces"]);
  const walk = (o, depth) => {
    if (!o || typeof o !== "object" || Array.isArray(o) || depth > 4) return;
    if (typeof o.channel === "string" && out[o.channel] && typeof o.rest === "string") out[o.channel] = { colour: o.rest, mix: 1, gain: typeof o.restGain === "number" ? o.restGain : 1 };
    for (const [k, v] of Object.entries(o)) if (!(depth === 0 && skip.has(k))) walk(v, depth + 1);
  };
  walk(info, 0);
  for (const [name, v] of Object.entries(extra || {})) if (out[name]) out[name] = { ...out[name], ...v };
  return out;
}

/** What shadow a character has, from its info: "none" | "proxy" | "blob". */
export function shadowKind(info = {}) {
  if (info.castShadow === false) return "none";
  return info.shadow === "proxy" ? "proxy" : "blob";
}

/**
 * @param {THREE.Object3D} root   the cloned model scene
 * @param {object} info           extras.hollowHarvest of the model
 * @param {object} bones          {name: Bone} of this clone
 * @param {{rim?: number, rimPower?: number, castShadow?: boolean, innerLight?: number, glow?: object}} opts
 *   rim, rimPower: the rim light's colour and strength; castShadow: start in shadow mode "map"
 *   (true, the default) or "off"; innerLight: the light inside at rest (default 1 when the model
 *   has one); glow: rest overrides (see restGlows)
 */
export function dressFigure(root, info, bones, { rim = 0x8fa3ff, rimPower = 0.55, castShadow = true, innerLight, glow: glowExtra } = {}) {
  const uniforms = figureUniforms(info, { rim, rimPower });
  const meshes = [];
  const props = {};
  const kind = shadowKind(info);
  let proxy = null;
  root.traverse((o) => {
    if (o.userData?.prop) props[o.userData.prop] = o;
    if (!o.isMesh) return;
    o.frustumCulled = false; // the skinned pose leaves the bind-pose bounds
    const slot = o.material.name;
    o.userData.slot = slot;
    if (slot === "shadow") {
      proxy = o;
      o.receiveShadow = false;
      return; // not one of the drawn meshes
    }
    o.material = slot === "glow" ? glowMaterial(uniforms) : characterMaterial(slot, { uniforms });
    meshes.push(o);
  });
  const sockets = info.sockets || {};
  const glow = info.glow || {};
  const bounce = info.bounce;
  const glowRest = restGlows(info, glowExtra);
  const light = innerLight ?? (bounce ? 1 : 0);

  // ---- props ----
  const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion();
  /** The socket a prop sits on by default, or the prop it hangs from. */
  const home = (prop) => (props[info[prop]?.parent] ? info[prop].parent : info.props?.[prop]?.socket || prop);
  /**
   * How a prop hangs from another prop: its rest position there (info.<prop>.at) and the turn
   * that keeps the two as they were sculpted (both props' sockets, when on the same bone): the
   * parent's current socket and the prop's socket of the same role (info.<prop>.sockets), else
   * both props' own sockets.
   */
  function hangFrom(prop, parent) {
    const at = props[parent]?.userData.socket, roles = info[parent]?.sockets || {};
    let a = null, b = null;
    for (const role in roles) {
      if (roles[role] === at && info[prop]?.sockets?.[role]) {
        a = sockets[at];
        b = sockets[info[prop].sockets[role]];
      }
    }
    if (!a || !b) {
      a = sockets[info.props?.[parent]?.socket];
      b = sockets[info.props?.[prop]?.socket];
    }
    const quaternion = new THREE.Quaternion();
    if (a && b && a.bone === b.bone) quaternion.copy(q1.fromArray(a.quaternion).invert().multiply(q2.fromArray(b.quaternion)));
    return { position: info[prop]?.at || [0, 0, 0], quaternion };
  }

  /** Put a prop on a socket (its own by default), or hang it from another prop (by its name). */
  function attach(prop, socket = home(prop)) {
    const obj = props[prop];
    if (!obj) return false;
    if (props[socket] && socket !== prop) {
      const h = hangFrom(prop, socket);
      props[socket].add(obj);
      obj.position.fromArray(h.position);
      obj.quaternion.copy(h.quaternion);
    } else {
      const s = sockets[socket];
      if (!s || !bones[s.bone]) return false;
      bones[s.bone].add(obj);
      obj.position.fromArray(s.position);
      obj.quaternion.fromArray(s.quaternion);
    }
    obj.scale.setScalar(1);
    obj.userData.socket = socket;
    let p = null;
    for (let i = 0; i < pendulums.length; i++) if (pendulums[i].obj === obj) p = pendulums[i];
    if (p) {
      p.rest.copy(obj.quaternion);
      const dir = new THREE.Vector3().fromArray(p.hang).applyQuaternion(obj.quaternion);
      p.spring = makeSpring(PENDULUM, obj.position.toArray(), dir.toArray(), p.length);
    }
    // What hangs from it hangs as sculpted for its new socket.
    for (const child of Object.keys(props)) if (child !== prop && props[child].parent === obj) attach(child, prop);
    return true;
  }

  /**
   * Hold a prop at a transform in the figure's own space (relative to its root): a prop in
   * passing between two sockets, or planted on the ground (chars/acting.js). Allocates nothing.
   * @param {string} prop
   * @param {number[]} position  [x, y, z]
   * @param {number[]} quaternion  [x, y, z, w]
   */
  function placeProp(prop, position, quaternion) {
    const obj = props[prop];
    if (!obj) return false;
    if (obj.parent !== root) {
      root.add(obj);
      obj.userData.socket = null;
    }
    obj.position.set(position[0], position[1], position[2]);
    obj.quaternion.set(quaternion[0], quaternion[1], quaternion[2], quaternion[3]);
    return true;
  }

  // Props that swing on their own (a rope on a nail): a spring tip pulled down by gravity, in the
  // frame of whatever the prop hangs from (the animator's springs; see animator.js stepSpring).
  const pendulums = Object.keys(props)
    .filter((p) => info[p]?.pendulum)
    .map((p) => ({ obj: props[p], rest: new THREE.Quaternion(), hang: info[p].hang || [0, -1, 0], length: info[p].length || 0.2, spring: null }));
  for (const name of Object.keys(props)) attach(name);
  // A prop whose info says `hidden` (Stook's irons, until he earns them) starts unseen: neither
  // drawn nor counted in renderer.info. attach() keeps it hidden on every socket.
  for (const name of Object.keys(props)) if (info[name]?.hidden) props[name].visible = false;

  // ---- shadow ----
  let shadowMode = null, planar = null;
  function setShadow(mode, opts = {}) {
    shadowMode = mode;
    const bodyCasts = mode === "map" && kind === "blob";
    for (const m of meshes) m.castShadow = bodyCasts && m.userData.slot !== "glow";
    for (const p of Object.values(props)) p.traverse((o) => o.isMesh && (o.castShadow = bodyCasts));
    if (!proxy) return kind;
    proxy.castShadow = mode === "map" && kind === "proxy";
    proxy.visible = mode === "map" || mode === "planar";
    if (mode === "planar") {
      if (!planar) planar = planarShadowMaterial(opts);
      else {
        if (opts.light) shadowDirection(planar.userData.uniforms.uShadowDir.value, opts.light);
        if (typeof opts.ground === "number") planar.userData.uniforms.uShadowGround.value = opts.ground;
      }
      proxy.material = planar;
      proxy.renderOrder = 1; // with the blob shadows, after the rest of the see-through things
    } else {
      proxy.material = shadowMaterial();
      proxy.renderOrder = -1;
    }
    return mode;
  }
  setShadow(castShadow ? "map" : "off");

  // Strike a Light's rib bars on the ground ahead (a decal: render/materials.js ribBarMaterial),
  // for a figure with a light in its ribs and a flame (Stook); hidden until setBurst.
  let ribBars = null;
  if (bounce && info.flame) {
    const g = new THREE.PlaneGeometry(3.4, 3.6).rotateX(-Math.PI / 2).translate(0, 0, 1.9);
    ribBars = new THREE.Mesh(g, ribBarMaterial({ height: bounce.rest[1] }));
    ribBars.name = "ribBars";
    ribBars.visible = false;
    ribBars.renderOrder = 2;
    ribBars.frustumCulled = false;
    root.add(ribBars);
  }
  const key = [0, 0, 0], rimPower0 = uniforms.uRimPower.value;
  let keyDim = 1, rimDim = 1;
  // The rim's only writer: its strength × the key dim (the acting layer's dark and burst) × the
  // rim dim (the troupe's gallery dimming), so neither undoes the other.
  const writeKey = () => {
    uniforms.uKey.value.set(key[0] * keyDim, key[1] * keyDim, key[2] * keyDim);
    uniforms.uRimPower.value = rimPower0 * keyDim * rimDim;
    uniforms.uShade.value = keyDim;
  };

  let bounceLevel = light, bounceDim = 1;
  const writeBounce = () => {
    const c = bounce?.colour || ZERO, k = bounceLevel * bounceDim;
    uniforms.uBounceColour.value.set(c[0] * k, c[1] * k, c[2] * k);
  };
  const api = {
    uniforms,
    meshes,
    props,
    attach,
    placeProp,
    /** Show or hide a prop (Stook's irons once earned); false when the figure has no such prop. */
    showProp(name, on) {
      const obj = props[name];
      if (!obj) return false;
      obj.visible = !!on;
      return true;
    },
    /** "blob" | "none" | "proxy": the shadow this character has (from its info). */
    shadow: kind,
    /** The shadow-only mesh (or null). */
    proxy,
    /** The light inside at rest (0 = none). */
    innerLight: light,
    /** The glow channels' rest settings (restGlows). */
    glowRest,
    setShadow,
    get shadowMode() {
      return shadowMode;
    },
    /** Recolour a glow channel: mix toward `colour` by `mix`, then multiply by `gain`. */
    setGlow(name, { colour = null, mix = 0, gain = 1 } = {}) {
      const ch = glow[name];
      if (!ch) return false;
      const a = uniforms.uGlowA.value[ch], b = uniforms.uGlowB.value[ch];
      if (colour !== null) {
        const c = colourOf(colour);
        a.set(c.r, c.g, c.b, mix);
      } else a.w = mix;
      if (typeof gain === "number") b.set(gain, gain, gain, 1);
      else b.set(gain[0], gain[1], gain[2], 1);
      return true;
    },
    /**
     * The same, allocation-free, for a colour already in linear RGB (the acting layer calls this
     * every frame: chars/acting.js linear()).
     */
    glowRGB(name, r, g, b, mix, gain) {
      const ch = glow[name];
      if (ch === undefined) return false;
      uniforms.uGlowA.value[ch].set(r, g, b, mix);
      uniforms.uGlowB.value[ch].set(gain, gain, gain, 1);
      return true;
    },
    /** A glow channel back to its rest. */
    resetGlow(name) {
      return glowRest[name] ? api.setGlow(name, glowRest[name]) : false;
    },
    /** Everything at rest: every glow channel, and the light inside at `innerLight`. */
    rest() {
      for (const name of Object.keys(glowRest)) api.setGlow(name, glowRest[name]);
      api.setBounce(light);
    },
    /**
     * The light inside the character (0 = off): tints what is near its anchor and faces it. The
     * acting layer sets it every frame from the flame; it is multiplied by setBounceDim's dimming.
     */
    setBounce(strength) {
      bounceLevel = strength;
      writeBounce();
    },
    /** 0..1: dims the light inside with the rest of the figure (a companion overlapping the hero). */
    setBounceDim(d) {
      bounceDim = d;
      writeBounce();
    },
    /** Earned patchwork slots: bit k reveals slot k + 1. */
    setPatches(mask) {
      uniforms.uPatches.value = mask | 0;
    },
    /** The ground's world height under the character; hems, trains and tails fold on it. */
    setGround(worldY) {
      root.updateWorldMatrix(true, false);
      tmp.set(0, worldY, 0);
      root.worldToLocal(tmp.setX(root.matrixWorld.elements[12]).setZ(root.matrixWorld.elements[14]));
      uniforms.uGroundY.value = tmp.y;
    },
    /**
     * The cast's own key light (render/materials.js uKey): `colour` (0xRRGGBB) × `strength`
     * (0 = off, the default; the game's troupe turns it on under the stage's back light).
     */
    setKey(colour, strength) {
      const c = colourOf(colour);
      key[0] = c.r * strength; key[1] = c.g * strength; key[2] = c.b * strength;
      writeKey();
    },
    /**
     * 0..1: every light on the figure except the light inside (the key, the rim and the scene's
     * moon and fill, through uShade) × this (1 = as set). The acting layer darkens Stook with it
     * while his lights go out and in the strike's burst, so the cage of light sits under a dark
     * skull and hat instead of a lit brim (the bible's Ghost Rider rule). Allocates nothing.
     */
    setKeyDim(d) {
      if (d === keyDim) return;
      keyDim = d;
      writeKey();
    },
    /** 0..1: the rim light × this, on top of setKeyDim's (the gallery's back row). Allocates nothing. */
    setRimDim(d) {
      if (d === rimDim) return;
      rimDim = d;
      writeKey();
    },
    /** 0..1: Strike a Light's rib bars on the ground ahead (none for a figure without them). */
    setBurst(k) {
      if (!ribBars) return;
      ribBars.visible = k > 0.002;
      ribBars.material.uniforms.uStrength.value = k;
      const gy = uniforms.uGroundY.value;
      ribBars.position.y = (gy > -999 ? gy : 0) + 0.012;
    },
    /** 0..1: a value step darker and no rim light (a companion overlapping the hero). */
    setDim(v) {
      uniforms.uDim.value = v;
    },
    /**
     * Settle every hanging prop at rest where it hangs now (the figure was put somewhere else at
     * once: anim.reset() calls this), so the jump is not taken for a swing.
     */
    reset() {
      for (let i = 0; i < pendulums.length; i++) if (pendulums[i].spring) pendulums[i].spring.live = false;
    },
    /**
     * Each frame, after the bones are posed and the figure placed: props that hang (a rope on a
     * nail) swing from wherever their parent is now. Allocates nothing.
     */
    update(dt) {
      for (let i = 0; i < pendulums.length; i++) {
        const p = pendulums[i], parent = p.obj.parent;
        if (!parent || !p.spring) continue;
        parent.updateWorldMatrix(true, false);
        parent.matrixWorld.decompose(wPos, wQuat, wScale);
        pPos[0] = wPos.x; pPos[1] = wPos.y; pPos[2] = wPos.z;
        pRot[0] = wQuat.x; pRot[1] = wQuat.y; pRot[2] = wQuat.z; pRot[3] = wQuat.w;
        const r = stepSpring(p.spring, dt, pPos, pRot, wScale.x).rot;
        p.obj.quaternion.set(r[0], r[1], r[2], r[3]).multiply(p.rest);
      }
    },
  };
  api.rest();
  return api;
}
