// The game as a fixed-step simulation (contract §1.3): 1/60 s per sim.step(). ui/play.js keeps an
// accumulator and plays clips to match the states here; tests drive it directly. Everything is
// made in createSim; step() allocates nothing. All luck goes through sim.rng (makeRng(seed)).
//
//   const sim = createSim({ level = LEVEL1, weapon = "staff", seed = 1, numbers = NUMBERS });
//   sim.input     { move: -1|0|1, run, cup, cupToggle, jump, attack, dodge, parry, handsDown,
//                   handsHeld, handsUp, staff, toward }: `jump`, `attack`, `dodge`, `parry`,
//                   `handsDown`, `handsUp`, `staff` and `cupToggle` are edges the sim clears each step
//   sim.step()    one step: hit stop freezes the hero and the struck foes, not the others
//   sim.hitStop   frames of hit stop left (max over hero.frozen and every foe.frozen)
//   sim.hero, sim.foes (fixed length: the level's foes + 4 spare slots: laidout, thresher,
//                 gleaner, laidout), sim.lamps [{ x, z, height, radius, end, lit, litAt }],
//                 sim.barriers [{ x, kind, height, lift, open }], sim.lastLamp
//   sim.frame, sim.time, sim.done
//   sim.events    { buf: Event[64], head, count, drain(fn) }; Event { type, frame, x, a, b }
//   sim.counts    { [type]: number } every event type counted since the start (tests, debug)
//   sim.noise(x, radius, loud); sim.relight(); sim.restart()
//   test hooks    sim.spawn(key, x, { facing, lane, alert, meter, route }) → index; sim.clearFoes();
//                 sim.teleport(x); sim.setHealth(v); sim.setWeapon(key); sim.snapshot() (allocates)
//
// Event types and their a/b:
//   swing (hit index), hit (foe, rot), hurt (foe, flame), parry (foe), knockdown (foe),
//   layToRest (foe), noise (radius, loud 0/1), alert (foe, new level), plant, hidden (post),
//   found (foe), strike (radius, foes caught), lampLit (lamp), death (foe that did it), relight
//   (lamp or −1), grab (foe), free (foe), glean (foe, flame), pull, end (lamp), and additions:
//   groan (foe), stumble (foe, attack), ember (foe, flame), gate (barrier), drag (foe), thrown (foe)
//
// Pure: imports only play/ modules, runs in node.

import { NUMBERS, makeRng } from "./rules.js";
import { FOE_TIMERS } from "./frames.js";
import { FOES } from "./foes.js";
import { LEVEL1 } from "./level.js";
import { weaponFor, ruleApplies, HIT } from "./weapons.js";
import { hear } from "./perception.js";
import {
  ACT, ACT_NAMES, ALERT, ALERT_NAMES, createFoe, resetFoe, thinkFoe, isAttacking, isReeling, knockDown, layToRest, react,
} from "./brain.js";
import {
  HSTATE, HSTATE_NAMES, STAFF_AT, STAFF_NAMES, createHero, resetHero, stepHero, takeInput, damageHero, knockHero, OWN_POST,
} from "./hero.js";
import { resolveFoeHits, resolveHeroHits } from "./combat.js";

/** Every event type (the ring's `type` strings and `sim.counts` keys). */
export const EVENT_TYPES = [
  "swing", "hit", "hurt", "parry", "knockdown", "layToRest", "noise", "alert", "plant", "hidden", "found",
  "strike", "lampLit", "death", "relight", "grab", "free", "glean", "pull", "end",
  "groan", "stumble", "ember", "gate", "drag", "thrown",
];
/** Spare foe slots after the level's own: keys the view makes a figure for. */
export const SPARE_KEYS = ["laidout", "thresher", "gleaner", "laidout"];
const RING = 64;

const ALERT_BY_NAME = { unaware: 0, suspicious: 1, searching: 2, hunting: 3, lost: 4 };

/**
 * A new simulation of `level` at its start.
 * @param {{ level?: object, weapon?: string, seed?: number, numbers?: object }} [opts]
 */
export function createSim({ level = LEVEL1, weapon = "staff", seed = 1, numbers = NUMBERS } = {}) {
  const dt = 1 / 60;
  const lanes = level.lane;
  const buf = [];
  for (let i = 0; i < RING; i++) buf.push({ type: "", frame: 0, x: 0, a: 0, b: 0 });
  const counts = {};
  for (const t of EVENT_TYPES) counts[t] = 0;

  const sim = {
    level, numbers, dt, seed,
    rng: makeRng(seed),
    weapon: weaponFor(weapon),
    input: {
      move: 0, run: false, cup: false, cupToggle: false, jump: false, attack: false, dodge: false, parry: false,
      handsDown: false, handsHeld: false, handsUp: false, staff: false, toward: false,
    },
    hero: null, foes: [],
    lamps: level.lamps.map((l) => ({ x: l.x, z: l.z, height: l.height, radius: l.radius, end: !!l.end, lit: false, litAt: -1 })),
    barriers: (level.barriers || []).map((b) => ({ x: b.x, kind: b.kind, height: b.height, lift: b.lift || 0, open: false })),
    lastLamp: -1,
    frame: 0, time: 0, done: false, hitStop: 0,
    tokenL: -1, tokenR: -1,
    counts,
    events: {
      buf, head: 0, count: 0,
      /** Calls fn(event) for each pending event, oldest first, then empties the ring. */
      drain(fn) {
        const ev = sim.events;
        while (ev.count > 0) {
          const e = ev.buf[ev.head];
          ev.head = (ev.head + 1) % RING;
          ev.count--;
          fn(e);
        }
      },
    },
  };

  /** Put an event in the ring (the oldest is overwritten when it is full). */
  sim.emit = (type, x, a, b) => {
    const ev = sim.events;
    let slot;
    if (ev.count < RING) {
      slot = (ev.head + ev.count) % RING;
      ev.count++;
    } else {
      slot = ev.head;
      ev.head = (ev.head + 1) % RING;
    }
    const e = ev.buf[slot];
    e.type = type;
    e.frame = sim.frame;
    e.x = x;
    e.a = a;
    e.b = b;
    counts[type]++;
  };

  /** A noise at x: every foe within radius × its hearing hears it (`src` = the foe making it, or −1). */
  sim.noise = (x, radius, loud = radius >= numbers.noise.loudFrom, src = -1) => {
    sim.emit("noise", x, radius, loud ? 1 : 0);
    const foes = sim.foes;
    for (let i = 0; i < foes.length; i++) if (i !== src && foes[i].active) hear(foes[i], x, radius, loud, numbers);
  };

  sim.hero = createHero(level, numbers);
  for (let i = 0; i < level.foes.length; i++) {
    const spec = level.foes[i];
    sim.foes.push(createFoe(spec, FOES[spec.key], i));
  }
  for (let i = 0; i < SPARE_KEYS.length; i++) {
    const key = SPARE_KEYS[i], index = level.foes.length + i;
    const f = createFoe({ id: `spare${i}`, key, x: level.start.x, lane: FOES[key].lane, facing: 1, route: { kind: "guard" } }, FOES[key], index);
    f.active = false;
    sim.foes.push(f);
  }
  for (const f of sim.foes) {
    f.lanes = lanes;
    resetFoe(f);
  }

  // ---- the rules the hero's moves call into ----

  /** He lights lamp i: a checkpoint, a safe zone, the last ember back, foes and points pushed out. */
  sim.lightLamp = (i) => {
    const l = sim.lamps[i];
    if (!l || l.lit) return;
    l.lit = true;
    l.litAt = sim.frame;
    sim.lastLamp = i;
    sim.hero.emberReady = true;
    sim.emit("lampLit", l.x, i, 0);
    applyLamp(l, true);
    if (l.end) sim.finish(); // lighting the end lamp ends the level (the move plays out)
  };

  /** Clamp what lies inside a lit lamp to its edges: foes walk out, points and routes are cut. */
  function applyLamp(l, evacuate) {
    const lo = l.x - l.radius, hi = l.x + l.radius;
    const edge = (x) => (x - l.x < 0 ? lo - 0.05 : hi + 0.05);
    for (const f of sim.foes) {
      if (f.dead) continue;
      const rt = f.route;
      if (rt.kind === 0 && lo < rt.to && hi > rt.from) {
        if (l.x > (rt.from + rt.to) / 2) rt.to = Math.min(rt.to, lo - 0.05);
        else rt.from = Math.max(rt.from, hi + 0.05);
      }
      if (f.lastKnown > lo && f.lastKnown < hi) f.lastKnown = edge(f.lastKnown);
      if (f.point > lo && f.point < hi) f.point = edge(f.point);
      if (f.stimX > lo && f.stimX < hi) f.stimX = edge(f.stimX);
      if (f.loudX > lo && f.loudX < hi) f.loudX = edge(f.loudX);
      if (f.homeX > lo && f.homeX < hi) f.homeX = edge(f.homeX);
      // It walks until it is clear of the light (walkTo stops `near` short of its goal).
      if (evacuate && f.active && f.x > lo && f.x < hi) f.exitX = edge(f.x) + (f.x < l.x ? -1 : 1) * numbers.alert.near;
    }
  }

  /** Strike a Light from the post at charge c (0.25..1). */
  sim.strike = (c) => {
    const S = numbers.strike, hero = sim.hero;
    const radius = S.radius0 + S.radiusGain * c;
    const blind = Math.round((S.blind0 + S.blindGain * c) * 60);
    let caught = 0;
    sim.noise(hero.x, numbers.noise.strike, true, -1);
    for (const f of sim.foes) {
      if (!f.active || f.dead || f.collapsing) continue;
      const d = Math.abs(f.x - hero.x);
      if (d > radius) continue;
      caught++;
      f.rot -= sim.weapon.hits[HIT.STRIKE].rot;
      f.struck = true;
      if (ruleApplies(sim.weapon, f.def, "layToRest") || f.rot <= 0) {
        layToRest(f);
        sim.emit("layToRest", f.x, f.index, 0);
        continue;
      }
      f.blindT = blind;
      f.blindX = hero.x;
      f.meter = 1;
      f.found = f.sawHide = false;
      f.contact = f.seen = false;
      if (d <= S.knockdownWithin) {
        knockDown(f);
        sim.emit("knockdown", f.x, f.index, 0);
      } else react(f, ACT.STAGGER, FOE_TIMERS.staggerStrike);
    }
    sim.emit("strike", hero.x, radius, caught);
  };

  /** A foe pulls him off his post: 0.10 flame, knocked down beside it; his staff stays in the ground. */
  sim.dragDown = (foe) => {
    const hero = sim.hero;
    sim.emit("drag", hero.x, foe.index, numbers.health.drag);
    sim.emit("hurt", hero.x, foe.index, numbers.health.drag);
    const side = foe.x >= hero.postX ? -1 : 1;
    if (damageHero(hero, sim, numbers.health.drag, foe.index)) return;
    knockHero(hero, sim, side, 0.4);
  };

  /** Shaken free of a grab: the foe staggers 48 f. */
  sim.shakeFree = (index) => {
    const hero = sim.hero, f = sim.foes[index];
    hero.grabFoe = -1;
    hero.state = HSTATE.IDLE;
    hero.t = 0;
    hero.serial++;
    hero.iframes = Math.max(hero.iframes, 12);
    if (f) {
      react(f, ACT.STAGGER, FOE_TIMERS.staggerShake);
      f.push = 0.3;
      f.pushDir = f.x >= hero.x ? 1 : -1;
      sim.emit("free", hero.x, index, 0);
    }
  };

  /** Held too long: thrown, +0.15 flame lost and knocked down. */
  sim.throwHero = (index) => {
    const hero = sim.hero, f = sim.foes[index];
    hero.grabFoe = -1;
    sim.emit("thrown", hero.x, index, numbers.health.grabThrow);
    if (f) {
      f.act = ACT.RECOVER;
      f.t = 0;
      f.attack = 1;
    }
    if (damageHero(hero, sim, numbers.health.grabThrow, index)) return;
    knockHero(hero, sim, f && f.x >= hero.x ? -1 : 1, 0.8);
  };

  /** The gate is lifted open. */
  sim.openGate = (i) => {
    const b = sim.barriers[i];
    if (!b || b.open) return;
    b.open = true;
    sim.emit("gate", b.x, i, 0);
  };

  /** The end lamp is lit: the level is done. */
  sim.finish = () => {
    if (sim.done) return;
    sim.done = true;
    sim.emit("end", sim.hero.x, sim.lastLamp, 0);
  };

  /** Back at the last lit lamp (or the start): flame 1, staff slung, foes not laid to rest reset. Not once the level is done. */
  sim.relight = () => {
    // The level is won (the end lamp is lit): nothing takes him back (the end card comes).
    if (sim.done) return;
    const hero = sim.hero;
    const lamp = sim.lastLamp >= 0 ? sim.lamps[sim.lastLamp] : null;
    resetHero(hero, lamp ? lamp.x : level.start.x, level.start.facing);
    hero.state = HSTATE.RELIGHT;
    hero.present = false;
    hero.serial++;
    for (const f of sim.foes) {
      if (!f.active || f.dead || f.collapsing) continue; // the laid to rest stay down
      resetFoe(f);
    }
    for (const l of sim.lamps) if (l.lit) applyLamp(l, false);
    sim.tokenL = sim.tokenR = -1;
    sim.emit("relight", hero.x, sim.lastLamp, 0);
  };

  /** Everything back to the level's start (lamps dead, every foe back, the seed replayed). */
  sim.restart = () => {
    sim.rng.reset(seed);
    for (const l of sim.lamps) {
      l.lit = false;
      l.litAt = -1;
    }
    for (const b of sim.barriers) b.open = false;
    sim.lastLamp = -1;
    sim.frame = 0;
    sim.time = 0;
    sim.done = false;
    sim.hitStop = 0;
    sim.tokenL = sim.tokenR = -1;
    sim.events.head = sim.events.count = 0;
    for (const t of EVENT_TYPES) counts[t] = 0;
    resetHero(sim.hero, level.start.x, level.start.facing);
    sim.hero.deaths = 0; // a count per run: a restart is a new run
    for (let i = 0; i < sim.foes.length; i++) {
      const f = sim.foes[i];
      f.dead = false;
      f.active = i < level.foes.length;
      if (i < level.foes.length) {
        f.spec = level.foes[i];
        f.def = FOES[f.spec.key];
        f.key = f.def.key;
      }
      resetFoe(f);
    }
    clearInput();
  };

  // ---- spacing ----

  /** At most two attack at once, one from each side: an attacker keeps its side's token. */
  const eligible = (i) => {
    const f = sim.foes[i];
    return f.active && !f.dead && f.alert === ALERT.HUNTING && !isReeling(f.act);
  };
  const busy = (i) => i >= 0 && eligible(i) && isAttacking(sim.foes[i].act);
  function assignTokens() {
    const hero = sim.hero, foes = sim.foes;
    let l = busy(sim.tokenL) ? sim.tokenL : -1;
    let r = busy(sim.tokenR) ? sim.tokenR : -1;
    if (l < 0 || r < 0) {
      let bl = -1, br = -1, dl = 1e9, dr = 1e9;
      for (let i = 0; i < foes.length; i++) {
        if (i === l || i === r || !eligible(i)) continue;
        const d = foes[i].x - hero.x;
        if (d <= 0) {
          if (-d < dl) {
            dl = -d;
            bl = i;
          }
        } else if (d < dr) {
          dr = d;
          br = i;
        }
      }
      if (l < 0) l = bl;
      if (r < 0) r = br;
    }
    sim.tokenL = l;
    sim.tokenR = r;
  }

  function clearInput() {
    const inp = sim.input;
    inp.jump = inp.attack = inp.dodge = inp.parry = inp.handsDown = inp.handsUp = inp.staff = inp.cupToggle = false;
  }

  /** One fixed step of 1/60 s. */
  sim.step = () => {
    sim.frame++;
    sim.time += dt;
    const hero = sim.hero, input = sim.input;
    assignTokens();
    takeInput(hero, input);
    if (hero.frozen > 0) hero.frozen--;
    else if (hero.state !== HSTATE.DONE) stepHero(hero, input, sim, dt);
    clearInput();
    const foes = sim.foes;
    for (let i = 0; i < foes.length; i++) thinkFoe(foes[i], sim, dt);
    resolveHeroHits(sim);
    resolveFoeHits(sim);
    let stop = hero.frozen;
    for (let i = 0; i < foes.length; i++) if (foes[i].frozen > stop) stop = foes[i].frozen;
    sim.hitStop = stop;
  };

  // ---- test hooks ----

  /**
   * Put a foe of `key` at x in a free spare slot (same key first). Returns its index, or −1.
   * opts: facing (±1), lane ("near" | "far" | "fight" | z), alert (name or ALERT), meter, route.
   */
  sim.spawn = (key, x, opts = {}) => {
    const def = FOES[key];
    if (!def) return -1;
    const first = level.foes.length;
    let slot = -1;
    for (let i = first; i < sim.foes.length && slot < 0; i++) if (!sim.foes[i].active && sim.foes[i].key === key) slot = i;
    for (let i = first; i < sim.foes.length && slot < 0; i++) if (!sim.foes[i].active) slot = i;
    for (let i = 0; i < first && slot < 0; i++) if (!sim.foes[i].active && sim.foes[i].key === key) slot = i;
    if (slot < 0) return -1;
    const f = sim.foes[slot];
    f.def = def;
    f.key = key;
    f.spec = { id: f.spec.id, key, x, lane: opts.lane ?? def.lane, facing: opts.facing ?? 1, route: opts.route || { kind: "guard" } };
    f.dead = false;
    f.active = true;
    resetFoe(f);
    const alert = typeof opts.alert === "string" ? ALERT_BY_NAME[opts.alert.toLowerCase()] : opts.alert;
    if (opts.meter !== undefined) f.meter = opts.meter;
    if (alert !== undefined && alert !== ALERT.UNAWARE) {
      f.awake = true;
      if (f.act === ACT.SLEEP) f.act = ACT.IDLE;
      f.alert = alert;
      f.point = f.lastKnown = f.stimX = sim.hero.x;
      f.quiet = 0;
      if (alert === ALERT.HUNTING) f.meter = 1;
      else if (opts.meter === undefined) f.meter = alert === ALERT.SEARCHING ? numbers.alert.searching : numbers.alert.suspicious;
    }
    return slot;
  };

  /** Take every foe out of play. */
  sim.clearFoes = () => {
    for (const f of sim.foes) f.active = false;
    sim.tokenL = sim.tokenR = -1;
  };

  /** Put the hero at x, standing (off any post). */
  sim.teleport = (x) => {
    const hero = sim.hero;
    hero.x = x;
    hero.vx = hero.vy = hero.y = 0;
    hero.posted = hero.hidden = hero.exposed = false;
    hero.post = -1;
    hero.grabFoe = -1;
    if (hero.staff === STAFF_AT.PLANTED || hero.staff === STAFF_AT.DROPPED) hero.staff = STAFF_AT.SLUNG;
    hero.state = HSTATE.IDLE;
    hero.t = 0;
    hero.serial++;
    hero.present = true;
  };

  sim.setHealth = (v) => {
    sim.hero.health = Math.max(0, Math.min(1, v));
  };

  sim.setWeapon = (key) => {
    sim.weapon = weaponFor(key);
  };

  /** A plain copy of the state for tests and debug (allocates). */
  sim.snapshot = () => {
    const h = sim.hero;
    return {
      frame: sim.frame,
      hero: {
        x: h.x, y: h.y, state: HSTATE_NAMES[h.state], stateId: h.state, health: h.health, staff: STAFF_NAMES[h.staff],
        staffX: h.staffX, staffZ: h.staffZ, posted: h.posted, hidden: h.hidden, charge: h.charge, weapon: sim.weapon.key,
        frozen: h.frozen, facing: h.facing, cupped: h.cupped, iframes: h.iframes, emberReady: h.emberReady,
        post: h.post === OWN_POST ? "own" : h.post,
      },
      foes: sim.foes.filter((f) => f.active).map((f) => ({
        index: f.index, id: f.id, key: f.key, x: f.x, z: f.z, facing: f.facing,
        alert: ALERT_NAMES[f.alert], act: ACT_NAMES[f.act], meter: f.meter, rot: f.rot,
        down: f.act === ACT.FALL || f.act === ACT.DOWN, dead: f.dead || f.collapsing, sawHide: f.sawHide,
        frozen: f.frozen, blind: f.blindT > 0,
      })),
      lamps: sim.lamps.map((l) => ({ x: l.x, lit: l.lit })),
      gates: sim.barriers.filter((b) => b.kind === "gate").map((b) => ({ x: b.x, open: b.open })),
      lastLamp: sim.lastLamp,
      done: sim.done,
      hitStop: sim.hitStop,
    };
  };

  return sim;
}

