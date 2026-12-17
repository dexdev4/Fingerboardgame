"""A plain test puppet: the worked example for the sculpting kit, and the stand-in the game uses
in tests. It shows every technique a real character needs:

- per-character proportions and its own bind A-pose (Rig(arm_out=...));
- smooth skinned body parts, mirrored limbs, a head with glowing eyes in dark sockets;
- a cloth shell with a ragged hem, running from the spine into the thighs (blend_skin);
- pattern regions: wool with patchwork (two earned slots), wool with threadbare wear painted by
  height, ticking on the legs, rope;
- a cape as a sheet_mesh, coloured by side (outer cloth, red lining);
- a rigid prop with two sockets (a stick stowed on the back, or held), a glow channel, a light
  inside (bounce), and an extra bone with its tip clamped above the ground.

    DRAFT=1 python3 game/tools/bake_characters.py dummy && node game/tools/shot.mjs dummy --draft
"""

import numpy as np

from sculpt import (Character, Rig, blend_skin, capsule, chain, ell, hexcol, mix, noise3, ragged, revolve, sd_round_cone,
                    sheet_mesh, shell, smax, smin, smoothstep, sphere, torus)

CLOTH = hexcol("#5b4a6b")
SKIN = hexcol("#c9c2b0")
DARK = hexcol("#1b1820")


def build():
    # Proportions: only the bones that differ from the default human (web/js/motion/skeleton.js).
    # Offsets are from the parent joint, in the T-pose. Keep left and right mirrored. arm_out is
    # the bind A-pose: the arms' angle out from hanging (the bible gives it per character).
    rig = Rig({
        "Hips": [0, 0.80, 0],
        "Neck": [0, 0.12, 0], "Head": [0, 0.07, 0],
        "LeftUpLeg": [0.08, -0.04, 0], "LeftLeg": [0, -0.36, 0], "LeftFoot": [0, -0.34, 0],
        "RightUpLeg": [-0.08, -0.04, 0], "RightLeg": [0, -0.36, 0], "RightFoot": [0, -0.34, 0],
    }, extras=[("Tail", "Hips", [0, 0.02, -0.11], [0, -0.05, -0.2])], arm_out=45)   # (name, parent, offset, tip offset)
    ch = Character("dummy", rig)
    J = rig.J                    # joint positions in the sculpting (A) pose
    at = rig.at                  # at(bone, [x, y, z]) -> a point given in that bone's own frame
    hips, chest, head = J[rig.i["Hips"]], J[rig.i["Spine2"]], J[rig.i["Head"]]

    # Pattern regions (at most 16). The vertex colour is the base tone; the vertex alpha weights
    # the overlay (the patchwork mask, the threadbare wear W).
    ch.region("tunic", base="wool", overlay="patchwork", cell=0.14, density=0.5,
              tints=["#A88A3C", "#5C6144", "#23252A", "#9A8660"], border=0.012)
    ch.region("tunic_hem", base="wool", overlay="threadbare", under="#1A1414")
    ch.region("legs", base="ticking", fade=0.3)
    ch.region("tail", base="fur", clamp=True)            # clamp: never sinks into the ground

    # Head: a smooth union of shapes, eye sockets cut in, a little noise so it isn't perfect.
    sockets = lambda p: np.minimum(sphere(p, head + [0.045, 0.1, 0.085], 0.03), sphere(p, head + [-0.045, 0.1, 0.085], 0.03))

    def head_f(p):
        d = ell(p, head + [0, 0.1, 0.005], [0.105, 0.12, 0.11])
        d = smin(d, ell(p, head + [0, 0.035, 0.03], [0.07, 0.06, 0.075]), 0.04)        # jaw
        d = smax(d, -sockets(p), 0.01)
        return d + 0.002 * noise3(p, 40, 1)
    ch.add("head", head_f, head + [-0.13, -0.05, -0.13], head + [0.13, 0.24, 0.14], 0.004, SKIN, "Head", tris=2500, inside=sockets)
    # Glowing eyes on a glow channel: the game can recolour them (dress.setGlow("eyes", ...)).
    for sx in (1, -1):
        c = head + [0.045 * sx, 0.1, 0.07]
        ch.add(f"eye{sx}", lambda p, c=c: sphere(p, c, 0.012), c - 0.02, c + 0.02, 0.002, hexcol("#ffb347"), "Head",
               mat="glow", glow="eyes", tris=120, ao=0)

    # Torso and neck: smooth weights across the spine bones.
    def torso(p):
        d = ell(p, hips + [0, 0.08, 0], [0.15, 0.14, 0.11])
        d = smin(d, ell(p, chest + [0, 0.02, 0], [0.17, 0.15, 0.115]), 0.08)
        return smin(d, capsule(p, chest + [0, 0.1, 0], head + [0, 0.02, 0], 0.045), 0.03)
    ch.add("torso", torso, hips + [-0.24, -0.12, -0.18], head + [0.24, 0.08, 0.18], 0.006, mix(SKIN, DARK, 0.15),
           ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head"], tris=2200, sigma=0.04)

    # Arms and legs: sculpt the left one, mirror=True adds the right. Smooth weights along the limb.
    sh, el, wr = J[rig.i["LeftArm"]], J[rig.i["LeftForeArm"]], J[rig.i["LeftHand"]]
    tip = at("LeftHand", [0.11, 0, 0])
    ch.add("arm", lambda p: chain(p, [sh, el, wr, tip], [0.05, 0.04, 0.035, 0.028], 0.02),
           np.minimum(sh, tip) - 0.08, np.maximum(sh, tip) + 0.08, 0.005, SKIN,
           ["LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand"], tris=900, mirror=True)
    hp, kn, an, toe = J[rig.i["LeftUpLeg"]], J[rig.i["LeftLeg"]], J[rig.i["LeftFoot"]], J[rig.i["LeftToeBase"]]

    def leg(p):
        d = chain(p, [hp, kn, an], [0.075, 0.055, 0.04], 0.03)
        return smin(d, sd_round_cone(p, an + [0, -0.03, 0.0], toe + [0, 0.005, 0.03], 0.04, 0.03), 0.02)   # foot
    # Ticking down the legs (no puv: the stripes run vertically); the feet stay plain and dark.
    above = lambda pos: pos[:, 1] > an[1] + 0.02
    ch.add("leg", leg, [hp[0] - 0.1, -0.02, -0.12], [hp[0] + 0.1, hp[1] + 0.1, 0.22], 0.005,
           lambda pos, nrm: np.where(above(pos)[:, None], hexcol("#BFAF8A"), DARK),
           ["LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase"], tris=1000, mirror=True,
           pattern=lambda pos: np.where(above(pos), "legs", "plain"))

    # Cloth: a thin shell just outside a body shape, cut open with planes, ragged at the hem.
    def tunic(p):
        prof = lambda y, a: 0.19 + 0.07 * smoothstep(0.25, -0.35, y) + 0.012 * np.sin(a * 6)     # flares down, soft folds
        d = shell(revolve(p, chest, prof), 0.012)
        hem = hips[1] - 0.2 + ragged(p, hips, 0.03, 3)
        d = smax(d, hem - p[:, 1], 0.004)                    # nothing below the hem
        return smax(d, p[:, 1] - (chest[1] + 0.12), 0.004)   # nothing above the collar
    low = lambda pos: pos[:, 1] < hips[1] + 0.05
    # Per vertex: patchwork above the waist, threadbare below with the wear W rising toward the
    # hem (the vertex alpha).
    ch.add("tunic", tunic, hips + [-0.32, -0.3, -0.32], chest + [0.32, 0.16, 0.32], 0.005,
           lambda pos, nrm: CLOTH * (0.9 + 0.15 * noise3(pos, 12, 5))[:, None],
           lambda pos: blend_skin(rig, pos, ["Hips", "Spine", "Spine1", "Spine2"], ["Hips", "LeftUpLeg", "RightUpLeg"],
                                  smoothstep(hips[1] + 0.02, hips[1] - 0.15, pos[:, 1]), sigma=0.06),
           pattern=lambda pos: np.where(low(pos), "tunic_hem", "tunic"),
           alpha=lambda pos: np.where(low(pos), smoothstep(hips[1] + 0.05, hips[1] - 0.2, pos[:, 1]), 1.0),
           tris=3000)

    # Earned patches on the tunic's front, hidden until the game reveals them (dress.setPatches):
    # rounded rectangles laid on the cloth, facing `normal`, drawn exactly by the shader.
    ch.slot("tunic", "#C9A44C", chest + [0.09, -0.03, 0.18], (0.11, 0.08), normal=(0.4, 0, 1), turn=8)
    ch.slot("tunic", "#A63A2A", hips + [-0.08, 0.14, 0.2], (0.08, 0.09), normal=(-0.3, 0, 1), turn=-12, round=0.02)

    # A short cape as a sheet: one mid-surface, both faces offset from it, coloured by side
    # (side +1 is the face the grid's normal points to: here the outside).
    nu, nv = 24, 16
    th, vv = np.meshgrid(np.linspace(-0.9, 0.9, nu), np.linspace(0, 1, nv), indexing="ij")
    r = 0.25 + 0.07 * vv
    G = np.stack([r * np.sin(th), chest[1] + 0.11 - 0.42 * vv, -r * np.cos(th)], -1)   # dG/du x dG/dv points away from the back
    cape = sheet_mesh(G, 0.01, keep=lambda u, v: v < 0.82 + 0.12 * np.sin(u * 23), tris=900)
    ch.add_mesh("cape", cape, lambda pos, nrm, side: np.where((side >= 0)[:, None], hexcol("#2B2A26"), hexcol("#A3122A")),
                ["Spine2", "Spine1", "Spine"], pattern=lambda pos, nrm, side: np.where(side < 0, "velvet", "plain"), sigma=0.06)

    # Rigid props: one bone name. A belt (torus) with a metal buckle.
    ch.add("belt", lambda p: torus(p, hips + [0, 0.1, 0], 0.215, 0.014), hips + [-0.26, 0.07, -0.26], hips + [0.26, 0.13, 0.26], 0.004,
           hexcol("#3a2a1c"), "Spine", pattern="rope", tris=500)
    ch.add("buckle", lambda p: ell(p, hips + [0, 0.1, 0.225], [0.03, 0.03, 0.01]), hips + [-0.05, 0.05, 0.2], hips + [0.05, 0.15, 0.25], 0.003,
           hexcol("#b9a24a"), "Spine", mat="metal", tris=120)

    # A separate prop: a stick, sculpted in place stowed across the back. Its frame's origin is
    # the grip and its y axis runs along the stick; the "held" socket puts that frame in the right
    # hand (dress.attach("stick", "held")).
    grip = chest + [0.14, 0.08, -0.34]
    bottom = hips + [-0.2, -0.4, -0.34]
    y = (grip - bottom) / np.linalg.norm(grip - bottom)
    x = np.cross(y, [0, 0, 1.0])
    x /= np.linalg.norm(x)
    R = np.stack([x, y, np.cross(x, y)], 1)
    ch.prop("stick", "Spine2", grip, R)
    ch.socket("held", "RightHand", at("RightHand", [-0.06, 0, 0]), np.eye(3))
    ch.add("stick", lambda p: sd_round_cone(p, bottom, grip + y * 0.06, 0.012, 0.016), np.minimum(bottom, grip) - 0.08,
           np.maximum(bottom, grip) + 0.1, 0.004, hexcol("#6B6257"), "Spine2", prop="stick", tris=300)

    # An extra bone: the tail follows its own bone at the tip, the hips at the root.
    a, b = rig.J[rig.i["Tail"]], rig.E[rig.i["Tail"]]
    ch.add("tail", lambda p: sd_round_cone(p, hips + [0, 0.0, -0.08], b, 0.035, 0.012), np.minimum(a, b) - 0.08, np.maximum(a, b) + 0.08, 0.004,
           DARK, ["Hips", "Tail"], pattern="tail", tris=300, sigma=0.05)

    # A light inside: tints everything within 0.25 m of the chest (dress.setBounce(strength)).
    ch.bounce(chest + [0, 0.0, 0.05], radius=0.25, colour="#F2DFB0")
    ch.anchor("carry", "LeftHand", at("LeftHand", [0.08, 0, 0]))
    ch.info = {"title": "Test puppet"}
    return ch
