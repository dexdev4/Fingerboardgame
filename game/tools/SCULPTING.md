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
- `--zoom head|upper|lower` close-ups. `--size 1600x1000` (default) sets the image size.
- `--tiles front:bind,q:t,side:stride,back:down --cols 4` picks view:pose per tile.
  Views: `front q qL side sideL back backq top` (`side` faces right, the way the game shows them).
  Poses: `bind` (the sculpting pose), `t`, `down`, `stride`, `reach`, `crouch`, `twist`, and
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
- Extra bones: `extras=[(name, parent, offset, tip_offset)]`, at most 8. Use them for things that
  should move on their own: jaw, cape, tail, ears, hat tip, a pet.
- You sculpt in the **A-pose**: arms 42° below horizontal. `rig.J[rig.i["LeftHand"]]` is a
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
ch.add(name, field, lo, hi, step, colour, bones, mat="body", pattern="none", tris=1500,
       sigma=0.03, bias=None, mirror=False, ao=1.0, inside=None, puv=None)
```

- `colour`: a fixed sRGB colour (`hexcol("#5b4a6b")`), or `colour(pos, nrm) → (N, 3)` for
  gradients, dirt, patches (`mix(a, b, t)`, `smoothstep(a, b, x)`, `noise3`).
- `bones`: one name = rigid (hats, skulls, buckles, anything hard). A list = smooth weights by
  distance to those bones (`sigma` = blend width, `bias={bone: metres}` favours a bone).
  A function `(pos) → (joints, weights)` for full control: `blend_skin(rig, pos, set_a, set_b, t)`
  goes from one bone set to another by `t` per vertex (a coat's body into its sleeves, a robe's
  top on the spine into a skirt on the thighs). **List only bones the piece should follow**: a
  belly that lists the arm bones will bulge when the arms move.
- `pattern`: `none plaid burlap pinstripe fur wool straw rope velvet hair ticking patchwork
  threadbare` (see `PATTERN` in sculpt.py). Patterns are drawn by the game's shader over the
  vertex colour, so the vertex colour is the base tone (for ticking, the cream ground). Each
  vertex carries the id and three parameter bytes `[id, a, b, c]`:
  - `ticking` (Valley ticking: cream with unequal indigo stripes): a = wear (stripes fade in
    blotches), b = repeat in mm (0 = the standard 64). Stripes run vertically, or down a limb
    when you give `puv`.
  - `patchwork`: a = density (share of 6–12 cm cells that are patches, 0–255), b = tint set
    (`PATCH_TINTS` in `game/web/js/render/materials.js`: 0 the Wages Coat, 1 umber/peat, 2 cape
    night/oxblood, 3 slate/soot), c = the base pattern between the patches (a PATTERN id, e.g. wool).
  - `threadbare`: a = wear W (0–255: worn colour and cross-hatch past about 0.5, painted moth
    holes in proportion), b = what shows through the holes (`UNDER`: 0 dark lining, 1 pale
    fur, 2 oxblood lining, 3 straw), c = the base pattern underneath. Grime is added over the
    lowest 0.25 m and in occluded creases.

  `pattern=pat("ticking", a, b, c)` gives every vertex the same bytes; a function `(pos)` or
  `(pos, nrm)` returning ids `(N,)` or bytes `(N, 4)` mixes them on one piece and paints the
  parameters (wear rising toward a hem, patches only on the outside faces). See `tunic_pattern`
  in dummy.py.
- `puv`: optional surface coordinates in metres, `(pos, nrm) → (N, 2)` (or `(pos, nrm, side)`,
  side −1 for a mirrored copy). Without it patterns are projected along the dominant normal axis,
  which cuts patches and stripes where that axis changes: give `puv` for patchwork on a coat or
  robe and for stripes round a limb. `wrapped_u(pos, a, b)` measures round the axis a→b from the
  front, mirrored (no seam, symmetric: stripes down a leg). `wrapped_u(pos, a, b, mirror=False,
  seam=0)` goes one way round with a seam at `seam` degrees from the front (put it where the cloth
  is open or hidden); the bake splits the vertices along the seam.
- `mat`: `body` (matte), `gloss` (eyes, wet nose, polished leather), `metal`, `glow` (unlit and
  bright: ember eyes, flames; use `ao=0`).
- `tris`: triangle target per side after decimation. `mirror=True` sculpts the left and adds the
  right on the mirrored bones.
- `inside`: a field that is negative inside a cavity (eye sockets, a hood's opening, a sleeve's
  mouth) whose walls should go nearly black.

Thin spiky things (straw, claws, fangs, stitches, whiskers, fur tufts) are far cheaper as direct
meshes: `ch.add_mesh(name, join_meshes([tube_mesh(points, radii, seg=5), ...]), colour, bones, ...)`.
A straw is 3 points and about 20 triangles.

Ambient occlusion is baked (into its own vertex attribute, applied by the shader after the
pattern) from all sculpted pieces together (creases, under hats and collars,
inside sleeves), so overlapping pieces shade each other. Let pieces overlap by a few millimetres
rather than leaving gaps.

## What good looks like

- **Budget**: 20–30k triangles for the whole character, ideally under 26k. Spend them on the head
  and hands; big cloth needs few.
- **Deformation**: check `t`, `down`, `stride`, `crouch`, `twist`, `reach` and `extras`. No body poking
  through clothes, no clothes tearing away from the body, no collapsing shoulders or hips, no
  limbs dragging the torso. Long robes follow the thighs enough to walk in.
- **Read**: the silhouette is unmistakable in `--sil --tiles side:down,side:stride` at small size.
- **Feet** stand on y = 0; the model is centred on x = 0 and faces +Z.
- `ch.info = {"title": name, ...}` may carry anything the game should know (eye positions for
  blink sprites, a prop's mount point), in the rig's T-pose space.
