// The acting layer: what a character's extra bones, glows, inner light and props do, beyond the
// 22-bone pose. The animator (animator.js) runs it in every pose step, after the pose's joints are
// known (poseFK) and before the extra bones are stepped, then once more after them (`after`: rig
// bone overrides and props). It never looks at a character's key: each controller is made from a
// field of the model's info (extras.hollowHarvest, written by the sculpting tools) when the bones
// it names exist, so a model that says nothing (the test puppet) gets no acting layer at all and
// keeps plain springs.
//
// What drives the controllers: the clips' acting channels (pose.act, see clips.js ACT: hurt,
// startle, air, impact, squat, joy, charge, burst, dark, gape, rise, hunger, glare, hush, hitch,
// lull, fuss, hold, draw, look), the clips' jaw, how much of a gait / run / glide is playing,
// footfalls (a sole touching down, found from the pose), the head's lift, the body's acceleration,
// and a few settable inputs (health, lookAt, ground, post, postLie, alert). The animator's marks
// come in through onMark (an attack's `active` counts a swish).
//
//   info field       bones                         what it does
//   jaw              Jaw                           rest opening + the clips' jaw + chatter (hurt) + a
//                                                  clack on every footfall and landing (when it has
//                                                  `chatter`) + panting in the run (`pant`) + the
//                                                  gape up to `open`, only once the head is back or
//                                                  lifted enough (headBackFirst / headLiftFirst /
//                                                  headUpFirst) and capped below `before` otherwise
//   eyes             EyeL, EyeR (+ glow channels)  gaze drift (≤ gaze m), a pip sliding over (look),
//                                                  fear / surprise scale, coals when hurt or dark
//                                                  (relighting one at a time)
//   flame            Flame (+ glow, inner light)   flicker, stretch in the run, lean away from travel;
//                                                  health is the flame: flicker rate ×(0.5 + 0.5h),
//                                                  bead and inner light ×(0.4 + 0.6h), guttering at
//                                                  h ≤ 0.25, a 6-frame flare on a blow; cupped (cup)
//                                                  the flame ×0.35 (as hot) and the light ×0.6,
//                                                  hung on the post (hang) the light ×0.12;
//                                                  dimmer when hurt, a bead that swells with the
//                                                  charge, the strike flare (burst); the light inside
//                                                  (dress.setBounce) follows it
//   coat             CoatL, CoatR, CoatHem         hinges: flap with the gait, fly open (burst), the
//                                                  hem flips up in the air and kicks on landings
//   hat              Hat                           lifts in the air, lands late, slams down on
//                                                  landings, pitches as eyebrows, stays still in the
//                                                  world while the skull turns under it
//   rightSole        RightToeBase (a rig bone)     the loose sole flaps open in the swing and slaps
//                                                  shut; the toe bone never bends up
//   lids             LidBrow_L, LidBrow_R          puppet blinks, worry when hurt, a flat glare
//   thirst           Pupil_L, Pupil_R (+ glows)    pupils grow and pupils and gem go red (hunger)
//   belly            Belly                         slosh that settles late, breathing, sucked in
//                                                  (rise), squashed (impact, hurt)
//   collar           Collar, CollarScroll          claps forward when hurt, erect and taller (rise);
//                                                  the wilted scroll is flicked up (fuss) and flops
//   cape             CapeL, CapeR                  the springs swung out to show the lining (air)
//   train            Train, TrainCurl              drags on the ground; the curl tightens when he
//                                                  stops and lays out in the glide
//   ears             EarR, EarL                    flicks (fuss, idle), pinned (hurt, run), pricked
//                                                  (startle, joy, lull); EarL copies EarR late
//   tail             Tail                          lifted (lull, joy), tucked (hurt), sweeping (hunger)
//   skirt            Skirt, SkirtFront, HoodPoint  the skirt lags and swings its bells on every step,
//                                                  shortens in a squat, balloons in a fall; the front
//                                                  hitched (hitch): gathered up into the mitt that
//                                                  holds it; the hood's curl bobs a little
//   bell             Bell                          a free pendulum on every step, clonking on the
//                                                  belly, still while a mitt covers it (hush)
//   brow             Brow                          worried, hooded to slits (lull), blinks
//   shadowHead       ShadowHead                    the shadow's head, `lead` s ahead of the real one,
//                                                  turning first to lookAt
//   moods            (glow channels eyes, halo)    eye colour by mood: calm, hungry, ashamed, lull;
//                                                  the halo on stress and in the Lull
//   pole.bo          the pole prop                 Stook's bo staff: slung on the chest (stabilised
//                                                  against the chest's pitch, a small spring), in the
//                                                  right hand or both (act draw 1, grip), planted at
//                                                  acting.post or lying there (draw 2, postLie), and
//                                                  the latch between (see the section); the hat tips
//                                                  forward on the post (act hang)
//   pole, napkin     props                         (without bo) drawn from home to hand and back
//                                                  (act.draw: 0 home, 1 in the hand, 2 planted on the
//                                                  ground); a prop that gets planted is carried at its
//                                                  stowed lean
//   alertEyes        (glow channels)               the Unburied's pips: colour and gain by act alert
//                                                  (or acting.alert), low when blinded (dark)
//   ladle            RightHand (a rig bone)        held like a sceptre (act.hold), leaning forward
//                                                  and out, the bowl always under his chin
//
// Everything is made once here; update() and after() allocate nothing (animator.test.js and
// acting.test.js check it). Glows and the inner light go through the figure's dress API
// (dress.glowRGB, dress.setBounce), props through dress.attach / dress.placeProp.

import { A, B, makeFK, makePose, poseFK, soleLow } from "./clips.js";
import { makeHinge, makeSpring } from "./animator.js";
import {
  DEG, TAU, clamp, clamp01, lerp, qarc, qaxis, qbasis, qcopy, qmul, qmulInv, qnorm, qrot, qrotInv, qset, qslerp, qx, qypr, smooth, smoothstep, vcopy, vcross, vlen, vnorm, vreject, vset,
} from "./quat.js";
import { STAFF, slingPitch } from "./staff.js";

/** "#rrggbb" → linear RGB (as THREE.Color does with colour management on). */
export function linear(hex) {
  const n = typeof hex === "number" ? hex : parseInt(String(hex).replace("#", ""), 16);
  const f = (c) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255)];
}

const WHITE = [1, 1, 1];

/**
 * Make the acting layer for a figure, or null when its info gives it nothing to drive.
 * @param {{ figure: object, rig: object, extras: object[], clips: object, profile: object }} args
 */
export function createActing({ figure, rig, extras, clips }) {
  const info = figure.info || {};
  const dress = figure.dress || null;
  const bones = figure.bones || {};
  const ex = {};
  for (const e of extras) ex[e.name] = e;
  const has = (...names) => names.every((n) => ex[n]);
  // Controllers' steps before and after the extras, and what each forgets on reset().
  const pre = [], post = [], resets = [];

  // ---- shared state, refreshed at the start of every step ----
  let time = 0, dt = 0, act = null, pose = null, fk = null, run = 0, gait = 0, glide = 0, phase = 0;
  let lift = 0, elev0 = 0;
  const rootPos = [0, 0, 0], rootRot = [0, 0, 0, 1];
  let scale = 1;
  const v0 = [0, 0, 0], v1 = [0, 0, 0], v2 = [0, 0, 0], q0 = [0, 0, 0, 1], q1 = [0, 0, 0, 1], q2 = [0, 0, 0, 1];
  // Counters for a sound layer (footfalls, the bell's clonks, the jaw's clacks).
  const events = { steps: 0, clonks: 0, clacks: 0, thunks: 0, swishes: 0 };
  // Footfalls: whether each sole is down, and the ones that touched down this step.
  const down = [true, true];
  let stepL = false, stepR = false;
  // Rising edges of the impact and fuss channels.
  let impactWas = 0, impactEdge = false, fussWas = 0, fussEdge = false;
  // The body's speed and acceleration (world, from the hips), smoothed a little.
  const hipW = [0, 0, 0], hipV = [0, 0, 0], hipA = [0, 0, 0];
  let hipLive = false, speed = 0;
  let seed = 0x51f3;
  const rand = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) / 16777216;
  };

  /** A critically damped (or springy) follower: state [x, v]; snaps when dt is 0 (still poses). */
  function follow(s, target, w, zeta) {
    if (!(dt > 0)) {
      s[0] = target;
      s[1] = 0;
      return s[0];
    }
    const h = Math.min(dt, 0.1), n = Math.max(1, Math.ceil(h / (1 / 120))), k = h / n;
    for (let i = 0; i < n; i++) {
      s[1] += (-w * w * (s[0] - target) - 2 * zeta * w * s[1]) * k;
      s[0] += s[1] * k;
    }
    return s[0];
  }
  /** World position of rig joint i. */
  function jointWorld(out, i) {
    qrot(out, rootRot, fk.pos[i]);
    return vset(out, rootPos[0] + out[0] * scale, rootPos[1] + out[1] * scale, rootPos[2] + out[2] * scale);
  }
  const glowRGB = (name, c, mix, gain) => dress?.glowRGB?.(name, c[0], c[1], c[2], mix, gain);
  const mixRGB = (out, a, b, t) => vset(out, lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t));
  /** Make an extra bone a hinge about `axis` (its parent's frame) with its centre `len` along `tip`. */
  function hinge(e, cfg, axis, tip, len) {
    e.hinge = makeHinge(cfg, e.off, axis, tip, len);
    e.mode = "hinge";
    return e.hinge;
  }

  // ---- jaw ----
  if (info.jaw && ex[info.jaw.bone || "Jaw"]) {
    const J = info.jaw, e = ex[J.bone || "Jaw"];
    e.mode = "drive";
    e.jawAngle = 0;
    const range = e.rule?.jaw ?? 20;
    const rest = J.rest || 0, open = J.open ?? 60;
    const before = J.before ?? (J.speech ? J.speech[1] : 40);
    const need = J.headBackFirst ?? J.headLiftFirst ?? 30, needUp = J.headUpFirst || 0;
    let clackT = 9;
    const pant = J.pant || null;
    pre.push(() => {
      if (J.chatter && (stepL || stepR || impactEdge)) {
        clackT = 0;
        events.clacks++;
      }
      clackT += dt;
      const clack = J.chatter ? (clackT < 0.03 ? clackT / 0.03 : Math.max(0, 1 - (clackT - 0.03) / 0.09)) : 0;
      let a = rest + pose.jaw * range;
      if (J.chatter) a += J.chatter * Math.max(act[A.hurt], 0.5 * act[A.startle]) * (0.5 + 0.5 * Math.sin(TAU * (J.chatterHz || 12) * time)) + 8 * clack;
      if (pant) a += run * lerp(pant[0], pant[1], 0.5 + 0.5 * Math.sin(TAU * 3 * time));
      a = Math.max(a, open * act[A.gape]);
      // Past `before` only once the head is back (or lifted, or up) far enough.
      const gate = smoothstep(need * 0.6, need, lift) * (needUp ? smoothstep(needUp * 0.6, needUp * 0.95, pose.headUp) : 1);
      a = Math.min(a, before + (open - before) * gate);
      e.jawAngle = a;
      qx(e.q, a * DEG);
    });
  }

  // ---- Stook's pips ----
  if (info.eyes && has(...(info.eyes.bones || []))) {
    const E = info.eyes, eL = ex[E.bones[0]], eR = ex[E.bones[1]];
    const ch = E.channels || [];
    const coal = linear(E.coal || "#7a2a18");
    const gaze = E.gaze ?? 0.01;
    const pips = [eL, eR].map((e, i) => ({ e, gx: [0, 0], gy: [0, 0], tx: 0, ty: 0, next: 0, ch: ch[i], coal: [0, 0], scale: [1, 0], first: i === 1 }));
    for (const p of pips) {
      p.e.mode = "drive";
      p.e.moved = true;
    }
    pre.push(() => {
      const dark = act[A.dark], hurt = act[A.hurt];
      for (let i = 0; i < 2; i++) {
        const p = pips[i];
        // Drifting gaze: a new spot in the socket every second or few.
        if (time >= p.next) {
          p.tx = (rand() * 2 - 1) * gaze * 0.8;
          p.ty = (rand() * 2 - 1) * gaze * 0.5;
          p.next = time + 0.8 + 2.6 * rand();
        }
        const look = i === 1 ? act[A.look] * gaze : 0;
        const x = follow(p.gx, clamp(p.tx + look, -gaze, gaze), 9, 0.9), y = follow(p.gy, p.ty, 9, 0.9);
        vset(p.e.pos, x, y, 0);
        // Coals: both go dark together; they relight one at a time (the right one first).
        const c = Math.max(hurt, p.first ? smoothstep(0.5, 0.75, dark) : smoothstep(0.1, 0.35, dark));
        const cs = follow(p.coal, c, 14, 1);
        const flick = 1 + 0.04 * Math.sin(TAU * 5.3 * time + i * 2.1) + 0.03 * Math.sin(TAU * 8.9 * time + i);
        const s = flick * lerp(1, E.fear ?? 0.4, hurt) * lerp(1, E.surprise ?? 1.4, act[A.startle] * (1 - hurt)) * lerp(1, E.coalScale ?? 0.5, Math.max(0, cs - hurt));
        const sm = follow(p.scale, s, 18, 0.8);
        vset(p.e.scl, sm, sm, sm);
        if (p.ch) glowRGB(p.ch, coal, cs, lerp(1, 0.55, cs));
      }
    });
  }

  // ---- Stook's flame and the light inside ----
  // Health h (0..1) is his flame (combat design §5): it flickers at (0.5 + 0.5h) of its rate, the
  // bead and the light inside are (0.4 + 0.6h) of full, and at h ≤ 0.25 it gutters (the flicker
  // twice as deep); a blow (a drop in health) flares it for 6 frames. Cupped in the mitt (act cup)
  // the flame shrinks to 0.35 of that (design §4.1) but burns as hot (its glow keeps the gain of
  // its uncupped size), and the light inside falls to 0.6, so a sliver still shows in profile;
  // hung on the post (act hang) the light is 0.12.
  const health = { value: 1 };
  if (info.flame && ex[info.flame.bone || "Flame"]) {
    const F = info.flame, e = ex[F.bone || "Flame"];
    e.mode = "drive";
    e.moved = true;
    const root = linear(F.root || "#6fd3ff"), col = [0, 0, 0];
    const lean = [0, 0], sY = [1, 0], sAll = [1, 0];
    const light = dress?.innerLight ?? 1;
    const ph = [0, 1.3, 0.4];
    let was = 1, flare = 0;
    resets.push(() => {
      was = health.value;
      flare = 0;
    });
    pre.push(() => {
      const dark = act[A.dark], burst = act[A.burst], h = clamp(health.value, 0, 1);
      if (h < was - 1e-3) flare = 0.1;
      was = h;
      flare = Math.max(0, flare - dt);
      const rate = 0.5 + 0.5 * h, deep = h <= 0.25 ? 2 : 1;
      ph[0] += TAU * (F.flickerHz || 7) * rate * dt;
      ph[1] += TAU * 11.7 * rate * dt;
      ph[2] += TAU * 3.1 * rate * dt;
      const flick = 1 + deep * (0.07 * Math.sin(ph[0]) + 0.05 * Math.sin(ph[1]) + 0.03 * Math.sin(ph[2]));
      const cupped = clamp01(act[A.cup]), cup = lerp(1, 0.35, cupped), cupLight = lerp(1, 0.6, cupped);
      let base = (0.4 + 0.6 * h) * lerp(1, 0.3, act[A.hurt]) * cup * (flare > 0 ? 1.6 : 1);
      base = lerp(base, (F.bead ?? 0.25) * (1 + 1.6 * act[A.charge]), dark * (1 - burst));
      base = lerp(base, F.strike ?? 2.5, burst);
      const s = follow(sAll, base, 16, 0.7) * flick;
      // The flame's size as if uncupped (the bead and the strike take no cup): cupped, the flame
      // is smaller, not cooler.
      const heat = s / lerp(cup, 1, Math.max(dark, burst));
      const stretch = follow(sY, 1 + ((F.runStretch ?? 1.6) - 1) * Math.max(run, 0.6 * act[A.air]), 10, 0.8);
      vset(e.scl, s, s * stretch, s);
      // Leaning away from the way he travels (behind him in the cage when he runs).
      const l = follow(lean, -Math.min(30, 9 * speed) * DEG + 0.06 * Math.sin(TAU * 1.7 * time), 8, 0.6);
      qx(e.q, l);
      // The glow: pilot blue as it pinches to a bead, white in the strike.
      mixRGB(col, root, WHITE, burst);
      glowRGB(F.channel || "flame", col, Math.max(dark * (1 - burst), burst), clamp(0.3 + 0.7 * heat, 0.2, 2.5));
      const hang = lerp(1, 0.12, clamp01(act[A.hang]) * (1 - burst));
      dress?.setBounce?.(light * clamp(heat * cupLight * (1 + burst), 0, 6) * (1 - 0.85 * dark * (1 - burst)) * hang);
      // His lights going out darken him too, and the burst lights only the cage and the ground
      // ahead (rib bars): the skull and the hat brim stay dark.
      dress?.setKeyDim?.(1 - Math.max(0.5 * dark, 0.85 * burst));
      dress?.setBurst?.(burst);
    });
  }

  // ---- Stook's coat: two front panels on their side seams and the rear hem flap ----
  if (info.coat) {
    for (const name of Object.keys(info.coat)) {
      const C = info.coat[name], e = ex[name];
      if (!e || !Array.isArray(C.axis)) continue;
      const front = C.open !== undefined;
      const side = e.off[0] >= 0 ? 1 : -1;
      const h = front
        ? hinge(e, { stiffness: 13, damping: 0.32, gravity: 0, inertia: 0.5, lo: -3, hi: C.open, bounce: 0.2 }, C.axis, [-side * 0.5, -0.5, 0.7], 0.2)
        : hinge(e, { stiffness: 14, damping: 0.3, gravity: 0.3, inertia: 0.6, lo: -5, hi: C.max ?? 45, bounce: 0.3 }, C.axis, [0, -1, -0.15], 0.1);
      const flap = C.flap || [5, 15];
      pre.push(() => {
        if (front) {
          const amp = lerp(flap[0], flap[1], run) * gait + flap[1] * act[A.air];
          h.target = (C.open * act[A.burst] + amp * (0.5 + 0.5 * Math.sin(TAU * 2 * phase + (side > 0 ? 0 : Math.PI)))) * DEG;
        } else {
          h.target = (C.max ?? 45) * 0.75 * act[A.air] * DEG;
          if (impactEdge) h.speed += 7;
        }
      });
    }
  }

  // ---- Stook's hat ----
  if (info.hat && ex[info.hat.bone || "Hat"]) {
    const H = info.hat, e = ex[H.bone || "Hat"];
    e.mode = "drive";
    e.moved = true;
    const hatW = [0, 0, 0, 1], headW = [0, 0, 0, 1];
    let live = false;
    const y = [0, 0], pitch = [0, 0];
    // Placed somewhere else (maybe turned): the hat starts on the skull again.
    resets.push(() => {
      live = false;
    });
    pre.push(() => {
      qmul(headW, rootRot, fk.rot[B.Head]);
      if (!live || !(dt > 0)) {
        qcopy(hatW, headW);
        live = true;
      } else if (H.counterRotate !== false) {
        // The hat keeps its own turn in the world and follows the skull a beat late; while the
        // skull is popped off the neck it stays put and the skull spins under it.
        // In the run a hand claps it on (the run's gait hold): then it goes where the skull goes,
        // or the hand, fixed to the skull, would slide about on a hat that lags behind.
        const popped = smoothstep(0.02, 0.06, Math.abs(pose.headUp)), clapped = run * (1 - popped);
        qslerp(hatW, hatW, headW, lerp((1 - Math.exp(-dt * 12)) * (1 - popped), 1, clapped));
        const ang = 2 * Math.acos(Math.min(1, Math.abs(hatW[0] * headW[0] + hatW[1] * headW[1] + hatW[2] * headW[2] + hatW[3] * headW[3])));
        const max = 14 * DEG * (1 - clapped) + popped * 7;
        if (ang > max) qslerp(hatW, headW, hatW, max / ang);
      } else qcopy(hatW, headW);
      const ty = (H.lift ?? 0.08) * Math.max(act[A.air], 0.6 * act[A.startle]) - (H.slamDrop ?? 0.04) * act[A.impact];
      const tp = -(H.pitch ?? 12) * Math.max(act[A.startle], 0.5 * act[A.joy]) + (H.pitch ?? 12) * 0.6 * act[A.hurt] * (1 - act[A.startle]) + (H.slamPitch ?? 12) * act[A.impact] + 10 * act[A.hang];
      vset(e.pos, 0, clamp(follow(y, ty, 13, 0.35), -(H.slamDrop ?? 0.04), H.lift ?? 0.08), 0);
      qmulInv(e.q, headW, hatW);
      qx(q0, follow(pitch, tp, 15, 0.4) * DEG);
      qmul(e.q, e.q, q0);
    });
  }

  // ---- Stook's loose right sole ----
  if (info.rightSole && bones[info.rightSole.bone || "RightToeBase"]) {
    const S = info.rightSole, bone = bones[S.bone || "RightToeBase"], i = B[S.bone || "RightToeBase"];
    const flap = [0, 0];
    post.push(() => {
      const h = soleLow(rig, fk, 1, v0);
      const air = smoothstep(0.01 * rig.leg, 0.05 * rig.leg, h);
      // Opens through the swing, slaps shut on the heel strike (faster closing than opening).
      const target = Math.abs(S.swing ?? 20) * air;
      const a = follow(flap, target, target < flap[0] ? 45 : 16, target < flap[0] ? 1 : 0.5);
      qx(q0, clamp(a, 0, Math.abs(S.swing ?? 20)) * DEG);
      bone.quaternion.set(q0[0], q0[1], q0[2], q0[3]);
      qcopy(pose.q[i], q0);
    });
  }

  // ---- Pomp's lid-brows ----
  if (info.lids && has(...(info.lids.bones || []))) {
    const lids = info.lids.bones.map((n) => ex[n]);
    let blinkAt = 3, blinkT = 9;
    const hood = [0, 0], roll = [0, 0];
    for (const e of lids) e.mode = "drive";
    pre.push(() => {
      if (time >= blinkAt) {
        blinkT = 0;
        // A puppet's blink, and now and then he forgets for ten seconds.
        blinkAt = time + (rand() < 0.2 ? 9 + 2 * rand() : 2 + 4 * rand());
      }
      blinkT += dt;
      const blink = blinkT < 0.07 ? blinkT / 0.07 : clamp01(1 - (blinkT - 0.1) / 0.1);
      const ho = follow(hood, 12 * act[A.glare] + 10 * act[A.hunger] + 6 * act[A.hurt], 14, 0.8) + 50 * blink;
      const ro = follow(roll, 14 * act[A.glare] - 8 * act[A.hurt] - 4 * act[A.startle], 12, 0.8);
      for (let k = 0; k < lids.length; k++) {
        const e = lids[k], s = e.off[0] >= 0 ? 1 : -1;
        // + roll lowers the inner end (a flat glare), − lifts it (worry), mirrored for the right.
        qypr(e.q, 0, ho * DEG, s * ro * DEG);
      }
    });
  }

  // ---- Pomp's thirst: pupils and gem ----
  if (info.thirst) {
    const T = info.thirst, P = T.pupils, G = T.gem;
    const pupils = (P?.bones || []).map((n) => ex[n]).filter(Boolean);
    for (const e of pupils) {
      e.mode = "drive";
      e.moved = true;
    }
    const pr = linear(P?.rest || "#000000"), pt = linear(P?.thirst || "#e0343f"), gr = linear(G?.rest || "#000000"), gt = linear(G?.thirst || "#e0343f");
    const c = [0, 0, 0], h = [0, 0];
    const big = P?.scale?.[1] ?? 2.5;
    pre.push(() => {
      const k = follow(h, act[A.hunger], 7, 1);
      const s = lerp(1, big, k);
      for (let i = 0; i < pupils.length; i++) vset(pupils[i].scl, s, s, s);
      if (P?.channel) glowRGB(P.channel, mixRGB(c, pr, pt, k), 1, 1 + 0.6 * k);
      if (G?.channel) glowRGB(G.channel, mixRGB(c, gr, gt, k), 1, 1 + 0.8 * k);
    });
  }

  // ---- bellies: slosh, breathe, suck in, squash ----
  if (info.belly && ex[info.belly.bone || "Belly"]) {
    const Bl = info.belly, e = ex[Bl.bone || "Belly"];
    e.mode = "drive";
    e.moved = true;
    const parent = e.parent >= 0 ? e.parent : B.Spine;
    const hz = Bl.sloshHz ?? 2.2, zeta = Bl.sloshHz ? 0.3 : 0.22, w = TAU * hz;
    const reach = Bl.spring ?? 0.025;
    const lo = Bl.scale?.[0] ?? 0.9, hi = Bl.scale?.[1] ?? 1.1;
    const x = [0, 0, 0], v = [0, 0, 0], sq = [0, 0], suck = [0, 0];
    pre.push(() => {
      // The body's acceleration seen from the belly's parent bone throws it the other way.
      qmul(q0, rootRot, fk.rot[parent]);
      qrotInv(v0, q0, hipA);
      if (dt > 0) {
        const h = Math.min(dt, 0.1), n = Math.max(1, Math.ceil(h / (1 / 120))), k = h / n;
        for (let s = 0; s < n; s++) {
          for (let c = 0; c < 3; c++) {
            v[c] += (-w * w * x[c] - 2 * zeta * w * v[c] - 0.04 * v0[c] * (c === 1 ? 0.6 : 1)) * k;
            x[c] += v[c] * k;
            if (x[c] > reach || x[c] < -reach) {
              x[c] = clamp(x[c], -reach, reach);
              v[c] *= -0.3;
            }
          }
        }
        if (impactEdge) v[1] -= 0.35 * w * reach;
      }
      vset(e.pos, x[0] * 0.5, x[1], x[2]);
      const breath = Bl.breathe ? lerp(Bl.breathe[0], Bl.breathe[1], 0.5 - 0.5 * Math.cos((TAU * time) / (Bl.period || 4))) : 1;
      const squash = follow(sq, Math.max(act[A.impact], 0.6 * act[A.squat]), 16, 0.5);
      const s = follow(suck, act[A.rise], 10, 0.9);
      const xz = breath * lerp(1, hi, squash) * lerp(1, lo, s) * lerp(1, 1.04, act[A.hurt]);
      const yy = breath * lerp(1, 2 - hi + 0.02, squash) * lerp(1, lo, s) * lerp(1, Bl.hurtScaleY ?? 0.92, act[A.hurt]);
      vset(e.scl, xz, yy, xz);
    });
  }

  // ---- Pomp's collar and its wilted scroll ----
  if (info.collar) {
    const Cc = info.collar.Collar, Cs = info.collar.CollarScroll;
    if (Cc && ex.Collar) {
      const e = ex.Collar;
      const h = hinge(e, { stiffness: 20, damping: 0.45, gravity: 0, inertia: 0.25, lo: -12, hi: Cc.clap ?? 35, bounce: 0.2 }, Cc.axis || [1, 0, 0], [0, 1, 0.2], 0.15);
      e.moved = true;
      const tall = [1, 0];
      pre.push(() => {
        h.target = ((Cc.clap ?? 35) * act[A.hurt] - 8 * act[A.rise]) * DEG;
        const t = follow(tall, 1 + ((Cc.fullHeightScaleY ?? 1.4) - 1) * act[A.rise], 18, 0.45);
        vset(e.scl, 1, t, 1);
      });
    }
    if (Cs && ex.CollarScroll) {
      const h = hinge(ex.CollarScroll, { stiffness: 8, damping: 0.25, gravity: 0, inertia: 0.4, lo: -6, hi: Cs.flick ?? 80, bounce: 0.35 }, Cs.axis || [1, 0, 0], [0, 1, 0], 0.08);
      pre.push(() => {
        h.target = 0.95 * (Cs.flick ?? 80) * act[A.rise] * DEG;
        if (fussEdge) h.speed += 16;
      });
    }
  }

  // ---- capes swung out to show the lining ----
  if (info.cape) {
    for (const name of Object.keys(info.cape)) {
      const C = info.cape[name], e = ex[name];
      if (!e || !e.spring || !Array.isArray(C.axis)) continue;
      const out = C.out ? (C.out[0] + C.out[1]) / 2 : 50;
      const swing = [0, 0];
      e.pre = [0, 0, 0, 1];
      pre.push(() => {
        const a = follow(swing, out * act[A.air], 7, 0.6);
        qaxis(e.pre, C.axis[0], C.axis[1], C.axis[2], a * DEG);
      });
    }
  }

  // ---- trains ----
  const ground = { y: 0 };
  if (info.train) {
    const Tr = ex.Train, Tc = ex.TrainCurl;
    if (Tr?.spring) {
      Tr.spring.cfg = { ...Tr.spring.cfg, stiffness: 6, damping: 0.6, drag: 0.4, gravity: 0.6, limit: 80 };
      pre.push(() => {
        Tr.spring.floor = ground.y + 0.01 * scale;
      });
    }
    if (Tc) {
      const h = hinge(Tc, { stiffness: 5, damping: 0.55, gravity: 0, inertia: 0.6, lo: -40, hi: 50 }, info.train.TrainCurl?.axis || [1, 0, 0], [0, 0.2, -1], 0.12);
      pre.push(() => {
        h.target = (32 * (1 - gait) - 30 * glide) * DEG;
      });
    }
  }

  // ---- Woolgather's ears ----
  if (info.ears && ex.EarR) {
    const Er = info.ears.EarR || {}, El = info.ears.EarL || {}, eR = ex.EarR, eL = ex.EarL || null;
    eR.mode = "drive";
    if (eL) eL.mode = "drive";
    const pin = Er.pin || { pitch: -55, yaw: 35 }, swivel = Er.swivel ?? 40;
    const P = [0, 0], Y = [0, 0], S = [0, 0];
    let flickAt = 2, flickT = 9, flickYaw = 0;
    // EarR's angles over the last half second, for EarL to copy late.
    const N = 64, hist = new Float64Array(N * 4);
    let head = 0;
    const lagged = [0, 0, 0];
    const delay = El.delay ?? 0.15, mul = El.scale ?? 0.8;
    pre.push(() => {
      if (time >= flickAt || fussEdge) {
        flickT = 0;
        flickYaw = (rand() < 0.5 ? -1 : 1) * swivel * (fussEdge ? 0.3 + 0.3 * rand() : 0.4 + 0.5 * rand());
        if (time >= flickAt) flickAt = time + 2.5 + 4 * rand();
      }
      flickT += dt;
      const flick = flickT < 0.08 ? flickT / 0.08 : Math.max(0, 1 - (flickT - 0.25) / 0.15);
      const pinW = Math.max(act[A.hurt], 0.8 * run * (1 - glide)), prick = Math.max(act[A.startle], act[A.joy], act[A.lull]) * (1 - pinW);
      const p = follow(P, pin.pitch * pinW + 12 * prick, 20, 0.7);
      const y = follow(Y, pin.yaw * pinW + flickYaw * flick * (1 - pinW), 26, 0.6);
      const s = follow(S, 0, 20, 0.7);
      qypr(eR.q, y * DEG, p * DEG, s * DEG);
      // Remember, then copy late, smaller and mirrored.
      head = (head + 1) % N;
      hist[head * 4] = time; hist[head * 4 + 1] = p; hist[head * 4 + 2] = y; hist[head * 4 + 3] = s;
      lagged[0] = p; lagged[1] = y; lagged[2] = s;
      for (let k = 1; k < N; k++) {
        const j = ((head - k + N) % N) * 4;
        if (hist[j] <= time - delay || hist[j] === 0) {
          lagged[0] = hist[j + 1]; lagged[1] = hist[j + 2]; lagged[2] = hist[j + 3];
          break;
        }
      }
      if (eL) qypr(eL.q, -lagged[1] * mul * DEG, lagged[0] * mul * DEG, -lagged[2] * mul * DEG);
    });
  }

  // ---- tails ----
  if (info.tail && ex[info.tail.bone || "Tail"]?.spring) {
    const T = info.tail, e = ex[T.bone || "Tail"];
    e.pre = [0, 0, 0, 1];
    const L = [0, 0], W = [0, 0];
    pre.push(() => {
      const l = follow(L, (T.lift ?? 35) * Math.max(act[A.lull], 0.6 * act[A.joy]) + (T.tuck ?? -50) * act[A.hurt], 6, 0.8);
      const sweep = (T.sweep ?? 15) * act[A.hunger] * Math.sin(TAU * 0.35 * time) + (T.wag ?? 25) * act[A.joy] * Math.sin(TAU * 2.2 * time);
      const w = follow(W, clamp(sweep, -(T.wag ?? 25), T.wag ?? 25), 10, 0.7);
      qypr(e.pre, w * DEG, l * DEG, 0);
    });
  }

  // ---- skirts: the skirt and its bells, the hitched front, the hood's curl ----
  if (info.skirt) {
    const K = info.skirt;
    const sk = ex.Skirt;
    if (sk && sk.mode === "spring") {
      sk.spring = makeSpring({ stiffness: 11, damping: 0.4, drag: 0.12, gravity: 0.15, limit: K.Skirt?.lag ?? 12 }, sk.off, [0, -1, 0], 0.5 * rig.leg);
      sk.moved = true;
      const kick = [0, 0, 0], balloon = [0, 0];
      pre.push(() => {
        if (stepL || stepR) {
          // Each footfall swings the skirt and its bells to the other side.
          qrot(kick, rootRot, vset(v0, (stepL ? -1 : 1) * 0.55 * scale, 0, 0.25 * scale));
          for (let c = 0; c < 3; c++) sk.spring.v[c] += kick[c];
        }
        if (impactEdge) sk.spring.v[1] -= 0.8 * scale;
        // Wider in the air, and ballooning like a bell on the way down (the air pushing up under it).
        const fall = follow(balloon, act[A.air] * smoothstep(0.3, 2.5, -hipV[1]), 9, 0.7);
        const sy = lerp(1, K.Skirt?.squatScaleY ?? 0.7, act[A.squat]) * (1 - 0.12 * fall);
        const sxz = 1 + 0.15 * act[A.air] + 0.04 * act[A.squat] + 0.3 * fall;
        vset(sk.scl, sxz, sy, sxz);
      });
    }
    // The front panel, hitched (hitch channel): gathered in the mitt that holds it. The clips
    // put one mitt in front of the belt; the panel swings toward that mitt and is gathered (its
    // length squashed) to reach it, so the hem is always in the fist, never a board out in front.
    const sf = ex.SkirtFront;
    if (sf) {
      const h = hinge(sf, { stiffness: 7, damping: 0.25, gravity: 0.7, inertia: 1, lo: -85, hi: 15, bounce: 0.25 }, [1, 0, 0], [0, -1, 0.1], 0.4 * rig.leg);
      sf.moved = true;
      const panel = 0.76 * rig.leg; // belt to hem
      const gathered = [1, 0], joint = [0, 0, 0], held = [0, 0, 0];
      const HANDS = [B.LeftHand, B.RightHand];
      pre.push(() => {
        const k = act[A.hitch];
        let aim = 0, sy = 1, w = 0;
        if (k > 0) {
          // The panel's joint and the nearer mitt's middle, in the hips' frame.
          qrot(joint, fk.rot[B.Hips], sf.off);
          vset(joint, joint[0] + fk.pos[B.Hips][0], joint[1] + fk.pos[B.Hips][1], joint[2] + fk.pos[B.Hips][2]);
          let best = Infinity;
          for (let n = 0; n < 2; n++) {
            const hi = HANDS[n];
            vset(v1, fk.pos[hi][0] - fk.pos[hi - 1][0], fk.pos[hi][1] - fk.pos[hi - 1][1], fk.pos[hi][2] - fk.pos[hi - 1][2]);
            vnorm(v1, v1);
            vset(v1, fk.pos[hi][0] + v1[0] * 0.5 * rig.hand - joint[0], fk.pos[hi][1] + v1[1] * 0.5 * rig.hand - joint[1], fk.pos[hi][2] + v1[2] * 0.5 * rig.hand - joint[2]);
            qrotInv(v1, fk.rot[B.Hips], v1);
            const d = v1[0] * v1[0] + v1[1] * v1[1] + v1[2] * v1[2];
            if (d < best) {
              best = d;
              vcopy(held, v1);
            }
          }
          const yz = Math.sqrt(held[1] * held[1] + held[2] * held[2]);
          // Only a mitt in front of the panel holds it (not one out at the side or behind).
          w = k * (1 - smoothstep(0.3, 0.5, Math.abs(held[0]))) * smoothstep(0, 0.08, held[2]);
          aim = Math.atan2(-held[2], -held[1]);
          sy = clamp(yz / panel, 0.28, 1);
        }
        h.target = aim * w;
        h.cfg.stiffness = 7 + 40 * w;
        const g = follow(gathered, lerp(1, sy, w), 16, 0.9);
        vset(sf.scl, 1, g, 1);
        if (stepL || stepR) h.speed -= 2.2 * (1 - w);
        if (impactEdge) h.speed -= 4 * (1 - w);
      });
    }
    const hp = ex[K.HoodPoint?.bone || "HoodPoint"];
    if (hp) {
      const bob = K.HoodPoint?.bob ?? 8;
      const h = hinge(hp, { stiffness: 14, damping: 0.35, gravity: 0.3, inertia: 0.7, lo: -bob, hi: bob, bounce: 0.2 }, [1, 0, 0], [0, -1, 0], 0.12);
      pre.push(() => {
        if (stepL || stepR) h.speed += (stepL ? 1 : -1) * 1.4;
      });
    }
  }

  // ---- Old Agnes: a free pendulum on Woolgather's chest ----
  // She is sculpted resting on the belly `restContact` degrees forward of plumb, so gravity
  // keeps her against it (the back limit, angle 0, moved by the belly's slosh); each footfall
  // throws her forward off it (the left one harder) and she swings back and clonks, so every
  // step shows and every second one is heard.
  if (info.bell && ex[info.bell.bone || "Bell"]) {
    const Bb = info.bell, e = ex[Bb.bone || "Bell"];
    const hz = Bb.pendulumHz ?? 1.1, len = 9.81 / (TAU * hz) ** 2;
    const rc = (Bb.restContact ?? 25) * DEG;
    const h = hinge(e, { stiffness: 1.5, damping: 0.7, gravity: 1, inertia: 0.8, lo: -(Bb.forward ?? 70), hi: 0, bounce: 0.3 }, Bb.axis || [1, 0, 0], [0, -Math.cos(rc), Math.sin(rc)], len);
    const belly = ex[info.belly?.bone || "Belly"];
    let hits = 0;
    pre.push(() => {
      // (Kicked hard enough to swing about 30° in the walk: a 10 px bell must move to be seen.)
      if (stepL) h.speed -= 6;
      if (stepR) h.speed -= 4.5;
      if (impactEdge) h.speed -= 4.5;
      // The back limit is where she meets the belly, which moves.
      h.hi = -(belly ? belly.pos[2] / 0.03 : 0) * 8 * DEG;
      // A mitt over her holds her still.
      const hush = act[A.hush];
      if (hush > 0 && dt > 0) {
        const k = Math.exp(-dt * 40 * hush);
        h.speed *= k;
        h.angle *= lerp(1, k, hush);
      }
      if (h.hits !== hits) {
        events.clonks += h.hits - hits;
        hits = h.hits;
      }
    });
  }

  // ---- Woolgather's brow ----
  if (info.brow && ex[info.brow.bone || "Brow"]) {
    const Bw = info.brow, e = ex[Bw.bone || "Brow"];
    e.mode = "drive";
    const slits = Bw.slits ? (Bw.slits[0] + Bw.slits[1]) / 2 : 18;
    let blinkAt = 4, blinkT = 9;
    const P = [0, 0];
    pre.push(() => {
      if (time >= blinkAt) {
        blinkT = 0;
        blinkAt = time + 3 + 5 * rand();
      }
      blinkT += dt;
      const blink = blinkT < 0.08 ? blinkT / 0.08 : clamp01(1 - (blinkT - 0.12) / 0.12);
      const worry = Math.max(act[A.hurt], act[A.startle]) * (1 - act[A.lull]);
      const p = follow(P, (Bw.pitch?.[0] ?? -10) * worry + slits * act[A.lull] + 10 * act[A.hunger] * (1 - act[A.lull]), 12, 0.8);
      const shut = Bw.shut ?? 30;
      const pitch = clamp(p, Bw.pitch?.[0] ?? -10, shut) + (shut - clamp(p, Bw.pitch?.[0] ?? -10, shut)) * blink;
      const roll = (Bw.roll ?? 8) * Math.sin(TAU * 0.07 * time + 1) * (1 - gait) * (1 - act[A.lull]);
      qypr(e.q, 0, pitch * DEG, roll * DEG);
    });
  }

  // ---- the shadow's head: ahead of the real one, turning first ----
  const lookAt = { on: false, x: 0, y: 0, z: 0 };
  if (info.shadowHead && ex[info.shadowHead.bone || "ShadowHead"]) {
    const Sh = info.shadowHead, e = ex[Sh.bone || "ShadowHead"];
    e.mode = "drive";
    const lead = Sh.lead ?? 0.3;
    const prev = [0, 0, 0, 1], spin = [0, 0, 0];
    let live = false;
    const turn = [0, 0];
    resets.push(() => {
      live = false;
      turn[0] = turn[1] = 0;
    });
    pre.push(() => {
      const q = pose.q[B.Head];
      if (live && dt > 0) {
        // The head's turning speed (local, rad/s), smoothed, carried `lead` seconds on.
        qmulInv(q0, prev, q);
        if (q0[3] < 0) qset(q0, -q0[0], -q0[1], -q0[2], -q0[3]);
        const k = 1 - Math.exp(-dt * 10);
        for (let c = 0; c < 3; c++) spin[c] = lerp(spin[c], (2 * q0[c]) / dt, k);
      } else vset(spin, 0, 0, 0);
      qcopy(prev, q);
      live = true;
      const n = Math.sqrt(spin[0] * spin[0] + spin[1] * spin[1] + spin[2] * spin[2]) || 1;
      const ang = Math.min(0.7, n * lead);
      qaxis(q1, spin[0] / n, spin[1] / n, spin[2] / n, ang);
      qmul(e.q, q, q1);
      // Turned toward lookAt (in the neck's frame), up to 60°.
      let want = 0;
      if (lookAt.on) {
        jointWorld(v1, B.Neck);
        vset(v2, lookAt.x - v1[0], 0, lookAt.z - v1[2]);
        qmul(q2, rootRot, fk.rot[B.Neck]);
        qrotInv(v2, q2, v2);
        want = clamp(Math.atan2(v2[0], v2[2]), -60 * DEG, 60 * DEG);
      }
      const y = follow(turn, want, 6, 0.9);
      qaxis(q1, 0, 1, 0, y);
      qmul(e.q, q1, e.q);
    });
  }

  // ---- Woolgather's moods: eye colour and the halo ----
  if (info.moods && dress) {
    const M = info.moods, eyes = M.eyes || {}, halo = M.halo || {};
    const pair = (k, fallback) => (eyes[k] ? [linear(eyes[k][0]), eyes[k][1]] : fallback);
    const calm = pair("calm", [linear("#aebb58"), 0.9]), hungry = pair("hungry", calm), ashamed = pair("ashamed", calm), lull = pair("lull", calm);
    const c = [0, 0, 0], haloC = linear(halo.colour || "#f2ffb0");
    const H = [0, 0], S = [0, 0], Lw = [0, 0];
    pre.push(() => {
      const h = follow(H, act[A.hunger], 6, 1), s = follow(S, act[A.hurt], 10, 1), l = follow(Lw, act[A.lull], 6, 1);
      mixRGB(c, calm[0], hungry[0], h);
      mixRGB(c, c, ashamed[0], s);
      mixRGB(c, c, lull[0], l);
      const gain = lerp(lerp(lerp(calm[1], hungry[1], h), ashamed[1], s), lull[1], l);
      glowRGB(M.eyeChannel || "eyes", c, 1, gain);
      const on = Math.max((halo.stress ?? 1) * s, (halo.lull ?? 1) * l);
      glowRGB(M.haloChannel || "halo", haloC, l, on);
    });
  }

  // ---- props drawn from home to hand (and planted) ----
  const draws = [];
  if (dress) {
    const pole = info.pole, napkin = info.napkin;
    if (pole?.sockets && !pole.bo && dress.props?.pole) draws.push({ prop: "pole", home: pole.sockets.stowed, hand: pole.sockets.held, plant: !!pole.planted, foot: pole.foot || [0, -0.5, 0] });
    if (napkin?.socket && dress.props?.napkin) draws.push({ prop: "napkin", home: napkin.socket, hand: napkin.held, plant: false, foot: null });
    for (const d of draws) {
      Object.assign(d, { state: -1, pa: [0, 0, 0], ra: [0, 0, 0, 1], pb: [0, 0, 0], rb: [0, 0, 0, 1], pp: [0, 0, 0], rp: [0, 0, 0, 1], latched: false, pos: [0, 0, 0], rot: [0, 0, 0, 1] });
    }
  }
  const sockets = info.sockets || {};
  /** A socket's transform in the figure's own space (root frame), from the pose. */
  function socketXform(name, pos, rot) {
    const s = sockets[name];
    if (!s) return false;
    const i = B[s.bone];
    if (i !== undefined) {
      qrot(pos, fk.rot[i], s.position);
      vset(pos, fk.pos[i][0] + pos[0], fk.pos[i][1] + pos[1], fk.pos[i][2] + pos[2]);
      qmul(rot, fk.rot[i], s.quaternion);
      return true;
    }
    const e = ex[s.bone];
    if (!e) return false;
    // An extra bone: from its world transform back into the root's frame.
    vset(v0, (e.joint[0] - rootPos[0]) / scale, (e.joint[1] - rootPos[1]) / scale, (e.joint[2] - rootPos[2]) / scale);
    qrotInv(v0, rootRot, v0);
    qmulInv(q0, rootRot, e.world);
    qrot(pos, q0, s.position);
    vset(pos, v0[0] + pos[0], v0[1] + pos[1], v0[2] + pos[2]);
    qmul(rot, q0, s.quaternion);
    return true;
  }
  const X = [0, 0, 0], Y = [0, 1, 0], Z = [0, 0, 0];
  /** Where a held pole stands when planted: its foot on the ground under the hand, upright, hook toward the body. */
  function planted(d) {
    const hx = fk.pos[B.Hips][0], hz = fk.pos[B.Hips][2];
    const fx = d.pb[0], fz = d.pb[2];
    vset(Z, fx - hx, 0, fz - hz);
    const dist = Math.sqrt(Z[0] * Z[0] + Z[2] * Z[2]);
    if (dist < 1e-4) vset(Z, 0, 0, -1);
    else vset(Z, Z[0] / dist, 0, Z[2] / dist);
    // Lean the top toward the body (the hook comes to his back).
    const lean = clamp(Math.atan2(Math.max(0, dist - 0.1), 1.15), 0, 14 * DEG);
    vset(Y, -Z[0] * Math.sin(lean), Math.cos(lean), -Z[2] * Math.sin(lean));
    vnorm(Z, vset(Z, Z[0] * Math.cos(lean), Math.sin(lean), Z[2] * Math.cos(lean)));
    vcross(X, Y, Z);
    qbasis(d.rp, X, Y, Z);
    qrot(v1, d.rp, d.foot);
    vset(d.pp, fx - v1[0], -v1[1] + 0.005, fz - v1[2]);
  }
  // ---- the bo staff (info.pole.bo): slung, in one hand or two, planted, lying ----
  // Where it is comes from act draw (0 slung, 1 in the hand, 2 on the ground), grip (0 the right
  // fist alone .. 1 both hands: the staff on the line from the right fist to the left), hold (the
  // point the right fist holds: 0 the rear grip .. 1 the front grip, which is where he takes it
  // from the sling over his shoulder) and the view's acting.post / postLie (where the sim's staff
  // stands or lies, root space; its y is not used: the ground is acting.ground).
  //   slung   the stowed socket on the chest, turned back about its upper loop against
  //           (1 − pitchFollow) of the chest's pitch from the idle's (staff.js slingPitch), plus a
  //           cone spring (≤ bo.spring°) from the body's acceleration
  //   hand    the held socket (grip 0), or the line between the fists (grip 1); never below the ground
  //   ground  planted: its foot at acting.post (else where he set it down, plantBehind behind
  //           him, latched in the world), sunk plantDepth, plumb, the hook toward him; lying
  //           (postLie 1): flat along his facing, its foot at acting.post, on its widest side
  // The ways between: slung → hand only when a clip's draw rises with the right fist on the
  // staff where it hangs (the draw, and the stow back, carry it in the fist: the sling's turn up
  // to draw 0.25, then a slerp to the hand's at 1); hand → ground travels from the fist to the
  // post as draw goes 1 → 2 (thunks + 1 at 2); ground → hand when draw falls from 2 with the
  // fist near the shaft. Anything else between slung and the ground is a latch: it switches at
  // once (when the post is set or cleared, or draw crosses 1), never through the hand. A draw
  // whose fist misses the sling (out of a run or a landing) brings the staff to the fist once
  // draw reaches 0.5 (over 0.08–0.2 s, by the distance); lying down falls over 0.3 s. A cut (a
  // still pose, or draw jumping ≥ 0.5 in one step) puts it where draw says.
  const where = { post: false, at: [0, 0, 0], lie: 0, alert: 0 };
  const staff = { state: -1, pos: [0, 0, 0], rot: [0, 0, 0, 1] };
  const bo = dress && info.pole?.bo && dress.props?.pole && sockets[info.pole.sockets?.stowed] && sockets[info.pole.sockets?.held] ? info.pole.bo : null;
  if (bo) {
    const SLUNG = 0, HAND = 1, GROUND = 2;
    const P = info.pole, stowName = P.sockets.stowed, held = sockets[P.sockets.held], hb = B[held.bone];
    const rear = bo.grips?.rear ?? STAFF.grips.rear, front = bo.grips?.front ?? STAFF.grips.front;
    const foot = P.foot || [0, -rear, 0], tip = P.tip || [0, STAFF.length - rear, 0];
    const radius = bo.radius ?? STAFF.radius, depth = bo.plantDepth ?? STAFF.plantDepth, behind = bo.plantBehind ?? STAFF.plantBehind;
    const pivotY = foot[1] + (bo.pivot ?? STAFF.stow.pivot), pf = bo.pitchFollow ?? STAFF.stow.pitchFollow, cone = (bo.spring ?? STAFF.stow.spring) * DEG;
    const heldL = [-held.position[0], held.position[1], held.position[2]];
    // How far below its axis the lying staff's lowest point is (its own meshes, widest side down).
    let lieDrop = radius;
    for (const c of dress.props.pole.children || []) {
      const a = !c.userData?.prop && c.geometry?.attributes?.position;
      if (a) for (let i = 0; i < a.count; i++) lieDrop = Math.max(lieDrop, a.getX(i) + (c.position?.x || 0));
    }
    const chestPitch = (f) => {
      qrot(v0, f.rot[B.Spine2], vset(v1, 0, 1, 0));
      return Math.atan2(v0[2], v0[1]);
    };
    // The chest's rest pitch: the idle's mean (the stow was fitted to it).
    let restPitch = 0;
    if (clips.get?.("idle")) {
      const n = 48, f = makeFK(), p = makePose(), dur = clips.get("idle").duration || 2;
      for (let k = 0; k < n; k++) restPitch += chestPitch(poseFK(rig, clips.sample("idle", (dur * k) / n, p), f)) / n;
    } else restPitch = 18.2 * DEG;
    let state = -1, dWas = 0, from = 2, toGround = false, back = false, lieWas = false, postWas = false, gr = 0;
    let blendT = 0, blendDur = 0;
    const gP = [0, 0, 0], gQ = [0, 0, 0, 1]; // the ground transform, latched in the world
    const bP = [0, 0, 0], bQ = [0, 0, 0, 1]; // a blend's start, in the world
    const sP = [0, 0, 0], sQ = [0, 0, 0, 1], hP = [0, 0, 0], hQ = [0, 0, 0, 1], tP = [0, 0, 0], tQ = [0, 0, 0, 1];
    const gR = [0, 0, 0], gL = [0, 0, 0], ax = [0, 0, 0], ay = [0, 0, 0], az = [0, 0, 0], w0 = [0, 0, 0], w1 = [0, 0, 0], qa = [0, 0, 0, 1];
    const sx = [0, 0], sz = [0, 0];
    const out = staff.pos, outQ = staff.rot;
    /** p (root) → world, into o. */
    const toWorldP = (o, p) => {
      qrot(o, rootRot, p);
      return vset(o, rootPos[0] + o[0] * scale, rootPos[1] + o[1] * scale, rootPos[2] + o[2] * scale);
    };
    const toRootP = (o, p) => qrotInv(o, rootRot, vset(o, (p[0] - rootPos[0]) / scale, (p[1] - rootPos[1]) / scale, (p[2] - rootPos[2]) / scale));
    /** The slung transform (sP, sQ). */
    function slung() {
      socketXform(stowName, sP, sQ);
      const a = slingPitch(chestPitch(fk), restPitch, pf);
      // The spring: the top lags the body's acceleration (root space), within a cone.
      qrotInv(v2, rootRot, hipA);
      let wx = follow(sx, clamp(-0.5 * DEG * v2[2], -cone, cone), 9, 0.3), wz = follow(sz, clamp(0.5 * DEG * v2[0], -cone, cone), 9, 0.3);
      const m = Math.sqrt(wx * wx + wz * wz);
      if (m > cone) {
        wx *= cone / m;
        wz *= cone / m;
      }
      qx(q0, a + wx);
      qmul(q0, qaxis(q1, 0, 0, 1, wz), q0);
      // About the pivot (the upper loop), in the root's frame.
      qrot(v0, sQ, vset(v1, 0, pivotY, 0));
      vset(v1, -v0[0], -v0[1], -v0[2]);
      qrot(v1, q0, v1);
      vset(sP, sP[0] + v0[0] + v1[0], sP[1] + v0[1] + v1[1], sP[2] + v0[2] + v1[2]);
      qmul(sQ, q0, sQ);
    }
    /** The right fist's grip point (gR) and the left's (gL). */
    function fists() {
      const R = fk.rot[hb], L = fk.rot[B.LeftHand];
      qrot(gR, R, held.position);
      vset(gR, fk.pos[hb][0] + gR[0], fk.pos[hb][1] + gR[1], fk.pos[hb][2] + gR[2]);
      qrot(gL, L, heldL);
      vset(gL, fk.pos[B.LeftHand][0] + gL[0], fk.pos[B.LeftHand][1] + gL[1], fk.pos[B.LeftHand][2] + gL[2]);
    }
    /** Turn (q, p) about the point `at` so that neither end of the staff is below the ground. */
    function aboveGround(p, q, at) {
      const gy = gr + radius;
      for (let e = 0; e < 2; e++) {
        qrot(v0, q, e ? tip : foot);
        const ex = p[0] + v0[0] - at[0], ey = p[1] + v0[1] - at[1], ez = p[2] + v0[2] - at[2];
        if (at[1] + ey >= gy) continue;
        const L = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (L < 1e-4) continue;
        const ny = clamp(gy - at[1], -L, L), h = Math.sqrt(ex * ex + ez * ez), hn = Math.sqrt(L * L - ny * ny);
        vset(w0, ex / L, ey / L, ez / L);
        if (h > 1e-6) vset(w1, (ex / h) * (hn / L), ny / L, (ez / h) * (hn / L));
        else vset(w1, hn / L, ny / L, 0);
        qarc(qa, w0, w1);
        qmul(q, qa, q);
        qrot(v0, qa, vset(v0, p[0] - at[0], p[1] - at[1], p[2] - at[2]));
        vset(p, at[0] + v0[0], at[1] + v0[1], at[2] + v0[2]);
      }
    }
    /** The hand transform (hP, hQ): the held socket, slerped by grip to the line between the fists. */
    function inHand(grip, hold) {
      fists();
      qmul(hQ, fk.rot[hb], held.quaternion);
      if (grip > 0.001) {
        vset(ay, gL[0] - gR[0], gL[1] - gR[1], gL[2] - gR[2]);
        if (vlen(ay) > 0.05) {
          vnorm(ay, ay);
          qrot(az, hQ, vset(v1, 0, 0, 1));
          vreject(az, az, ay);
          if (vlen(az) > 1e-3) {
            vnorm(az, az);
            vcross(ax, ay, az);
            qbasis(q0, ax, ay, az);
            qslerp(hQ, hQ, q0, grip);
          }
        }
      }
      carried(hP, hQ, hold);
      aboveGround(hP, hQ, gR);
    }
    /** The origin when the right fist holds it at `hold` (0 rear grip .. 1 front) with the turn q. */
    function carried(p, q, hold) {
      qrot(v0, q, vset(v1, 0, lerp(rear, front, hold) - rear, 0));
      return vset(p, gR[0] - v0[0], gR[1] - v0[1], gR[2] - v0[2]);
    }
    /** The ground spot's turn and place, latched in the world (gQ, gP): planted or lying. */
    function latchGround(lie) {
      // Where its foot goes (root space): the post, else beside or behind him.
      const fx = where.post ? where.at[0] : 0, fz = where.post ? where.at[2] : lie ? 0.35 : -behind;
      if (lie) {
        vset(ax, 0, -1, 0);
        vset(ay, 0, 0, 1);
      } else {
        vset(ay, 0, 1, 0);
        // The hook (−z) toward him.
        vset(az, fx - fk.pos[B.Hips][0], 0, fz - fk.pos[B.Hips][2]);
        if (vlen(az) < 0.03) vset(az, 0, 0, -1);
        vnorm(az, az);
        vcross(ax, ay, az);
      }
      vcross(az, ax, ay);
      qbasis(tQ, ax, ay, az);
      groundAt(tP, tQ, fx, fz, lie);
      toWorldP(gP, tP);
      qmul(gQ, rootRot, tQ);
      lieWas = lie;
    }
    /** The origin that puts the foot at (fx, fz) on the ground: sunk upright, or lying on its side. */
    function groundAt(p, q, fx, fz, lie) {
      qrot(v0, q, foot);
      return vset(p, fx - v0[0], lie ? gr + lieDrop : gr - depth - v0[1], fz - v0[2]);
    }
    /** The ground target (tP, tQ): at the post when there is one, else where it was latched. */
    function onGround() {
      qmulInv(tQ, rootRot, gQ);
      if (where.post) groundAt(tP, tQ, where.at[0], where.at[2], lieWas);
      else toRootP(tP, gP);
    }
    function blend(dur) {
      toWorldP(bP, out);
      qmul(bQ, rootRot, outQ);
      blendT = 0;
      blendDur = dur;
    }
    /** How far the right fist's grip point is from the staff's shaft (its transform p, q). */
    function fistOff(p, q) {
      qrotInv(v0, q, vset(v0, gR[0] - p[0], gR[1] - p[1], gR[2] - p[2]));
      const s = clamp(v0[1], foot[1], tip[1]);
      return Math.sqrt(v0[0] * v0[0] + (v0[1] - s) * (v0[1] - s) + v0[2] * v0[2]);
    }
    post.push(() => {
      const d = clamp(act[A.draw], 0, 2), grip = clamp01(act[A.grip]), hold = clamp(act[A.hold], 0, 2);
      const lie = where.post && where.lie > 0.5;
      gr = (ground.y - rootPos[1]) / scale;
      // ---- where it goes ----
      if (!(dt > 0) || state < 0 || Math.abs(d - dWas) >= 0.5) {
        // A cut: straight where draw says.
        blendDur = 0;
        toGround = back = false;
        if (where.post || d >= 1.5) {
          // Cut into the ground from the sling or the hand (not set there at the start): a thunk.
          if (state >= 0 && state !== GROUND && dt > 0 && !lie) events.thunks++;
          state = GROUND;
          latchGround(lie);
        } else state = d >= 0.5 ? HAND : SLUNG;
      } else if (state === SLUNG) {
        if (where.post) {
          // The sim put it in the ground (or dropped it) without a hand phase: the latch.
          state = GROUND;
          latchGround(lie);
          if (lie) blend(0.3);
          else events.thunks++;
        } else if (d > 0.001 && d <= 1.5) {
          // A draw: once the right fist is on the staff where it hangs. If it misses the sling (a
          // draw out of a run, the hand still on its way down from the hat; out of a landing's
          // squash), the staff comes to the fist once the clip is half drawn, quicker the nearer
          // it is: the jab that follows never goes out empty-handed.
          slung();
          fists();
          qrot(v0, sQ, vset(v1, 0, lerp(rear, front, hold) - rear, 0));
          const ox = sP[0] + v0[0] - gR[0], oy = sP[1] + v0[1] - gR[1], oz = sP[2] + v0[2] - gR[2];
          const off = ox * ox + oy * oy + oz * oz;
          if (off < 0.15 * 0.15) {
            state = HAND;
            blend(0.08);
          } else if (d >= 0.5) {
            state = HAND;
            blend(clamp(Math.sqrt(off) / 4, 0.08, 0.2));
          }
        }
      } else if (state === HAND) {
        if (lie) {
          state = GROUND;
          latchGround(true);
          blend(0.3);
        } else if (d > 1.0005) {
          if (!toGround) {
            toGround = true;
            from = Math.min(1.9, Math.max(1, dWas));
            latchGround(false);
          }
          if (d >= 1.999) {
            state = GROUND;
            toGround = false;
            events.thunks++;
          }
        } else {
          toGround = false;
          if (d <= 0.001) state = SLUNG;
        }
      } else if (state === GROUND) {
        if (where.post) {
          back = false;
          if (lie !== lieWas || !postWas) {
            // Set again where the sim says (or it fell over): settle there.
            const was = lieWas;
            latchGround(lie);
            blend(lie && !was ? 0.3 : 0.12);
          }
        } else if (postWas) {
          // The sim took it off the ground: keep it where it was, until the clip moves it.
          toWorldP(gP, out);
          qmul(gQ, rootRot, outQ);
          from = d;
          back = false;
        }
        if (!where.post) {
          if (d < 1.999 && !back && from > d + 1e-4 && from > 1.0005) {
            // Leaving the ground: into the hand when the fist is on the shaft.
            inHand(grip, hold);
            onGround();
            if (fistOff(tP, tQ) < 0.35) back = true;
          }
          if (d >= 1.999) from = 2;
          if (back && d <= 1.0005) {
            state = HAND;
            back = false;
          } else if (!back && d <= 1.0005) {
            // The latch: straight to where draw says (a pull too fast for the fist to stay on it
            // blends into the hand).
            if (d < 0.5) state = SLUNG;
            else {
              state = HAND;
              blend(0.15);
            }
          }
        }
      }
      // ---- the transform ----
      if (state === SLUNG) {
        slung();
        vcopy(out, sP);
        qcopy(outQ, sQ);
      } else if (state === HAND) {
        inHand(grip, hold);
        if (toGround) {
          onGround();
          const w = smooth((d - from) / (2 - from));
          vset(out, lerp(hP[0], tP[0], w), lerp(hP[1], tP[1], w), lerp(hP[2], tP[2], w));
          qslerp(outQ, hQ, tQ, w);
        } else if (d < 0.999) {
          // Drawn from (or stowed into) the sling, carried in the fist.
          slung();
          qslerp(outQ, sQ, hQ, smooth((d - 0.25) / 0.75));
          carried(out, outQ, hold);
          const w = smooth(d / 0.1);
          vset(out, lerp(sP[0], out[0], w), lerp(sP[1], out[1], w), lerp(sP[2], out[2], w));
          qslerp(outQ, sQ, outQ, w);
        } else {
          vcopy(out, hP);
          qcopy(outQ, hQ);
        }
      } else {
        onGround();
        if (back) {
          inHand(grip, hold);
          const w = smooth((from - d) / (from - 1));
          vset(out, lerp(tP[0], hP[0], w), lerp(tP[1], hP[1], w), lerp(tP[2], hP[2], w));
          qslerp(outQ, tQ, hQ, w);
        } else {
          vcopy(out, tP);
          qcopy(outQ, tQ);
        }
      }
      if (blendT < blendDur) {
        const w = smooth(blendT / blendDur);
        toRootP(v2, bP);
        qmulInv(q2, rootRot, bQ);
        vset(out, lerp(v2[0], out[0], w), lerp(v2[1], out[1], w), lerp(v2[2], out[2], w));
        qslerp(outQ, q2, outQ, w);
        blendT += dt;
      }
      // Pulled out (on its way to the hand) it is in the hand already.
      staff.state = state === GROUND && back && d < 1.999 ? HAND : state;
      dress.placeProp("pole", out, outQ);
      dWas = d;
      postWas = where.post;
    });
    resets.push(() => {
      state = -1;
      sx[0] = sx[1] = sz[0] = sz[1] = 0;
    });
  }

  // ---- the Unburied's pips: how aware they are (info.alertEyes) ----
  // act alert (or acting.alert, which the view sets: 0 unaware .. 1 hunting; the larger counts)
  // runs the pips through the info's colours and gains; blinded (act dark) the gain falls to `blind`.
  if (info.alertEyes?.channels?.length && info.alertEyes.colours?.length) {
    const E = info.alertEyes, cols = E.colours.map(linear), n = cols.length, gains = E.gains || [], chans = E.channels;
    const col = [0, 0, 0];
    pre.push(() => {
      const a = clamp01(Math.max(act[A.alert], where.alert)) * (n - 1), i = Math.min(Math.max(0, n - 2), Math.floor(a)), t = n > 1 ? a - i : 0;
      mixRGB(col, cols[i], cols[Math.min(n - 1, i + 1)], t);
      const g = lerp(lerp(gains[i] ?? 1, gains[Math.min(n - 1, i + 1)] ?? 1, t), E.blind ?? 0.1, clamp01(act[A.dark]));
      for (let k = 0; k < chans.length; k++) glowRGB(chans[k], col, 1, g);
    });
  }

  if (draws.length) {
    post.push(() => {
      for (let k = 0; k < draws.length; k++) {
        const d = draws[k];
        const at = clamp(act[A.draw], 0, d.plant ? 2 : 1);
        if (at <= 0.001) {
          if (d.state !== 0) dress.attach(d.prop, d.home);
          d.state = 0;
          d.latched = false;
          continue;
        }
        if (Math.abs(at - 1) <= 0.001 && !d.plant) {
          if (d.state !== 1) dress.attach(d.prop, d.hand);
          d.state = 1;
          d.latched = false;
          continue;
        }
        // A prop that gets planted (the pole) is carried upright: the grip in the hand but the
        // shaft kept at its stowed lean, so it slides up out of its loop and down behind him
        // instead of swinging along the forearm through his waist and hat.
        socketXform(d.home, d.pa, d.ra);
        socketXform(d.hand, d.pb, d.rb);
        if (d.plant) qcopy(d.rb, d.ra);
        if (at <= 1) {
          if (d.plant) d.latched = false;
          vset(d.pos, lerp(d.pa[0], d.pb[0], at), lerp(d.pa[1], d.pb[1], at), lerp(d.pa[2], d.pb[2], at));
          qslerp(d.rot, d.ra, d.rb, at);
        } else {
          if (!d.latched) planted(d);
          if (at >= 1.999) d.latched = true;
          const t = at - 1;
          vset(d.pos, lerp(d.pb[0], d.pp[0], t), lerp(d.pb[1], d.pp[1], t), lerp(d.pb[2], d.pp[2], t));
          qslerp(d.rot, d.rb, d.rp, t);
        }
        dress.placeProp(d.prop, d.pos, d.rot);
        d.state = 2;
      }
    });
  }

  // ---- a prop held in the hand like a sceptre (Pomp's ladle) ----
  if (info.ladle?.uprightHand && bones[info.ladle.hand || "RightHand"]) {
    const Ld = info.ladle, i = B[Ld.hand || "RightHand"], bone = bones[Ld.hand || "RightHand"];
    // Bowl-up, the fist where the arm puts it (at the shelf), the shaft sloped forward and out.
    // (Held upright from there, as sculpted, it stood level with his eyes, and in profile it read
    // as a lorgnette.) From `uprightHand`, tipped `back` degrees in the figure's side plane
    // (negative: forward; default −50), then leant `out` degrees more away from his side
    // (default 16: from the front the bowl stands out beside him, not in front of his belly).
    const side = (Ld.hand || "RightHand").startsWith("Left") ? -1 : 1;
    const up = qmul([0, 0, 0, 1], qaxis([0, 0, 0, 1], 0, 0, 1, side * (Ld.out ?? 16) * DEG), qmul([0, 0, 0, 1], qx([0, 0, 0, 1], -(Ld.back ?? -50) * DEG), qnorm([0, 0, 0, 1], Ld.uprightHand)));
    // Turned `turn` degrees (default 90) about the shaft (hand +z tipped `tilt` toward +y), so
    // the bowl's mouth faces ahead of him and the camera sees its rim, not the red glaze inside.
    const tl = (Ld.tilt ?? 15) * DEG;
    qmul(up, up, qaxis([0, 0, 0, 1], 0, Math.sin(tl), Math.cos(tl), (Ld.turn ?? 90) * DEG));
    // The ladle stays off his face, whatever the arm does (the shelf, the jump's arms, the claps,
    // the hurt): the bowl's top never rises above his chin (the head's lowest point as posed,
    // from figure.head, the head measured from the model) less `faceClear` m (default 0.03), nor
    // (without a measured head) to `clear` m (default 0.09) under the lower pupil of
    // info.thirst's pupil bones. With the fist at the shelf under his chin, the whole ladle (fist,
    // shaft and bowl) is then below his chin line: in profile, the view the game is played in, it
    // never crosses his mouth (tipped flat across it, it read as a pipe in his mouth) and the
    // bowl never rides at his lips (it read as sipping). When the fist comes up beside his face,
    // the bowl goes down below his chin, out at his side, like a sceptre lowered. The hand turns
    // it down in its own upright plane (the nominal lean's when it would stand straight up), the
    // least that keeps it there, and at most to `lowest` degrees below level (default 70). The
    // bowl's middle in the prop's frame (from its grip, y up the shaft, z the way the bowl opens)
    // is `bowlAt` (default: `bowl` m, 0.055, down from its top, `bowlTop − fist[1]` up the shaft
    // tipped `tilt`, and 1.8 cm toward its mouth); the prop sits on the hand at its socket.
    const sock = info.sockets?.[Ld.socket || "ladle"] || {};
    const grip = sock.position || [0, 0, 0], sq = qnorm([0, 0, 0, 1], sock.quaternion || [0, 0, 0, 1]);
    const bowlR = Ld.bowl ?? 0.055, clear = Ld.clear ?? 0.09, faceGap = Ld.faceClear ?? 0.03, lowest = Math.sin((Ld.lowest ?? 70) * DEG);
    const reach = Ld.bowlTop !== undefined && Ld.fist ? (Ld.bowlTop - Ld.fist[1]) / Math.cos(tl) : 0.45;
    // The bowl's middle from the wrist (the hand bone's joint), in the hand's frame.
    const bowl = qrot([0, 0, 0], sq, Ld.bowlAt || [0, reach - bowlR, 0.018]);
    vset(bowl, bowl[0] + grip[0], bowl[1] + grip[1], bowl[2] + grip[2]);
    const len = Math.hypot(bowl[0], bowl[1], bowl[2]);
    const eyes = (info.thirst?.pupils?.bones || []).map((n) => ex[n]).filter((e) => e && e.parent === B.Head);
    // The head's lowest points (the chin, and the snout, which a head thrown back may put lower).
    const hd = figure.head, chin = hd ? [hd.low, hd.front] : [];
    const lean = qrot([0, 0, 0], up, bowl); // the nominal heading, for a fist raised straight up
    const u = [0, 0, 0], tip = [0, 0, 0, 1];
    const drop = vnorm([0, 0, 0], [-side * 0.45, -0.85, 0.3]); // lowered to his side
    post.push(() => {
      const w = clamp01(act[A.hold]);
      if (w <= 0 && !eyes.length && !chin.length) return;
      // The hand's turn in the figure's space is `up`, whatever the arm does.
      qmulInv(q0, fk.rot[i - 1], up);
      qslerp(q0, pose.q[i], q0, w);
      qmul(q1, fk.rot[i - 1], q0);
      let top = Infinity;
      if (chin.length) {
        for (let n = 0; n < chin.length; n++) top = Math.min(top, fk.pos[B.Head][1] + qrot(v0, fk.rot[B.Head], chin[n])[1] - faceGap);
      } else {
        for (let n = 0; n < eyes.length; n++) top = Math.min(top, fk.pos[B.Head][1] + qrot(v0, fk.rot[B.Head], eyes[n].off)[1] - clear);
      }
      // The bowl's middle from the wrist (u); its top is bowlR above the middle.
      qrot(u, q1, bowl);
      const most = top - bowlR - fk.pos[i][1];
      // How far the fist has come up past his chin line (0 below it, 1 a hand above it).
      const high = top < Infinity ? smoothstep(-0.06, 0.04, fk.pos[i][1] + qrot(v0, q1, grip)[1] - top) : 0;
      if (u[1] > most || high > 0) {
        vset(v1, u[0] / len, u[1] / len, u[2] / len);
        if (u[1] > most) {
          const c = Math.max(most / len, -lowest), h = Math.sqrt(u[0] * u[0] + u[2] * u[2]);
          let hx = u[0], hz = u[2];
          if (h < 0.05 * len) {
            hx = lean[0];
            hz = lean[2];
          }
          const r = Math.sqrt(Math.max(0, 1 - c * c)) / (Math.sqrt(hx * hx + hz * hz) || 1);
          vset(v1, hx * r, c, hz * r);
        }
        // A fist beside his face lowers it to his side: down, out and a little forward.
        if (high > 0) vnorm(v1, vset(v1, lerp(v1[0], drop[0], high), lerp(v1[1], drop[1], high), lerp(v1[2], drop[2], high)));
        vset(u, u[0] / len, u[1] / len, u[2] / len);
        qarc(tip, u, v1);
        qmul(q1, tip, q1);
        qmulInv(q0, fk.rot[i - 1], q1);
      }
      qcopy(pose.q[i], q0);
      qcopy(fk.rot[i], q1);
      bone.quaternion.set(q0[0], q0[1], q0[2], q0[3]);
    });
  }

  if (!pre.length && !post.length) return null;

  // The head's lift is measured from where it looks in the standing pose.
  {
    const f = poseFK(rig, clips.sample("idle", 0, makePose()), makeFK());
    qrot(v0, f.rot[B.Head], vset(v1, 0, 0, 1));
    elev0 = Math.asin(clamp(v0[1], -1, 1)) / DEG;
  }

  const api = {
    /** 0..1: the character's health (Stook's flame is his health bar). */
    get health() {
      return health.value;
    },
    set health(v) {
      health.value = v;
    },
    /** A world point the character's shadow head turns to first (null: none). */
    lookAt(p) {
      lookAt.on = !!p;
      if (p) {
        lookAt.x = p.x ?? p[0];
        lookAt.y = p.y ?? p[1];
        lookAt.z = p.z ?? p[2];
      }
    },
    /** The ground's world height (trains drag on it). */
    get ground() {
      return ground.y;
    },
    set ground(y) {
      ground.y = y;
    },
    /** Counters for a sound layer: footfalls, the bell's clonks, the jaw's clacks, the staff's thunks into the ground and the attacks' swishes. */
    events,
    /** How far the head is lifted (or thrown back) from standing (degrees), as the jaw's gate sees it. */
    get lift() {
      return lift;
    },
    /** Props being drawn ({ prop, home, hand, state }). */
    draws,
    /**
     * Where the sim's staff stands or lies (root space [x, y, z], written each frame by the view;
     * y is not used: the ground is acting.ground), or null while it is on him. Copied.
     */
    get post() {
      return where.post ? where.at : null;
    },
    set post(p) {
      where.post = !!p;
      if (p) vset(where.at, p[0], p[1], p[2]);
    },
    /** 1: the staff at acting.post lies flat (dropped: the heap); 0: it stands planted. */
    get postLie() {
      return where.lie;
    },
    set postLie(v) {
      where.lie = v;
    },
    /** 0..1: how aware an Unburied is (its pips; the larger of this and the clips' act alert). */
    get alert() {
      return where.alert;
    },
    set alert(v) {
      where.alert = v;
    },
    /** The bo staff as placed this step: { state: 0 slung, 1 in hand, 2 on the ground (−1 none yet), pos, rot } (root space). */
    staff,
    /** The animator's marks: an attack's active start is a swish. */
    onMark(mark) {
      if (mark === "active") events.swishes++;
    },
    /**
     * Forget the motion so far (the figure was put somewhere else at once: anim.reset() calls
     * this): the body's speed, the feet, the hat's own turn, the shadow head's lead, and lookAt
     * (whoever placed it sets it again if it still wants one).
     */
    reset() {
      hipLive = false;
      down[0] = down[1] = true;
      lookAt.on = false;
      for (let i = 0; i < resets.length; i++) resets[i]();
    },
    /** Before the extra bones: read the pose, set every controller's targets. */
    update(c) {
      dt = c.dt > 0 ? c.dt : 0;
      time += dt;
      pose = c.pose;
      act = pose.act;
      fk = c.fk;
      vcopy(rootPos, c.rootPos);
      qcopy(rootRot, c.rootRot);
      scale = c.scale || 1;
      run = c.run;
      gait = c.gait;
      glide = c.glide;
      phase = c.phase;
      // The head's lift above its standing elevation.
      qrot(v0, fk.rot[B.Head], vset(v1, 0, 0, 1));
      lift = Math.asin(clamp(v0[1], -1, 1)) / DEG - elev0;
      // Footfalls (with some hysteresis), skipped in a glide.
      stepL = stepR = false;
      for (let s = 0; s < 2; s++) {
        const h = soleLow(rig, fk, s, v2);
        if (down[s] && h > 0.04 * rig.leg) down[s] = false;
        else if (!down[s] && h < 0.012 * rig.leg) {
          down[s] = true;
          if (dt > 0 && glide < 0.5) {
            if (s === 0) stepL = true;
            else stepR = true;
            events.steps++;
          }
        }
      }
      impactEdge = act[A.impact] > 0.3 && impactWas <= 0.3;
      impactWas = act[A.impact];
      fussEdge = act[A.fuss] > 0.5 && fussWas <= 0.5;
      fussWas = act[A.fuss];
      // The body's speed and acceleration (world).
      jointWorld(v1, B.Hips);
      if (hipLive && dt > 0) {
        const k = 1 - Math.exp(-dt * 20);
        for (let i = 0; i < 3; i++) {
          const v = (v1[i] - hipW[i]) / dt;
          hipA[i] = lerp(hipA[i], (v - hipV[i]) / dt, k);
          hipV[i] = v;
        }
      } else {
        vset(hipV, 0, 0, 0);
        vset(hipA, 0, 0, 0);
      }
      hipLive = true;
      vcopy(hipW, v1);
      speed = lerp(speed, Math.sqrt(hipV[0] * hipV[0] + hipV[2] * hipV[2]), dt > 0 ? 1 - Math.exp(-dt * 6) : 1);
      for (let i = 0; i < pre.length; i++) pre[i]();
    },
    /** After the extra bones: rig bone overrides and props. */
    after() {
      for (let i = 0; i < post.length; i++) post[i]();
    },
  };
  return api;
}
