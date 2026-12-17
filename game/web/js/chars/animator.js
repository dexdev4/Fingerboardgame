// The animator: plays the procedural clips (clips.js) on a figure. It cross-fades between
// clips, writes the 22 rig bones' rotations and the hips' position, and gives every extra bone
// (tail, cape, ears, hat tip, jaw...) secondary motion with a cheap spring, so those parts trail
// behind the body and settle.
//
//   const anim = createAnimator(figure, profile, { twos });   // figure from makeFigure(), profile from profiles.js
//   anim.play("walk");                                // cross-fades from whatever was playing
//   anim.play("jump", { onDone: () => anim.play("fall") });
//   anim.play("sweep", { fade: 0.05, armFade: 0.05, once: true, restart: true, at: lag });   // a chained hit
//   anim.carry("staff");                              // ease in what the arms hold (profile.carry)
//   each frame: anim.update(dt);
//   move the figure at anim.speedOf("walk") × the speed you play it at and its feet don't slide.
//
// "On twos" (option `twos`): the pose is sampled and written only every 1/12 s and held in
// between, like a stop-motion puppet moved by hand once per two film frames, while the clips'
// clocks, the fades and whatever moves the figure (its root, the jump arc, the camera) stay
// smooth. Each new pose gets a tiny "boil" (a fraction of a degree in the chest and the head),
// as a handled puppet never lands on exactly the same pose twice.
//
// The acting layer (acting.js) runs inside the same step, between the pose and the springs: it
// reads the model's info (jaw, eyes, flame, coat, hat, lids, thirst, belly, collar, cape, train,
// ears, tail, skirt, bell, brow, ...) and the clips' acting channels (pose.act) and turns them
// into what the extra bones, glows, the light inside and the props do. A figure whose info says
// none of that (the test puppet) just gets springs, as before.
//
// This file imports nothing from three.js: it only calls `.set(...)` on the bones' `quaternion`,
// `position` and `scale` and reads `figure.root`'s transform, so a plain object of the same shape
// works (that is how the unit tests run it). update() creates no arrays, objects or closures:
// every pose, vector and spring state is made once here and reused (the unit test checks this
// with V8's sampling heap profiler).

import { createActing } from "./acting.js";
import { B, BONES, blendPose, copyPose, makeClips, makeFK, makePose, makeRig, poseFK } from "./clips.js";
import { DEG, clamp, qarc, qaxis, qcopy, qmul, qrot, qrotInv, qset, qypr, smooth, vcopy, vlen, vnorm, vset } from "./quat.js";

/** Longest spring sub-step (s) and the most simulated time one update may cover (a pause). */
const SPRING_STEP = 1 / 90, SPRING_MAX_DT = 0.1, SPRING_MAX_SPEED = 25;
/** On twos: how long each pose is held (s), and the boil (degrees, at most) on every new pose. */
export const TWOS_STEP = 1 / 12;
const BOIL = 0.3;
/**
 * The arms' fades: never shorter than ARM_FADE (s), and between two loops on the ground (walk,
 * run, sneak, idle) ARM_LAG times the body's. A jump (0.08) or a landing (0.05) may snap the legs
 * and the body into place, but arms that cover a metre in three frames read as a glitch, not a
 * move; and a hand going from a swing to the hat (or back) that arrives a little after the body
 * (overlap) reads as a loose limb rather than a switch being thrown. (Not into the air: the jump
 * and the fall keep the arms' fold, so their fades are short and stay so.)
 * Taking hold of the hat or letting go of it (the clips' `viaArm` differ), the hand goes round by
 * his side (clips.js, blendPose) over at least VIA_FADE, and a cut while it is on its way keeps
 * that length. Out of the air (fall → land) the arms take at least AIR_ARM_FADE, so the landing's
 * squash does not fling them down in three frames. Out of a one-shot that ends with a hand still
 * up (the stow, the drop and the lamp leave the right hand at the sling), the clip's `exitArm`
 * when it was played to its end (a clip cut short keeps the usual fade, so a hit stays quick).
 */
export const ARM_FADE = 0.2, ARM_LAG = 1.5, VIA_FADE = 0.7, AIR_ARM_FADE = 0.35;
/** A clip's `exitArm` (s) lengthens the arms' fade out of it when it was played to within this of its end (s). */
const EXIT_AT = 0.05;
/**
 * How fast a carry layer eases in or out by default (weight per second, along a smoothstep): on
 * Stook, a mitt folded over the flame lets go of it in 1/3 s turning the forearm at most 13° a
 * frame (17° at 4, 21° at 6: over the arms' 15° limit). A layer's spec may set its own `rate`.
 */
export const CARRY_RATE = 3;
const SWAP = 0.05;
const FALLBACK_SPRING = { stiffness: 16, damping: 0.45, drag: 0.08, gravity: 0.05, limit: 45 };

/** The spring rule for an extra bone: the profile's first matching pattern, else its default. */
export function springFor(profile, name) {
  for (const rule of profile.springs || []) if (new RegExp(rule.match, "i").test(name)) return rule;
  return profile.spring || FALLBACK_SPRING;
}

/**
 * One spring-driven bone: its tip is a particle pulled toward where the bone's rest pose puts it
 * (stiffness = natural frequency in rad/s, damping = ratio, 1 stops without ringing), held back
 * by the air (drag = radians it trails per m/s of travel) and by gravity (gravity = how far it
 * sags, as a part of its length), and kept on the bone's length within `limit` degrees of the
 * rest direction. `off` = the joint's offset in the parent's frame, `dir` = the bone's
 * rest direction there (unit), `len` = joint to tip.
 */
export function makeSpring(cfg, off, dir, len) {
  return {
    cfg, off: [off[0], off[1], off[2]], dir: vnorm([0, 0, 0], dir), len,
    p: [0, 0, 0], v: [0, 0, 0], target: [0, 0, 0], joint: [0, 0, 0],
    rot: [0, 0, 0, 1], world: [0, 0, 0, 1], live: false,
    /** World height the tip may not go below (a train lying on the ground); −Infinity = none. */
    floor: -Infinity,
  };
}

const _j = [0, 0, 0], _d = [0, 0, 0], _t = [0, 0, 0], _o = [0, 0, 0], _pr = [0, 0, 0, 1];
function clampSpeed(v, max) {
  const sp = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  if (sp > max) {
    const r = max / sp;
    v[0] *= r; v[1] *= r; v[2] *= r;
  }
}
/**
 * Advance a spring by dt given its parent's world position, rotation and scale, and leave the
 * bone's local rotation in `s.rot` (and its world rotation in `s.world`, for a chain's next
 * link). Stable for any dt: long steps are cut into sub-steps, a pause simulates at most
 * SPRING_MAX_DT, and the tip can never leave its cone. `pre` (optional, a local rotation) turns
 * the rest the spring is pulled toward and its cone (a cape swung out to show its lining, a tail
 * lifted): the bone's rotation is then `pre` followed by the spring's own.
 */
export function stepSpring(s, dt, parentPos, parentRot, scale = 1, pre = null) {
  const c = s.cfg, len = s.len * scale;
  qrot(_o, parentRot, s.off);
  vset(_j, parentPos[0] + _o[0] * scale, parentPos[1] + _o[1] * scale, parentPos[2] + _o[2] * scale);
  if (pre) parentRot = qmul(_pr, parentRot, pre);
  qrot(_d, parentRot, s.dir);
  vset(_t, _j[0] + _d[0] * len, _j[1] + _d[1] * len, _j[2] + _d[2] * len);
  const jx = _t[0] - s.target[0], jy = _t[1] - s.target[1], jz = _t[2] - s.target[2];
  const jump = Math.sqrt(jx * jx + jy * jy + jz * jz); // (Math.hypot allocates its arguments)
  if (!s.live || !(dt > 0) || jump > Math.max(2, 12 * len)) {
    // First frame, a stopped clock or a teleport: start at rest.
    if (!s.live || jump > Math.max(2, 12 * len)) {
      vcopy(s.p, _t);
      vset(s.v, 0, 0, 0);
    }
    s.live = true;
  } else {
    const sim = Math.min(dt, SPRING_MAX_DT);
    const n = Math.max(1, Math.ceil(sim / SPRING_STEP)), h = sim / n;
    // drag and gravity are given as angles (see profiles.js), so they scale with the bone.
    const w = c.stiffness, k = w * w, damp = 2 * c.damping * w, drag = c.drag * len * k, g = c.gravity * len * k;
    // The target's speed, for damping against the body rather than against the world (capped:
    // a character turning round in one frame must not fling its tail at the speed of sound).
    let tvx = (_t[0] - s.target[0]) / dt, tvy = (_t[1] - s.target[1]) / dt, tvz = (_t[2] - s.target[2]) / dt;
    const maxV = SPRING_MAX_SPEED * scale, tv = Math.sqrt(tvx * tvx + tvy * tvy + tvz * tvz);
    if (tv > maxV) {
      tvx *= maxV / tv; tvy *= maxV / tv; tvz *= maxV / tv;
    }
    const cosLimit = Math.cos(c.limit * DEG), sinLimit = Math.sin(c.limit * DEG);
    for (let i = 1; i <= n; i++) {
      // The target and the joint arrive gradually over the sub-steps.
      const f = (i - n) / n;
      const tx = _t[0] + (_t[0] - s.target[0]) * f * (sim / dt), ty = _t[1] + (_t[1] - s.target[1]) * f * (sim / dt), tz = _t[2] + (_t[2] - s.target[2]) * f * (sim / dt);
      const jx = _j[0] + (_j[0] - s.joint[0]) * f * (sim / dt), jy = _j[1] + (_j[1] - s.joint[1]) * f * (sim / dt), jz = _j[2] + (_j[2] - s.joint[2]) * f * (sim / dt);
      const p = s.p, v = s.v;
      const px = p[0], py = p[1], pz = p[2];
      v[0] += (-k * (px - tx) - damp * (v[0] - tvx) - drag * v[0]) * h;
      v[1] += (-k * (py - ty) - damp * (v[1] - tvy) - drag * v[1] - g) * h;
      v[2] += (-k * (pz - tz) - damp * (v[2] - tvz) - drag * v[2]) * h;
      clampSpeed(v, maxV);
      // Onto the bone's length, inside its cone.
      let dx = px + v[0] * h - jx, dy = py + v[1] * h - jy, dz = pz + v[2] * h - jz;
      let l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (l < 1e-9) {
        dx = _d[0]; dy = _d[1]; dz = _d[2];
        l = 1;
      }
      dx /= l; dy /= l; dz /= l;
      const along = dx * _d[0] + dy * _d[1] + dz * _d[2];
      if (along < cosLimit) {
        let ex = dx - _d[0] * along, ey = dy - _d[1] * along, ez = dz - _d[2] * along;
        const el = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (el < 1e-9) {
          dx = _d[0]; dy = _d[1]; dz = _d[2];
        } else {
          ex /= el; ey /= el; ez /= el;
          dx = _d[0] * cosLimit + ex * sinLimit; dy = _d[1] * cosLimit + ey * sinLimit; dz = _d[2] * cosLimit + ez * sinLimit;
        }
      }
      // Not through the floor: the tip slides along it instead (a train dragging behind).
      if (jy + dy * len < s.floor) {
        dy = clamp((s.floor - jy) / len, -1, 1);
        const hl = Math.sqrt(dx * dx + dz * dz), want = Math.sqrt(1 - dy * dy);
        if (hl > 1e-6) {
          dx *= want / hl; dz *= want / hl;
        } else dx = want;
      }
      p[0] = jx + dx * len; p[1] = jy + dy * len; p[2] = jz + dz * len;
      // What the constraint took away is gone from the speed too (no energy is stored up).
      v[0] = (p[0] - px) / h; v[1] = (p[1] - py) / h; v[2] = (p[2] - pz) / h;
      clampSpeed(v, maxV);
    }
  }
  vcopy(s.target, _t);
  vcopy(s.joint, _j);
  // The bone's local rotation: from its rest direction to where the tip is now.
  vset(_o, s.p[0] - _j[0], s.p[1] - _j[1], s.p[2] - _j[2]);
  vnorm(_o, _o);
  qrotInv(_o, parentRot, _o);
  qarc(s.rot, s.dir, _o);
  qmul(s.world, parentRot, s.rot);
  if (pre) {
    qmul(s.rot, pre, s.rot);
    // (s.world = parentRot·pre·arc is already right: parentRot was turned by pre above.)
  }
  return s;
}

/**
 * A hinge: a bone that turns about one axis only (a coat panel on its side seam, a bell on its
 * rope, a collar on its base), as a damped spring on that one angle toward `target` (radians),
 * pushed by gravity and by the parent's acceleration through its tip, inside [lo, hi] where it
 * bounces (restitution) and counts the knock (`hits`, `hitSpeed`: a bell's clonk).
 *   cfg: { stiffness (rad/s), damping (ratio), gravity (1 = real: a pendulum), inertia (1 = real),
 *          lo, hi (degrees), bounce (0..1) }
 *   axis: the hinge axis in the parent's frame (unit); tip: rest direction from the joint to
 *   its centre of mass in the parent's frame; len: joint to that centre (m).
 */
export function makeHinge(cfg, off, axis, tip, len) {
  return {
    cfg, off: [off[0], off[1], off[2]], axis: vnorm([0, 0, 0], axis), tip: vnorm([0, 0, 0], tip), len,
    angle: 0, speed: 0, target: 0, lo: (cfg.lo ?? -45) * DEG, hi: (cfg.hi ?? 45) * DEG,
    joint: [0, 0, 0], jv: [0, 0, 0], live: false, hits: 0, hitSpeed: 0,
    rot: [0, 0, 0, 1], world: [0, 0, 0, 1],
  };
}
const _ha = [0, 0, 0], _ht = [0, 0, 0], _hd = [0, 0, 0], _hq = [0, 0, 0, 1];
const GRAVITY = 9.81;
/** Advance a hinge by dt (see makeHinge) and leave its local rotation in h.rot. Allocates nothing. */
export function stepHinge(h, dt, parentPos, parentRot, scale = 1) {
  const c = h.cfg, len = Math.max(0.01, h.len * scale);
  qrot(_o, parentRot, h.off);
  vset(_j, parentPos[0] + _o[0] * scale, parentPos[1] + _o[1] * scale, parentPos[2] + _o[2] * scale);
  const jump = Math.sqrt((_j[0] - h.joint[0]) ** 2 + (_j[1] - h.joint[1]) ** 2 + (_j[2] - h.joint[2]) ** 2);
  if (!h.live || jump > 2 || !(dt > 0)) {
    // First frame, a teleport, or a still pose (no time passed): at its target.
    h.angle = clamp(h.target, h.lo, h.hi);
    h.speed = 0;
    vset(h.jv, 0, 0, 0);
    h.live = true;
  } else {
    const sim = Math.min(dt, SPRING_MAX_DT);
    // The joint's acceleration (world), from its last two speeds.
    const vx = (_j[0] - h.joint[0]) / dt, vy = (_j[1] - h.joint[1]) / dt, vz = (_j[2] - h.joint[2]) / dt;
    let ax = (vx - h.jv[0]) / dt, ay = (vy - h.jv[1]) / dt, az = (vz - h.jv[2]) / dt;
    const am = Math.sqrt(ax * ax + ay * ay + az * az), amMax = 60;
    if (am > amMax) {
      ax *= amMax / am; ay *= amMax / am; az *= amMax / am;
    }
    vset(h.jv, vx, vy, vz);
    qrot(_ha, parentRot, h.axis);
    const n = Math.max(1, Math.ceil(sim / SPRING_STEP)), dh = sim / n;
    const w = c.stiffness, k = w * w, damp = 2 * c.damping * w, g = (c.gravity ?? 0) * GRAVITY, inert = c.inertia ?? 1;
    for (let i = 0; i < n; i++) {
      // The tip's direction now and which way it moves as the angle grows.
      qaxis(_hq, h.axis[0], h.axis[1], h.axis[2], h.angle);
      qrot(_hd, _hq, h.tip);
      qrot(_hd, parentRot, _hd);
      vset(_ht, _ha[1] * _hd[2] - _ha[2] * _hd[1], _ha[2] * _hd[0] - _ha[0] * _hd[2], _ha[0] * _hd[1] - _ha[1] * _hd[0]);
      const push = (-g * _ht[1] - inert * (ax * _ht[0] + ay * _ht[1] + az * _ht[2])) / len;
      h.speed += (-k * (h.angle - h.target) - damp * h.speed + push) * dh;
      h.speed = clamp(h.speed, -60, 60);
      h.angle += h.speed * dh;
      if (h.angle < h.lo || h.angle > h.hi) {
        const sp = Math.abs(h.speed);
        if (sp > 0.6) {
          h.hits++;
          h.hitSpeed = sp;
        }
        h.angle = clamp(h.angle, h.lo, h.hi);
        h.speed = -h.speed * (c.bounce ?? 0.3);
      }
    }
  }
  vcopy(h.joint, _j);
  qaxis(h.rot, h.axis[0], h.axis[1], h.axis[2], h.angle);
  qmul(h.world, parentRot, h.rot);
  return h;
}

const IDENT_POS = { x: 0, y: 0, z: 0 }, IDENT_QUAT = { x: 0, y: 0, z: 0, w: 1 }, IDENT_SCALE = { x: 1, y: 1, z: 1 };

/**
 * Create the animator for a figure ({ root, bones, rest, info }) and a profile (PROFILES[key]).
 *
 *   anim.clips                     names of the clips it can play
 *   anim.current                   the clip being played
 *   anim.play(name, { fade = 0.2, speed = 1, once, onDone, resume = false, restart = false, at, armFade })
 *       cross-fades to a clip over `fade` seconds. One-shot clips (jump, land, hurt, cheer,
 *       signature) play once and hold their last frame unless `once: false`; `once: true` plays a
 *       loop a single time. At the end `onDone(anim)` is called (start the next clip there), or
 *       with `resume: true` the animator returns to the last grounded loop that was playing
 *       (idle, walk, run, sneak; so "jump" → "fall" → "land" with resume goes back to the walk).
 *       Playing the current clip again only updates its speed and options, unless `restart` is
 *       set. A gait set off from a standstill starts at its passing pose (`restart` starts it at 0).
 *       `at` (s) starts the clip that far in instead (wrapped for a loop, held within a one-shot);
 *       marks at or after it pass as the clip plays, those before it never do. It is ignored when
 *       the call only updates the current clip. `armFade` (s) is the arms' fade, used as given
 *       (at least `fade`): a combat move with the staff in hand starts from the guard, so its arms
 *       may snap with the body. Without it the arms take max(fade × (ground loop to ground loop ?
 *       ARM_LAG : 1), ARM_FADE, after an airborne clip AIR_ARM_FADE). A hand changing its
 *       waypoint hold (clips' viaArm) still takes VIA_FADE either way (or the new clip's
 *       `viaFade`, the draw's: off the hat into the reach for the sling).
 *   anim.carry(name, weight = 1, rate)
 *       eases carry layer `name` (profile.carry: what the arms hold over the clips it lists, e.g.
 *       the staff at guard, a mitt cupped over the flame) toward `weight` at `rate` per second
 *       (Infinity or 0: at once; default the layer's `rate`, else CARRY_RATE), and every other
 *       layer toward 0 at its own; `carry(null)` lets go of them all. A name the profile does
 *       not have only lets go of the others.
 *   anim.carryWeight(name)         the layer's weight now (0..1); anim.carries: the profile's layer names
 *   anim.update(dt)                advance by dt seconds, pose the bones, run the springs
 *   anim.speedOf(name)             ground speed (m/s) that matches a gait's feet at speed 1 (else 0)
 *   anim.speed                     playback speed of the current clip (read/write: e.g. the
 *                                  character's actual speed / anim.speedOf("walk"))
 *   anim.info(name)                { name, loop, duration, speed, gait, air, start, marks, snaps } (marks: named
 *                                  times in s; snaps: [from, to] windows where the clip snaps on purpose;
 *                                  jump and land also `dip`, the signature `move` and `reach`: chars/clips.js)
 *   anim.time, anim.phase, anim.done   where the current clip is (s, 0..1, a one-shot has ended)
 *   anim.onMark                    set to (mark, clip) => {} to hear marks pass (stepL, stepR, takeoff...);
 *                                  the acting layer hears them too (acting.onMark, when it has one)
 *   anim.pose(name, t)             pose the figure from one clip at one time (no blending or springs)
 *   anim.reset()                   settle the springs at rest (after moving the figure somewhere else),
 *                                  the acting layer's memories (acting.reset: lookAt cleared) and
 *                                  the dress's hanging props (dress.reset)
 *   anim.twos                      read/write: hold each pose for TWOS_STEP (see the top of the file)
 *   anim.acting                    the acting layer (acting.js: health, lookAt, ground, events), or null
 *                                  when the figure's info gives it nothing to drive
 *
 * @param {object} figure
 * @param {object} profile
 * @param {{ twos?: boolean, extra?: Function[] }} [options] extra: more clip makers (clips.js makeClips)
 */
export function createAnimator(figure, profile, { twos = false, extra = [] } = {}) {
  const rig = makeRig(figure.rest, figure.info || {});
  const set = makeClips(rig, profile, figure.head, extra);
  const bones = BONES.map((n) => figure.bones[n] || null);
  const root = figure.root || {};

  // Extra bones → springs (or the jaw), parents before children.
  const extras = [];
  {
    const names = (figure.info?.bones || Object.keys(figure.bones)).filter((n) => !(n in B) && figure.bones[n]);
    const index = new Map();
    let left = names.slice(), progress = true;
    while (left.length && progress) {
      progress = false;
      const later = [];
      for (const name of left) {
        const bone = figure.bones[name];
        const parentName = figure.parents?.[name] ?? bone.parent?.name;
        const parent = parentName in B ? B[parentName] : index.has(parentName) ? -1 - index.get(parentName) : null;
        if (parent === null) {
          later.push(name);
          continue;
        }
        const rule = springFor(profile, name);
        const r = figure.rest?.[name] || bone.position || [0, 0, 0];
        const off = Array.isArray(r) ? r : [r.x, r.y, r.z];
        index.set(name, extras.length);
        // joint/world: where the bone is and how it is turned this frame (for bones hanging off it).
        // mode: "spring" (a cone spring, turned first by `pre`), "hinge" (one axis), "drive" (the
        // acting layer sets `q`), "jaw" (opened by the clips' jaw channel); pos/scl: an offset from
        // the rest position and a scale the acting layer sets (written when `moved`).
        extras.push({
          name, bone, parent, rule, off, spring: null, hinge: null, mode: "spring", pre: null,
          q: [0, 0, 0, 1], pos: [0, 0, 0], scl: [1, 1, 1], moved: false,
          joint: [0, 0, 0], world: [0, 0, 0, 1],
        });
        progress = true;
      }
      left = later;
    }
    // A bone points at its child, else where the model or its rule says, else straight on from its parent.
    for (const e of extras) {
      if (e.rule.jaw !== undefined) {
        e.mode = "jaw";
        continue;
      }
      const child = extras.find((c) => c.parent < 0 && extras[-1 - c.parent] === e);
      const tip = figure.info?.tips?.[e.name] || (child ? child.off : null) || e.rule.dir || (vlen(e.off) > 1e-4 ? e.off : [0, 1, 0]);
      const len = figure.info?.tips?.[e.name] || child ? vlen(tip) : Math.max(0.06, vlen(e.off));
      e.spring = makeSpring(e.rule, e.off, tip, len);
    }
  }

  const fk = makeFK();
  const poseOut = makePose(), poseA = makePose(), poseB = makePose(), poseC = makePose(), poseHeld = makePose();
  const rootPos = [0, 0, 0], rootRot = [0, 0, 0, 1], wPos = [0, 0, 0], wRot = [0, 0, 0, 1], jawRot = [0, 0, 0, 1];
  // The acting layer, from the figure's info (null when it has nothing to drive), and what it is
  // told each step: the pose, the joints, the root, and how much of a gait, a run or a glide is playing.
  const acting = createActing({ figure, rig, extras, clips: set, profile });
  const ctx = { dt: 0, pose: poseOut, fk, rootPos, rootRot, scale: 1, gait: 0, run: 0, glide: 0, phase: 0 };
  // The leg bones and the head whose positions follow pose.grow and pose.headUp (Full Height, a popped skull).
  const STRETCH = [B.LeftLeg, B.LeftFoot, B.RightLeg, B.RightFoot, B.Head];
  let stretched = false;

  // What is playing, and what it is fading in from (a live clip, or a held pose when a fade was cut short).
  // `fresh`: started with `at` and not yet advanced (a mark right at its start time passes on the first update).
  const cur = { clip: null, time: 0, speed: 1, once: false, onDone: null, resume: false, done: false, fresh: false };
  const from = { clip: null, time: 0, speed: 1, once: false, held: false };
  // A fade cut short by another one carries on underneath it: `under` is the clip that fade was
  // leaving, still keeping time, and `from` is the clip it was going to.
  const under = { on: false, clip: null, time: 0, speed: 1, once: false, t: 0, dur: 0, arm: 0, via: 0 };
  // fadeArm: the arms' fade (at least ARM_FADE); fadeVia: the fade of arm viaSide (the one whose
  // hand takes hold by way of a waypoint): at least VIA_FADE while its hold changes, else
  // fadeArm; the fade runs until all are done.
  let viaSide = -1;
  for (const n of set.names) if ((set.get(n).viaArm ?? -1) >= 0) viaSide = set.get(n).viaArm;
  let fadeT = 0, fadeDur = 0, fadeArm = 0, fadeVia = 0, lastLoop = "idle", posed = false;
  let wFrom = 1, wFromArm = 1, wFromVia = 1; // how far the fade underneath has got (for the gait weights)
  // On twos: time since the pose was last written, time the springs have not been run for, the boil's random state.
  let held = 0, springDt = 0, boilSeed = 0x2f6b;
  const boilQ = [0, 0, 0, 1];
  const boilAngle = () => {
    boilSeed = (Math.imul(boilSeed, 1103515245) + 12345) >>> 0;
    return ((boilSeed >>> 8) / 16777216 - 0.5) * 2 * BOIL * DEG;
  };
  function boil(pose) {
    for (let k = 0; k < 2; k++) {
      const q = pose.q[k ? B.Head : B.Spine1];
      qypr(boilQ, boilAngle(), boilAngle(), boilAngle());
      qmul(q, q, boilQ);
    }
  }

  // The carry layers: each eases from `k0` to `to` along a smoothstep as `p` goes 0 → 1 (at `rate`
  // per second of weight); `w` is the weight the clips are sampled with.
  const carryN = set.carries.length;
  const carryW = new Float64Array(carryN), carryK0 = new Float64Array(carryN), carryTo = new Float64Array(carryN);
  const carryP = new Float64Array(carryN).fill(1), carryRate = new Float64Array(carryN).fill(CARRY_RATE);
  const carryOwn = Float64Array.from(set.carries, (n) => profile.carry?.[n]?.rate ?? CARRY_RATE); // each layer's default
  function carryTarget(k, to, rate) {
    if (carryTo[k] === to && carryP[k] < 1 && carryRate[k] === rate) return;
    carryK0[k] = carryW[k];
    carryTo[k] = to;
    carryRate[k] = rate;
    carryP[k] = carryW[k] === to ? 1 : 0;
    if (!(rate > 0 && rate < Infinity)) {
      carryW[k] = to;
      carryP[k] = 1;
    }
  }
  function stepCarry(dt) {
    for (let k = 0; k < carryN; k++) {
      if (carryP[k] >= 1) continue;
      const span = Math.abs(carryTo[k] - carryK0[k]);
      carryP[k] = span > 0 ? Math.min(1, carryP[k] + (dt * carryRate[k]) / span) : 1;
      carryW[k] = carryK0[k] + (carryTo[k] - carryK0[k]) * smooth(carryP[k]);
    }
  }

  function sampleLayer(layer, pose) {
    set.sample(layer.clip.name, layer.time, pose, carryW);
  }

  function play(name, { fade = 0.2, speed = 1, once, onDone = null, resume = false, restart = false, at, armFade } = {}) {
    const clip = set.get(name);
    if (!clip) throw new Error(`Unknown clip "${name}" (have: ${set.names.join(", ")})`);
    const playOnce = once === undefined ? !clip.loop : !!once;
    if (cur.clip === clip && !restart && !cur.done) {
      cur.speed = speed; cur.once = playOnce; cur.onDone = onDone; cur.resume = resume;
      return api;
    }
    if (cur.clip && fade > 0 && posed) {
      // A hand changing its hold, or still on its way round from the last change (on the ground:
      // run, walk, stop; into the air it takes the short fade as the other arm does).
      const ground = clip.loop && !clip.air && cur.clip.loop && !cur.clip.air;
      const via = (clip.viaArm ?? -1) !== (cur.clip.viaArm ?? -1) || (ground && fadeVia > fadeArm && fadeT < fadeVia);
      if (fadeT < Math.max(fadeDur, fadeVia) && !from.held && !under.on) {
        // Cut into a fade: that fade carries on underneath the new one, both of its clips still
        // moving, so nothing stops dead (freezing it made a swinging arm halt for a frame, then
        // set off the other way: a corner in its path).
        under.on = true;
        under.clip = from.clip; under.time = from.time; under.speed = from.speed; under.once = from.once;
        under.t = fadeT; under.dur = fadeDur; under.arm = fadeArm; under.via = fadeVia;
        from.clip = cur.clip; from.time = cur.time; from.speed = cur.speed; from.once = cur.once || !cur.clip.loop;
      } else if (fadeT < Math.max(fadeDur, fadeVia)) {
        // A third cut before the second fade is done. If the clip being faded to has hardly shown
        // yet (under SWAP of the pose: a stop, then a jump or a hit at once), it is swapped for the
        // new one and the fades under it carry on; the pose moves by that sliver, where freezing
        // would stop every swinging limb dead. Otherwise carry on from the blend as it stands.
        const shown = Math.max(fadeT < fadeDur ? smooth(fadeT / fadeDur) : 1, fadeT < fadeArm ? smooth(fadeT / fadeArm) : 1);
        if (shown >= SWAP) {
          copyPose(poseHeld, poseOut);
          from.held = true;
          under.on = false;
        }
      } else {
        from.held = false;
        under.on = false;
        from.clip = cur.clip; from.time = cur.time; from.speed = cur.speed; from.once = cur.once || !cur.clip.loop;
      }
      fadeT = 0;
      fadeDur = fade;
      // Out of a clip that ends with a hand up at the shoulder (its `exitArm`), played to its end.
      const exit = cur.clip.exitArm > 0 && cur.time >= cur.clip.duration - EXIT_AT ? cur.clip.exitArm : 0;
      fadeArm = armFade !== undefined ? Math.max(armFade, fade) : Math.max(fade * (ground ? ARM_LAG : 1), ARM_FADE, cur.clip.air ? AIR_ARM_FADE : 0, exit);
      // A clip may take the hat hand on its way quicker (its `viaFade`: the draw out of a run).
      fadeVia = via ? Math.max(fadeArm, clip.viaFade ?? VIA_FADE) : fadeArm;
    } else {
      fadeT = fadeDur = fadeArm = fadeVia = 0;
      under.on = false;
    }
    // Gait to gait: keep the same foot forward. From a standstill: the stride pose nearest it.
    let time = restart || !clip.gait ? 0 : cur.clip?.gait ? (cur.time / cur.clip.duration) * clip.duration : clip.start;
    // Or where the caller says (a hit chained a frame or two late, a jolt replayed).
    const fresh = at !== undefined && at === at;
    if (fresh) time = playOnce ? clamp(at, 0, clip.duration) : at - Math.floor(at / clip.duration) * clip.duration;
    // The loop to go back to after a one-shot (`resume`): never an airborne one.
    if (cur.clip?.loop && !cur.once && !cur.clip.air) lastLoop = cur.clip.name;
    cur.clip = clip; cur.time = time; cur.speed = speed; cur.once = playOnce; cur.onDone = onDone; cur.resume = resume; cur.done = false;
    cur.fresh = fresh;
    return api;
  }

  /** Report the marks of `clip` passed from t0 to t1 (wrapping when t1 < t0); `incl`: one right at t0 too. */
  function marksPassed(clip, t0, t1, incl = false) {
    const hear = api.onMark, heard = acting?.onMark ? acting : null;
    if (!hear && !heard) return;
    for (const k in clip.marks) {
      const m = clip.marks[k];
      if ((t0 < m && m <= t1) || (t1 < t0 && (m > t0 || m <= t1)) || (t0 === 0 && m === 0 && t1 > 0) || (incl && m === t0 && t1 > t0)) {
        if (hear) hear(k, clip.name);
        if (heard) heard.onMark(k, clip.name);
      }
    }
  }

  function writeBones(pose) {
    for (let i = 0; i < bones.length; i++) {
      const b = bones[i], q = pose.q[i];
      if (b) b.quaternion.set(q[0], q[1], q[2], q[3]);
    }
    if (bones[0]) bones[0].position.set(pose.hips[0], pose.hips[1], pose.hips[2]);
    // Longer legs and a raised head (only written while they differ from rest, and once after).
    if (pose.grow !== 0 || pose.headUp !== 0 || stretched) {
      stretched = pose.grow !== 0 || pose.headUp !== 0;
      for (let k = 0; k < STRETCH.length; k++) {
        const i = STRETCH[k], b = bones[i], o = rig.off[i];
        if (!b?.position) continue;
        if (i === B.Head) b.position.set(o[0], o[1] + pose.headUp, o[2]);
        else b.position.set(o[0] * (1 + pose.grow), o[1] * (1 + pose.grow), o[2] * (1 + pose.grow));
      }
    }
  }

  function runExtras(pose, dt) {
    if (!extras.length && !acting) return;
    poseFK(rig, pose, fk);
    const p = root.position || IDENT_POS, r = root.quaternion || IDENT_QUAT, scale = (root.scale || IDENT_SCALE).x;
    vset(rootPos, p.x, p.y, p.z);
    qset(rootRot, r.x, r.y, r.z, r.w);
    if (acting) {
      ctx.dt = dt;
      ctx.pose = pose;
      ctx.scale = scale;
      acting.update(ctx);
    }
    for (let i = 0; i < extras.length; i++) {
      const e = extras[i];
      // The parent's place in the world: a rig bone (from the pose) or an extra done before this one.
      if (e.parent >= 0) {
        qrot(wPos, rootRot, fk.pos[e.parent]);
        vset(wPos, rootPos[0] + wPos[0] * scale, rootPos[1] + wPos[1] * scale, rootPos[2] + wPos[2] * scale);
        qmul(wRot, rootRot, fk.rot[e.parent]);
      } else {
        const pe = extras[-1 - e.parent];
        vcopy(wPos, pe.joint);
        qcopy(wRot, pe.world);
      }
      if (e.mode === "jaw" || e.mode === "drive") {
        // The jaw: opened by the clip (a positive turn about X drops the chin); or set by the acting layer.
        if (e.mode === "jaw") {
          const half = (pose.jaw * e.rule.jaw * DEG) / 2;
          qset(e.q, Math.sin(half), 0, 0, Math.cos(half));
        }
        e.bone.quaternion.set(e.q[0], e.q[1], e.q[2], e.q[3]);
        vset(jawRot, e.off[0] + e.pos[0], e.off[1] + e.pos[1], e.off[2] + e.pos[2]);
        qrot(e.joint, wRot, jawRot);
        vset(e.joint, wPos[0] + e.joint[0] * scale, wPos[1] + e.joint[1] * scale, wPos[2] + e.joint[2] * scale);
        qmul(e.world, wRot, e.q);
      } else if (e.mode === "hinge") {
        const h = stepHinge(e.hinge, dt, wPos, wRot, scale);
        e.bone.quaternion.set(h.rot[0], h.rot[1], h.rot[2], h.rot[3]);
        vcopy(e.joint, h.joint);
        qcopy(e.world, h.world);
      } else {
        const s = stepSpring(e.spring, dt, wPos, wRot, scale, e.pre);
        e.bone.quaternion.set(s.rot[0], s.rot[1], s.rot[2], s.rot[3]);
        vcopy(e.joint, s.joint);
        qcopy(e.world, s.world);
      }
      if (e.moved) {
        e.bone.position?.set(e.off[0] + e.pos[0], e.off[1] + e.pos[1], e.off[2] + e.pos[2]);
        e.bone.scale?.set(e.scl[0], e.scl[1], e.scl[2]);
      }
    }
    if (acting) acting.after(ctx);
  }

  /** How much of the blend is each kind of gait (for the acting layer). */
  function addGait(clip, k) {
    if (!clip?.gait) return;
    ctx.gait += k;
    if (clip.name === "run") ctx.run += k;
    if (clip.glide) ctx.glide += k;
  }
  function gaitWeights(w) {
    ctx.gait = ctx.run = ctx.glide = 0;
    addGait(cur.clip, w);
    if (w < 1 && !from.held) {
      addGait(from.clip, (1 - w) * wFrom);
      if (under.on) addGait(under.clip, (1 - w) * (1 - wFrom));
    }
    ctx.phase = cur.clip?.gait ? cur.time / cur.clip.duration : 0;
  }

  /** Advance a clip a fade is leaving (one-shots hold their ends, loops wrap). */
  function keepTime(layer, dt) {
    layer.time += dt * layer.speed;
    const d = layer.clip.duration;
    if (layer.once) layer.time = clamp(layer.time, 0, d);
    else if (layer.time >= d) layer.time -= Math.floor(layer.time / d) * d;
  }

  function update(dt) {
    dt = dt > 0 ? dt : 0;
    if (!cur.clip) play("idle", { fade: 0 });
    // Advance; a one-shot that reaches its end holds there and reports once.
    const before = cur.time, incl = cur.fresh && dt > 0;
    if (incl) cur.fresh = false;
    cur.time += dt * cur.speed;
    stepCarry(dt);
    const d = cur.clip.duration;
    if (cur.once) {
      if (cur.time >= d) {
        cur.time = d;
        marksPassed(cur.clip, before, d, incl);
        if (!cur.done) {
          cur.done = true;
          const cb = cur.onDone;
          cur.onDone = null;
          if (cur.resume) play(lastLoop);
          if (cb) cb(api);
        }
      } else marksPassed(cur.clip, before, cur.time, incl);
    } else {
      if (cur.time >= d) cur.time -= Math.floor(cur.time / d) * d;
      marksPassed(cur.clip, before, cur.time, incl);
    }
    // The fade (and the clip it fades from) keep time whether or not a pose is drawn now.
    let w = 1, wa = 1, wv = 1;
    if (fadeT < Math.max(fadeDur, fadeVia)) {
      fadeT += dt;
      w = fadeT < fadeDur ? smooth(fadeT / fadeDur) : 1;
      wa = fadeT < fadeArm ? smooth(fadeT / fadeArm) : 1;
      wv = fadeT < fadeVia ? smooth(fadeT / fadeVia) : 1;
      if (!from.held) keepTime(from, dt);
      if (under.on) {
        under.t += dt;
        keepTime(under, dt);
        wFrom = under.t < under.dur ? smooth(under.t / under.dur) : 1;
        wFromArm = under.t < under.arm ? smooth(under.t / under.arm) : 1;
        wFromVia = under.t < under.via ? smooth(under.t / under.via) : 1;
        if (wFrom >= 1 && wFromVia >= 1) under.on = false;
      }
    } else under.on = false;
    if (!under.on) wFrom = wFromArm = wFromVia = 1;
    springDt += dt;
    if (api.twos && posed) {
      held += dt;
      if (held < TWOS_STEP) return; // hold the pose
      held = held - TWOS_STEP < TWOS_STEP ? held - TWOS_STEP : 0;
    }
    sampleLayer(cur, poseA);
    if (w < 1 || wv < 1) {
      if (from.held) blendPose(poseOut, poseHeld, poseA, w, wa, rig, wv, viaSide);
      else {
        sampleLayer(from, poseB);
        if (under.on) {
          sampleLayer(under, poseC);
          blendPose(poseB, poseC, poseB, wFrom, wFromArm, rig, wFromVia, viaSide);
        }
        blendPose(poseOut, poseB, poseA, w, wa, rig, wv, viaSide);
      }
    } else copyPose(poseOut, poseA);
    if (api.twos) boil(poseOut);
    posed = true;
    writeBones(poseOut);
    if (acting) gaitWeights(w);
    runExtras(poseOut, springDt);
    springDt = 0;
  }

  const api = {
    clips: set.names,
    rig, profile,
    twos,
    /** The pose last written to the bones (read only). */
    output: poseOut,
    onMark: null,
    play,
    update,
    /** The profile's carry layer names (clips.js `carries`). */
    carries: set.carries,
    carry(name, weight = 1, rate) {
      const on = name == null ? -1 : set.carries.indexOf(name);
      for (let k = 0; k < carryN; k++) carryTarget(k, k === on ? clamp(weight, 0, 1) : 0, rate ?? carryOwn[k]);
      return api;
    },
    carryWeight(name) {
      const k = set.carries.indexOf(name);
      return k < 0 ? 0 : carryW[k];
    },
    speedOf: (name) => set.get(name)?.speed || 0,
    info: (name) => set.get(name),
    get current() {
      return cur.clip ? cur.clip.name : null;
    },
    get time() {
      return cur.time;
    },
    get phase() {
      return cur.clip ? cur.time / cur.clip.duration : 0;
    },
    get done() {
      return cur.done;
    },
    get speed() {
      return cur.speed;
    },
    set speed(v) {
      cur.speed = v;
    },
    /** Pose the figure from one clip at one time, with no blending; springs rest unless `dt` is given. */
    pose(name, t, dt = 0) {
      set.sample(name, t, poseOut, carryW);
      posed = true;
      writeBones(poseOut);
      if (acting) {
        const c = set.get(name);
        ctx.gait = c.gait ? 1 : 0; ctx.run = name === "run" ? 1 : 0; ctx.glide = c.glide ? 1 : 0;
        ctx.phase = c.gait ? (t / c.duration) % 1 : 0;
      }
      runExtras(poseOut, dt);
      return poseOut;
    },
    /** Settle every spring (and the dress's hanging props) at rest where the figure stands now. */
    reset() {
      for (const e of extras) {
        if (e.spring) e.spring.live = false;
        if (e.hinge) e.hinge.live = false;
      }
      acting?.reset();
      figure.dress?.reset?.(); // and the props that hang from others (Stook's tether)
      held = TWOS_STEP; // the next update draws a pose at once
    },
    /** The spring-driven bones (name, rule and state), for debugging and tests. */
    extras,
    /** The acting layer (acting.js), or null. */
    acting,
  };
  play("idle", { fade: 0 });
  return api;
}
