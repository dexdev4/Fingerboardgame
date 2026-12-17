// The level format and level 1, "The Last Field" (design.md §9, contract §6.1). The logic is 1D
// along x; lanes are depth (z) for the picture and for the bump rule. world/fallow.js builds the
// stage's props from the same object, so a prop and its rule are in one place.
//
//   lane       { minX, maxX, z, near, far, fight, post, bump }
//   start      { x, facing }
//   lamps      [{ x, z, height, radius, end? }]          dead until he lights them (checkpoints)
//   posts      [{ x, z, kind: "own" | "empty" }]           climbable level posts
//   decoys     [{ x, z }]                                  straw men (zombies ignore them)
//   cover      [{ from, to, factor, kind, z }]             the zone × factor while cupped
//   zones      [{ from, to, light }]                       zone light (sight) by x
//   barriers   [{ x, kind: "fence" | "stile" | "gate", height, lift? }]
//   foes       [{ id, key, x, lane, facing, route }]        route: patrol { from, to, wait: [a, b] },
//                                                           guard { look?: { every, back } }, sleep
//   pickups    [{ x, weapon }]                             (format only; none in level 1)
//   end        { lamp }                                    lighting this lamp ends the level
//
// validateLevel(level) → string[] of problems (empty = fine).
//
// Pure: no imports, runs in node.

/** Level 1, "The Last Field". */
export const LEVEL1 = {
  key: "fallow1", name: "The Last Field",
  lane: { minX: -26, maxX: 26, z: 0, near: 0, far: -0.6, fight: -0.25, post: -0.15, bump: 0.35 },
  // near: the walk lane's depth (the Gleaner, and every searcher walking to a last-known point).
  // post: the depth of a staff he plants (STAFF.plantBehind behind the walk lane).
  // bump: a foe finds a posted Stook when its body overlaps the post in x (|dx| ≤ halfWidth) and
  //       its lane is within `bump` of the post's z: walk/near (0) and fight (−0.25) lanes bump his
  //       planted post (−0.15); the far lane (−0.6) never does; level posts (−1.1, −1.3) are bumped by nobody.
  start: { x: -25, facing: 1 },
  lamps: [
    { x: -21.5, z: -1.0, height: 1.95, radius: 4 },
    { x: 1, z: -1.0, height: 1.95, radius: 4 },
    { x: 25, z: -1.0, height: 1.95, radius: 4, end: true },
  ],
  posts: [{ x: -24, z: -1.3, kind: "own" }, { x: -5, z: -1.1, kind: "empty" }], // climbable (Hands → Climb at |dx| < 0.6)
  decoys: [{ x: -14, z: -1.1 }, { x: 9, z: -1.1 }, { x: 19, z: -1.2 }],
  cover: [{ from: -18, to: -16.5, factor: 0.5, kind: "hedge", z: 0.55 }],
  zones: [
    { from: -26, to: -19, light: 1.0 }, { from: -19, to: -10, light: 0.7 }, { from: -10, to: 4, light: 1.0 },
    { from: 4, to: 16, light: 0.85 }, { from: 16, to: 26, light: 1.0 },
  ],
  barriers: [{ x: -9, kind: "fence", height: 0.8 }, { x: 4, kind: "stile", height: 0.8 }, { x: 15, kind: "gate", lift: 2.5, height: 1.4 }],
  foes: [
    { id: "z1", key: "laidout", x: -12, lane: "far", facing: -1, route: { kind: "patrol", from: -17, to: -10, wait: [3, 3] } },
    { id: "z2", key: "laidout", x: -4, lane: "far", facing: -1, route: { kind: "patrol", from: -8, to: 0, wait: [2.5, 3.5] } },
    { id: "z3", key: "laidout", x: 5.5, lane: "far", facing: 1, route: { kind: "sleep" } },
    { id: "z4", key: "thresher", x: 12.5, lane: "far", facing: -1, route: { kind: "guard", look: { every: 10, back: 4 } } },
    { id: "z5", key: "gleaner", x: 20, lane: "near", facing: 1, route: { kind: "patrol", from: 17, to: 23, wait: [1.5, 1.5] } },
  ],
  pickups: [], // { x, weapon } (format only; none in level 1)
  end: { lamp: 2 },
};

const FOE_KEYS = ["laidout", "thresher", "gleaner"];
const LANES = ["near", "far", "fight"];

/**
 * Checks a level against the rules the brain and the stage rely on.
 * @param {object} level
 * @returns {string[]} problems (empty = fine)
 */
export function validateLevel(level) {
  const out = [];
  const lane = level.lane;
  if (!lane || !(lane.minX < lane.maxX)) return ["lane: minX must be below maxX"];
  const inside = (x) => x >= lane.minX && x <= lane.maxX;
  const where = (what, x) => {
    if (!Number.isFinite(x) || !inside(x)) out.push(`${what} at x ${x} is outside the lane ${lane.minX}…${lane.maxX}`);
  };
  where("start", level.start?.x);
  const lamps = level.lamps || [];
  lamps.forEach((l, i) => {
    where(`lamp ${i}`, l.x);
    if (!(l.radius > 0)) out.push(`lamp ${i} has no radius`);
    if (i > 0 && !(l.x > lamps[i - 1].x)) out.push(`lamps are not sorted by x (lamp ${i})`);
  });
  const end = level.end?.lamp;
  if (!(end >= 0 && end < lamps.length)) out.push("end.lamp is not a lamp");
  for (const [name, list] of [["post", level.posts || []], ["decoy", level.decoys || []]]) {
    list.forEach((p, i) => {
      where(`${name} ${i}`, p.x);
      if (!(p.z <= -1.0)) out.push(`${name} ${i} at z ${p.z} is not behind the far lane (z ≤ −1.0)`);
      if (lane.bump !== undefined && Math.abs(p.z - lane.near) <= lane.bump) out.push(`${name} ${i} could be bumped from the walk lane`);
    });
  }
  (level.cover || []).forEach((c, i) => {
    where(`cover ${i}`, c.from);
    where(`cover ${i}`, c.to);
    if (!(c.from < c.to)) out.push(`cover ${i}: from must be below to`);
  });
  (level.zones || []).forEach((z, i) => {
    if (!(z.from < z.to)) out.push(`zone ${i}: from must be below to`);
    if (!(z.light > 0)) out.push(`zone ${i}: light must be positive`);
  });
  (level.barriers || []).forEach((b, i) => {
    where(`barrier ${i}`, b.x);
    if (!(b.height > 0)) out.push(`barrier ${i} has no height`);
  });
  // The gate is reachable: nothing he cannot pass stands between the start and it, and from it to the end lamp.
  const gates = (level.barriers || []).filter((b) => b.kind === "gate");
  for (const g of gates) {
    if (!(g.lift > 0)) out.push(`gate at ${g.x} cannot be lifted`);
    const blockers = (level.barriers || []).filter((b) => b !== g && b.kind !== "gate" && b.height > 1.2 && b.x > level.start.x && b.x < g.x);
    if (blockers.length) out.push(`gate at ${g.x} is not reachable: a barrier at ${blockers[0].x} is too high to jump`);
  }
  const ids = new Set();
  (level.foes || []).forEach((f, i) => {
    const name = f.id || `foe ${i}`;
    if (ids.has(f.id)) out.push(`${name}: duplicate id`);
    ids.add(f.id);
    if (!FOE_KEYS.includes(f.key)) out.push(`${name}: unknown key ${f.key}`);
    if (!LANES.includes(f.lane)) out.push(`${name}: unknown lane ${f.lane}`);
    where(name, f.x);
    for (const l of lamps) if (Math.abs(f.x - l.x) < l.radius) out.push(`${name} starts inside the lamp at ${l.x}`);
    const r = f.route || {};
    if (!["patrol", "guard", "sleep"].includes(r.kind)) out.push(`${name}: unknown route ${r.kind}`);
    if (r.kind === "patrol") {
      where(`${name} route`, r.from);
      where(`${name} route`, r.to);
      if (!(r.from < r.to)) out.push(`${name}: patrol from must be below to`);
      if (!(f.x >= r.from && f.x <= r.to)) out.push(`${name} starts off its route`);
      // Every lamp that can be lit clamps the route at its edge; at least 1 m must stay outside.
      for (let li = 0; li < lamps.length; li++) {
        const l = lamps[li];
        if (l.end) continue; // the end lamp ends the level when lit
        let from = r.from, to = r.to;
        if (l.x - l.radius < to && l.x + l.radius > from) {
          if (l.x > (from + to) / 2) to = Math.min(to, l.x - l.radius);
          else from = Math.max(from, l.x + l.radius);
        }
        if (to - from < 1) out.push(`${name}: lamp ${li} leaves less than 1 m of its route`);
      }
    }
  });
  (level.pickups || []).forEach((p, i) => where(`pickup ${i}`, p.x));
  return out;
}
