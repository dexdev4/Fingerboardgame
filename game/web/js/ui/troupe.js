// The troupe: the three characters on the stage, each a figure driven by its animator plus a
// little locomotion of its own, shared by every screen. An actor
//   - walks and runs on the ground with the gait matched to its speed, so its feet never slide:
//     the playback speed is always ground speed / anim.speedOf(gait) (× the figure's scale);
//     a screen may lock the gait instead (gaitLock: a stroll follower walks when the hero walks,
//     at his pace, quicker steps rather than a run);
//   - turns smoothly toward a heading, walks to a spot by itself (goTo) or is driven frame by
//     frame by a screen (control = "manual": locomote(), turnTo() and its own x/z);
//   - or is driven from outside (control = "driven": the play screen's simulation says where it
//     is, which way it faces and how fast it goes each frame through drive(), and which one-shot
//     clip it plays through playClip(); no steering, no jump physics of its own);
//   - jumps with a ballistic arc (jump → fall → land clips; the animator keeps the hips on the
//     ground, so the actor lifts the whole figure), also straight out of a landing (hopping
//     again does not wait for the land clip to end), plays one-shot moves (cheer, signature)
//     and in-place loops for the gallery (showClip);
//   - dims into the shadows (the gallery's back row) and, while the test puppet stands in for a
//     missing model, takes the character's designed height and a tint (CAST[i].standIn);
//   - keeps its look at rest (chars/dress.js: glows, the light inside, dimmed with it) and lets
//     its hanging props swing (dress.update).
// The troupe also owns the figures' shadows. None of them casts into the shadow map on any tier
// (it is drawn only when the stage moves its shadow box, so it holds only things that stand
// still). Instead each gets the shadow its model asks for (figure.dress.shadow):
//   "blob"   a soft round blob under the feet (all blobs are one instanced draw call);
//   "proxy"  its shadow proxy projected onto the ground behind the lane (dress.setShadow
//            "planar": one draw call; Woolgather's upright wolf), or a blob without a light;
//   "none"   nothing at all (Pomp casts no shadow).
//
//   const troupe = createTroupe(stage.scene, figures, CAST, { tier, twos, light });
//       twos: animate on twos; light: the direction planar shadows are thrown along (stage.shadowLight)
//       an entry's `keyLight` (optional) is its cast key's strength (default CAST_KEY; the
//       Unburied take ENEMY_KEY, chars/enemies.js)
//   troupe.actors[i]: { cast, figure, anim, x, y, z, yaw, speed, mode, shadow, ... }  (see Actor)
//   troupe.update(dt)    after the screens have steered the actors, before drawing; an actor with
//       `skip` set is passed over (the play screen's off-screen zombies), and its blob is hidden
//       with it (as is any actor whose root is not visible)

import * as THREE from "three";
import { createAnimator } from "../chars/animator.js";
import { PROFILES } from "../chars/profiles.js";
import { PALETTE } from "../render/palette.js";

/**
 * The strength of the cast's own key light (dress.setKey, PALETTE.light.castKey): about what the
 * character preview's night key gives (2.6 / π of the albedo), a little under so the moon's rim
 * and the night still lead.
 */
export const CAST_KEY = 0.7;
/** Gravity for jumps (m/s²): a little stronger than Earth's, so jumps feel snappy, not floaty. */
export const GRAVITY = 17;
/** A figure whose run is a glide glides above GLIDE_ABOVE × its walking pace, and walks again under GLIDE_BELOW ×. */
const GLIDE_ABOVE = 1.3, GLIDE_BELOW = 1.15;
const TAU = Math.PI * 2;
/** An angle wrapped into (-π, π]. */
export const wrapAngle = (a) => a - TAU * Math.floor((a + Math.PI) / TAU);

/** One character on the stage. */
export class Actor {
  /**
   * @param {object} cast    the CAST entry
   * @param {object} figure  from makeFigure()
   * @param {number} index   place in CAST
   * @param {{ twos?: boolean, profile?: object }} [options]  twos: the animator holds each pose
   *   for 1/12 s; profile: an animation profile object to use instead of PROFILES[cast.profile]
   */
  constructor(cast, figure, index, { twos = false, profile = null } = {}) {
    this.cast = cast;
    this.key = cast.key;
    this.figure = figure;
    this.index = index;
    this.root = figure.root;
    const modelHeight = figure.info?.height || 1.6;
    /** The figure's scale: 1 for its own model, the designed height for a stand-in. */
    this.scale = figure.fallback && cast.standIn ? cast.standIn.height / modelHeight : 1;
    this.root.scale.setScalar(this.scale);
    this.height = modelHeight * this.scale;
    this.anim = createAnimator(figure, profile || PROFILES[cast.profile] || PROFILES.dummy, { twos });
    /** The shadow it shows: "blob" | "planar" | "none" (createTroupe settles it). */
    this.shadow = figure.dress?.shadow === "none" ? "none" : "blob";
    /** Ground speed (m/s) of each gait at playback speed 1, for this figure's size. */
    this.gaitSpeed = { walk: this.anim.speedOf("walk") * this.scale, run: this.anim.speedOf("run") * this.scale, sneak: this.anim.speedOf("sneak") * this.scale };
    this.takeoff = this.anim.info("jump")?.marks?.takeoff ?? 0.2;

    // Where it is and how it moves.
    this.x = 0;
    this.y = 0; // height above the ground (jumps)
    this.z = 0;
    this.yaw = 0; // 0 = facing the camera (+Z), +π/2 = facing right (+X)
    this.speed = 0; // ground speed along the way it travels (≥ 0)
    this.vy = 0;
    /** "ground" | "windup" (crouching to jump) | "air" | "landing" */
    this.mode = "ground";
    this.timer = 0;
    this.power = 0;
    /**
     * "auto": walks to its goTo target and faces faceYaw by itself; "manual": a screen steers it
     * (locomote, turnTo); "driven": a simulation places it every frame (drive, playClip).
     */
    this.control = "auto";
    /** Passed over by troupe.update (not posed, its blob hidden): the play screen's zombies off screen. */
    this.skip = false;
    /**
     * How much of this frame's time the clip advances (0..1; 1 normally). The play screen sets it
     * from the simulation's hit stop: 0 holds the clip still while the acting layer, the springs
     * and the dress keep moving with the real time (the flame still flickers).
     */
    this.clipRate = 1;
    this.target = null;
    this.faceYaw = 0;
    /** A one-shot move being played (cheer, signature...), or null. */
    this.action = null;
    /** The loop to play while standing still (the gallery's in-place walk, run, sneak); null = idle. */
    this.showClip = null;
    this.gait = "idle";
    /** Walk playback above which the gait changes up to a run, and the walk/run ratio below which it changes back. */
    this.walkMax = 1.45;
    this.runBelow = 1.2;
    /**
     * Its run is a glide (Pomp's suit carries him): above GLIDE_ABOVE × its walking pace it
     * glides, even when locked to a walk, rather than scurrying its short legs (back under GLIDE_BELOW).
     */
    this.glides = !!this.anim.info("run")?.glide;
    /**
     * "walk" | "run" | null: the gait to move in whatever the speed (a stroll follower keeping
     * step with the hero walks when he walks, at his pace); null picks it from the speed.
     */
    this.gaitLock = null;
    /** How far the figure reaches in front of and behind its feet (m, in its own space: muzzle, belly, stowed pole, train). */
    this.reach = measureReach(figure, this.scale);
    /** Called when it lands from a jump. */
    this.onLand = null;

    // Look: the tint of a stand-in and the gallery's dimming.
    this.dim = 1;
    this.dimTarget = 1;
    this.tint = new THREE.Color(figure.fallback && cast.standIn ? cast.standIn.tint : 0xffffff);
    this.looks = figure.meshes.map((m) => ({
      material: m.material,
      base: m.material.color.clone(),
      glow: !m.material.isMeshStandardMaterial,
    }));
    this.applyLook();
  }

  /** Put the actor somewhere at once (no walking), standing, facing `yaw`. */
  place(x, z, yaw = this.yaw) {
    this.x = x;
    this.z = z;
    this.y = 0;
    this.vy = 0;
    this.speed = 0;
    this.yaw = yaw;
    this.faceYaw = this.control === "auto" ? yaw : this.faceYaw;
    this.target = null;
    this.mode = "ground";
    this.action = null;
    this.writeTransform();
    this.anim.play(this.showClip || "idle", { fade: 0 });
    this.anim.reset(); // the springs settle where it now stands
  }

  /** Walk (by itself) to x, z, then turn to face `face` and call onArrive. */
  goTo(x, z, { face = 0, onArrive = null } = {}) {
    this.control = "auto";
    this.target = { x, z, face, onArrive };
  }

  get arrived() {
    return !this.target;
  }

  /**
   * Turn toward a heading with an eased, rate-limited turn. wrap = false turns the long way if
   * that is the linear way (the stroll turns between ±90° through 0, i.e. past the camera).
   * @returns {number} the angle still to go (radians)
   */
  turnTo(yaw, rate, dt, wrap = true) {
    const d = wrap ? wrapAngle(yaw - this.yaw) : yaw - this.yaw;
    let step = d * (1 - Math.exp(-dt * 12));
    const max = rate * dt;
    if (Math.abs(step) > max) step = Math.sign(d) * max;
    if (Math.abs(d) < 1e-4) step = d;
    this.yaw += step;
    if (wrap) this.yaw = wrapAngle(this.yaw);
    return Math.abs(d - step);
  }

  /**
   * Change ground speed toward `target` (m/s) and play the gait that matches it.
   * @returns {number} the distance travelled this frame (along whatever way it is going)
   */
  locomote(dt, target, accel = 4.5, brake = 7) {
    if (this.action || this.mode === "windup" || this.mode === "landing") target = Math.min(target, this.mode === "landing" ? this.speed : 0);
    let k = target > this.speed ? accel : brake;
    if (this.mode === "air") k *= 0.35; // a little air control
    const d = target - this.speed;
    this.speed += Math.abs(d) <= k * dt ? d : Math.sign(d) * k * dt;
    if (this.speed < 1e-3) this.speed = 0;
    if (this.mode === "ground" && !this.action) this.applyGait();
    return this.speed * dt;
  }

  /** Play the clip that matches the current speed (or the standing loop when still). */
  applyGait() {
    const s = this.speed, a = this.anim;
    if (s < 0.06) {
      const clip = this.showClip || "idle";
      if (a.current !== clip || a.done) a.play(clip, { fade: 0.3 });
      else a.speed = 1;
      this.gait = "idle";
      return;
    }
    const w = this.gaitSpeed.walk, lock = this.gaitLock;
    let g;
    // A locked gait, except a run too slow for its own legs (setting off, slowing down) walks.
    if (lock === "walk" || lock === "run") g = lock === "run" && s < w * this.runBelow ? "walk" : lock;
    else g = this.gait === "run" ? (s > w * this.runBelow ? "run" : "walk") : s > w * this.walkMax ? "run" : "walk";
    if (this.glides && s > w * (this.gait === "run" ? GLIDE_BELOW : GLIDE_ABOVE)) g = "run";
    if (this.showClip === "sneak" && s < this.gaitSpeed.sneak * 1.5) g = "sneak";
    this.gait = g;
    a.play(g, { fade: 0.25, speed: s / this.gaitSpeed[g] });
  }

  /** Jump straight up with take-off speed `power` (m/s). Returns false unless on the ground (standing or landing). */
  jump(power = 4) {
    if (this.mode !== "ground" && this.mode !== "landing") return false;
    this.action = null;
    this.mode = "windup";
    this.timer = 0;
    this.power = power;
    this.anim.play("jump", { fade: 0.08, restart: true, once: true });
    return true;
  }

  /** Play a one-shot move (cheer, signature, hurt) while standing; it brakes to a stop first. */
  act(clip) {
    if (this.mode !== "ground" || !this.anim.info(clip)) return false;
    this.action = clip;
    this.anim.play(clip, {
      fade: 0.2,
      restart: true,
      once: true,
      onDone: () => {
        if (this.action === clip) this.action = null;
      },
    });
    return true;
  }

  /** Stop whatever one-shot is playing and go back to the standing loop. */
  cancel() {
    if (this.action) {
      this.action = null;
      this.applyGait();
    }
  }

  /**
   * Driven from outside (the play screen's simulation): put the actor where it is this frame,
   * facing `yaw` (radians, 0 = the camera), going `speed` m/s (negative: backing away, the gait
   * played backward). `gait` names the loop to play at the matching playback speed
   * (speed / anim.speedOf(gait) × the figure's scale, so the feet do not slide): "idle", "walk",
   * "run", "sneak", "lurch", "shamble" or any other loop (played at speed 1 when it has no
   * ground speed); null leaves the clip alone (a one-shot from playClip is playing). `fade` (s)
   * is the cross-fade into the gait (default 0.25). The object is read, not kept.
   * @param {{ x: number, y?: number, z: number, yaw: number, speed?: number, gait?: string | null, fade?: number }} s
   */
  drive(s) {
    this.control = "driven";
    this.target = null;
    this.x = s.x;
    this.y = s.y || 0;
    this.z = s.z;
    this.yaw = s.yaw;
    const v = s.speed || 0;
    this.speed = v < 0 ? -v : v;
    this.vy = 0;
    this.mode = "ground";
    if (s.gait) {
      this.action = null;
      const a = this.anim, base = a.speedOf(s.gait) * this.scale;
      const rate = base > 1e-3 && (v > 1e-3 || v < -1e-3) ? v / base : 1;
      if (a.current !== s.gait || a.done) a.play(s.gait, { fade: s.fade ?? 0.25, speed: rate });
      else a.speed = rate;
      this.gait = s.gait;
    }
  }

  /**
   * Play a clip the simulation asks for (a one-shot move, or a loop that is not a gait: guard,
   * posted, down...). `opts` goes to anim.play as it is ({ fade, armFade, at, once, restart,
   * speed }); `action` names the clip until the next drive() with a gait. Unknown clips throw
   * (anim.play), so the caller checks anim.info(name) first.
   */
  playClip(name, opts) {
    this.action = name;
    this.anim.play(name, opts);
  }

  /** Advance: steering (auto), the jump arc, the animator, then the figure's transform. */
  update(dt) {
    if (this.control === "auto") this.steer(dt);
    if (this.mode === "windup") {
      this.timer += dt;
      if (this.timer >= this.takeoff) {
        this.mode = "air";
        this.vy = this.power;
        this.timer = 0;
      }
    } else if (this.mode === "air") {
      this.timer += dt;
      this.vy -= GRAVITY * dt;
      this.y += this.vy * dt;
      if (this.vy < 0.8 && this.anim.current === "jump") this.anim.play("fall", { fade: 0.22 });
      if (this.y <= 0 && this.vy <= 0) {
        this.y = 0;
        this.vy = 0;
        this.mode = "landing";
        this.timer = 0;
        this.anim.play("land", { fade: 0.05, restart: true, once: true });
        this.onLand?.(this);
      }
    } else if (this.mode === "landing") {
      this.timer += dt;
      if ((this.speed > 0.4 && this.timer > 0.14) || this.anim.done || this.anim.current !== "land") {
        this.mode = "ground";
        this.applyGait();
      }
    }
    if (this.clipRate !== 1) {
      // The hit stop: the clip's time stands (or creeps) while everything else keeps the real dt.
      const a = this.anim, clip = a.current, speed = a.speed;
      a.speed = speed * this.clipRate;
      a.update(dt);
      if (a.current === clip) a.speed = speed;
    } else this.anim.update(dt);
    this.writeTransform();
    this.figure.dress?.update?.(dt);
    if (Math.abs(this.dimTarget - this.dim) > 1e-3) {
      this.dim += (this.dimTarget - this.dim) * (1 - Math.exp(-dt * 4));
      if (Math.abs(this.dimTarget - this.dim) <= 1e-3) this.dim = this.dimTarget;
      this.applyLook();
    }
  }

  /** Auto control: walk to the target (turning first if it is behind), then face faceYaw. */
  steer(dt) {
    const t = this.target;
    if (!t) {
      if (this.mode === "ground" && this.faceYaw !== null && this.speed < 0.1) this.turnTo(this.faceYaw, 4.5, dt);
      this.locomote(dt, 0);
      return;
    }
    const dx = t.x - this.x, dz = t.z - this.z, dist = Math.hypot(dx, dz);
    if (dist < 0.04) {
      this.target = null;
      this.faceYaw = t.face;
      this.locomote(dt, 0);
      t.onArrive?.(this);
      return;
    }
    const want = Math.atan2(dx, dz);
    const err = this.mode === "ground" ? Math.abs(wrapAngle(want - this.yaw)) : 0;
    this.turnTo(want, err > 1 ? 5.5 : 3.5, dt);
    const go = err < 0.6 ? Math.min(this.gaitSpeed.walk, dist * 2.2 + 0.12) : 0;
    const step = Math.min(dist, this.locomote(dt, go));
    this.x += Math.sin(this.yaw) * step;
    this.z += Math.cos(this.yaw) * step;
  }

  writeTransform() {
    this.root.position.set(this.x, this.y, this.z);
    this.root.rotation.y = this.yaw;
  }

  /** Apply the tint, the light inside (its rest strength, dress.innerLight) and the dimming to the figure's materials. */
  applyLook() {
    const d = this.dim, dress = this.figure.dress;
    // The light inside is set by the acting layer every frame (from the flame); here only dimmed.
    if (dress?.setBounceDim) dress.setBounceDim(d);
    else dress?.setBounce?.((dress.innerLight ?? this.cast.innerLight ?? 0) * d);
    // The rim through the dress, which composes it with the acting layer's key dim (Stook going
    // dark in the back row keeps both).
    dress?.setRimDim?.(d);
    for (const l of this.looks) {
      l.material.color.copy(l.base);
      if (!l.glow) l.material.color.multiply(this.tint);
      l.material.color.multiplyScalar(l.glow ? 0.25 + 0.75 * d : d);
    }
  }
}

/**
 * How far a figure reaches in front of (+Z) and behind (−Z) its root, from its drawn meshes and
 * props at rest (once, at creation): Woolgather's muzzle, Pomp's belly and train, Stook's
 * stowed pole. The stroll tests screen overlaps with it.
 * @returns {{ front: number, back: number }} metres, × the figure's scale
 */
function measureReach(figure, scale) {
  const root = figure.root, box = new THREE.Box3(), part = new THREE.Box3();
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  for (const m of figure.meshes) {
    if (!m.geometry?.attributes?.position) continue;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    box.union(part.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld).applyMatrix4(toRoot));
  }
  for (const p of Object.values(figure.props || {})) if (p?.isObject3D) box.union(part.setFromObject(p).applyMatrix4(toRoot));
  if (box.isEmpty()) return { front: 0.25 * scale, back: 0.25 * scale };
  return { front: Math.max(0.1, box.max.z) * scale, back: Math.max(0.1, -box.min.z) * scale };
}

/** A soft round shadow texture (drawn once on a small canvas: procedural, no image file). */
function blobTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.45, "rgba(255,255,255,0.75)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Put the cast on the stage.
 * @param {THREE.Scene} scene
 * @param {object[]} figures  makeFigure() results, in CAST order
 * @param {object[]} cast     the CAST entries
 * @param {{ tier?: "high" | "low", twos?: boolean, light?: THREE.Vector3 | number[] }} [options]
 *   twos: animate every figure on twos (createAnimator's option; main.js turns it on with
 *   ?twos=1); light: the direction projected shadows are thrown along (stage.shadowLight)
 */
export function createTroupe(scene, figures, cast, { tier = "high", twos = false, light = null } = {}) {
  const actors = figures.map((f, i) => new Actor(cast[i], f, i, { twos }));
  for (const a of actors) {
    scene.add(a.root);
    a.figure.dress?.setKey?.(PALETTE.light.castKey, a.cast.keyLight ?? CAST_KEY);
  }

  // Shadows: a little darker on the low tier, where the props cast none either.
  const opacity = tier === "low" ? 0.62 : 0.55;
  for (const a of actors) {
    const dress = a.figure.dress;
    if (dress?.shadow === "proxy" && dress.proxy && light) {
      dress.setShadow("planar", { light, ground: 0, colour: PALETTE.shadow, opacity: opacity * 0.9 });
      a.shadow = "planar";
    } else dress?.setShadow?.("off");
  }

  // Soft blob shadows for the rest (one instanced draw call; none at all if nobody needs one).
  const withBlob = actors.filter((a) => a.shadow === "blob");
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ color: PALETTE.shadow, map: blobTexture(), transparent: true, opacity, depthWrite: false, fog: false });
  const blobs = new THREE.InstancedMesh(geo, mat, Math.max(1, withBlob.length));
  blobs.count = withBlob.length;
  blobs.visible = withBlob.length > 0;
  blobs.frustumCulled = false;
  blobs.renderOrder = 1;
  scene.add(blobs);
  const m = blobs.instanceMatrix.array;

  function update(dt) {
    for (let i = 0; i < actors.length; i++) if (!actors[i].skip) actors[i].update(dt);
    for (let i = 0; i < withBlob.length; i++) {
      const a = withBlob[i];
      // The blob shrinks as the actor rises, and spreads a little with its size (none for one passed over or hidden).
      const s = a.skip || !a.root.visible ? 0 : 0.95 * a.scale * (1 - 0.45 * Math.min(1, a.y / 1.2)) * (0.7 + 0.3 * a.dim);
      const o = i * 16;
      m[o] = s; m[o + 1] = 0; m[o + 2] = 0; m[o + 3] = 0;
      m[o + 4] = 0; m[o + 5] = 1; m[o + 6] = 0; m[o + 7] = 0;
      m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = s * 0.8; m[o + 11] = 0;
      m[o + 12] = a.x; m[o + 13] = 0.014; m[o + 14] = a.z; m[o + 15] = 1;
    }
    blobs.instanceMatrix.needsUpdate = true;
  }

  return {
    actors,
    blobs,
    update,
    /** The actor for a CAST key. */
    byKey: (key) => actors.find((a) => a.key === key),
    dispose() {
      geo.dispose();
      mat.map.dispose();
      mat.dispose();
      for (const a of actors) scene.remove(a.root);
      scene.remove(blobs);
    },
  };
}
