// The Unburied's minds (design.md §6.4–6.5, §8.2; contract §6.1): an alert level (unaware,
// suspicious, searching, hunting, lost) and an action (patrol, chase, telegraph, flinch...), per
// foe, stepped once per fixed step by the sim.
//
// Rules it applies:
//   - Alert from the meter (perception.js): ≥ 0.3 suspicious, ≥ 0.65 or a loud noise searching,
//     1.0 hunting (held while it has contact: sight, or within 2 m). 4 s without contact: lost
//     (walk to the last-known point, search 6 s, then patrol unaware at meter 0.29, decaying).
//   - Hunters face him whenever they are free and attack the moment he is within the reach of the
//     attack they pick (`FOES.<key>.pick`): running past a free hunter costs a dodge or a hit.
//     Facing tracks him through the telegraph; armour only stops interrupts.
//   - Spacing: at most two attack at once, one from each side (sim.tokenL/tokenR); the others
//     stand 2.5 m off.
//   - Relit lamps are safe zones: a foe never steps into one. A hunter stops at the edge, groans
//     and is lost after 6 s; having given him up, it does not see or feel him again until he
//     leaves the lamp's light (`foe.shunned`, perception.js). When a lamp lights, foes inside
//     walk out to the nearer edge, and points and patrol routes inside it are clamped to the
//     edge (lightLamp in sim.js).
//   - Bodies don't block. Lanes (z) are the picture and the bump rule: a foe whose body overlaps
//     his post in x and whose lane is within `lane.bump` of the post's depth finds him.
//   - Saw-hide: a foe that saw him plant or climb hunts him, walks to the post and drags him down.
//     A searcher whose point is within 1.5 m of his post sniffs (1.5 s) and finds him on a 25% roll.
//   - Barriers are climbed (FOE_FRAMES.climbFence); an open gate is walked through. No attack
//     crosses a closed barrier, either way (combat.js checks the hero's swings).
//
// Every field of a foe exists from createFoe, and thinkFoe allocates nothing.
//
//   createFoe(spec, def, index) → foe;  resetFoe(foe);  thinkFoe(foe, sim, dt)
//   foePresentation(foe, out) → { clip, once, at, speed, attack }: the clip the view plays for it
//
// Pure: imports only play/ modules, runs in node.

import { FOE_TIMERS } from "./frames.js";
import { DRAG } from "./foes.js";
import { perceive } from "./perception.js";
import { STAFF_AT, OWN_POST } from "./hero.js";

/** Alert levels. */
export const ALERT = { UNAWARE: 0, SUSPICIOUS: 1, SEARCHING: 2, HUNTING: 3, LOST: 4 };
export const ALERT_NAMES = ["UNAWARE", "SUSPICIOUS", "SEARCHING", "HUNTING", "LOST"];

/** Actions (small ints). SUSPECT, WAKE and GNAW are additions to the contract's list. */
export const ACT = {
  SLEEP: 0, IDLE: 1, PATROL: 2, LOOK: 3, TURN: 4, INVESTIGATE: 5, SNIFF: 6, CHASE: 7, WAIT_EDGE: 8,
  TELEGRAPH: 9, ACTIVE: 10, RECOVER: 11, COOLDOWN: 12, FLINCH: 13, STAGGER: 14, FALL: 15, DOWN: 16,
  GETUP: 17, BLIND: 18, GRAB_HOLD: 19, DRAG: 20, CLIMB: 21, COLLAPSE: 22, DEAD: 23,
  WAKE: 24, SUSPECT: 25, GNAW: 26,
};
export const ACT_NAMES = Object.keys(ACT);

const A = ACT, AL = ALERT;
const ROUTE_PATROL = 0, ROUTE_GUARD = 1, ROUTE_SLEEP = 2;
/** A hunter backs off toward an attack's distance for at most this many frames. */
const BACK_OFF = 45;
const DEFAULT_LANES = { near: 0, far: -0.6, fight: -0.25, post: -0.15, bump: 0.35, minX: -1e9, maxX: 1e9 };

/** Acts in which a foe is "free" (may decide, may start an attack). */
function isFree(act) {
  return act === A.IDLE || act === A.PATROL || act === A.LOOK || act === A.TURN || act === A.INVESTIGATE ||
    act === A.SNIFF || act === A.CHASE || act === A.WAIT_EDGE || act === A.COOLDOWN || act === A.SUSPECT;
}

/** Acts that are hit reactions or helpless (no tokens, no attacks). */
export function isReeling(act) {
  return act === A.FLINCH || act === A.STAGGER || act === A.FALL || act === A.DOWN || act === A.GETUP ||
    act === A.BLIND || act === A.COLLAPSE || act === A.DEAD || act === A.CLIMB || act === A.WAKE || act === A.SLEEP;
}

/** Acts in which a foe is attacking (it keeps its spacing token). */
export function isAttacking(act) {
  return act === A.TELEGRAPH || act === A.ACTIVE || act === A.RECOVER || act === A.GRAB_HOLD || act === A.DRAG || act === A.GNAW;
}

/** Is the foe armoured right now (hits damage it but do not interrupt)? */
export function isArmoured(foe) {
  if (foe.act === A.TELEGRAPH) return foe.t >= foe.def.attacks[foe.attack].frames.armour;
  return foe.act === A.ACTIVE || foe.act === A.GETUP || foe.act === A.DRAG || foe.act === A.GRAB_HOLD;
}

function laneZ(lanes, name) {
  if (typeof name === "number") return name;
  if (name === "far") return lanes.far;
  if (name === "fight") return lanes.fight;
  return lanes.near;
}

/**
 * A foe with every field preallocated.
 * @param {object} spec   a level foe entry { id, key, x, lane, facing, route }
 * @param {object} def    FOES[spec.key]
 * @param {number} index  its slot in sim.foes
 */
export function createFoe(spec, def, index) {
  const foe = {
    index, id: spec.id || `f${index}`, key: def.key, def, spec,
    lanes: DEFAULT_LANES,
    active: true, dead: false, collapsing: false, awake: true,
    x: 0, z: 0, laneZ: 0, laneHome: 0, facing: 1, homeX: 0, homeFacing: 1,
    alert: AL.UNAWARE, act: A.IDLE, t: 0, reactT: 0, nextAct: A.IDLE,
    meter: 0, quiet: 99, seen: false, contact: false, lastKnown: 0, stimX: 0, loud: false, loudX: 0,
    point: 0, phase: 0, phaseT: 0, sniffed: 0, risingT: 0,
    sawHide: false, found: false, dragX: 0,
    rot: def.rot, frozen: 0,
    attack: -1, hitMask: 0, stumble: false, whiffed: false, landed: false, open: false, struck: false,
    cool: new Float64Array(4),
    route: { kind: ROUTE_GUARD, from: 0, to: 0, wait0: 3, wait1: 3, every: 0, back: 0 },
    routeDir: 1, lookT: 0, groanT: 0, edgeT: 0, lostT: 0, blindT: 0, blindX: 0, downT: 0,
    push: 0, pushDir: 1, climbTo: 0, turnTo: 1, exitX: NaN, blocked: false, token: false,
    startX: 0, tracked: 0, backing: false, backT: 0, poiseT: 0, shunned: false,
  };
  resetFoe(foe);
  return foe;
}

/** Back to its level start (unless laid to rest): unaware, full rot, its route. */
export function resetFoe(foe) {
  if (foe.dead) return;
  const spec = foe.spec, r = spec.route || {};
  foe.collapsing = false;
  foe.x = foe.homeX = foe.startX = spec.x;
  foe.facing = foe.homeFacing = spec.facing === -1 ? -1 : 1;
  foe.laneHome = laneZ(foe.lanes, spec.lane ?? foe.def.lane);
  foe.z = foe.laneZ = foe.laneHome;
  const rt = foe.route;
  rt.kind = r.kind === "patrol" ? ROUTE_PATROL : r.kind === "sleep" ? ROUTE_SLEEP : ROUTE_GUARD;
  rt.from = r.from ?? spec.x;
  rt.to = r.to ?? spec.x;
  rt.wait0 = r.wait ? r.wait[0] : 3;
  rt.wait1 = r.wait ? r.wait[1] : 3;
  rt.every = r.look ? r.look.every : 0;
  rt.back = r.look ? r.look.back : 0;
  foe.routeDir = foe.facing;
  foe.alert = AL.UNAWARE;
  foe.awake = rt.kind !== ROUTE_SLEEP;
  foe.act = rt.kind === ROUTE_SLEEP ? A.SLEEP : rt.kind === ROUTE_PATROL ? A.PATROL : A.IDLE;
  foe.t = 0;
  foe.reactT = 0;
  foe.meter = 0;
  foe.quiet = 99;
  foe.seen = foe.contact = foe.loud = false;
  foe.lastKnown = foe.stimX = foe.loudX = foe.point = spec.x;
  foe.phase = foe.phaseT = foe.sniffed = 0;
  foe.sawHide = foe.found = false;
  foe.rot = foe.def.rot;
  foe.frozen = 0;
  foe.attack = -1;
  foe.hitMask = 0;
  foe.stumble = foe.whiffed = foe.landed = foe.open = foe.struck = false;
  foe.cool.fill(0);
  // Look-arounds come every 8–12 s; the first one is spread by slot so patrols do not look in step.
  foe.lookT = Math.round((rt.kind === ROUTE_GUARD && rt.every ? rt.every : 8 + ((foe.index * 1.7) % 4)) * 60);
  foe.groanT = foe.edgeT = foe.lostT = foe.blindT = foe.downT = 0;
  foe.push = 0;
  foe.exitX = NaN;
  foe.blocked = foe.token = foe.backing = foe.shunned = false;
  foe.tracked = foe.backT = foe.poiseT = 0;
}

function emitAlert(foe, sim) {
  sim.emit("alert", foe.x, foe.index, foe.alert);
}

function setAlert(foe, sim, level) {
  if (foe.alert === level) return;
  foe.alert = level;
  foe.phase = 0;
  foe.phaseT = 0;
  if (level === AL.HUNTING) {
    foe.lostT = 0;
    foe.groanT = 0;
    foe.edgeT = 0;
  }
  if (level === AL.SEARCHING || level === AL.LOST) foe.sniffed = 0;
  emitAlert(foe, sim);
}

function setAct(foe, act) {
  if (foe.act !== act) {
    foe.act = act;
    foe.t = 0;
  }
  if (act !== A.STAGGER && act !== A.RECOVER) foe.open = false;
}

/** Start a timed reaction (flinch, stagger, fall...). */
export function react(foe, act, frames) {
  foe.act = act;
  foe.t = 0;
  foe.reactT = frames;
  foe.attack = -1;
  foe.hitMask = 0;
  if (act !== A.STAGGER) foe.open = false;
}

/** Knock it down: fall, then down, then the get-up. */
export function knockDown(foe) {
  react(foe, A.FALL, foe.def.frames.fall);
  foe.downT = foe.def.frames.down;
}

/** Lay it to rest: the collapse, then dead. */
export function layToRest(foe) {
  react(foe, A.COLLAPSE, foe.def.frames.collapse);
  foe.collapsing = true;
  foe.rot = 0;
  foe.blindT = 0;
  foe.meter = 0;
  foe.contact = foe.seen = false;
}

/** Struck by him: it knows where he is now. */
export function alarm(foe, sim) {
  foe.meter = 1;
  foe.quiet = 0;
  foe.lastKnown = sim.hero.x;
  foe.awake = true;
  setAlert(foe, sim, AL.HUNTING);
}

// ---- movement ---------------------------------------------------------------------------------

const MOVED = 0, BLOCKED = 1, CLIMBING = 2;

/**
 * Move to nx: never into a lit lamp (moving out of one is fine), climbing any closed barrier it
 * crosses (unless `slide`, a knockback, which stops at it), inside the lane.
 */
function moveTo(foe, sim, nx, slide) {
  const ox = foe.x;
  foe.blocked = false;
  const lamps = sim.lamps;
  for (let i = 0; i < lamps.length; i++) {
    const l = lamps[i];
    if (!l.lit) continue;
    const lo = l.x - l.radius, hi = l.x + l.radius;
    if (nx > lo && nx < hi && Math.abs(nx - l.x) < Math.abs(ox - l.x)) {
      nx = ox <= lo ? lo : ox >= hi ? hi : ox;
      foe.blocked = true;
    }
  }
  const bars = sim.barriers, hw = foe.def.halfWidth + 0.05;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.open) continue;
    if ((ox < b.x && nx >= b.x) || (ox > b.x && nx <= b.x)) {
      const dir = nx > ox ? 1 : -1;
      if (slide) {
        nx = b.x - dir * hw;
        continue;
      }
      foe.x = ox;
      foe.climbTo = b.x + dir * hw;
      foe.facing = dir;
      react(foe, A.CLIMB, foe.def.frames.climbFence);
      return CLIMBING;
    }
  }
  const lane = foe.lanes;
  foe.x = nx < lane.minX ? lane.minX : nx > lane.maxX ? lane.maxX : nx;
  return foe.blocked ? BLOCKED : MOVED;
}

/** Is there a closed barrier strictly between a and b (x)? */
export function barrierBetween(sim, a, b) {
  const bars = sim.barriers, lo = a < b ? a : b, hi = a < b ? b : a;
  for (let i = 0; i < bars.length; i++) {
    const br = bars[i];
    if (!br.open && br.x > lo && br.x < hi) return true;
  }
  return false;
}

/** Walk toward x at speed (m/s), facing the way it walks. Returns true on arrival. */
function walkTo(foe, sim, x, speed, dt) {
  const dx = x - foe.x, near = sim.numbers.alert.near;
  if (dx > -near && dx < near) return true;
  const dir = dx > 0 ? 1 : -1;
  foe.facing = dir;
  const step = speed * dt;
  const r = moveTo(foe, sim, (dx > 0 ? dx : -dx) <= step ? x : foe.x + dir * step, false);
  return r === MOVED && Math.abs(x - foe.x) < near;
}

/** Turn to face dir: a TURN act when it is not already facing that way. Returns true when facing. */
function faceTo(foe, dir) {
  if (foe.facing === dir) return true;
  foe.turnTo = dir;
  setAct(foe, A.TURN);
  return false;
}

// ---- the post: bump, sniff, drag ---------------------------------------------------------------

/** The bump rule: its body overlaps his post in x and its lane is within `bump` of the post's depth. */
export function bumps(foe, hero, lanes) {
  if (!hero.posted) return false;
  const dz = foe.z - hero.postZ;
  if (dz > lanes.bump || dz < -lanes.bump) return false;
  const dx = foe.x - hero.postX;
  return dx <= foe.def.halfWidth && dx >= -foe.def.halfWidth;
}

/** It has found him on the post: hunt and drag. */
function find(foe, sim) {
  if (!foe.found) sim.emit("found", foe.x, foe.index, 0);
  foe.found = true;
  foe.dragX = sim.hero.postX;
  foe.meter = 1;
  foe.quiet = 0;
  setAlert(foe, sim, AL.HUNTING);
}

function startDrag(foe, sim) {
  foe.attack = DRAG;
  foe.hitMask = 0;
  foe.stumble = sim.rng.next() < sim.numbers.luck.stumble;
  foe.facing = sim.hero.postX >= foe.x ? 1 : -1;
  foe.act = A.DRAG;
  foe.t = 0;
}

// ---- attacks ------------------------------------------------------------------------------------

function startAttack(foe, sim, index) {
  foe.backT = 0;
  foe.attack = index;
  foe.hitMask = 0;
  foe.whiffed = foe.landed = false;
  foe.stumble = sim.rng.next() < sim.numbers.luck.stumble;
  foe.tracked = 0;
  foe.act = A.TELEGRAPH;
  foe.t = 0;
}

/** Hunters face him, approach, and attack in reach when they hold a spacing token. */
function hunt(foe, sim, dt) {
  const hero = sim.hero, N = sim.numbers, def = foe.def;
  if (!hero.present) {
    setAct(foe, A.IDLE);
    return;
  }
  // Posted: the ones that know where he hangs go and pull him down; the rest walk to where he was.
  if (hero.posted) {
    if (foe.sawHide || foe.found) {
      const px = hero.postX;
      foe.laneZ = foe.lanes.near;
      if (Math.abs(px - foe.x) <= def.attacks[DRAG].reach) {
        if (!foe.found) find(foe, sim);
        startDrag(foe, sim);
      } else {
        setAct(foe, A.CHASE);
        walkTo(foe, sim, px, def.speed.chase, dt);
        if (foe.blocked) blockedAtLamp(foe, sim, dt);
      }
      return;
    }
    // No contact: walk to the last-known point in the walk lane (and bump his post if it is there).
    foe.laneZ = foe.lanes.near;
    setAct(foe, A.CHASE);
    if (walkTo(foe, sim, foe.lastKnown, def.speed.chase, dt)) setAct(foe, A.IDLE);
    return;
  }
  const dx = hero.x - foe.x, d = dx < 0 ? -dx : dx;
  const dir = dx >= 0 ? 1 : -1;
  foe.laneZ = d <= N.alert.engage ? foe.lanes.fight : foe.lanes.near;
  if (!foe.contact) {
    // Out of sight: go where he was last seen.
    setAct(foe, A.CHASE);
    if (walkTo(foe, sim, foe.lastKnown, def.speed.chase, dt)) setAct(foe, A.IDLE);
    if (foe.blocked) blockedAtLamp(foe, sim, dt);
    return;
  }
  foe.facing = dir;
  if (barrierBetween(sim, foe.x, hero.x)) {
    // A closed fence, stile or gate between them: no attack through it; go over it.
    setAct(foe, A.CHASE);
    walkTo(foe, sim, hero.x, def.speed.chase, dt);
    if (foe.blocked) blockedAtLamp(foe, sim, dt);
    return;
  }
  if (lampBlocks(foe, sim)) {
    // He stands in a relit lamp's light (or it lies between them): a safe zone. No attack into
    // it: up to the light's edge, then it waits there (WAIT_EDGE: it groans, and gives him up
    // after edgeGiveUp s).
    setAct(foe, A.CHASE);
    const arrived = walkTo(foe, sim, hero.x, def.speed.chase, dt);
    if (foe.blocked || arrived || Math.abs(hero.x - foe.x) <= N.alert.near) blockedAtLamp(foe, sim, dt);
    return;
  }
  const tokenHolder = sim.tokenL === foe.index || sim.tokenR === foe.index;
  if (!tokenHolder) {
    // Hold back 2.5 m.
    const hold = N.alert.holdBack;
    if (d > hold + 0.1) {
      setAct(foe, A.CHASE);
      walkTo(foe, sim, hero.x - dir * hold, def.speed.chase, dt);
      foe.facing = dir;
      if (foe.blocked) blockedAtLamp(foe, sim, dt);
    } else setAct(foe, A.IDLE);
    return;
  }
  const pick = def.pick(foe, d, hero);
  if (pick >= 0) {
    startAttack(foe, sim, pick);
    return;
  }
  // Approach to the ideal distance of the first attack it prefers that is off cooldown (backing
  // off to it when he is too close for that attack, for at most BACK_OFF frames: if he keeps
  // following, the next attack it prefers will do); stand off at `standOff` while they all cool.
  let want = def.standOff, pref = -1;
  const prefer = def.prefer;
  for (let i = 0; i < prefer.length; i++) {
    const k = prefer[i];
    if (foe.cool[k] > 0) continue;
    if (d < def.attacks[k].ideal - 0.15 && foe.backT >= BACK_OFF && i < prefer.length - 1) continue;
    want = def.attacks[k].ideal;
    pref = k;
    break;
  }
  foe.backing = false;
  if (d > want + 0.05) {
    setAct(foe, A.CHASE);
    walkTo(foe, sim, hero.x - dir * want, def.speed.chase, dt);
    foe.facing = dir;
    if (foe.blocked) blockedAtLamp(foe, sim, dt);
  } else if (pref >= 0 && d < want - 0.15) {
    setAct(foe, A.CHASE);
    foe.backing = true;
    foe.backT++;
    walkTo(foe, sim, hero.x - dir * want, def.speed.search, dt);
    foe.facing = dir;
  } else setAct(foe, pref < 0 ? A.COOLDOWN : A.IDLE);
}

/** A hunter stopped by a lit lamp's edge: groans; lost after 6 s. */
function blockedAtLamp(foe, sim) {
  setAct(foe, A.WAIT_EDGE);
}

function waitEdge(foe, sim, dt) {
  foe.edgeT += dt;
  foe.facing = sim.hero.x >= foe.x ? 1 : -1;
  if (foe.edgeT >= sim.numbers.alert.edgeGiveUp) {
    foe.edgeT = 0;
    foe.lastKnown = foe.x;
    foe.point = foe.x;
    setAlert(foe, sim, AL.LOST);
    foe.lostT = 0;
    foe.quiet = 99;
    foe.meter = Math.min(foe.meter, sim.numbers.alert.searching);
    // It gave him up: it no longer sees or feels him while he stays in a lit lamp's light.
    foe.shunned = true;
    setAct(foe, A.LOOK);
  }
}

// ---- unaware: routes --------------------------------------------------------------------------

function route(foe, sim, dt) {
  const rt = foe.route, N = sim.numbers, def = foe.def;
  foe.laneZ = foe.laneHome;
  if (rt.kind === ROUTE_PATROL) {
    // Off the route (after a search): walk back onto it.
    if (foe.x < rt.from - 0.05 || foe.x > rt.to + 0.05) {
      const target = foe.x < rt.from ? rt.from : rt.to;
      setAct(foe, A.PATROL);
      walkTo(foe, sim, target, def.speed.patrol, dt);
      return;
    }
    const atEnd = foe.routeDir > 0 ? foe.x >= rt.to - 0.2 : foe.x <= rt.from + 0.2;
    if (foe.act === A.IDLE && atEnd) {
      // Waiting at an end, then turn round.
      const wait = foe.routeDir > 0 ? rt.wait1 : rt.wait0;
      if (foe.t >= wait * 60) {
        foe.routeDir = -foe.routeDir;
        faceTo(foe, foe.routeDir);
      }
      return;
    }
    if (foe.act === A.LOOK) {
      if (foe.t >= N.alert.look * 60) {
        foe.facing = foe.routeDir;
        setAct(foe, A.PATROL);
      }
      return;
    }
    if (foe.act !== A.PATROL) {
      if (!faceTo(foe, foe.routeDir)) return;
      setAct(foe, A.PATROL);
    }
    // Look round now and then.
    if (--foe.lookT <= 0) {
      const e = N.alert.lookEvery;
      foe.lookT = Math.round((e[0] + (e[1] - e[0]) * sim.rng.next()) * 60);
      foe.facing = -foe.routeDir;
      setAct(foe, A.LOOK);
      return;
    }
    const target = foe.routeDir > 0 ? rt.to : rt.from;
    if (walkTo(foe, sim, target, def.speed.patrol, dt) || foe.blocked) setAct(foe, A.IDLE);
    return;
  }
  // Guards (and woken sleepers) stand at home, looking back now and then.
  if (Math.abs(foe.x - foe.homeX) > 0.2) {
    setAct(foe, A.PATROL);
    walkTo(foe, sim, foe.homeX, def.speed.patrol, dt);
    return;
  }
  if (foe.act === A.LOOK) {
    if (foe.t >= rt.back * 60) {
      foe.facing = foe.homeFacing;
      setAct(foe, A.IDLE);
      foe.lookT = Math.round(rt.every * 60);
    }
    return;
  }
  if (foe.act !== A.IDLE) {
    if (!faceTo(foe, foe.homeFacing)) return;
    setAct(foe, A.IDLE);
  }
  if (rt.every > 0 && --foe.lookT <= 0) {
    foe.facing = -foe.homeFacing;
    setAct(foe, A.LOOK);
  }
}

// ---- suspicious, searching, lost --------------------------------------------------------------

function suspicious(foe, sim, dt) {
  const N = sim.numbers.alert;
  const dir = foe.stimX >= foe.x ? 1 : -1;
  if (foe.act !== A.SUSPECT && foe.act !== A.INVESTIGATE) {
    if (!faceTo(foe, dir)) return;
    setAct(foe, A.SUSPECT);
    return;
  }
  if (foe.act === A.SUSPECT) {
    foe.facing = dir;
    if (foe.t >= N.suspectTime * 60 && foe.quiet < N.rising) setAct(foe, A.INVESTIGATE);
    return;
  }
  // Steps toward it while the meter rises; stands again when it stops rising.
  if (foe.quiet >= N.rising) {
    setAct(foe, A.SUSPECT);
    foe.t = Math.round(N.suspectTime * 60);
    return;
  }
  walkTo(foe, sim, foe.stimX, N.suspectStep, dt);
}

/** postsNear's bit for his own staff in the ground (bits 0..29 are the level's posts). */
const OWN_BIT = 30;

/** The posts near a point: level posts and his staff in the ground. Returns a bitmask (bit i: level post i; bit OWN_BIT: his staff). */
function postsNear(sim, x, range) {
  let mask = 0;
  const posts = sim.level.posts;
  if (posts) for (let i = 0; i < posts.length && i < OWN_BIT; i++) if (Math.abs(posts[i].x - x) <= range) mask |= 1 << i;
  const hero = sim.hero;
  if (hero.staff === STAFF_AT.PLANTED && Math.abs(hero.staffX - x) <= range) mask |= 1 << OWN_BIT;
  return mask;
}

/** Is he hanging on the post that bit `bit` names? */
function onPost(hero, bit) {
  if (!hero.posted) return false;
  return bit === OWN_BIT ? hero.post === OWN_POST : hero.post === bit;
}

/** Searching and lost: walk to the point, sniff the posts there, look round, give up. */
function search(foe, sim, dt) {
  const N = sim.numbers, def = foe.def;
  const lost = foe.alert === AL.LOST;
  if (foe.phase === 0) {
    foe.laneZ = foe.lanes.near;
    setAct(foe, A.INVESTIGATE);
    if (walkTo(foe, sim, foe.point, def.speed.search, dt) || foe.blocked) {
      foe.phase = 1;
      foe.phaseT = 0;
    }
    return;
  }
  if (foe.phase === 1) {
    // Sniff each post within 1.5 m of the point, once per search.
    const near = postsNear(sim, foe.point, N.hide.sniffRange) & ~foe.sniffed;
    if (near) {
      let bit = 0;
      while (!(near & (1 << bit))) bit++;
      if (foe.act !== A.SNIFF) {
        setAct(foe, A.SNIFF);
        foe.phaseT = bit;
        return;
      }
      if (foe.t >= def.frames.sniff) {
        foe.sniffed |= 1 << foe.phaseT;
        if (onPost(sim.hero, foe.phaseT) && sim.rng.next() < N.hide.sniffChance) {
          find(foe, sim);
          startDrag(foe, sim);
          return;
        }
        setAct(foe, A.LOOK);
      }
      return;
    }
    foe.phase = 2;
    foe.phaseT = 0;
    setAct(foe, A.LOOK);
  }
  // Look round: face one way, then the other, every second.
  foe.phaseT += dt;
  if (foe.act !== A.LOOK) setAct(foe, A.LOOK);
  if (foe.t % 60 === 0) foe.facing = -foe.facing;
  const look = lost ? N.alert.lostSearch : N.alert.searchLook;
  if (foe.phaseT >= look) {
    foe.meter = Math.min(foe.meter, N.alert.after);
    foe.quiet = 0;
    setAlert(foe, sim, AL.UNAWARE);
    foe.facing = foe.route.kind === ROUTE_PATROL ? foe.routeDir : foe.homeFacing;
    setAct(foe, foe.route.kind === ROUTE_PATROL ? A.PATROL : A.IDLE);
  }
}

// ---- the alert level ------------------------------------------------------------------------------

function updateAlert(foe, sim) {
  const N = sim.numbers.alert;
  // A stimulus this step (perceive() has already counted this step into `quiet`).
  const fresh = foe.quiet <= sim.dt + 1e-9;
  if (foe.loud) {
    foe.loud = false;
    if (foe.alert !== AL.HUNTING) {
      foe.meter = Math.max(foe.meter, N.searching);
      foe.point = foe.loudX;
      setAlert(foe, sim, AL.SEARCHING);
      foe.phase = 0;
    }
  }
  if (foe.meter >= N.hunting && foe.alert !== AL.HUNTING) {
    // Hunting by ear (no sight yet): it goes where it heard him.
    if (!foe.contact) foe.lastKnown = foe.stimX;
    setAlert(foe, sim, AL.HUNTING);
  }
  else if (foe.meter >= N.searching && (foe.alert === AL.UNAWARE || foe.alert === AL.SUSPICIOUS) && fresh) {
    foe.point = foe.stimX;
    setAlert(foe, sim, AL.SEARCHING);
  } else if (foe.meter >= N.suspicious && foe.alert === AL.UNAWARE && fresh) setAlert(foe, sim, AL.SUSPICIOUS);
  if (foe.alert === AL.SUSPICIOUS && foe.meter < N.suspicious) setAlert(foe, sim, AL.UNAWARE);
  if (foe.alert === AL.HUNTING) {
    if (foe.contact || foe.found || (foe.sawHide && sim.hero.posted)) foe.lostT = 0;
    else foe.lostT++;
    if (foe.lostT >= N.lostAfter * 60) {
      foe.point = foe.lastKnown;
      foe.meter = Math.min(foe.meter, N.searching);
      setAlert(foe, sim, AL.LOST);
    }
  }
}

// ---- one step -------------------------------------------------------------------------------------

/** Free again after a reaction: blind if the blindness still runs, else decide next step. */
function free(foe) {
  foe.attack = -1;
  foe.act = foe.blindT > 0 ? A.BLIND : A.IDLE;
  foe.t = 0;
}

function behave(foe, sim, dt) {
  if (foe.alert === AL.HUNTING) hunt(foe, sim, dt);
  else if (foe.alert === AL.SEARCHING || foe.alert === AL.LOST) search(foe, sim, dt);
  else if (foe.alert === AL.SUSPICIOUS) suspicious(foe, sim, dt);
  else route(foe, sim, dt);
}

/**
 * One fixed step of a foe's mind and body.
 * @param {object} foe
 * @param {object} sim
 * @param {number} dt  s (1/60)
 */
export function thinkFoe(foe, sim, dt) {
  if (!foe.active || foe.act === A.DEAD) return;
  if (foe.frozen > 0) {
    foe.frozen--;
    return;
  }
  foe.t++;
  const cool = foe.cool;
  for (let i = 0; i < 4; i++) if (cool[i] > 0) cool[i]--;
  if (foe.poiseT > 0) foe.poiseT--;
  const N = sim.numbers, F = foe.def.frames, hero = sim.hero;
  // Knockback slides it (stopping at barriers and lamp edges).
  if (foe.push > 0) {
    const s = foe.push < 0.06 ? foe.push : 0.06;
    moveTo(foe, sim, foe.x + s * foe.pushDir, true);
    foe.push -= s;
  }
  if (foe.blindT > 0 && --foe.blindT === 0) {
    // Back from the blindness: searching where the light was.
    foe.meter = Math.max(foe.meter, N.strike.after);
    foe.point = foe.blindX;
    foe.alert = AL.SEARCHING;
    foe.phase = 0;
    emitAlert(foe, sim);
    if (foe.act === A.BLIND) free(foe);
  }
  if (foe.act !== A.COLLAPSE) perceive(foe, hero, sim, dt);
  if (foe.awake && foe.blindT <= 0 && foe.act !== A.COLLAPSE) updateAlert(foe, sim);
  // Saw-hide is forgotten once he is off the post and not climbing onto one (hidden: caught on a
  // level post's peg a few frames before he settles on it).
  if (!hero.posted && !hero.exposed && !hero.hidden) {
    foe.sawHide = false;
    foe.found = false;
  }
  // Exiting a lamp that lit around it.
  if (foe.exitX === foe.exitX && isFree(foe.act)) {
    foe.laneZ = foe.laneHome;
    setAct(foe, A.INVESTIGATE);
    if (walkTo(foe, sim, foe.exitX, foe.def.speed.search, dt)) {
      foe.exitX = NaN;
      if (foe.alert === AL.HUNTING) setAct(foe, A.WAIT_EDGE);
      else setAct(foe, A.IDLE);
    }
    easeLane(foe, dt);
    return;
  }
  switch (foe.act) {
    case A.SLEEP:
      if (foe.meter >= N.sense.sleepWake || foe.struck) {
        foe.awake = true;
        react(foe, A.WAKE, F.wake);
      }
      break;
    case A.WAKE:
      if (foe.t >= foe.reactT) {
        foe.route.kind = ROUTE_GUARD;
        foe.route.every = 0;
        if (foe.alert === AL.UNAWARE) {
          foe.point = foe.loud ? foe.loudX : foe.stimX;
          foe.loud = false;
          foe.meter = Math.max(foe.meter, N.alert.searching);
          setAlert(foe, sim, foe.meter >= N.alert.hunting ? AL.HUNTING : AL.SEARCHING);
        }
        free(foe);
      }
      break;
    case A.TURN:
      if (foe.t >= (F.turn >> 1)) foe.facing = foe.turnTo;
      if (foe.t >= F.turn) {
        setAct(foe, foe.alert === AL.UNAWARE && foe.route.kind === ROUTE_PATROL ? A.PATROL : A.IDLE);
        behave(foe, sim, dt);
      } else if (foe.alert === AL.HUNTING) {
        foe.facing = foe.turnTo;
        setAct(foe, A.IDLE);
        behave(foe, sim, dt);
      }
      break;
    case A.TELEGRAPH: {
      const atk = foe.def.attacks[foe.attack], af = atk.frames;
      if (hero.present && lampBlocks(foe, sim)) {
        // He reached a relit lamp's light before the blow: no attack into a safe zone.
        foe.attack = -1;
        setAct(foe, A.WAIT_EDGE);
        break;
      }
      // Facing tracks him through the telegraph (armour only stops interrupts).
      if (hero.present && !hero.hidden) foe.facing = hero.x >= foe.x ? 1 : -1;
      if (atk.scuttle && foe.t > FOE_TIMERS.scuttleFrom) {
        const span = af.telegraph - FOE_TIMERS.scuttleFrom;
        const want = atk.scuttle / span;
        const dx = hero.x - foe.x;
        if (dx * foe.facing > atk.reach * 0.5) moveTo(foe, sim, foe.x + foe.facing * want, true);
      }
      if (foe.t >= af.telegraph) {
        // The cooldown runs from here (an interrupted recovery does not skip it).
        cool[foe.attack] = (af.second ? af.second + af.active : af.active) + af.recovery + af.cooldown;
        if (foe.stumble) {
          // Tripped on its own feet: the attack whiffs and leaves an opening.
          sim.emit("stumble", foe.x, foe.index, foe.attack);
          react(foe, A.STAGGER, FOE_TIMERS.stumble);
          foe.open = true;
        } else {
          foe.act = A.ACTIVE;
          foe.t = 0;
          foe.hitMask = 0;
        }
      }
      break;
    }
    case A.ACTIVE: {
      const atk = foe.def.attacks[foe.attack], af = atk.frames;
      if (atk.lunge && foe.t <= FOE_TIMERS.lunge) moveTo(foe, sim, foe.x + foe.facing * atk.lunge / FOE_TIMERS.lunge, true);
      const len = af.second ? af.second + af.active : af.active;
      if (foe.t >= len) {
        if (!foe.landed) foe.whiffed = true;
        foe.act = A.RECOVER;
        foe.t = 0;
        foe.open = foe.whiffed && !!atk.opening;
      }
      break;
    }
    case A.RECOVER: {
      const atk = foe.def.attacks[foe.attack], af = atk.frames;
      if (atk.hop && foe.landed && foe.t <= FOE_TIMERS.hop) moveTo(foe, sim, foe.x - foe.facing * atk.hop / FOE_TIMERS.hop, true);
      if (foe.t >= af.recovery) {
        if (atk.kind === "glean" && foe.landed && af.gnaw) {
          react(foe, A.GNAW, af.gnaw);
        } else free(foe);
        foe.open = false;
      }
      break;
    }
    case A.DRAG: {
      const af = foe.def.attacks[DRAG].frames;
      foe.laneZ = foe.lanes.near;
      if (foe.t === af.telegraph) {
        if (foe.stumble) {
          sim.emit("stumble", foe.x, foe.index, DRAG);
          react(foe, A.STAGGER, FOE_TIMERS.stumble);
          foe.open = true;
          break;
        }
        if (hero.posted && Math.abs(hero.postX - foe.dragX) < 0.05) sim.dragDown(foe);
      }
      if (foe.t >= af.telegraph + af.active + af.recovery) {
        foe.found = false;
        foe.sawHide = false;
        free(foe);
      }
      break;
    }
    case A.GNAW:
    case A.FLINCH:
    case A.STAGGER:
    case A.GETUP:
      if (foe.t >= foe.reactT) free(foe);
      break;
    case A.FALL:
      if (foe.t >= foe.reactT) {
        foe.act = A.DOWN;
        foe.t = 0;
      }
      break;
    case A.DOWN:
      if (--foe.downT <= 0) react(foe, A.GETUP, F.getUp);
      break;
    case A.BLIND:
      // Staggers about with its hands over its eyes.
      if (foe.t % 40 === 0) foe.facing = -foe.facing;
      moveTo(foe, sim, foe.x + foe.facing * 0.25 * dt, true);
      break;
    case A.CLIMB:
      if (foe.t >= foe.reactT) {
        foe.x = foe.climbTo;
        free(foe);
      }
      break;
    case A.COLLAPSE:
      if (foe.t >= foe.reactT) {
        foe.act = A.DEAD;
        foe.dead = true;
        foe.collapsing = false;
      }
      break;
    case A.GRAB_HOLD:
      if (hero.grabFoe !== foe.index) free(foe);
      break;
    case A.WAIT_EDGE:
      if (foe.alert !== AL.HUNTING) {
        foe.edgeT = 0;
        behave(foe, sim, dt);
        break;
      }
      waitEdge(foe, sim, dt);
      if (foe.act === A.WAIT_EDGE && hero.present && !lampBlocks(foe, sim)) {
        foe.edgeT = 0;
        behave(foe, sim, dt);
      }
      break;
    default:
      behave(foe, sim, dt);
  }
  // Hunters groan every 3 s.
  if (foe.alert === AL.HUNTING && !isReeling(foe.act) && foe.act !== A.COLLAPSE) {
    foe.groanT += dt;
    if (foe.groanT >= N.alert.groanEvery) {
      foe.groanT = 0;
      sim.emit("groan", foe.x, foe.index, 0);
      sim.noise(foe.x, N.noise.groan, false, foe.index);
    }
  }
  // The bump rule.
  if (hero.posted && !foe.found && foe.act !== A.DRAG && !isReeling(foe.act) && bumps(foe, hero, foe.lanes)) {
    find(foe, sim);
    startDrag(foe, sim);
  }
  easeLane(foe, dt);
}

/** Would chasing him now cross a lit lamp's light? */
function lampBlocks(foe, sim) {
  const hx = sim.hero.x, lamps = sim.lamps;
  for (let i = 0; i < lamps.length; i++) {
    const l = lamps[i];
    if (!l.lit) continue;
    const lo = l.x - l.radius, hi = l.x + l.radius;
    const a = foe.x < hx ? foe.x : hx, b = foe.x < hx ? hx : foe.x;
    if (b > lo && a < hi) return true;
  }
  return false;
}

function easeLane(foe, dt) {
  const dz = foe.laneZ - foe.z, s = 2 * dt;
  foe.z = dz > s ? foe.z + s : dz < -s ? foe.z - s : foe.laneZ;
}

// ---- presentation ----------------------------------------------------------------------------------

const ATTACK_ACTS = [A.TELEGRAPH, A.ACTIVE, A.RECOVER];

/**
 * The clip the view plays for a foe (chars/undead.js clip names), written into `out` (reused):
 * { clip, once, at (s into the clip), speed (m/s of travel for gait clips; negative when it backs
 * off), attack (key or null) }.
 */
export function foePresentation(foe, out) {
  const def = foe.def;
  out.once = true;
  out.at = foe.t / 60;
  out.speed = 0;
  out.attack = null;
  switch (foe.act) {
    case A.SLEEP: out.clip = "sleep"; out.once = false; break;
    case A.WAKE: out.clip = "wake"; break;
    case A.PATROL: out.clip = "shamble"; out.once = false; out.speed = def.speed.patrol; break;
    case A.INVESTIGATE:
      out.clip = "shamble";
      out.once = false;
      out.speed = foe.alert === AL.SUSPICIOUS ? 0.4 : def.speed.search;
      break;
    case A.CHASE:
      // Backing off to an attack's distance: the lurch played backward.
      out.clip = "lurch";
      out.once = false;
      out.speed = foe.backing ? -def.speed.search : def.speed.chase;
      break;
    case A.LOOK: out.clip = "search"; out.once = false; break;
    case A.SUSPECT: out.clip = "suspicious"; out.once = false; break;
    case A.SNIFF: out.clip = "sniff"; break;
    case A.TELEGRAPH:
    case A.ACTIVE:
    case A.RECOVER: {
      const atk = def.attacks[foe.attack], af = atk.frames;
      out.clip = atk.key;
      out.attack = atk.key;
      const len = af.second ? af.second + af.active : af.active;
      out.at = (foe.act === A.TELEGRAPH ? foe.t : foe.act === A.ACTIVE ? af.telegraph + foe.t : af.telegraph + len + foe.t) / 60;
      break;
    }
    case A.DRAG: out.clip = "drag"; out.attack = "drag"; break;
    case A.GNAW: out.clip = "gnaw"; break;
    case A.FLINCH: out.clip = "flinch"; break;
    case A.STAGGER: out.clip = "stagger"; break;
    case A.FALL: out.clip = "fall"; break;
    case A.DOWN: out.clip = "down"; out.once = false; break;
    case A.GETUP: out.clip = "getUp"; break;
    case A.BLIND: out.clip = "blind"; out.once = false; break;
    case A.GRAB_HOLD: out.clip = "grabHold"; out.once = false; break;
    case A.CLIMB: out.clip = "climb"; break;
    case A.COLLAPSE: out.clip = "collapse"; break;
    case A.DEAD: out.clip = "collapse"; out.at = def.frames.collapse / 60; break;
    default: out.clip = "idle"; out.once = false;
  }
  return out;
}

export { ATTACK_ACTS, isFree };
