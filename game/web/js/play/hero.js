// Stook in play (design.md §4–5, §2.6): one state machine stepped once per fixed step. It moves
// him, reads the buffered input, runs every move's frame data from play/frames.js, keeps where
// the staff is (hero.staff: SLUNG, HAND, PLANTED, DROPPED, plus staffX/staffZ off his body), his
// flame (health), his light and noise for the zombies, the hide (plant, climb, hook, posted, the
// ways off the post) and the Strike charge, lamps, the gate, the grab mash, the heap and relight.
//
//   HSTATE, STAFF_AT                        state and staff ids (small ints)
//   createHero(level, numbers) → hero
//   stepHero(hero, input, sim, dt)          one step (the sim skips it while hero.frozen > 0, but
//                                           calls takeInput so presses in the hit stop are buffered)
//   heroPresentation(hero, out)             the clip and carry the view plays (reused object)
//   damageHero, hitHero, knockHero, grabHero, releaseGrab   used by combat.js and the brain
//
// Allocation-free per step. Pure: imports only play/ modules, runs in node.

import { HERO_FRAMES as HF, HERO_TIMERS as HT } from "./frames.js";
import { HIT } from "./weapons.js";

/** Hero states. */
export const HSTATE = {
  IDLE: 0, MOVE: 1, AIR: 2, DRAW: 3, STOW: 4, ATTACK: 5, PIN: 6, DODGE: 7, PARRY: 8, PLANT: 9, CLIMB: 10,
  HOOK: 11, POSTED: 12, DROP: 13, LEAP: 14, STRIKE: 15, LIGHT: 16, LIFT: 17, HIT: 18, KNOCKED: 19, ROLL: 20,
  GRABBED: 21, PULL: 22, HEAP: 23, RELIGHT: 24, DONE: 25,
};
export const HSTATE_NAMES = Object.keys(HSTATE);

/** Where the staff is (design §2.6). */
export const STAFF_AT = { SLUNG: 0, HAND: 1, PLANTED: 2, DROPPED: 3 };
export const STAFF_NAMES = Object.keys(STAFF_AT);

const S = HSTATE, ST = STAFF_AT;

/** Buffered actions. */
const B_NONE = 0, B_JUMP = 1, B_ATTACK = 2, B_DODGE = 3, B_PARRY = 4, B_STAFF = 5;
/** Sub-states. */
export const SUB = {
  DRAW: 0, DRAW_STRIKE: 1, PLANT_STOWED: 0, PLANT_DRAWN: 1, CLIMB_PLANT: 0, CLIMB_POST: 1,
  DROP: 0, DROP_DRAWN: 1, DROP_POST: 2, PARRY: 0, PARRIED: 1, STOW: 0, STOW_TO_LIFT: 1,
};
/** hero.post: on his own staff, or a level post's index (≥ 0), or none. */
export const OWN_POST = -2, NO_POST = -1;

const ATTACK_KEYS = ["jab", "sweep", "crook"];

/**
 * A hero at the level's start, every field preallocated.
 * @param {object} level
 * @param {object} numbers  NUMBERS
 */
export function createHero(level, numbers) {
  const hero = {
    numbers,
    x: 0, y: 0, vx: 0, vy: 0, facing: 1,
    state: S.IDLE, t: 0, sub: 0, serial: 0,
    staff: ST.SLUNG, staffX: 0, staffZ: 0,
    health: 1, emberReady: true, iframes: 0, frozen: 0,
    buf: B_NONE, bufT: 0, chain: false, critT: 0, dodgeStreak: 0,
    cupLatch: false, cupBroken: false, cupped: false, running: false, airRun: false, landT: 99,
    handsOn: false, handsT: 0, handsUsed: false, handsPress: false, handsRelease: false, handsKeep: 0,
    light: 1, motion: 0.5, present: true, hidden: false, exposed: false,
    posted: false, post: NO_POST, postX: 0, postZ: 0, plantedDrawn: false, charge: 0, postedT: 0,
    grabFoe: -1, mash: 0, lastPress: -99, mashSerial: 0,
    lamp: -1, liftT: 0, stride: 0,
    moveDir: 0, dist: 0, startX: 0, startY: 0,
    swingHits: 0, swingLanded: false, burstT: 0,
    lastHitBy: -1, deaths: 0,
  };
  resetHero(hero, level.start.x, level.start.facing);
  return hero;
}

/** Back to standing at x with a full flame and the staff slung. */
export function resetHero(hero, x, facing) {
  hero.x = x;
  hero.y = hero.vx = hero.vy = 0;
  hero.facing = facing === -1 ? -1 : 1;
  setState(hero, S.IDLE, 0);
  hero.staff = ST.SLUNG;
  hero.staffX = x;
  hero.staffZ = 0;
  hero.health = 1;
  hero.emberReady = true;
  hero.iframes = hero.frozen = 0;
  hero.buf = B_NONE;
  hero.bufT = hero.critT = hero.dodgeStreak = 0;
  hero.chain = false;
  hero.cupLatch = hero.cupBroken = hero.cupped = hero.running = false;
  hero.handsOn = hero.handsUsed = hero.handsPress = hero.handsRelease = false;
  hero.handsT = hero.handsKeep = 0;
  hero.hidden = hero.exposed = hero.posted = false;
  hero.present = true;
  hero.post = NO_POST;
  hero.charge = hero.postedT = 0;
  hero.grabFoe = -1;
  hero.mash = 0;
  hero.lamp = -1;
  hero.liftT = hero.stride = hero.burstT = 0;
  hero.landT = 99;
}

function setState(hero, state, sub) {
  hero.state = state;
  hero.sub = sub;
  hero.t = 0;
  hero.serial++;
}

const isDrawn = (hero) => hero.staff === ST.HAND;
const hasStaff = (hero) => hero.staff === ST.SLUNG || hero.staff === ST.HAND;

// ---- input --------------------------------------------------------------------------------------

/** Take this step's input edges into the buffer (also during a hit stop). */
export function takeInput(hero, input) {
  let b = B_NONE;
  if (input.jump) b = B_JUMP;
  if (input.staff) b = B_STAFF;
  if (input.attack) b = B_ATTACK;
  if (input.parry) b = B_PARRY;
  if (input.dodge) b = B_DODGE;
  if (b !== B_NONE) {
    hero.buf = b;
    hero.bufT = HT.buffer;
  }
  if (input.cupToggle) hero.cupLatch = !hero.cupLatch;
  // A Hands press or release is buffered like the other presses: it stays until a move takes it
  // (useHands) or for the buffer's window, so a tap in the hit stop or late in a swing still
  // lights the lamp or pulls the staff when he is free.
  if (hero.handsPress || hero.handsRelease) {
    if (--hero.handsKeep <= 0) hero.handsPress = hero.handsRelease = false;
  }
  if (input.handsDown || input.handsUp) {
    if (input.handsDown) hero.handsPress = true;
    if (input.handsUp) hero.handsRelease = true;
    hero.handsKeep = HT.buffer;
  }
  if (input.handsDown) {
    hero.handsOn = true;
    hero.handsT = 0;
    hero.handsUsed = false;
  }
  if (hero.handsOn && (input.handsHeld || input.handsDown)) hero.handsT++;
  if (input.handsUp || (!input.handsHeld && !input.handsDown)) hero.handsOn = false;
}

function consume(hero) {
  hero.buf = B_NONE;
  hero.bufT = 0;
}

/** A move took the Hands press: it is spent (the hold goes on counting). */
function useHands(hero) {
  hero.handsUsed = true;
  hero.handsPress = hero.handsRelease = false;
  hero.handsKeep = 0;
}

// ---- the world around him -------------------------------------------------------------------------

/** The nearest hunting foe (index) that could attack him, or −1. */
function nearestHunter(sim) {
  const hero = sim.hero, foes = sim.foes;
  let best = -1, bd = 1e9;
  for (let i = 0; i < foes.length; i++) {
    const f = foes[i];
    if (!f.active || f.dead || f.collapsing || f.alert !== 3) continue;
    const d = Math.abs(f.x - hero.x);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

/** A downed foe within the Pin's reach ahead, or −1. */
function pinTarget(sim) {
  const hero = sim.hero, foes = sim.foes, reach = sim.weapon.hits[HIT.PIN].reach;
  const a = hero.facing > 0 ? hero.x + reach[0] : hero.x - reach[1];
  const b = hero.facing > 0 ? hero.x + reach[1] : hero.x - reach[0];
  for (let i = 0; i < foes.length; i++) {
    const f = foes[i];
    if (!f.active || f.dead || f.collapsing) continue;
    if (f.act !== 15 && f.act !== 16) continue; // ACT.FALL, ACT.DOWN
    const hw = f.def.halfWidth;
    if (f.x + hw >= a && f.x - hw <= b) return i;
  }
  return -1;
}

function lampNear(sim, x) {
  const lamps = sim.lamps, reach = sim.numbers.hero.lampReach;
  for (let i = 0; i < lamps.length; i++) if (!lamps[i].lit && Math.abs(lamps[i].x - x) <= reach) return i;
  return -1;
}

function gateNear(sim, x) {
  const bars = sim.barriers, reach = sim.numbers.hero.gateReach;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.kind === "gate" && !b.open && Math.abs(b.x - x) <= reach) return i;
  }
  return -1;
}

function postNear(sim, x) {
  const posts = sim.level.posts, reach = sim.numbers.hero.postReach;
  if (!posts) return -1;
  for (let i = 0; i < posts.length; i++) if (Math.abs(posts[i].x - x) <= reach) return i;
  return -1;
}

function ownPostNear(hero, sim) {
  return hero.staff === ST.PLANTED && Math.abs(hero.staffX - hero.x) <= sim.numbers.hero.postReach;
}

/** Move him by dx along the lane: closed barriers stop him unless he is above them. */
function moveBy(hero, sim, dx) {
  if (dx === 0) return;
  const ox = hero.x;
  let nx = ox + dx;
  const bars = sim.barriers, hw = sim.numbers.hero.halfWidth;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.open || hero.y >= b.height) continue;
    if (dx > 0 && ox <= b.x - hw + 1e-6 && nx > b.x - hw) {
      nx = b.x - hw;
      hero.vx = 0;
    } else if (dx < 0 && ox >= b.x + hw - 1e-6 && nx < b.x + hw) {
      nx = b.x + hw;
      hero.vx = 0;
    }
  }
  const lane = sim.level.lane;
  if (nx < lane.minX + hw) nx = lane.minX + hw;
  if (nx > lane.maxX - hw) nx = lane.maxX - hw;
  hero.x = nx;
}

/** Accelerate toward the held direction × maxSpeed; brake otherwise. */
function steer(hero, move, maxSpeed, dt, accel, brake) {
  const target = move * maxSpeed, v = hero.vx;
  const k = target === 0 || target * v < 0 || Math.abs(target) < Math.abs(v) ? brake : accel;
  const dv = target - v, step = k * dt;
  hero.vx = Math.abs(dv) <= step ? target : v + (dv > 0 ? step : -step);
  if (move !== 0) hero.facing = move > 0 ? 1 : -1;
}

function brakeTo0(hero, dt, brake) {
  const step = brake * dt;
  hero.vx = Math.abs(hero.vx) <= step ? 0 : hero.vx - (hero.vx > 0 ? step : -step);
}

/** Footfalls: a noise every stride of ground travelled, by gait. */
function footfalls(hero, sim, dx) {
  const H = sim.numbers.hero, Nn = sim.numbers.noise;
  hero.stride += dx < 0 ? -dx : dx;
  const stride = hero.cupped ? H.stride.sneak : hero.running ? H.stride.run : H.stride.walk;
  if (hero.stride >= stride) {
    hero.stride -= stride;
    const r = hero.cupped ? Nn.sneak : hero.running ? Nn.run : Nn.walk;
    sim.noise(hero.x, r, r >= Nn.loudFrom, -1);
  }
}

function breakCup(hero) {
  hero.cupLatch = false;
  hero.cupBroken = true;
  hero.cupped = false;
}

// ---- damage -----------------------------------------------------------------------------------------

/**
 * Take `amount` of flame. The last ember (once per lit lamp) leaves 0.05 and 90 f of i-frames
 * instead of putting it out. Returns true when the flame went out (he is now a heap).
 */
export function damageHero(hero, sim, amount, from) {
  if (hero.state === S.HEAP || hero.state === S.RELIGHT || hero.state === S.DONE || sim.done) return false;
  hero.lastHitBy = from;
  if (hero.health - amount <= 0) {
    if (hero.emberReady) {
      hero.emberReady = false;
      hero.health = sim.numbers.health.ember;
      hero.iframes = Math.max(hero.iframes, HT.emberIframes);
      sim.emit("ember", hero.x, from, amount);
      return false;
    }
    hero.health = 0;
    die(hero, sim);
    return true;
  }
  hero.health -= amount;
  return false;
}

/** Off the post or the shaft: he is on the ground again. */
function unpost(hero) {
  hero.posted = false;
  hero.hidden = false;
  hero.exposed = false;
  hero.post = NO_POST;
  hero.y = 0;
}

/** Interrupted mid-move: the staff stays wherever the move had put it (marks moved it). */
function interrupt(hero) {
  if (hero.state === S.PLANT && hero.staff !== ST.PLANTED) hero.staff = ST.HAND; // it was out, in his hands
  // Lighting a lamp, the staff is in his hand from the dip until it is snuffed (and re-slung).
  if (hero.state === S.LIGHT) {
    const m = HF.lightLamp.marks;
    hero.staff = hero.t >= m.dip && hero.t < m.snuff ? ST.HAND : ST.SLUNG;
  }
  if (hero.grabFoe >= 0) hero.grabFoe = -1;
  unpost(hero);
  breakCup(hero);
  hero.chain = false;
  hero.vy = 0;
}

/** A light hit: 27 f (stun 18), knockback `dist` m away from `dir`, 36 f of i-frames. */
export function hitHero(hero, sim, dir, dist) {
  interrupt(hero);
  setState(hero, S.HIT, 0);
  hero.iframes = Math.max(hero.iframes, HT.hitIframes);
  hero.moveDir = dir;
  hero.dist = dist;
}

/** Knocked down: 108 f, face down or on his side; the staff stays as it is (in hand: grip 0). */
export function knockHero(hero, sim, dir, dist) {
  interrupt(hero);
  setState(hero, S.KNOCKED, 0);
  hero.moveDir = dir;
  hero.dist = dist;
}

/** Grabbed by foe `index` (the Laid-Out's grab): the mash or the throw. */
export function grabHero(hero, sim, index) {
  interrupt(hero);
  setState(hero, S.GRABBED, 0);
  hero.grabFoe = index;
  hero.mash = 0;
  hero.lastPress = -99;
}

function die(hero, sim) {
  interrupt(hero);
  setState(hero, S.HEAP, 0);
  hero.present = false;
  hero.staff = ST.DROPPED;
  hero.staffX = hero.x + 0.35 * hero.facing;
  hero.staffZ = sim.level.lane.z;
  hero.deaths++;
  sim.emit("death", hero.x, hero.lastHitBy, 0);
}

// ---- starting moves ---------------------------------------------------------------------------------

function startSwing(hero, sim, state, sub) {
  setState(hero, state, sub);
  hero.swingHits = 0;
  hero.swingLanded = false;
  hero.chain = false;
  hero.dodgeStreak = 0;
  breakCup(hero);
}

function startAttack(hero, sim) {
  if (hero.staff === ST.SLUNG) {
    setState(hero, S.DRAW, SUB.DRAW_STRIKE);
    breakCup(hero);
    sim.noise(hero.x, sim.numbers.noise.draw, false, -1);
    return true;
  }
  if (!isDrawn(hero)) return false;
  if (pinTarget(sim) >= 0) startSwing(hero, sim, S.PIN, 0);
  else startSwing(hero, sim, S.ATTACK, 0);
  return true;
}

function startDodge(hero, input, sim) {
  const hunter = nearestHunter(sim);
  // Parry: with the staff drawn, dodge held toward the attacker (or L).
  if (isDrawn(hero) && hunter >= 0) {
    const toward = sim.foes[hunter].x >= hero.x ? 1 : -1;
    if (input.toward || (input.move !== 0 && input.move === toward)) return startParry(hero, sim, toward);
  }
  let dir = -hero.facing;
  if (input.move !== 0 && (hunter < 0 || (sim.foes[hunter].x >= hero.x ? 1 : -1) !== input.move)) dir = input.move;
  setState(hero, S.DODGE, 0);
  hero.moveDir = dir;
  hero.dist = sim.numbers.hero.dodge;
  hero.dodgeStreak++;
  hero.vx = 0;
  breakCup(hero);
  sim.noise(hero.x, sim.numbers.noise.dodge, false, -1);
  return true;
}

function startParry(hero, sim, dir) {
  if (!isDrawn(hero)) return false;
  if (dir) hero.facing = dir;
  setState(hero, S.PARRY, SUB.PARRY);
  hero.dodgeStreak = 0;
  hero.vx = 0;
  breakCup(hero);
  return true;
}

function startJump(hero, sim) {
  setState(hero, S.AIR, 0);
  hero.vy = sim.numbers.hero.jump;
  hero.airRun = hero.running;
  breakCup(hero);
  return true;
}

function startStaff(hero, sim) {
  if (hero.staff === ST.SLUNG) {
    if (hero.running && Math.abs(hero.vx) > sim.numbers.hero.walk + 0.05) return false; // not while running
    setState(hero, S.DRAW, SUB.DRAW);
  } else if (hero.staff === ST.HAND) setState(hero, S.STOW, 0);
  else return false;
  breakCup(hero);
  sim.noise(hero.x, sim.numbers.noise.draw, false, -1);
  return true;
}

/** Start the buffered action if `allow` (bitmask of B_* bits) lets it. Returns true if one started. */
function act(hero, input, sim, allow) {
  const b = hero.buf;
  if (b === B_NONE || !(allow & (1 << b))) return false;
  let ok = false;
  if (b === B_JUMP) ok = hero.y <= 0 && startJump(hero, sim);
  else if (b === B_ATTACK) ok = startAttack(hero, sim);
  else if (b === B_DODGE) ok = startDodge(hero, input, sim);
  else if (b === B_PARRY) ok = startParry(hero, sim, 0);
  else if (b === B_STAFF) ok = startStaff(hero, sim);
  if (ok) consume(hero);
  return ok;
}

const ANY = (1 << B_JUMP) | (1 << B_ATTACK) | (1 << B_DODGE) | (1 << B_PARRY) | (1 << B_STAFF);
const ATTACKS = 1 << B_ATTACK;
const DEFENCE = (1 << B_DODGE) | (1 << B_PARRY);

/** Hands from a free state: lamp, gate, level post (on the press); own post (tap pull, hold climb); plant (hold). */
function hands(hero, sim) {
  if (hero.handsPress) {
    const lamp = hasStaff(hero) ? lampNear(sim, hero.x) : -1;
    if (lamp >= 0) {
      useHands(hero);
      hero.lamp = lamp;
      hero.facing = sim.lamps[lamp].x >= hero.x ? 1 : -1;
      setState(hero, S.LIGHT, 0);
      breakCup(hero);
      hero.vx = 0;
      return true;
    }
    const gate = gateNear(sim, hero.x);
    if (gate >= 0) {
      useHands(hero);
      hero.lamp = gate;
      // The latch takes both hands: with the staff drawn he slings it first (the stow), and the
      // lift starts after it while Hands is still held.
      if (isDrawn(hero)) {
        setState(hero, S.STOW, SUB.STOW_TO_LIFT);
        sim.noise(hero.x, sim.numbers.noise.draw, false, -1);
      } else setState(hero, S.LIFT, 0);
      breakCup(hero);
      hero.vx = 0;
      return true;
    }
    const post = postNear(sim, hero.x);
    if (post >= 0 && !ownPostNear(hero, sim)) {
      useHands(hero);
      startClimbPost(hero, sim, post, sim.level.posts[post].x, sim.level.posts[post].z);
      return true;
    }
  }
  if (hero.handsUsed) return false;
  if (ownPostNear(hero, sim)) {
    if (hero.handsRelease && hero.handsT < HT.handsHold) {
      useHands(hero);
      setState(hero, S.PULL, 0);
      hero.vx = 0;
      return true;
    }
    if (hero.handsOn && hero.handsT >= HT.handsHold) {
      useHands(hero);
      startClimbPost(hero, sim, OWN_POST, hero.staffX, sim.level.lane.post);
      return true;
    }
    return false;
  }
  if (hero.handsOn && hero.handsT >= HT.handsHold && hasStaff(hero) && hero.y <= 0) {
    useHands(hero);
    hero.plantedDrawn = isDrawn(hero);
    setState(hero, S.PLANT, hero.plantedDrawn ? SUB.PLANT_DRAWN : SUB.PLANT_STOWED);
    hero.dodgeStreak = 0;
    hero.vx = 0;
    breakCup(hero);
    return true;
  }
  return false;
}

function startClimbPost(hero, sim, post, x, z) {
  setState(hero, S.CLIMB, SUB.CLIMB_POST);
  hero.post = post;
  hero.postX = x;
  hero.postZ = z;
  hero.x = x;
  hero.vx = 0;
  hero.plantedDrawn = false;
  // Onto a level post the staff goes back on the sling (the view: a quick stow inside the climb's reach).
  if (post !== OWN_POST && hero.staff === ST.HAND) hero.staff = ST.SLUNG;
  breakCup(hero);
  sim.noise(hero.x, sim.numbers.noise.climbPost, false, -1);
}

function onPost(hero, sim) {
  setState(hero, S.POSTED, 0);
  hero.posted = true;
  hero.hidden = true;
  hero.exposed = false;
  hero.postedT = 0;
  hero.charge = sim.numbers.strike.charge0;
  hero.y = sim.numbers.hide.postRise;
}

// ---- the step ---------------------------------------------------------------------------------------

const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

/** Travel `dist` along moveDir over frames [a, b] of the state (smoothstep). */
function travel(hero, sim, a, b) {
  const t = hero.t;
  if (t < a || t > b + 1) return;
  const s1 = smooth((t - a) / (b - a)), s0 = smooth((t - 1 - a) / (b - a));
  moveBy(hero, sim, hero.moveDir * hero.dist * (s1 - s0));
}

/**
 * One fixed step of the hero.
 * @param {object} hero
 * @param {object} input  sim.input
 * @param {object} sim
 * @param {number} dt     s
 */
export function stepHero(hero, input, sim, dt) {
  const N = sim.numbers, H = N.hero;
  hero.t++;
  if (hero.iframes > 0) hero.iframes--;
  if (hero.critT > 0) hero.critT--;
  if (hero.burstT > 0) hero.burstT--;
  if (hero.landT < 99) hero.landT++;
  // The cup: held or latched, broken by draw, jump, dodge, plant and hits until let go.
  const wantCup = input.cup || hero.cupLatch;
  if (!input.cup && !hero.cupLatch) hero.cupBroken = false;
  const ground = hero.y <= 0;
  const free = hero.state === S.IDLE || hero.state === S.MOVE;
  hero.cupped = wantCup && !hero.cupBroken && free && hero.staff !== ST.HAND;
  hero.running = !!input.run && !hero.cupped && hero.staff !== ST.HAND && free;

  switch (hero.state) {
    case S.IDLE:
    case S.MOVE: {
      if (act(hero, input, sim, ANY)) break;
      if (hands(hero, sim)) break;
      const max = hero.cupped ? H.sneak : isDrawn(hero) ? H.drawn : hero.running ? H.run : H.walk;
      steer(hero, input.move, max, dt, H.accel, H.brake);
      const ox = hero.x;
      moveBy(hero, sim, hero.vx * dt);
      if (hero.x !== ox) footfalls(hero, sim, hero.x - ox);
      const moving = hero.vx !== 0 || input.move !== 0;
      if (moving !== (hero.state === S.MOVE)) {
        hero.state = moving ? S.MOVE : S.IDLE; // same move, no restart
      }
      break;
    }
    case S.AIR: {
      const max = isDrawn(hero) ? H.drawn : hero.airRun ? H.run : H.walk;
      steer(hero, input.move, max, dt, H.airAccel, H.airAccel);
      moveBy(hero, sim, hero.vx * dt);
      hero.vy -= H.gravity * dt;
      hero.y += hero.vy * dt;
      if (hero.y <= 0) {
        hero.y = 0;
        hero.vy = 0;
        hero.landT = 0;
        hero.stride = 0;
        setState(hero, Math.abs(hero.vx) > 0.01 || input.move !== 0 ? S.MOVE : S.IDLE, 0);
        sim.noise(hero.x, hero.cupped ? N.noise.landCupped : N.noise.land, false, -1);
        act(hero, input, sim, ANY);
      }
      break;
    }
    case S.DRAW: {
      const F = hero.sub === SUB.DRAW_STRIKE ? HF.drawStrike : HF.draw;
      if (hero.t === F.marks.free) hero.staff = ST.HAND;
      if (hero.sub === SUB.DRAW) {
        steer(hero, input.move, H.drawing, dt, H.accel, H.brake);
        moveBy(hero, sim, hero.vx * dt);
      } else brakeTo0(hero, dt, H.brake);
      if (hero.t >= F.total) {
        hero.staff = ST.HAND;
        if (hero.sub === SUB.DRAW_STRIKE) {
          if (pinTarget(sim) >= 0) startSwing(hero, sim, S.PIN, 0);
          else startSwing(hero, sim, S.ATTACK, 0);
        } else setState(hero, S.IDLE, 0);
      }
      break;
    }
    case S.STOW: {
      if (hero.t === HF.stow.marks.seat) hero.staff = ST.SLUNG;
      const toLift = hero.sub === SUB.STOW_TO_LIFT;
      if (toLift) brakeTo0(hero, dt, H.brake);
      else steer(hero, input.move, H.drawing, dt, H.accel, H.brake);
      moveBy(hero, sim, hero.vx * dt);
      if (hero.t >= HF.stow.total) {
        hero.staff = ST.SLUNG;
        // Slung on the way to the gate's latch: the lift, if Hands is still held there.
        if (toLift && hero.handsOn && gateNear(sim, hero.x) === hero.lamp) setState(hero, S.LIFT, 0);
        else setState(hero, S.IDLE, 0);
      }
      break;
    }
    case S.ATTACK: {
      brakeTo0(hero, dt, H.brake);
      const F = hero.sub === 0 ? HF.jab : hero.sub === 1 ? HF.sweep : HF.crook;
      const w = F.windows;
      if (hero.t === w.active[0]) sim.emit("swing", hero.x, hero.sub, 0);
      if (hero.t === w.active[1] + 1 && !hero.swingLanded) sim.noise(hero.x + hero.facing, N.noise.miss, false, -1);
      // A press from the swing's active frames to the end of its chain window queues the next
      // hit; any other press stays in the 8 f buffer (it chains if the swing reaches its active
      // frames in time, or starts a new string when this one ends).
      if (hero.buf === B_ATTACK && w.chain && hero.t >= w.active[0] && hero.t <= w.chain[1]) {
        hero.chain = true;
        consume(hero);
      }
      if (w.dodge && hero.t >= w.dodge[0] && act(hero, input, sim, DEFENCE)) break;
      if (hero.chain && w.chain && hero.t >= w.chain[0]) {
        startSwing(hero, sim, S.ATTACK, hero.sub + 1);
        break;
      }
      if (hero.t >= F.total) setState(hero, S.IDLE, 0);
      break;
    }
    case S.PIN: {
      brakeTo0(hero, dt, H.brake);
      const w = HF.pin.windows;
      if (hero.t === w.active[0]) sim.emit("swing", hero.x, HIT.PIN, 0);
      if (hero.t === w.active[1] + 1 && !hero.swingLanded) sim.noise(hero.x + hero.facing, N.noise.miss, false, -1);
      if (hero.t >= HF.pin.total) setState(hero, S.IDLE, 0);
      break;
    }
    case S.DODGE: {
      travel(hero, sim, 2, 20);
      if (hero.t >= HF.dodge.windows.attack[0] && act(hero, input, sim, ATTACKS)) break;
      if (hero.t >= HF.dodge.total) setState(hero, S.IDLE, 0);
      break;
    }
    case S.PARRY: {
      if (hero.sub === SUB.PARRIED) {
        if (hero.t >= HF.parried.windows.attack[0] && act(hero, input, sim, ATTACKS | DEFENCE)) break;
        if (hero.t >= HF.parried.total) setState(hero, S.IDLE, 0);
      } else if (hero.t >= HF.parry.total) setState(hero, S.IDLE, 0);
      break;
    }
    case S.PLANT: {
      const F = hero.sub === SUB.PLANT_DRAWN ? HF.plantDrawn : HF.plantStowed;
      hero.exposed = true;
      if (input.move !== 0) {
        // Moving cancels it: the staff stays in his hand, drawn.
        hero.staff = ST.HAND;
        hero.exposed = false;
        setState(hero, S.MOVE, 0);
        break;
      }
      if (hero.t === F.marks.thunk) {
        hero.staff = ST.PLANTED;
        hero.staffX = hero.x;
        hero.staffZ = sim.level.lane.post;
        sim.noise(hero.x, N.noise.thunk, false, -1);
        sim.emit("plant", hero.x, 0, 0);
      }
      if (hero.t >= F.total) {
        hero.post = OWN_POST;
        hero.postX = hero.staffX;
        hero.postZ = hero.staffZ;
        setState(hero, S.CLIMB, SUB.CLIMB_PLANT);
      }
      break;
    }
    case S.CLIMB: {
      const post = hero.sub === SUB.CLIMB_POST;
      const F = post ? HF.climbPost : HF.climb;
      const rise = post ? HT.climbPostRise : HT.climbRise;
      hero.exposed = !post || hero.t < F.marks.caught;
      if (input.move !== 0 && hero.t < F.marks.feetOff) {
        // Moving before his boots leave the ground cancels it; off his own planted staff he takes it in hand.
        if (hero.post === OWN_POST) {
          hero.staff = ST.HAND;
        }
        unpost(hero);
        setState(hero, S.MOVE, 0);
        break;
      }
      hero.y = N.hide.postRise * smooth((hero.t - rise[0]) / (rise[1] - rise[0]));
      if (post && hero.t === F.marks.caught) {
        hero.hidden = true;
        hero.exposed = false;
        sim.emit("hidden", hero.x, hero.post, 0);
      }
      if (hero.t >= F.total) {
        if (post) onPost(hero, sim);
        else setState(hero, S.HOOK, 0);
      }
      break;
    }
    case S.HOOK: {
      hero.exposed = hero.t < HF.hook.marks.caught; // until the hook catches he is still going up
      if (hero.t === HF.hook.marks.caught) {
        hero.hidden = true;
        hero.posted = true;
        sim.emit("hidden", hero.x, hero.post, 0);
      }
      if (hero.t >= HF.hook.total) onPost(hero, sim);
      break;
    }
    case S.POSTED: {
      hero.postedT++;
      const k = Math.min(1, hero.postedT / (N.strike.chargeTime * 60));
      hero.charge = N.strike.charge0 + (1 - N.strike.charge0) * k;
      if (hero.health < N.hide.regenCap) hero.health = Math.min(N.hide.regenCap, hero.health + N.hide.regen * dt);
      if (hero.handsPress) {
        useHands(hero);
        const sub = hero.post !== OWN_POST ? SUB.DROP_POST : hero.plantedDrawn ? SUB.DROP_DRAWN : SUB.DROP;
        setState(hero, S.DROP, sub);
        break;
      }
      if (hero.buf === B_JUMP) {
        consume(hero);
        setState(hero, S.LEAP, 0);
        hero.moveDir = input.move !== 0 ? input.move : hero.facing;
        hero.facing = hero.moveDir;
        hero.dist = H.leap;
        break;
      }
      if (hero.buf === B_ATTACK) {
        consume(hero);
        setState(hero, S.STRIKE, 0);
        break;
      }
      if (hero.buf !== B_NONE) consume(hero);
      break;
    }
    case S.DROP: {
      const F = hero.sub === SUB.DROP_POST ? HF.dropPost : hero.sub === SUB.DROP_DRAWN ? HF.dropDrawn : HF.drop;
      const m = F.marks;
      if (hero.t === m.unhook) {
        hero.hidden = false;
        hero.posted = false;
      }
      if (hero.t >= m.unhook) hero.y = N.hide.postRise * (1 - smooth((hero.t - m.unhook) / (m.ground - m.unhook)));
      if (m.pull && hero.t === m.pull && hero.post === OWN_POST) {
        hero.staff = ST.HAND;
        sim.noise(hero.x, N.noise.pull, false, -1);
        sim.emit("pull", hero.x, 0, 0);
      }
      if (m.seat && hero.t === m.seat && hero.staff === ST.HAND) hero.staff = ST.SLUNG;
      if (hero.t >= F.total) {
        unpost(hero);
        setState(hero, S.IDLE, 0);
      }
      break;
    }
    case S.LEAP: {
      const m = HF.leap.marks;
      if (hero.t === m.unhook) {
        hero.hidden = false;
        hero.posted = false;
      }
      if (hero.t === m.free && hero.post === OWN_POST) hero.staff = ST.HAND;
      travel(hero, sim, m.airborne, m.land);
      if (hero.t >= m.unhook && hero.t <= m.land) {
        const u = (hero.t - m.unhook) / (m.land - m.unhook);
        hero.y = N.hide.postRise * (1 - u) + 2.4 * u * (1 - u);
      }
      if (hero.t === m.land) {
        hero.y = 0;
        sim.noise(hero.x, N.noise.land, false, -1);
      }
      if (hero.t >= HF.leap.total) {
        unpost(hero);
        setState(hero, S.IDLE, 0);
      }
      break;
    }
    case S.STRIKE: {
      const m = HF.postStrike.marks;
      if (hero.t === m.burst) {
        hero.hidden = false;
        hero.posted = false;
        hero.burstT = HT.burst;
        sim.strike(hero.charge);
        hero.health = Math.max(Math.min(hero.health, N.strike.floor), hero.health - N.strike.cost);
      }
      if (hero.t > m.burst) hero.y = N.hide.postRise * (1 - smooth((hero.t - m.burst) / (m.ground - m.burst)));
      if (hero.t === m.ground && hero.post === OWN_POST) hero.staff = ST.HAND;
      if (hero.t >= HF.postStrike.total) {
        unpost(hero);
        setState(hero, S.IDLE, 0);
      }
      break;
    }
    case S.LIGHT: {
      const m = HF.lightLamp.marks;
      if (hero.t === m.dip && hero.staff === ST.SLUNG) hero.staff = ST.HAND;
      if (hero.t === m.lit) sim.lightLamp(hero.lamp);
      if (hero.t === m.snuff) hero.staff = ST.SLUNG;
      if (hero.t >= HF.lightLamp.total) {
        hero.staff = ST.SLUNG;
        if (sim.lamps[hero.lamp].end) {
          setState(hero, S.DONE, 0);
          hero.present = false;
        } else setState(hero, S.IDLE, 0);
      }
      break;
    }
    case S.LIFT: {
      if (!hero.handsOn) {
        setState(hero, S.IDLE, 0);
        break;
      }
      if (hero.t % HT.latch === 0) sim.noise(hero.x, N.noise.latch, false, -1);
      if (hero.t >= HF.lift.total) {
        sim.openGate(hero.lamp);
        setState(hero, S.IDLE, 0);
      }
      break;
    }
    case S.HIT: {
      if (hero.t <= H.slide) moveBy(hero, sim, hero.moveDir * hero.dist / H.slide);
      hero.vx = 0;
      if (hero.t > HF.hit.windows.stun[1] && act(hero, input, sim, ANY)) break;
      if (hero.t >= HF.hit.total) setState(hero, S.IDLE, 0);
      break;
    }
    case S.KNOCKED: {
      const m = HF.knocked.marks;
      if (hero.t <= 20) moveBy(hero, sim, hero.moveDir * hero.dist / 20);
      hero.vx = 0;
      if (hero.t >= m.rollFrom && hero.t < m.rise && hero.buf === B_DODGE) {
        consume(hero);
        const hunter = nearestHunter(sim);
        setState(hero, S.ROLL, 0);
        hero.moveDir = hunter >= 0 ? (sim.foes[hunter].x >= hero.x ? -1 : 1) : -hero.facing;
        hero.dist = H.roll;
        break;
      }
      if (hero.t >= HF.knocked.total) setState(hero, S.IDLE, 0);
      break;
    }
    case S.ROLL: {
      travel(hero, sim, 0, 20);
      if (hero.t >= HF.roll.total) setState(hero, S.IDLE, 0);
      break;
    }
    case S.GRABBED: {
      if (input.attack || input.dodge) {
        hero.mash = hero.t - hero.lastPress <= HT.mashGap ? hero.mash + 1 : 1;
        hero.lastPress = hero.t;
        hero.mashSerial++;
        consume(hero);
        if (hero.mash >= HT.mashPresses) {
          sim.shakeFree(hero.grabFoe);
          break;
        }
      }
      // The last ember's i-frames hold the grip's drain off (design §4.5: its 90 f are his to use).
      if (hero.t % HT.grabTick === 0 && hero.iframes <= 0 && damageHero(hero, sim, N.health.grabTick, hero.grabFoe)) break;
      if (hero.t >= HT.grabThrow) sim.throwHero(hero.grabFoe);
      break;
    }
    case S.PULL: {
      if (hero.t === HF.pull.marks.free) {
        hero.staff = ST.HAND;
        sim.noise(hero.x, N.noise.pull, false, -1);
        sim.emit("pull", hero.x, 0, 0);
      }
      if (hero.t >= HF.pull.total) {
        hero.staff = ST.HAND;
        setState(hero, S.IDLE, 0);
      }
      break;
    }
    case S.HEAP: {
      if (hero.t >= HF.heap.total + HT.curtain) sim.relight();
      break;
    }
    case S.RELIGHT: {
      if (hero.t >= HF.relight.total) {
        hero.present = true;
        setState(hero, S.IDLE, 0);
      }
      break;
    }
    default:
      break;
  }
  // A press lives for HT.buffer steps, the one it came in on included.
  if (hero.bufT > 0 && --hero.bufT === 0) hero.buf = B_NONE;
  if (!ground && hero.state !== S.AIR && hero.state !== S.CLIMB && hero.state !== S.HOOK && hero.state !== S.POSTED &&
    hero.state !== S.DROP && hero.state !== S.LEAP && hero.state !== S.STRIKE) hero.y = 0;
  // A relit lamp's light refills the flame.
  if (hero.present && hero.health < 1) {
    const lamps = sim.lamps;
    for (let i = 0; i < lamps.length; i++) {
      const l = lamps[i];
      if (l.lit && Math.abs(hero.x - l.x) <= l.radius) {
        hero.health = Math.min(1, hero.health + N.health.lampRegen * dt);
        break;
      }
    }
  }
  look(hero, N);
}

/** His light L and motion factor this step (design §5, §6.3). */
function look(hero, N) {
  const L = N.light, M = N.sense.motion;
  const s = hero.state;
  let light = L.walk, motion = M.walk;
  if (s === S.IDLE) {
    light = hero.cupped ? L.cupStill : isDrawn(hero) ? L.drawn : L.idle;
    motion = M.still;
  } else if (s === S.MOVE) {
    if (hero.cupped) {
      light = L.cupMove;
      motion = M.sneak;
    } else if (hero.running) {
      light = L.run;
      motion = M.run;
    }
  } else if (s === S.AIR) {
    if (hero.airRun) {
      light = L.run;
      motion = M.run;
    }
  } else if (s === S.ATTACK || s === S.PIN || s === S.DODGE || s === S.PARRY || s === S.ROLL) motion = M.attack;
  else if (s === S.PLANT || s === S.CLIMB) light = L.exposed;
  else if (s === S.HOOK || s === S.POSTED) light = L.posted;
  else if (s === S.LIGHT || s === S.PULL) motion = M.still;
  if (hero.burstT > 0) light = L.burst;
  hero.light = light;
  hero.motion = motion;
}

/** Is he out of reach of attacks this step (i-frames, hidden, gone)? */
export function heroInvulnerable(hero) {
  if (hero.iframes > 0 || hero.hidden || !hero.present) return true;
  const s = hero.state, t = hero.t;
  if (s === S.DODGE) return t >= HF.dodge.windows.iframes[0] && t <= HF.dodge.windows.iframes[1];
  if (s === S.ROLL) return t >= HF.roll.windows.iframes[0] && t <= HF.roll.windows.iframes[1];
  if (s === S.KNOCKED) return t >= HF.knocked.windows.iframes[0];
  return false;
}

/** Is he in the parry's catch window? */
export function heroParrying(hero) {
  return hero.state === S.PARRY && hero.sub === SUB.PARRY && hero.t >= HF.parry.windows.catch[0] && hero.t <= HF.parry.windows.catch[1];
}

/** A parry caught: the crook twists the arm aside; his next hit within 72 f is a crit. */
export function heroParried(hero) {
  setState(hero, S.PARRY, SUB.PARRIED);
  hero.critT = HT.critAfterParry;
}

/** The hit index of his swing this step, or −1 when no swing is active. */
export function heroSwing(hero) {
  if (hero.state === S.ATTACK) {
    const w = (hero.sub === 0 ? HF.jab : hero.sub === 1 ? HF.sweep : HF.crook).windows.active;
    return hero.t >= w[0] && hero.t <= w[1] ? hero.sub : -1;
  }
  if (hero.state === S.PIN) {
    const w = HF.pin.windows.active;
    return hero.t >= w[0] && hero.t <= w[1] ? HIT.PIN : -1;
  }
  return -1;
}

// ---- presentation -----------------------------------------------------------------------------------

const STATE_CLIPS = [
  "idle", "walk", "jump", "draw", "stow", "jab", "pin", "dodge", "parry", "plant", "climb", "hook", "posted",
  "drop", "leap", "postStrike", "lightLamp", "lift", "hit", "knocked", "roll", "grabbed", "pull", "heap", "relight", "cheer",
];

/**
 * For the view: the clip and carry the hero's state wants, written into `out` (reused):
 * { clip, once, fade, armFade, at, carry, cup, speed, serial, staff }. `at` is the seconds into
 * the move (the view re-syncs a once clip to it). armFade equals fade for combat starts with the
 * staff in hand (jab, pin, parry, parried, a drawn dodge) and off the post (drop, leap, strike),
 * is 0.2 for the string's chained links (sweep, crook), 0.1 for the draws and 0.05 up his own
 * staff, else undefined. `serial`
 * changes whenever a move (re)starts, so jab → jab restarts the clip.
 */
/** The arms' fade into a chained link of the string (s). */
const CHAIN_ARM = 0.2;
export function heroPresentation(hero, out) {
  const s = hero.state, drawn = hero.staff === ST.HAND;
  let clip = STATE_CLIPS[s], once = true, fade = 0.12, armFade;
  let carry = null;
  switch (s) {
    case S.IDLE:
      once = false;
      fade = 0.2;
      clip = hero.landT < 6 ? "land" : drawn ? "guard" : "idle";
      once = clip === "land";
      carry = drawn ? (clip === "land" ? "staff" : null) : hero.cupped ? "cup" : null;
      break;
    case S.MOVE:
      once = false;
      fade = 0.25;
      clip = hero.cupped ? "sneak" : hero.running ? "run" : "walk";
      carry = drawn ? "staff" : hero.cupped ? "cup" : null;
      break;
    case S.AIR:
      clip = hero.vy > 0 ? "jump" : "fall";
      once = clip === "jump";
      fade = 0.08;
      carry = drawn ? "staff" : null;
      break;
    case S.DRAW:
      clip = hero.sub === SUB.DRAW_STRIKE ? "drawStrike" : "draw";
      // The reach starts where the idle's arm hangs: a short arm fade is done before it climbs
      // (a long one blends a hanging arm with one turned 170° up to the sling, and slerps flip).
      armFade = 0.1;
      break;
    case S.ATTACK:
      clip = ATTACK_KEYS[hero.sub];
      fade = 0.05;
      // A link of the string (sweep, crook) starts at the guard while the swing before it is still
      // out: the arms take 0.2 s to come round (done by the crook's active frames), not 3 frames.
      armFade = hero.sub > 0 ? CHAIN_ARM : fade;
      break;
    case S.PIN:
      fade = armFade = 0.05;
      break;
    case S.DODGE:
      fade = 0.04;
      if (drawn) armFade = fade;
      break;
    case S.PARRY:
      clip = hero.sub === SUB.PARRIED ? "parried" : "parry";
      fade = armFade = 0.04;
      break;
    case S.PLANT:
      clip = hero.sub === SUB.PLANT_DRAWN ? "plantDrawn" : "plant";
      break;
    case S.CLIMB:
      clip = hero.sub === SUB.CLIMB_POST ? "climbPost" : "climb";
      // Up his own staff: the plant left his hand on it behind his back, where the climb's own
      // first frames turn it from; a long arm fade blended the two through a half turn (a flip).
      if (hero.sub !== SUB.CLIMB_POST) armFade = 0.05;
      break;
    case S.POSTED:
    case S.LIFT:
    case S.GRABBED:
      once = false;
      break;
    case S.DROP:
      clip = hero.sub === SUB.DROP_POST ? "dropPost" : hero.sub === SUB.DROP_DRAWN ? "dropDrawn" : "drop";
      // Off the post (as the leap and the strike): the clip starts on the crossbar where the
      // posted loop holds the arms and turns them off it itself.
      armFade = fade;
      break;
    case S.LEAP:
    case S.STRIKE:
      armFade = fade;
      break;
    case S.HIT:
      fade = 0.05;
      carry = drawn ? "staff" : null;
      break;
    case S.KNOCKED:
      fade = 0.08;
      break;
    default:
      break;
  }
  out.clip = clip;
  out.once = once;
  out.fade = fade;
  out.armFade = armFade;
  out.at = once ? hero.t / 60 : 0;
  out.carry = carry;
  out.cup = hero.cupped;
  out.speed = s === S.MOVE ? Math.abs(hero.vx) : 0;
  out.serial = hero.serial;
  out.staff = hero.staff;
  out.shake = hero.mashSerial;
  return out;
}
