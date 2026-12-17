# Sculpting a character

Characters are code: `game/tools/characters/<key>.py` has a `build()` that returns a
`sculpt.Character`. `bake_characters.py` turns it into `game/web/assets/characters/<key>.glb`.
`characters/dummy.py` is the worked example; read it first. The design to build is in
`game/docs/character-bible.md`.

## The loop

```bash
DRAFT=1 python3 game/tools/bake_characters.py <key>        # seconds: coarse, no ambient occlusion → assets/characters/draft/
node game/tools/shot.mjs <key> --draft --out /path/sheet.png   # contact sheet: 4 views + 4 test poses
python3 game/tools/bake_characters.py <key>                # the real bake (finer, with ambient occlusion)
node game/tools/shot.mjs <key> --out /path/final.png
```

Look at every sheet you render (Read the PNG). Useful variations of `shot.mjs`:

- `--clay` plain grey material and neutral light: judge the forms without colour.
- `--studio` neutral light on a grey backdrop: judge the true colours and patterns (the default
  sheet uses the game's night light: cool moon, warm lantern fill, blue rim).
- `--sil` black silhouette: does the outline read on its own?
- `--patches 255` shows every earned patch (a bit mask; the default 0 shows none);
  `--bounce 0` turns the inner light off.
- `--zoom head|upper|lower` close-ups. `--size 1600x1000` (default) sets the image size.
- `--tiles front:bind,q:t,side:stride,back:down --cols 4` picks view:pose per tile.
  Views: `front q qL side sideL back backq top` (`side` faces right, the way the game shows them).
  Poses: `bind` (the sculpting pose), `t`, `down`, `rest` (`down` with the character's own
  `ch.info["posture"]` layered on: see `chars/testposes.js` restPose for its keys), `stride`, `reach`, `crouch`, `twist`, and
  `extras` / `extras2` (arms down with every extra bone turned 30°: shows what each one moves).
- `a,b,c --tiles front:down,side:down` puts several characters side by side at true scale.
- `ONLY=head,hat DRAFT=1 python3 game/tools/bake_characters.py <key>` bakes only the pieces
  whose names start with those words (fast iteration on one part).

## Space and rig

- Metres, Y up, the character faces +Z, the character's left is +X, the floor is y = 0 (the
  bake lowers or raises the finished character so its lowest point stands on the floor).
- 22 bones: Hips, Spine, Spine1, Spine2, Neck, Head, Left/Right Shoulder, Arm, ForeArm, Hand,
  UpLeg, Leg, Foot, ToeBase. `Rig({bone: [x, y, z] offset from its parent, ...}, extras=[...])`
  sets this character's proportions; bones you leave out keep the default human's offsets
  (`web/js/motion/skeleton.js`: hips at 0.95, spine 0.10 + 0.12 + 0.12, neck 0.14, head 0.10,
  shoulder 0.04/0.10 up, upper arm from 0.13 out, forearm 0.28, hand 0.26, thigh 0.43, shin 0.42,
  toe 0.13 forward). Keep left and right mirrored. Leg bones must point straight down and arm
  bones straight out along ±X in these offsets (that is the T-pose).
- Extra bones: `extras=[(name, parent, offset, tip_offset)]`, at most 12. Use them for things
  that should move on their own: jaw, cape halves, tail, ears, hat, a belly, a hem. The game can
  turn them and also move them (translation tracks), so a belly can bounce and a lid can slide.
- You sculpt in the **A-pose**: `Rig(..., arm_out=45)` sets the arms' angle out from hanging
  (the bible gives it per character; default 48, i.e. 42° below horizontal). Wide coats and
  round bellies want the arms further out so the sleeves clear the body. `rig.J[rig.i["LeftHand"]]` is a
  joint's position in that pose, `rig.E[...]` the far end of that bone, and
  `rig.at("LeftForeArm", [x, y, z])` a point given in the bone's own frame (for arm bones +X runs
  along the arm on the left side; the frame is the T-pose frame carried into the A-pose).
  `rig.local(bone, field)` wraps a field written in that bone's frame.

## Fields

A field is a function `f(p)` taking points `(N, 3)` and returning signed distances `(N,)`,
negative inside. Build shapes from the primitives in `sculpt.py` and combine them:

| | |
|---|---|
| `sphere(p, c, r)`, `ell(p, c, [rx, ry, rz], R=None)` | ball, ellipsoid (optionally turned by a rotation matrix; `rot(axis, degrees)` makes one) |
| `capsule(p, a, b, r)`, `sd_round_cone(p, a, b, r1, r2)`, `chain(p, points, radii, k)` | limbs and tapered limbs through joints |
| `box(p, c, half_sizes, R=None, r=0.01)` | rounded box |
| `torus(p, c, R, r, axis)` | rings, belts, cuffs, brims |
| `tube(ctrl_points, radii, flat=1)` → field | a tube along a smooth curve (returns a field function) |
| `sweep(P, U, ra, rb)` → field | elliptical section along dense curve samples (`spline(ctrl, step)` makes them) |
| `surface_sheet(G, t)` → field | a thin plate through a surface sampled on a grid `G[u, v] → point`: capes, brims, ears, flaps |
| `revolve(p, c, profile)` | surface of revolution, `profile(y, angle) → radius` (bellies, robes, hats) |
| `smin(a, b, k)`, `smax(a, b, k)` | smooth union / intersection; `smax(a, -b, k)` carves b out of a. k is the blend width in metres |
| `np.minimum(a, b)`, `np.maximum(a, -b)` | hard union / hard cut |
| `shell(d, t)` | a skin of thickness t just inside the surface of d (cloth over a body shape) |
| `ragged(p, centre, scale, seed)` | offset for torn hems: `smax(d, (hem_y + ragged(...)) - p[:, 1], 0.004)` |
| `noise3(p, scale, seed)`, `warp_noise(p, amp, scale, seed)` | lumpy hand-made surfaces; fur and cloth relief (`d + 0.004 * noise3(p, 60, 1)`) |
| `affine(f, A, t)` | move, turn and stretch a field |
| `anatomy(group)`, `place_bone(rig, item, stretch, shift)` | the realistic skeleton's bones (skull with teeth, spine, ribs, sternum, shoulders, arms with finger bones, pelvis, legs with toe bones) restyled onto your rig |

Rules of thumb:

- A piece's `step` (voxel size) must be at most half of its thinnest feature: cloth 12 mm thick
  wants `step ≤ 0.005`. Faces want 2–3 mm; big simple shapes 5–7 mm.
- `lo`/`hi` must contain the whole piece with a margin; the bake warns when the surface is cut by
  the box. Smaller boxes bake faster.
- Keep fields close to true distances. After stretching or adding big noise, scale the result
  down (`d * 0.7`), or surfaces come out bumpy or with holes.
- Exaggerate. At game size only shapes bigger than about 3 cm and strong colour contrasts read.

## Adding pieces

```python
ch.add(name, field, lo, hi, step, colour, bones, mat="body", pattern="plain", tris=1500,
       sigma=0.03, bias=None, mirror=False, ao=1.0, inside=None, puv=None, alpha=None,
       clamp=None, glow=None, prop=None)
```

- `colour`: a fixed sRGB colour (`hexcol("#5b4a6b")`), or `colour(pos, nrm) → (N, 3)` for
  gradients, dirt and hand-painted variation (`mix(a, b, t)`, `smoothstep(a, b, x)`, `noise3`).
  With a pattern, the vertex colour is the base tone the pattern is drawn over.
- `bones`: one name = rigid (hats, skulls, buckles, anything hard). A list = smooth weights by
  distance to those bones (`sigma` = blend width, `bias={bone: metres}` favours a bone).
  A function `(pos) → (joints, weights)` for full control: `blend_skin(rig, pos, set_a, set_b, t)`
  goes from one bone set to another by `t` per vertex (a coat's body into its sleeves, a robe's
  top on the spine into a skirt on the thighs). **List only bones the piece should follow**: a
  belly that lists the arm bones will bulge when the arms move.
- `pattern`: a region name (below), a plain base name (`"wool"`, `"straw"`: a region of its
  own with default parameters), or a function `(pos)` / `(pos, nrm)` (sheets: `(pos, nrm,
  side)`) returning region names per vertex, to mix regions on one piece (`np.where(low,
  "hem", "coat")`).
- `alpha`: the overlay's weight per vertex, a number or a function of `(pos[, nrm])`: the wear
  W for threadbare (0 crisp, 1 worn through: paint it rising toward hems, cuffs, elbows, a
  stretched belly), the mask for patchwork (where patches may fall). Default: the region's
  `alpha` (1 for patchwork, 0.35 for threadbare).
- `clamp`: `True` or a function returning bools: those vertices never sink below the ground
  (hems, trains, tails that brush the floor); the shader lifts and folds them back at run time.
  A region with `clamp=True` clamps all its vertices.
- `puv`: optional surface coordinates in metres, `(pos, nrm) → (N, 2)`, for ticking: its stripes
  lie across u. `planar_u(pos, origin, direction)` (stripes across a direction: across a coat's
  front, along a leg), `wrapped_u(pos, a, b)` measures round the axis a→b from the front,
  mirrored (no seam, symmetric: stripes down a leg). `wrapped_u(pos, a, b, mirror=False,
  seam=180, snap=0.16)` goes one way round with a seam at `seam` degrees from the front (put it
  where the cloth is open or hidden; the bake splits the vertices there) and, with `snap`, fits a
  whole number of repeats round (a hat crown). Without `puv`, ticking runs vertically.
- `mat`: `body` (matte), `gloss` (eyes, wet nose, polished leather), `metal`, `glow` (unlit,
  never brighter than its colour, no bloom: ember eyes, flames; use `ao=0`), `shadow` (never
  drawn, only casts the character's shadow: see below).
- `glow`: for `mat="glow"`, a channel name (`"pipL"`, `"flame"`, `"eyes"`). The game recolours a
  channel at run time (`dress.setGlow(name, {colour, mix, gain})`): flicker, a hurt flash, eyes
  going out. At most 7 channels.
- `prop`: the name of a prop (below) this piece belongs to.
- `tris`: triangle target per side after decimation. `mirror=True` sculpts the left and adds the
  right on the mirrored bones; colour, pattern, alpha, clamp and bones functions always see
  left-side positions.
- `inside`: a field that is negative inside a cavity (eye sockets, a hood's opening, a sleeve's
  mouth) whose walls should go nearly black.

## Patterns: regions

Each vertex names a region; a character has at most 16. A region is a base pattern plus an
optional overlay, with its parameters, and the shader draws it from the rest-pose position: crisp
at any distance, no textures, moving with the cloth. Colours are hex strings and go into the
character's palette (at most 32 colours).

```python
ch.region("coat", base="burlap", overlay="patchwork", cell=0.16, density=0.6,
          tints=["#A88A3C", "#5C6144", "#23252A", "#9A8660"], stitch="#D6CDB2", border=0.02)
ch.region("hem", base="burlap", overlay="threadbare", worn="#8F8270", under="#1A1414", amount=1)
ch.region("trousers", base="ticking", stripe="#4E5A74", fade=0.3, scale=1)
ch.region("train", base="velvet", clamp=True)
```

- Bases: `none plaid burlap pinstripe fur wool straw rope velvet hair ticking`. `scale` sizes
  the pattern (ticking: 1 = the 160 mm repeat of a 60 mm band, 15 ground, a 15 mm pinline, 70
  ground; `stripe` its colour, `fade` 0–1 fades stripes into the ground in blotches; the ground
  is the vertex colour). Velvet gets a soft sheen at grazing angles.
- `patchwork`: 3D cells of about `cell` metres; `density` of them (times the vertex alpha) are
  patches in `tints` (up to 5), sewn with pale running stitches in `stitch`, an 8 mm seam
  shadow round each, some with an older half-unpicked seam.
- `threadbare`: the vertex alpha is the wear W. Worn cloth lightens toward `worn` with a fine
  cross-hatch; painted moth holes (never transparent) show `under`; grime (`grime`) gathers over
  the lowest 0.25 m and in occluded creases. `amount` scales W, `holes` the hole cells (m).

**Earned patches** are patches the player earns over the game (bits of `uPatches`): until then
their area shows plain cloth; once earned, a brighter patch with a cross-stitched border.

```python
n = ch.slot("coat", "#C9A44C", at=chest + [0.09, -0.03, 0.18], size=(0.11, 0.08),
            normal=(0.4, 0, 1), turn=8, depth=0.05, round=0.012)   # returns 1..8
```

A slot is a rounded rectangle laid on the cloth of a patchwork region, facing `normal`, turned
`turn` degrees, reaching `depth` metres along the normal either side of `at` (keep it short of
the cloth behind). The shader draws it exactly, whatever the mesh density. A **band** round a
sleeve or a limb is a slot whose `normal` runs along the limb's axis, with `size` bigger than
the girth and `depth` half the band's width (its border then runs along both edges of the band).
Declare a region's slots one after another; at most 8 per character.

## Sheets: capes, brims, ears, flaps

Thin cloth is best as a direct mesh rather than a field: `sheet_mesh(G, t, keep=None,
disp=None, tris=None)` takes the mid-surface sampled on a grid `G[u, v] → point` (shape
`(nu, nv, 3)`), offsets it ±t/2 into a front and a back face with a rim round the open edges, and
returns `(pos, tris, nrm, side)` for `ch.add_mesh`, with `side` +1 on the front (the way
`dG/du × dG/dv` points), −1 on the back, 0 on the rim. Both faces share one topology, so a sheet
never breaks up or flips colour the way a thin decimated field can. `keep(u, v) → bools` cuts
ragged edges and holes; `disp(pos, nrm, side) → metres` pushes vertices along their normal
(tufts on one side). Colour, pattern and alpha functions take `(pos, nrm, side)`:

```python
cape = sheet_mesh(G, 0.01, keep=lambda u, v: v < 0.82 + 0.12 * np.sin(u * 23), tris=900)
ch.add_mesh("cape", cape, lambda pos, nrm, side: np.where((side >= 0)[:, None], OUTER, LINING),
            ["CapeL", "CapeR", "Spine2"], pattern=lambda pos, nrm, side: np.where(side < 0, "lining", "cape"))
```

For a thick sheet sculpted as a field (`surface_sheet`), `sheet_side(G)` gives a `(pos, nrm)`
function returning ±1 per vertex for colouring the two sides.

## Props, sockets and anchors

A prop (a pole, a ladle, a lantern) is a separate rigid mesh the game can move between sockets:
stowed on the back, held in a hand, dropped. Sculpt it in place, in the pose it rests in by
default, and give its pieces `prop=`:

```python
ch.prop("pole", "Spine2", grip, R)                 # its frame: origin and axes (columns x, y, z)
ch.socket("held", "RightHand", rig.at("RightHand", [0.06, 0, 0]), R_hand)   # another place for it
ch.add("pole", field, lo, hi, 0.004, WOOD, "Spine2", prop="pole", tris=300)
```

The prop's frame is a socket of the same name; any socket's frame is where the prop's frame goes
when the game attaches it there (`dress.attach("pole", "held")`). Choose the frame so it means
the same thing in every socket (origin at the grip, y along the shaft). Props shade and stand
apart from the body (their own ambient occlusion, not counted for the floor).

A prop can hang from another prop: `ch.info["tether"] = {"parent": "pole", "at": nail,
"pendulum": True, "length": 0.2}` puts it in the parent prop's frame at `at` (turned as the two
were sculpted) and, with `pendulum`, lets it swing there (`dress.update`). A prop held in a hand
by default can give the grip: `{"hand": "RightHand", "uprightHand": [x, y, z, w]}` (the hand's
rotation relative to the figure), which the `rest` test pose uses. A glow channel that does not
rest at its baked colour says so with an info entry `{"channel": "gem", "rest": "#rrggbb"}`
(anywhere in the info); `dress.rest()` sets it.

`ch.anchor(name, bone, point)` marks a point the game needs (an effect's origin, a carry point,
where a flame sits). `ch.bounce(point, radius=0.3, colour="#F2DFB0")` is a light inside the
character (a candle in the ribs): everything within `radius` of the point is tinted toward the
colour; the game sets its strength (`dress.setBounce`).

## Shadow proxy

`mat="shadow"` pieces are never drawn; they only cast the character's shadow, and when there is
one the body casts none. Use it for a shadow that differs from the body (a wolf's shadow under a
man in a robe). A character that casts no shadow at all sets `ch.info["castShadow"] = False`.
In the game the figures never cast into the shadow map: a body gets a soft blob, and a proxy
(the bake writes `info["shadow"] = "proxy"` when there are `mat="shadow"` pieces) is projected
flat onto the ground along the moon (one draw, see
`planarShadowMaterial`), so keep it a closed, low-triangle silhouette.

Thin spiky things (straw, claws, fangs, stitches, whiskers, fur tufts) are far cheaper as direct
meshes: `ch.add_mesh(name, join_meshes([tube_mesh(points, radii, seg=5), ...]), colour, bones, ...)`.
A straw is 3 points and about 20 triangles.

Ambient occlusion is baked (into its own vertex attribute, applied by the shader after the
pattern) from all sculpted pieces of the body together (creases, under hats and collars,
inside sleeves), so overlapping pieces shade each other; each prop is shaded on its own. Let pieces overlap by a few millimetres
rather than leaving gaps.

## What good looks like

- **Budget**: 20–30k triangles for the whole character, ideally under 26k. Spend them on the head
  and hands; big cloth needs few.
- **Deformation**: check `t`, `down`, `stride`, `crouch`, `twist`, `reach` and `extras`. No body poking
  through clothes, no clothes tearing away from the body, no collapsing shoulders or hips, no
  limbs dragging the torso. Long robes follow the thighs enough to walk in.
- **Read**: the silhouette is unmistakable in `--sil --tiles side:down,side:stride` at small size.
- **Feet** stand on y = 0; the model is centred on x = 0 and faces +Z.
- `ch.info = {"title": name, ...}` may carry anything else the game should know, in the rig's
  sculpting (A-pose) space. The bake adds the shading tables, sockets, anchors, props, glow
  channels and the inner light to it (`extras.hollowHarvest` in the GLB).
- `node --test game/tests/unit/characters.test.js` checks every baked model: the rig, clean
  data, floor and T-pose, the shading tables, props and sockets. Run it after every real bake.
